from __future__ import annotations

import socket
import sys
import unittest
from contextlib import nullcontext
from pathlib import Path
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "app"
if str(APP) not in sys.path:
    sys.path.insert(0, str(APP))

import server  # noqa: E402
from http_handlers import settings_handler  # noqa: E402
from services.mail_auth_service import MailAuthenticationError  # noqa: E402
from services import mail_proxy_transport
from services.mail_connection_service import (  # noqa: E402
    mail_tls_mode,
    normalize_gmail_app_password,
    open_imap_connection,
    test_imap_connection as check_imap_connection,
    test_smtp_connection as check_smtp_connection,
    validate_mail_account,
)


class _Imap:
    password = None
    starttls_called = False
    commands = None

    def __init__(self, *_args, **_kwargs):
        type(self).commands = []

    def starttls(self, **_kwargs):
        type(self).starttls_called = True
        type(self).commands.append("starttls")

    def login(self, _username, password):
        type(self).password = password
        type(self).commands.append("login")

    def _simple_command(self, name, payload=None):
        type(self).commands.append(("command", name, payload))
        raise AssertionError(f"unexpected IMAP command: {name}")

    def select(self, _folder, readonly=True):
        type(self).commands.append(("select", _folder, readonly))
        return "OK", [b"0"]

    def logout(self):
        type(self).commands.append("logout")


class _Smtp:
    password = None
    starttls_called = False
    supports_starttls = True

    def __init__(self, *_args, **_kwargs):
        pass

    def ehlo(self):
        pass

    def has_extn(self, name):
        return name == "starttls" and type(self).supports_starttls

    def starttls(self, **_kwargs):
        type(self).starttls_called = True

    def login(self, _username, password):
        type(self).password = password

    def quit(self):
        pass


class _AuthFailSmtp(_Smtp):
    def login(self, _username, _password):
        raise RuntimeError("provider rejected synthetic credential")


class MailConnectivityReliabilityTests(unittest.TestCase):
    def setUp(self):
        _Imap.password = None
        _Imap.starttls_called = False
        _Imap.commands = []
        _Smtp.password = None
        _Smtp.starttls_called = False
        _Smtp.supports_starttls = True
        self.netease = {
            "provider": "netease",
            "name": "Gavin",
            "email": "owner@163.com",
            "username": "owner@163.com",
            "password": "synthetic-secret",
            "imap_host": "imap.163.com",
            "imap_port": "993",
            "smtp_host": "smtp.163.com",
            "smtp_port": "465",
        }
        self.gmail = {
            "provider": "gmail",
            "email": "owner@gmail.com",
            "username": "owner@gmail.com",
            "password": "abcd efgh ijkl mnop",
            "imap_host": "imap.gmail.com",
            "imap_port": "993",
            "smtp_host": "smtp.gmail.com",
            "smtp_port": "587",
        }

    def test_provider_presets_cover_supported_products_and_aliases(self):
        expected = {
            "gmail": ("imap.gmail.com", "993", "smtp.gmail.com", "587"),
            "qq": ("imap.qq.com", "993", "smtp.qq.com", "465"),
            "netease": ("imap.163.com", "993", "smtp.163.com", "465"),
            "netease126": ("imap.126.com", "993", "smtp.126.com", "465"),
            "aliyun": ("imap.qiye.aliyun.com", "993", "smtp.qiye.aliyun.com", "465"),
        }
        for provider, values in expected.items():
            preset = server.get_mail_provider_preset(provider)
            self.assertEqual(values, tuple(preset[key] for key in ("imap_host", "imap_port", "smtp_host", "smtp_port")))
        self.assertEqual(server.get_mail_provider_preset("163"), server.get_mail_provider_preset("netease"))
        self.assertEqual(server.get_mail_provider_preset("126"), server.get_mail_provider_preset("netease126"))

    def test_gmail_spaced_app_password_is_normalized_only_when_unambiguous(self):
        self.assertEqual("abcdefghijklmnop", normalize_gmail_app_password(self.gmail, "abcd efgh ijkl mnop"))
        self.assertEqual("short value", normalize_gmail_app_password(self.gmail, "short value"))
        non_gmail = {**self.gmail, "provider": "custom", "imap_host": "imap.example.test"}
        self.assertEqual("abcd efgh ijkl mnop", normalize_gmail_app_password(non_gmail, "abcd efgh ijkl mnop"))
        result = check_imap_connection(self.gmail, imap_factory=_Imap)
        self.assertEqual("pass", result["status"])
        self.assertEqual("abcdefghijklmnop", _Imap.password)

    def test_gmail_requires_full_email_username(self):
        result = check_imap_connection({**self.gmail, "username": "owner"}, imap_factory=_Imap)
        self.assertEqual("fail", result["status"])
        self.assertEqual("GMAIL_USERNAME_MUST_BE_FULL_EMAIL", result["code"])

    def test_tls_modes_are_deterministic(self):
        self.assertEqual("implicit_tls", mail_tls_mode("imap", 993))
        self.assertEqual("implicit_tls", mail_tls_mode("smtp", 465))
        self.assertEqual("starttls", mail_tls_mode("smtp", 587))
        self.assertEqual("starttls", mail_tls_mode("imap", 143))

        imap = check_imap_connection({**self.gmail, "provider": "custom", "imap_port": "143"}, imap_factory=_Imap)
        self.assertEqual("pass", imap["status"])
        self.assertTrue(_Imap.starttls_called)
        smtp = check_smtp_connection(self.gmail, smtp_factory=_Smtp)
        self.assertEqual("pass", smtp["status"])
        self.assertTrue(_Smtp.starttls_called)

    def test_imap_success_smtp_auth_failure_remains_usable(self):
        result = validate_mail_account(
            self.gmail, imap_factory=_Imap, smtp_factory=_AuthFailSmtp
        )
        self.assertTrue(result["usable"])
        self.assertEqual("pass", result["imap"]["status"])
        self.assertEqual("fail", result["smtp"]["status"])
        self.assertEqual("auth", result["smtp"]["stage"])
        self.assertIn("不影响邮件同步", result["warning"])

    def test_smtp_starttls_is_required_on_587(self):
        _Smtp.supports_starttls = False
        result = check_smtp_connection(self.gmail, smtp_factory=_Smtp)
        self.assertEqual("fail", result["status"])
        self.assertEqual("MAIL_SMTP_TLS_FAILED", result["code"])

    def test_stage_specific_timeout_dns_auth_and_aliyun_typo(self):
        def timeout_factory(*_args, **_kwargs):
            raise TimeoutError("synthetic timeout")

        timeout = check_imap_connection(self.gmail, imap_factory=timeout_factory)
        self.assertEqual("MAIL_IMAP_CONNECT_TIMEOUT", timeout["code"])
        self.assertEqual("connect", timeout["stage"])

        def dns_factory(*_args, **_kwargs):
            raise socket.gaierror("synthetic dns")

        dns = check_imap_connection(self.gmail, imap_factory=dns_factory)
        self.assertEqual("MAIL_DNS_FAILED", dns["code"])
        typo = check_imap_connection(
            {**self.gmail, "provider": "aliyun", "imap_host": "Map.qiye.aliyun.com"},
            imap_factory=_Imap,
        )
        self.assertEqual("MAIL_IMAP_HOST_TYPO", typo["code"])
        self.assertIn("imap.qiye.aliyun.com", typo["message"])

        class _AuthTimeoutImap(_Imap):
            def login(self, _username, _password):
                raise TimeoutError("synthetic auth timeout")

        auth_timeout = check_imap_connection(self.gmail, imap_factory=_AuthTimeoutImap)
        self.assertEqual("MAIL_IMAP_AUTH_TIMEOUT", auth_timeout["code"])
        self.assertEqual("auth", auth_timeout["stage"])

    def test_actual_sync_and_validation_share_imap_connection_core(self):
        from services import mail_inbox_facts

        class _Connection:
            def execute(self, *_args, **_kwargs):
                return self

            def fetchone(self):
                return {
                    "first_sync_completed_at": None,
                    "uidvalidity": None,
                    "high_water_uid": 0,
                    "history_coverage": "none",
                }

        class _Factory:
            def write_transaction(self):
                return nullcontext(_Connection())

            def read_connection(self):
                return nullcontext(_Connection())

        with patch.object(mail_inbox_facts, "open_imap_connection") as shared:
            shared.side_effect = MailAuthenticationError(
                "MAIL_IMAP_CONNECT_FAILED", "safe", protocol="imap", stage="connect"
            )
            with self.assertRaises(MailAuthenticationError):
                mail_inbox_facts.sync_inbox(self.gmail, _Factory())
        shared.assert_called_once()

    def test_http_result_keeps_smtp_failure_informational_and_logs_safely(self):
        result = {
            "usable": True,
            "imap": {"status": "pass", "host": "imap.gmail.com", "port": 993, "stage": "folder"},
            "smtp": {"status": "fail", "host": "smtp.gmail.com", "port": 587, "stage": "auth"},
            "warning": "safe warning",
            "elapsed_ms": 12,
        }

        class _Handler:
            def _ok(self, **payload):
                self.payload = {"ok": True, **payload}

        events = []
        handler = _Handler()
        context = {
            "state": {"get": lambda: {"mail": {"accounts": []}}},
            "services": {
                "merge_masked_mail_passwords": lambda payload, _existing: payload,
                "normalize_mail_account": lambda account: account,
                "validate_mail_account": lambda _account: result,
            },
            "modules": {},
            "logging": {"event": lambda category, message: events.append((category, message))},
            "request": {"trace_id": "trace_mail_test"},
        }
        request = {
            "method": "POST",
            "path": "/api/mail/test",
            "query": {},
            "get_payload": lambda: {"account": self.gmail},
        }
        self.assertTrue(settings_handler.handle(handler, request, context))
        self.assertTrue(handler.payload["usable"])
        self.assertEqual("fail", handler.payload["smtp"]["status"])
        logged = str(events)
        self.assertIn("smtp_stage=auth", logged)
        self.assertIn("trace_id=trace_mail_test", logged)
        self.assertNotIn("abcd efgh", logged)

    def test_netease_like_accounts_are_detected_for_imap_id(self):
        from services.mail_connection_service import is_netease_mail_account

        cases = [
            ({"provider": "netease", "imap_host": "imap.163.com"}, True),
            ({"provider": "163", "imap_host": "imap.example.test"}, True),
            ({"provider": "netease126", "imap_host": "imap.126.com"}, True),
            ({"provider": "custom", "imap_host": "imap.126.com"}, True),
            ({"provider": "custom", "imap_host": "IMAP.yeah.net"}, True),
            ({"provider": "custom", "imap_host": "imap.188.com"}, True),
            ({"provider": "custom", "imap_host": "imap.vip.163.com"}, True),
            ({"provider": "gmail", "imap_host": "imap.gmail.com"}, False),
            ({"provider": "qq", "imap_host": "imap.qq.com"}, False),
            ({"provider": "custom", "imap_host": "imap.example.test"}, False),
            ({"provider": "aliyun", "imap_host": "imap.qiye.aliyun.com"}, False),
        ]
        for account, expected in cases:
            self.assertEqual(expected, is_netease_mail_account(account), account)

    def test_netease_imap_id_is_sent_after_login_and_before_select(self):
        from services.mail_connection_service import imap_client_id_payload
        from version import APP_VERSION

        class _IdentifyingImap(_Imap):
            def _simple_command(self, name, payload=None):
                type(self).commands.append(("command", name, payload))
                if name == "ID":
                    return "OK", [None]
                raise AssertionError(f"unexpected IMAP command: {name}")

        result = check_imap_connection(self.netease, imap_factory=_IdentifyingImap)
        self.assertEqual("pass", result["status"])
        self.assertEqual("folder", result["stage"])
        self.assertEqual("login", _IdentifyingImap.commands[0])
        self.assertEqual(("command", "ID", imap_client_id_payload()), _IdentifyingImap.commands[1])
        self.assertEqual(("select", "INBOX", True), _IdentifyingImap.commands[2])
        self.assertIn("KOLConnect", imap_client_id_payload())
        self.assertIn(APP_VERSION, imap_client_id_payload())

    def test_gmail_and_other_providers_do_not_send_imap_id(self):
        gmail = check_imap_connection(self.gmail, imap_factory=_Imap)
        self.assertEqual("pass", gmail["status"])
        self.assertEqual("login", _Imap.commands[0])
        self.assertEqual(("select", "INBOX", True), _Imap.commands[1])
        self.assertFalse(
            any(isinstance(item, tuple) and item[0] == "command" for item in _Imap.commands)
        )

        class _QqImap(_Imap):
            pass

        qq = {
            "provider": "qq",
            "username": "owner@qq.com",
            "password": "synthetic-secret",
            "imap_host": "imap.qq.com",
            "imap_port": "993",
        }
        result = check_imap_connection(qq, imap_factory=_QqImap)
        self.assertEqual("pass", result["status"])
        self.assertFalse(
            any(isinstance(item, tuple) and item[0] == "command" for item in _QqImap.commands)
        )

    def test_folder_access_failure_stays_clear_after_netease_imap_id(self):
        from services.mail_connection_service import imap_client_id_payload

        class _FolderFailImap(_Imap):
            def _simple_command(self, name, payload=None):
                type(self).commands.append(("command", name, payload))
                if name == "ID":
                    return "OK", [None]
                raise AssertionError(f"unexpected IMAP command: {name}")

            def select(self, folder, readonly=True):
                type(self).commands.append(("select", folder, readonly))
                return "NO", [b"synthetic folder denial"]

        result = check_imap_connection(self.netease, imap_factory=_FolderFailImap)
        self.assertEqual("fail", result["status"])
        self.assertEqual("MAIL_IMAP_FOLDER_ACCESS_FAILED", result["code"])
        self.assertEqual("folder", result["stage"])
        self.assertIn("无法访问 INBOX", result["message"])
        self.assertEqual("login", _FolderFailImap.commands[0])
        self.assertEqual(("command", "ID", imap_client_id_payload()), _FolderFailImap.commands[1])
        self.assertEqual(("select", "INBOX", True), _FolderFailImap.commands[2])

    def test_gmail_folder_access_failure_does_not_require_imap_id(self):
        class _GmailFolderFail(_Imap):
            def select(self, folder, readonly=True):
                type(self).commands.append(("select", folder, readonly))
                return "NO", [b"synthetic folder denial"]

        result = check_imap_connection(self.gmail, imap_factory=_GmailFolderFail)
        self.assertEqual("fail", result["status"])
        self.assertEqual("MAIL_IMAP_FOLDER_ACCESS_FAILED", result["code"])
        self.assertEqual("folder", result["stage"])
        self.assertIn("无法访问 INBOX", result["message"])
        self.assertFalse(
            any(isinstance(item, tuple) and item[0] == "command" for item in _GmailFolderFail.commands)
        )

    def test_netease_still_selects_when_imap_id_command_is_rejected(self):
        import imaplib

        class _IdRejectedImap(_Imap):
            def _simple_command(self, name, payload=None):
                type(self).commands.append(("command", name, payload))
                raise imaplib.IMAP4.error("synthetic id rejection")

        result = check_imap_connection(self.netease, imap_factory=_IdRejectedImap)
        self.assertEqual("pass", result["status"])
        self.assertEqual("login", _IdRejectedImap.commands[0])
        self.assertEqual("ID", _IdRejectedImap.commands[1][1])
        self.assertEqual(("select", "INBOX", True), _IdRejectedImap.commands[2])

    def test_legacy_sync_path_sends_netease_imap_id_but_not_for_gmail(self):
        import mail_sync
        from services.mail_connection_service import imap_client_id_payload

        class _SyncImap(_Imap):
            def _simple_command(self, name, payload=None):
                type(self).commands.append(("command", name, payload))
                if name == "ID":
                    return "OK", [None]
                raise AssertionError(f"unexpected IMAP command: {name}")

            def uid(self, command, *_args):
                type(self).commands.append(("uid", command))
                return "OK", [b""]

        with patch.object(mail_sync.imaplib, "IMAP4_SSL", _SyncImap), patch.object(
            mail_sync, "unprotect_mail_secret", return_value="synthetic-secret"
        ):
            mail_sync.sync_one_mail_account(self.netease, {}, {"messages": []})
        self.assertEqual("login", _SyncImap.commands[0])
        self.assertEqual(("command", "ID", imap_client_id_payload()), _SyncImap.commands[1])
        self.assertEqual(("select", "INBOX", True), _SyncImap.commands[2])

        class _GmailSyncImap(_Imap):
            def uid(self, command, *_args):
                type(self).commands.append(("uid", command))
                return "OK", [b""]

        with patch.object(mail_sync.imaplib, "IMAP4_SSL", _GmailSyncImap), patch.object(
            mail_sync, "unprotect_mail_secret", return_value="synthetic-secret"
        ):
            mail_sync.sync_one_mail_account(self.gmail, {}, {"messages": []})
        self.assertEqual("login", _GmailSyncImap.commands[0])
        self.assertEqual(("select", "INBOX", True), _GmailSyncImap.commands[1])
        self.assertFalse(
            any(isinstance(item, tuple) and item[0] == "command" for item in _GmailSyncImap.commands)
        )




class MailProxyTransportTests(unittest.TestCase):
    def test_resolve_prefers_account_proxy_over_system(self):
        account = {"proxy_address": "127.0.0.1:7897"}
        self.assertEqual(
            ("127.0.0.1", 7897),
            mail_proxy_transport.resolve_mail_http_proxy(
                account,
                system_proxy_resolver=lambda: ("10.0.0.1", 8080),
            ),
        )

    def test_resolve_falls_back_to_system_proxy(self):
        self.assertEqual(
            ("127.0.0.1", 7897),
            mail_proxy_transport.resolve_mail_http_proxy(
                {},
                system_proxy_resolver=lambda: ("127.0.0.1", 7897),
            ),
        )

    def test_resolve_returns_none_without_proxy(self):
        self.assertIsNone(
            mail_proxy_transport.resolve_mail_http_proxy(
                {},
                system_proxy_resolver=lambda: None,
            )
        )

    def test_http_connect_socket_sends_connect_and_requires_200(self):
        class _Sock:
            def __init__(self):
                self.sent = b""
                self._chunks = [b"HTTP/1.1 200 Connection Established\r\n\r\n"]
                self.closed = False

            def settimeout(self, _value):
                return None

            def sendall(self, data):
                self.sent += data

            def recv(self, _size):
                return self._chunks.pop(0) if self._chunks else b""

            def close(self):
                self.closed = True

        created = {}

        def connector(address, timeout):
            created["address"] = address
            created["timeout"] = timeout
            sock = _Sock()
            created["sock"] = sock
            return sock

        sock = mail_proxy_transport.open_http_connect_socket(
            ("127.0.0.1", 7897), "smtp.gmail.com", 587,
            timeout=5, connector=connector,
        )
        self.assertEqual(("127.0.0.1", 7897), created["address"])
        self.assertIn(b"CONNECT smtp.gmail.com:587 HTTP/1.1", created["sock"].sent)
        self.assertIs(sock, created["sock"])

    def test_smtp_builder_uses_proxy_tunnel_when_system_proxy_present(self):
        seen = {}

        class _Smtp:
            def __init__(self, host, port, timeout=None):
                seen["host"] = host
                seen["port"] = port
                seen["timeout"] = timeout
                self.has_extn = lambda name: False

            def ehlo(self):
                return (250, b"ok")

        def fake_builder(host, port, *, timeout, proxy, connector=None):
            seen["proxy"] = proxy
            return _Smtp(host, port, timeout=timeout)

        with patch.object(mail_proxy_transport, "_smtp_factory", side_effect=fake_builder):
            client = mail_proxy_transport.build_smtp_client(
                "smtp.gmail.com",
                587,
                mode="starttls",
                timeout=10,
                ssl_context=object(),
                account={},
                system_proxy_resolver=lambda: ("127.0.0.1", 7897),
            )
        self.assertEqual(("127.0.0.1", 7897), seen["proxy"])
        self.assertEqual("smtp.gmail.com", seen["host"])
        self.assertIsInstance(client, _Smtp)

    def test_smtp_builder_stays_direct_without_proxy(self):
        class _Smtp:
            def __init__(self, host, port, timeout=None):
                self.host = host
                self.port = port

        with patch.object(mail_proxy_transport.smtplib, "SMTP", _Smtp):
            client = mail_proxy_transport.build_smtp_client(
                "smtp.gmail.com",
                587,
                mode="starttls",
                timeout=10,
                ssl_context=object(),
                account={},
                system_proxy_resolver=lambda: None,
            )
        self.assertEqual("smtp.gmail.com", client.host)
        self.assertEqual(587, client.port)


if __name__ == "__main__":
    unittest.main()
