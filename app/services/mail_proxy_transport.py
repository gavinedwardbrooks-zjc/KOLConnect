from __future__ import annotations

"""HTTP CONNECT tunneling for IMAP/SMTP when a local or system proxy is available.

Prefer an explicit mail/account proxy_address when present; otherwise reuse the
Windows system HTTPS/HTTP proxy resolver already used by AI transport. When no
proxy is configured, callers keep the direct socket path.
"""


import imaplib
import smtplib
import socket
import ssl
from typing import Callable, Mapping

from services.safe_ai_http_transport import (
    parse_proxy_address,
    resolve_system_https_proxy,
)


def resolve_mail_http_proxy(
    account: Mapping[str, object] | None = None,
    *,
    system_proxy_resolver: Callable[[], tuple[str, int] | None] | None = None,
) -> tuple[str, int] | None:
    """Return (host, port) for an HTTP CONNECT proxy, or None for direct connect."""
    account = account or {}
    for key in ("proxy_address", "http_proxy", "mail_proxy", "proxy"):
        raw = str(account.get(key) or "").strip()
        if not raw:
            continue
        try:
            parsed = parse_proxy_address(raw)
        except ValueError:
            continue
        if parsed:
            return parsed
    resolver = system_proxy_resolver or resolve_system_https_proxy
    try:
        return resolver()
    except Exception:
        return None


def open_http_connect_socket(
    proxy: tuple[str, int],
    host: str,
    port: int,
    *,
    timeout: float,
    connector: Callable[..., socket.socket] | None = None,
) -> socket.socket:
    """Open a TCP tunnel to host:port through an HTTP CONNECT proxy."""
    connect = connector or socket.create_connection
    raw = connect((proxy[0], proxy[1]), timeout)
    try:
        raw.settimeout(timeout)
        request = (
            f"CONNECT {host}:{port} HTTP/1.1\r\n"
            f"Host: {host}:{port}\r\n"
            "Proxy-Connection: keep-alive\r\n"
            "\r\n"
        ).encode("ascii")
        raw.sendall(request)
        buffer = b""
        while b"\r\n\r\n" not in buffer and len(buffer) < 65536:
            chunk = raw.recv(4096)
            if not chunk:
                break
            buffer += chunk
        status_line = buffer.split(b"\r\n", 1)[0].decode("iso-8859-1", "replace")
        parts = status_line.split()
        if len(parts) < 2 or parts[1] != "200":
            raise OSError(f"HTTP CONNECT to {host}:{port} failed: {status_line or 'empty response'}")
        return raw
    except Exception:
        try:
            raw.close()
        except OSError:
            pass
        raise


def _imap_ssl_factory(
    host: str,
    port: int,
    *,
    timeout: float,
    ssl_context: ssl.SSLContext,
    proxy: tuple[str, int],
    connector: Callable[..., socket.socket] | None = None,
):
    class _IMAP4SSLViaProxy(imaplib.IMAP4_SSL):
        def _create_socket(self, timeout):
            sock = open_http_connect_socket(
                proxy, host, port, timeout=timeout if timeout is not None else self.timeout,
                connector=connector,
            )
            return ssl_context.wrap_socket(sock, server_hostname=host)

    return _IMAP4SSLViaProxy(host, port, ssl_context=ssl_context, timeout=timeout)


def _imap_factory(
    host: str,
    port: int,
    *,
    timeout: float,
    proxy: tuple[str, int],
    connector: Callable[..., socket.socket] | None = None,
):
    class _IMAP4ViaProxy(imaplib.IMAP4):
        def _create_socket(self, timeout):
            return open_http_connect_socket(
                proxy, host, port, timeout=timeout if timeout is not None else self.timeout,
                connector=connector,
            )

    return _IMAP4ViaProxy(host, port, timeout=timeout)


def _smtp_ssl_factory(
    host: str,
    port: int,
    *,
    timeout: float,
    context: ssl.SSLContext,
    proxy: tuple[str, int],
    connector: Callable[..., socket.socket] | None = None,
):
    class _SMTP_SSLViaProxy(smtplib.SMTP_SSL):
        def _get_socket(self, host, port, timeout):
            sock = open_http_connect_socket(
                proxy, host, port, timeout=timeout, connector=connector,
            )
            return context.wrap_socket(sock, server_hostname=host)

    return _SMTP_SSLViaProxy(host, port, context=context, timeout=timeout)


def _smtp_factory(
    host: str,
    port: int,
    *,
    timeout: float,
    proxy: tuple[str, int],
    connector: Callable[..., socket.socket] | None = None,
):
    class _SMTPViaProxy(smtplib.SMTP):
        def _get_socket(self, host, port, timeout):
            return open_http_connect_socket(
                proxy, host, port, timeout=timeout, connector=connector,
            )

    return _SMTPViaProxy(host, port, timeout=timeout)


def build_imap_client(
    host: str,
    port: int,
    *,
    mode: str,
    timeout: float,
    ssl_context: ssl.SSLContext,
    account: Mapping[str, object] | None = None,
    imap_factory: Callable | None = None,
    system_proxy_resolver: Callable[[], tuple[str, int] | None] | None = None,
    proxy_connector: Callable[..., socket.socket] | None = None,
):
    """Construct an IMAP client, tunneling through HTTP CONNECT when a proxy exists."""
    if imap_factory is not None:
        kwargs = {"timeout": timeout}
        if mode == "implicit_tls":
            # Match open_imap_connection: only pass ssl_context for the stock SSL path.
            # Injected factories decide their own signature.
            try:
                return imap_factory(host, port, **kwargs, ssl_context=ssl_context)
            except TypeError:
                return imap_factory(host, port, **kwargs)
        return imap_factory(host, port, **kwargs)

    proxy = resolve_mail_http_proxy(account, system_proxy_resolver=system_proxy_resolver)
    if proxy is None:
        if mode == "implicit_tls":
            return imaplib.IMAP4_SSL(host, port, ssl_context=ssl_context, timeout=timeout)
        return imaplib.IMAP4(host, port, timeout=timeout)

    if mode == "implicit_tls":
        return _imap_ssl_factory(
            host, port, timeout=timeout, ssl_context=ssl_context, proxy=proxy,
            connector=proxy_connector,
        )
    return _imap_factory(
        host, port, timeout=timeout, proxy=proxy, connector=proxy_connector,
    )


def build_smtp_client(
    host: str,
    port: int,
    *,
    mode: str,
    timeout: float,
    ssl_context: ssl.SSLContext,
    account: Mapping[str, object] | None = None,
    smtp_factory: Callable | None = None,
    smtp_ssl_factory: Callable | None = None,
    system_proxy_resolver: Callable[[], tuple[str, int] | None] | None = None,
    proxy_connector: Callable[..., socket.socket] | None = None,
):
    """Construct an SMTP client, tunneling through HTTP CONNECT when a proxy exists."""
    if mode == "implicit_tls":
        if smtp_ssl_factory is not None:
            try:
                return smtp_ssl_factory(host, port, timeout=timeout, context=ssl_context)
            except TypeError:
                return smtp_ssl_factory(host, port, timeout=timeout)
        proxy = resolve_mail_http_proxy(account, system_proxy_resolver=system_proxy_resolver)
        if proxy is None:
            return smtplib.SMTP_SSL(host, port, context=ssl_context, timeout=timeout)
        return _smtp_ssl_factory(
            host, port, timeout=timeout, context=ssl_context, proxy=proxy,
            connector=proxy_connector,
        )

    if smtp_factory is not None:
        return smtp_factory(host, port, timeout=timeout)
    proxy = resolve_mail_http_proxy(account, system_proxy_resolver=system_proxy_resolver)
    if proxy is None:
        return smtplib.SMTP(host, port, timeout=timeout)
    return _smtp_factory(
        host, port, timeout=timeout, proxy=proxy, connector=proxy_connector,
    )
