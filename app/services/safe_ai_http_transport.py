from __future__ import annotations

"""HTTPS transport for user-approved AI endpoints with SSRF-safe DNS pinning.

Direct connections resolve once and pin to a public IP. Proxy modes open a
TLS tunnel through an HTTP CONNECT proxy and still verify the destination
certificate against the original hostname. Auto mode tries a direct pinned
connection first, then falls back to the Windows system proxy.
"""

import http.client
import ipaddress
import json
from pathlib import Path
import socket
import ssl
from typing import Any, Callable
from urllib.parse import urlparse
from urllib.request import getproxies

import requests


MAX_RESPONSE_BYTES = 1_000_000
NETWORK_MODES = frozenset({"auto", "direct", "system", "custom"})
DEFAULT_NETWORK_MODE = "auto"
DEFAULT_CONNECT_TIMEOUT = 10.0
REASONING_READ_TIMEOUT = 90.0


class AIConnectTimeout(requests.Timeout):
    """Timed out while opening a connection to the AI endpoint or proxy."""

    phase = "connect"


class AIReadTimeout(requests.Timeout):
    """Timed out while waiting for a response after the connection succeeded."""

    phase = "read"


def normalize_request_timeout(timeout: object) -> tuple[float, float]:
    """Return (connect_timeout, read_timeout) from a float or a 2-tuple."""
    if isinstance(timeout, (tuple, list)) and len(timeout) == 2:
        connect_timeout, read_timeout = float(timeout[0]), float(timeout[1])
    else:
        value = float(timeout)
        connect_timeout, read_timeout = value, value
    if connect_timeout <= 0 or read_timeout <= 0:
        raise ValueError("AI request timeout must be positive.")
    return connect_timeout, read_timeout


def is_reasoning_model(model: object, provider: object = "") -> bool:
    """Return whether the selected model is expected to take longer to generate."""
    name = str(model or "").strip().casefold()
    provider_name = str(provider or "").strip().casefold()
    if not name:
        return False
    if "reason" in name:
        return True
    if provider_name == "grok" or "grok" in name:
        if "grok-3" in name or "grok-4" in name or "grok-5" in name or "grok-6" in name or "grok-7" in name:
            return True
        if name.startswith("grok-") and any(ch.isdigit() and ch not in {"1", "2"} for ch in name.split("grok-", 1)[-1][:1]):
            return True
        # grok-4.7 and later official IDs
        if name.startswith("grok-"):
            rest = name.split("grok-", 1)[1]
            major = ""
            for char in rest:
                if char.isdigit():
                    major += char
                else:
                    break
            if major.isdigit() and int(major) >= 4:
                return True
    tokens = set(__import__("re").findall(r"[a-z0-9.]+", name))
    if tokens & {"o1", "o3", "o4"}:
        return True
    return False


def request_timeouts(timeout: object, *, model: object = "", provider: object = "") -> tuple[float, float]:
    """Shorter connect timeout, longer read timeout for reasoning models."""
    configured = float(timeout)
    connect_timeout = min(DEFAULT_CONNECT_TIMEOUT, configured) if configured > 0 else DEFAULT_CONNECT_TIMEOUT
    read_timeout = configured
    if is_reasoning_model(model, provider):
        read_timeout = max(configured, REASONING_READ_TIMEOUT)
        if connect_timeout >= read_timeout:
            connect_timeout = min(DEFAULT_CONNECT_TIMEOUT, read_timeout)
    return connect_timeout, read_timeout



def build_ai_ssl_context() -> ssl.SSLContext:
    """Load a verified CA bundle so packaged OpenSSL builds can validate AI endpoints."""
    try:
        from runtime_paths import resolve_runtime_ca_bundle
        bundle = resolve_runtime_ca_bundle()
    except Exception:
        bundle = None
    if bundle is None:
        try:
            import certifi
            candidate = Path(certifi.where())
            bundle = candidate if candidate.is_file() else None
        except Exception:
            bundle = None
    if bundle is not None:
        return ssl.create_default_context(cafile=str(bundle))
    return ssl.create_default_context()


def _public_ip(value: str) -> bool:
    address = ipaddress.ip_address(value)
    if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped:
        address = address.ipv4_mapped
    return bool(address.is_global) and not any((
        address.is_private,
        address.is_loopback,
        address.is_link_local,
        address.is_multicast,
        address.is_reserved,
        address.is_unspecified,
    ))


def resolve_public_endpoint(
    hostname: str,
    port: int,
    *,
    resolver: Callable[..., list[tuple[Any, ...]]] = socket.getaddrinfo,
) -> str:
    """Resolve once and reject the whole result if any address is non-public."""
    try:
        records = resolver(hostname, port, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise requests.ConnectionError("AI endpoint DNS resolution failed.") from exc
    addresses = list(dict.fromkeys(str(record[4][0]) for record in records if record[4]))
    if not addresses or any(not _public_ip(address) for address in addresses):
        raise requests.ConnectionError("AI endpoint did not resolve exclusively to public addresses.")
    return addresses[0]


def parse_proxy_address(value: object) -> tuple[str, int] | None:
    """Parse a user or system HTTP proxy such as 127.0.0.1:7897."""
    raw = str(value or "").strip()
    if not raw:
        return None
    if "://" not in raw:
        raw = f"http://{raw}"
    parsed = urlparse(raw)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname or parsed.username or parsed.password:
        raise ValueError("AI proxy address is invalid.")
    if parsed.path not in {"", "/"} or parsed.query or parsed.fragment:
        raise ValueError("AI proxy address is invalid.")
    host = parsed.hostname.casefold()
    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    if not 1 <= port <= 65535:
        raise ValueError("AI proxy address is invalid.")
    try:
        ipaddress.ip_address(host)
    except ValueError:
        if host == "localhost":
            host = "127.0.0.1"
        elif not host or any(ch not in "abcdefghijklmnopqrstuvwxyz0123456789.-" for ch in host):
            raise ValueError("AI proxy address is invalid.")
    return host, int(port)


def resolve_system_https_proxy(
    *,
    proxies: dict[str, str] | None = None,
) -> tuple[str, int] | None:
    """Return the HTTPS or HTTP system proxy, including the Windows registry proxy."""
    found = proxies if proxies is not None else getproxies()
    for key in ("https", "http"):
        raw = str(found.get(key) or "").strip()
        if not raw:
            continue
        parsed = parse_proxy_address(raw)
        if parsed:
            return parsed
    return None


class _PinnedHTTPSConnection(http.client.HTTPSConnection):
    def __init__(self, hostname: str, port: int, pinned_ip: str, timeout: float, context: ssl.SSLContext) -> None:
        super().__init__(hostname, port=port, timeout=timeout, context=context)
        self._pinned_ip = pinned_ip

    def connect(self) -> None:
        try:
            raw = socket.create_connection((self._pinned_ip, self.port), self.timeout)
        except (socket.timeout, TimeoutError) as exc:
            raise AIConnectTimeout("AI endpoint connection timed out.") from exc
        self.sock = self._context.wrap_socket(raw, server_hostname=self.host)


class SafeHTTPResponse:
    def __init__(self, status: int, content: bytes) -> None:
        self.status_code = status
        self.content = content

    def json(self) -> Any:
        return json.loads(self.content.decode("utf-8"))


class SafePinnedHTTPSession:
    """A minimal requests-like session that never re-resolves an approved host."""

    def __init__(
        self,
        *,
        resolver: Callable[..., list[tuple[Any, ...]]] = socket.getaddrinfo,
        ssl_context: ssl.SSLContext | None = None,
        connection_factory: Callable[..., http.client.HTTPSConnection] = _PinnedHTTPSConnection,
        network_mode: str = "direct",
        proxy_address: str = "",
        system_proxy_resolver: Callable[[], tuple[str, int] | None] | None = None,
        proxy_connector: Callable[..., socket.socket] | None = None,
        preferred_auto_path: str = "",
        on_auto_success: Callable[[str], None] | None = None,
    ) -> None:
        self._resolver = resolver
        self._ssl_context = ssl_context or build_ai_ssl_context()
        self._connection_factory = connection_factory
        mode = str(network_mode or "direct").strip().casefold()
        if mode not in NETWORK_MODES:
            raise ValueError("AI network mode is invalid.")
        self.network_mode = mode
        self.proxy_address = str(proxy_address or "").strip()
        self._system_proxy_resolver = system_proxy_resolver or resolve_system_https_proxy
        self._proxy_connector = proxy_connector or socket.create_connection
        preferred = str(preferred_auto_path or "").strip().casefold()
        self.preferred_auto_path = preferred if preferred in {"direct", "system"} else ""
        self._on_auto_success = on_auto_success
        self.last_used_path = ""

    def post(
        self,
        url: str,
        *,
        headers: dict[str, str],
        json: dict[str, Any],
        timeout: float,
        allow_redirects: bool,
    ) -> SafeHTTPResponse:
        if allow_redirects:
            raise requests.ConnectionError("AI endpoint redirects must remain disabled.")
        parsed = urlparse(url)
        if parsed.scheme != "https" or not parsed.hostname or parsed.port not in (None, 443):
            raise requests.ConnectionError("AI endpoint is not a supported HTTPS endpoint.")
        hostname = parsed.hostname
        port = parsed.port or 443
        path = parsed.path or "/"
        if parsed.query:
            path = f"{path}?{parsed.query}"
        body = json_module_dumps(json)
        connect_timeout, read_timeout = normalize_request_timeout(timeout)
        return self._dispatch(hostname, port, path, body, headers, connect_timeout, read_timeout)

    def _dispatch(
        self,
        hostname: str,
        port: int,
        path: str,
        body: bytes,
        headers: dict[str, str],
        connect_timeout: float,
        read_timeout: float,
    ) -> SafeHTTPResponse:
        mode = self.network_mode
        if mode == "direct":
            return self._finish_path(
                "direct",
                self._post_direct(hostname, port, path, body, headers, connect_timeout, read_timeout),
                remember=False,
            )
        if mode == "system":
            return self._finish_path(
                "system",
                self._post_via_proxy(
                    self._require_system_proxy(), hostname, port, path, body, headers, connect_timeout, read_timeout
                ),
                remember=False,
            )
        if mode == "custom":
            return self._finish_path(
                "custom",
                self._post_via_proxy(
                    self._require_custom_proxy(), hostname, port, path, body, headers, connect_timeout, read_timeout
                ),
                remember=False,
            )
        return self._post_auto(hostname, port, path, body, headers, connect_timeout, read_timeout)

    def _finish_path(self, path: str, response: SafeHTTPResponse, *, remember: bool) -> SafeHTTPResponse:
        self.last_used_path = path
        if remember and callable(self._on_auto_success):
            try:
                self._on_auto_success(path)
            except Exception:
                pass
        return response

    def _auto_paths(self) -> list[str]:
        if self.preferred_auto_path == "system":
            return ["system", "direct"]
        return ["direct", "system"]

    def _post_auto(
        self,
        hostname: str,
        port: int,
        path: str,
        body: bytes,
        headers: dict[str, str],
        connect_timeout: float,
        read_timeout: float,
    ) -> SafeHTTPResponse:
        # Read timeouts mean the model is still generating after a live connection
        # succeeded. That is not a transport failure, so auto mode must not fail over.
        last_error: Exception | None = None
        paths = self._auto_paths()
        for index, route in enumerate(paths):
            try:
                if route == "direct":
                    response = self._post_direct(
                        hostname, port, path, body, headers, connect_timeout, read_timeout
                    )
                else:
                    proxy = self._system_proxy_resolver()
                    if not proxy:
                        raise requests.ConnectionError("No Windows system proxy is configured.")
                    response = self._post_via_proxy(
                        proxy, hostname, port, path, body, headers, connect_timeout, read_timeout
                    )
                return self._finish_path(route, response, remember=True)
            except AIReadTimeout:
                raise
            except (requests.Timeout, requests.ConnectionError) as exc:
                last_error = exc
                if index + 1 >= len(paths):
                    raise
        if last_error is not None:
            raise last_error
        raise requests.ConnectionError("AI auto network path is unavailable.")

    def _require_system_proxy(self) -> tuple[str, int]:
        proxy = self._system_proxy_resolver()
        if not proxy:
            raise requests.ConnectionError("No Windows system proxy is configured.")
        return proxy

    def _require_custom_proxy(self) -> tuple[str, int]:
        try:
            parsed = parse_proxy_address(self.proxy_address)
        except ValueError as exc:
            raise requests.ConnectionError("AI custom proxy address is invalid.") from exc
        if not parsed:
            raise requests.ConnectionError("AI custom proxy address is missing.")
        return parsed

    def _post_direct(
        self,
        hostname: str,
        port: int,
        path: str,
        body: bytes,
        headers: dict[str, str],
        connect_timeout: float,
        read_timeout: float,
    ) -> SafeHTTPResponse:
        pinned_ip = resolve_public_endpoint(hostname, port, resolver=self._resolver)
        try:
            connection = self._connection_factory(
                hostname,
                port,
                pinned_ip,
                connect_timeout,
                self._ssl_context,
            )
            if getattr(connection, "sock", None) is None and hasattr(connection, "connect"):
                connection.connect()
            if getattr(connection, "sock", None) is not None:
                connection.sock.settimeout(read_timeout)
            connection.timeout = read_timeout
        except AIConnectTimeout:
            raise
        except (socket.timeout, TimeoutError) as exc:
            raise AIConnectTimeout("AI endpoint connection timed out.") from exc
        return self._send(connection, path, body, headers, read_timeout)

    def _post_via_proxy(
        self,
        proxy: tuple[str, int],
        hostname: str,
        port: int,
        path: str,
        body: bytes,
        headers: dict[str, str],
        connect_timeout: float,
        read_timeout: float,
    ) -> SafeHTTPResponse:
        raw = None
        sock = None
        try:
            raw = self._proxy_connector((proxy[0], proxy[1]), connect_timeout)
            raw.settimeout(connect_timeout)
            connect_request = (
                f"CONNECT {hostname}:{port} HTTP/1.1\r\n"
                f"Host: {hostname}:{port}\r\n"
                "Proxy-Connection: keep-alive\r\n"
                "\r\n"
            ).encode("ascii")
            raw.sendall(connect_request)
            buffer = b""
            while b"\r\n\r\n" not in buffer and len(buffer) < 65536:
                chunk = raw.recv(4096)
                if not chunk:
                    break
                buffer += chunk
            status_line = buffer.split(b"\r\n", 1)[0].decode("iso-8859-1", "replace")
            parts = status_line.split()
            if len(parts) < 2 or parts[1] != "200":
                raise requests.ConnectionError("AI endpoint proxy CONNECT failed.")
            sock = self._ssl_context.wrap_socket(raw, server_hostname=hostname)
            raw = None
            sock.settimeout(read_timeout)
            connection = http.client.HTTPSConnection(hostname, port=port, timeout=read_timeout, context=self._ssl_context)
            connection.sock = sock
            sock = None
            return self._send(connection, path, body, headers, read_timeout)
        except AIReadTimeout:
            raise
        except (socket.timeout, TimeoutError) as exc:
            raise AIConnectTimeout("AI endpoint proxy connection timed out.") from exc
        except requests.RequestException:
            raise
        except (OSError, ssl.SSLError, http.client.HTTPException, UnicodeError) as exc:
            raise requests.ConnectionError("AI endpoint connection failed.") from exc
        finally:
            if sock is not None:
                try:
                    sock.close()
                except OSError:
                    pass
            if raw is not None:
                try:
                    raw.close()
                except OSError:
                    pass

    def _send(
        self,
        connection: http.client.HTTPSConnection,
        path: str,
        body: bytes,
        headers: dict[str, str],
        timeout: float,
    ) -> SafeHTTPResponse:
        try:
            connection.timeout = timeout
            if getattr(connection, "sock", None) is not None:
                connection.sock.settimeout(timeout)
            connection.request("POST", path, body=body, headers=headers)
            response = connection.getresponse()
            content = response.read(MAX_RESPONSE_BYTES + 1)
            return SafeHTTPResponse(int(response.status), content)
        except (socket.timeout, TimeoutError) as exc:
            raise AIReadTimeout("AI endpoint read timed out.") from exc
        except requests.RequestException:
            raise
        except (OSError, ssl.SSLError, http.client.HTTPException) as exc:
            raise requests.ConnectionError("AI endpoint connection failed.") from exc
        finally:
            connection.close()


def json_module_dumps(value: dict[str, Any]) -> bytes:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
