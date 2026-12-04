"""Batch 20: official AI providers, network/proxy transport, and system-browser easter egg."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from unittest import mock

import requests

ROOT = Path(__file__).resolve().parents[1]
APP_DIR = ROOT / "app"
if str(APP_DIR) not in sys.path:
    sys.path.insert(0, str(APP_DIR))

from desktop_file_bridge import AUTHOR_HOMEPAGE_URL, open_system_browser  # noqa: E402
from services.ai_provider_configuration import (  # noqa: E402
    AIProviderConfigurationError,
    AIProviderConfigurationService,
    PROVIDER_PRESETS,
)
from services.ai_secret_storage import AISecretStorage  # noqa: E402
from services.openai_compatible_ai_provider import validate_provider_base_url  # noqa: E402
from services.safe_ai_http_transport import (  # noqa: E402
    SafePinnedHTTPSession,
    build_ai_ssl_context,
    parse_proxy_address,
    resolve_system_https_proxy,
)


class _FakeSecretStorage(AISecretStorage):
    def __init__(self, path: Path, profile_id: str = "openai") -> None:
        super().__init__(
            path,
            platform="win32",
            profile_id=profile_id,
            protect_bytes=lambda value: value[::-1].hex(),
            unprotect_bytes=lambda value: bytes.fromhex(value)[::-1],
        )


class OfficialProviderCatalogTests(unittest.TestCase):
    def test_official_endpoints_and_models_are_locked_and_current(self) -> None:
        expected = {
            "claude": ("https://api.anthropic.com/v1", "claude-opus-5-5"),
            "grok": ("https://api.x.ai/v1", "grok-4.7"),
            "openai": ("https://api.openai.com/v1", "gpt-6.2-astra"),
            "gemini": ("https://generativelanguage.googleapis.com/v1beta/openai", "gemini-4-hydrogen"),
            "deepseek": ("https://api.deepseek.com", "deepseek-flash"),
        }
        for provider_id, (base_url, model) in expected.items():
            preset = PROVIDER_PRESETS[provider_id]
            self.assertEqual(base_url, preset["base_url"])
            self.assertEqual(model, preset["default_model"])
            self.assertFalse(preset["custom_endpoint"])
            self.assertEqual(base_url, validate_provider_base_url(base_url))
        self.assertNotEqual("grok-4", PROVIDER_PRESETS["grok"]["default_model"])
        self.assertTrue(PROVIDER_PRESETS["custom"]["custom_endpoint"])


class NetworkConfigurationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.root = Path(self.id().replace(".", "_"))
        # Use a real temp dir via TemporaryDirectory in each test through addCleanup
        import tempfile
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.dir = Path(self.temp.name)

    def _storage(self, provider: str) -> AISecretStorage:
        return _FakeSecretStorage(self.dir / f"{provider}.secret.json", provider)

    def _service(self) -> AIProviderConfigurationService:
        return AIProviderConfigurationService(
            self.dir / "ai_provider.json",
            self._storage("openai"),
            secret_storage_factory=self._storage,
        )

    def test_network_defaults_to_auto_and_persists_custom_proxy(self) -> None:
        service = self._service()
        config = service.client_configuration()
        self.assertEqual("auto", config["network_mode"])
        self.assertEqual("", config["proxy_address"])
        updated = service.update({
            "provider": "openai",
            "model": "gpt-6.2-astra",
            "network_mode": "custom",
            "proxy_address": "127.0.0.1:7897",
            "api_key": "sk-test",
            "enabled": True,
        })
        self.assertEqual("custom", updated["network_mode"])
        self.assertEqual("127.0.0.1:7897", updated["proxy_address"])
        self.assertEqual("custom", service.client_configuration()["network_mode"])

    def test_custom_network_mode_requires_proxy_address(self) -> None:
        service = self._service()
        with self.assertRaises(AIProviderConfigurationError):
            service.update({"network_mode": "custom", "proxy_address": ""})

    def test_saved_key_is_reported_as_configured(self) -> None:
        service = self._service()
        service.update({"provider": "grok", "model": "grok-4.7", "api_key": "xai-key", "enabled": True})
        config = service.client_configuration()
        self.assertEqual("grok", config["provider"])
        self.assertTrue(config["key_configured"])
        self.assertTrue(config["profiles"]["grok"]["key_configured"])


class ProxyTransportTests(unittest.TestCase):
    def test_parse_proxy_address_accepts_host_port_and_url(self) -> None:
        self.assertEqual(("127.0.0.1", 7897), parse_proxy_address("127.0.0.1:7897"))
        self.assertEqual(("127.0.0.1", 7897), parse_proxy_address("http://127.0.0.1:7897"))
        self.assertIsNone(parse_proxy_address(""))
        with self.assertRaises(ValueError):
            parse_proxy_address("not a proxy")
        with self.assertRaises(ValueError):
            parse_proxy_address("http://user:pass@127.0.0.1:7897")

    def test_system_proxy_prefers_https_then_http(self) -> None:
        self.assertEqual(
            ("127.0.0.1", 7897),
            resolve_system_https_proxy(proxies={"https": "http://127.0.0.1:7897", "http": "http://127.0.0.1:1080"}),
        )
        self.assertEqual(("10.0.0.1", 8080), resolve_system_https_proxy(proxies={"http": "10.0.0.1:8080"}))
        self.assertIsNone(resolve_system_https_proxy(proxies={}))

    def test_auto_mode_falls_back_to_system_proxy_after_direct_failure(self) -> None:
        class _FailingConnection:
            def __init__(self, *args) -> None:
                raise requests.ConnectionError("direct failed")

        connected: list[tuple[str, int]] = []
        handshake = { "sent": b"", "closed": False }

        class _ProxySocket:
            def settimeout(self, _timeout) -> None:
                return None

            def sendall(self, data: bytes) -> None:
                handshake["sent"] += data

            def recv(self, _size: int) -> bytes:
                return b"HTTP/1.1 200 Connection established\r\n\r\n"

            def close(self) -> None:
                handshake["closed"] = True

        def connector(address, timeout):
            connected.append((address[0], address[1], timeout))
            return _ProxySocket()

        session = SafePinnedHTTPSession(
            network_mode="auto",
            resolver=lambda *_args, **_kwargs: [
                (0, 0, 0, "", ("93.184.216.34", 443)),
            ],
            connection_factory=_FailingConnection,
            system_proxy_resolver=lambda: ("127.0.0.1", 7897),
            proxy_connector=connector,
            ssl_context=mock.Mock(wrap_socket=mock.Mock(side_effect=requests.ConnectionError("tls after CONNECT"))),
        )
        with self.assertRaises(requests.ConnectionError):
            session.post(
                "https://api.x.ai/v1/chat/completions",
                headers={"Authorization": "Bearer secret", "Content-Type": "application/json"},
                json={"model": "grok-4.7"},
                timeout=5,
                allow_redirects=False,
            )
        self.assertEqual("127.0.0.1", connected[0][0])
        self.assertEqual(7897, connected[0][1])
        self.assertIn(b"CONNECT api.x.ai:443 HTTP/1.1", handshake["sent"])
        self.assertIn(b"Host: api.x.ai:443", handshake["sent"])

    def test_direct_mode_does_not_use_system_proxy(self) -> None:
        class _FailingConnection:
            def __init__(self, *args) -> None:
                raise requests.ConnectionError("direct failed")

        used = {"proxy": False}

        session = SafePinnedHTTPSession(
            network_mode="direct",
            resolver=lambda *_args, **_kwargs: [
                (0, 0, 0, "", ("93.184.216.34", 443)),
            ],
            connection_factory=_FailingConnection,
            system_proxy_resolver=lambda: used.__setitem__("proxy", True) or ("127.0.0.1", 7897),
        )
        with self.assertRaises(requests.ConnectionError):
            session.post(
                "https://api.openai.com/v1/chat/completions",
                headers={"Authorization": "Bearer secret", "Content-Type": "application/json"},
                json={"model": "gpt-6.2-astra"},
                timeout=5,
                allow_redirects=False,
            )
        self.assertFalse(used["proxy"])

    def test_default_session_loads_ca_certificates(self) -> None:
        context = build_ai_ssl_context()
        self.assertGreater(context.cert_store_stats()["x509_ca"], 0)
        session = SafePinnedHTTPSession()
        self.assertGreater(session._ssl_context.cert_store_stats()["x509_ca"], 0)




class PackagedSslCertificateEnvTests(unittest.TestCase):
    def test_sets_ssl_cert_file_when_default_ca_is_missing(self) -> None:
        import os
        from runtime_paths import configure_ssl_certificate_env, resolve_runtime_ca_bundle
        bundle = resolve_runtime_ca_bundle()
        self.assertIsNotNone(bundle)
        with mock.patch.dict(os.environ, {}, clear=False):
            for key in ("SSL_CERT_FILE", "REQUESTS_CA_BUNDLE", "CURL_CA_BUNDLE"):
                os.environ.pop(key, None)
            with mock.patch("ssl.get_default_verify_paths") as paths:
                paths.return_value = mock.Mock(cafile="/missing/cert.pem", openssl_cafile="/missing/cert.pem")
                configured = configure_ssl_certificate_env()
            self.assertEqual(str(bundle), configured)
            self.assertEqual(str(bundle), os.environ.get("SSL_CERT_FILE"))


class SystemBrowserTests(unittest.TestCase):
    def test_only_allowlisted_github_url_opens(self) -> None:
        opened: list[str] = []
        result = open_system_browser(AUTHOR_HOMEPAGE_URL, launcher=opened.append)
        self.assertEqual({"ok": True, "url": AUTHOR_HOMEPAGE_URL}, result)
        self.assertEqual([AUTHOR_HOMEPAGE_URL], opened)
        blocked = open_system_browser("https://example.com", launcher=opened.append)
        self.assertFalse(blocked["ok"])
        self.assertEqual([AUTHOR_HOMEPAGE_URL], opened)


if __name__ == "__main__":
    unittest.main()
