from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
import sys
import unittest
from unittest import mock


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "app"))

from desktop_shell import (  # noqa: E402
    DesktopShellError,
    bind_window,
    consume_mail_handoff,
    request_mail_workspace,
    unbind_window,
)
from http_handlers import extension_workspace_handler, mail_draft_ai_handler  # noqa: E402
from services.mail_inbox_library import enrich_messages_from_creator_library  # noqa: E402
from services.mail_send_security import COOKIE_NAME, CSRF_HEADER, MailSendSessionStore  # noqa: E402
from services.mail_template_select import cycle_mail_templates, select_mail_template  # noqa: E402


NOW = datetime(2026, 10, 28, 12, 0, tzinfo=timezone.utc)
TEMPLATES = [
    {"template_id": "en-all", "name": "English all", "language": "en", "audience_type": "all"},
    {"template_id": "en-kol", "name": "English KOL", "language": "en", "audience_type": "kol"},
    {"template_id": "pt-all", "name": "Portuguese all", "language": "pt-BR", "audience_type": "all"},
    {"template_id": "pt-br-named", "name": "Brasil outreach", "language": "pt-BR", "audience_type": "kol"},
]


class Handler:
    def __init__(self, headers):
        self.headers = headers
        self.server = type("Server", (), {"server_port": 8765})()
        self.payload = None
        self.status = None

    def _json(self, payload, status=200):
        self.payload, self.status = payload, status

    def _api_error(self, code, message, status=400, **_kwargs):
        self.payload, self.status = {"ok": False, "error": {"code": code, "message": message}}, status


class FakeFactory:
    """In-memory library rows only; do not import sqlite3 here (it would skip the vendored preload)."""

    def __init__(self, accounts, creators):
        names = {creator_id: name for creator_id, name, _email, _platform in creators}
        self.account_rows = [
            {"email": email, "creator_name": names.get(creator_id, ""), "platform": platform, "creator_id": creator_id}
            for creator_id, email, platform in accounts
        ]
        self.creator_rows = [
            {"email": email, "name": name, "platform": platform, "creator_id": creator_id}
            for creator_id, name, email, platform in creators
        ]

    def read_connection(self):
        return self

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        return False

    def execute(self, sql):
        if "FROM creator_accounts" in sql:
            return self.account_rows
        if "FROM creators" in sql:
            return self.creator_rows
        raise AssertionError(f"unexpected sql: {sql}")


class Batch19TemplateSelectTests(unittest.TestCase):
    def test_language_and_tier_then_country(self):
        chosen = select_mail_template(
            TEMPLATES, language="en", audience_type="kol", country=""
        )
        self.assertEqual("en-kol", chosen["template_id"])
        chosen = select_mail_template(
            TEMPLATES, language="pt", audience_type="kol", country="Brazil"
        )
        self.assertEqual("pt-br-named", chosen["template_id"])

    def test_missing_tier_keeps_language_match(self):
        chosen = select_mail_template(TEMPLATES, language="en")
        self.assertEqual("en-all", chosen["template_id"])

    def test_cycle_stays_in_ranked_set(self):
        nxt = cycle_mail_templates(TEMPLATES, "en-kol", language="en", audience_type="kol")
        self.assertEqual("en-all", nxt["template_id"])


class Batch19TemplateReadSecurityTests(unittest.TestCase):
    def test_get_templates_does_not_require_send_session(self):
        templates = mock.Mock()
        templates.list_templates.return_value = [{"template_id": "t1"}]
        templates.get_template.return_value = {"template_id": "t1"}
        sessions = MailSendSessionStore(now=lambda: NOW)
        context = {
            "services": {
                "mail_send_sessions": sessions,
                "mail_templates": templates,
                "mail_ai_drafts": mock.Mock(),
            }
        }
        handler = Handler({"Origin": "http://127.0.0.1:8765", "Sec-Fetch-Site": "same-origin"})
        handled = mail_draft_ai_handler.handle(handler, {
            "method": "GET", "path": "/api/mail/templates", "query": {},
            "trace_id": "trace-templates", "get_payload": lambda: {},
        }, context)
        self.assertTrue(handled)
        self.assertEqual(200, handler.status)
        self.assertEqual([{"template_id": "t1"}], handler.payload["templates"])
        templates.list_templates.assert_called_once()

    def test_mutating_templates_still_requires_send_session(self):
        templates = mock.Mock()
        sessions = MailSendSessionStore(now=lambda: NOW)
        context = {
            "services": {
                "mail_send_sessions": sessions,
                "mail_templates": templates,
                "mail_ai_drafts": mock.Mock(),
            }
        }
        handler = Handler({"Origin": "http://127.0.0.1:8765", "Sec-Fetch-Site": "same-origin"})
        handled = mail_draft_ai_handler.handle(handler, {
            "method": "POST", "path": "/api/mail/templates", "query": {},
            "trace_id": "trace-mutate", "get_payload": lambda: {},
        }, context)
        self.assertTrue(handled)
        self.assertGreaterEqual(handler.status, 400)
        self.assertIn("邮件发送安全凭据", handler.payload["error"]["message"])
        templates.create_template.assert_not_called()

        issued = sessions.issue({"Referer": "http://127.0.0.1:8765/", "Sec-Fetch-Site": "same-origin"}, 8765)
        bad = Handler({
            "Origin": "http://127.0.0.1:8765", "Sec-Fetch-Site": "same-origin",
            "Cookie": f"{COOKIE_NAME}={issued['session_id']}", CSRF_HEADER: "not-a-real-token",
        })
        mail_draft_ai_handler.handle(bad, {
            "method": "GET", "path": "/api/mail/templates", "query": {},
            "trace_id": "trace-get-bad", "get_payload": lambda: {},
        }, context)
        self.assertEqual(200, bad.status)
        mail_draft_ai_handler.handle(bad, {
            "method": "POST", "path": "/api/mail/templates", "query": {},
            "trace_id": "trace-post-bad", "get_payload": lambda: {},
        }, context)
        self.assertGreaterEqual(bad.status, 400)
        self.assertIn("邮件发送安全凭据无效", bad.payload["error"]["message"])
        templates.create_template.assert_not_called()


class Batch19DesktopShellTests(unittest.TestCase):
    def tearDown(self):
        unbind_window()

    def test_request_without_window_tells_user_to_open_desktop(self):
        unbind_window()
        with self.assertRaises(DesktopShellError) as raised:
            request_mail_workspace({"draftId": "draft-1", "creatorName": "Ada"})
        self.assertEqual("DESKTOP_APP_NOT_RUNNING", raised.exception.code)
        self.assertEqual("请先打开 KOLConnect 桌面软件。", str(raised.exception))
        self.assertEqual(409, raised.exception.status)

    def test_request_queues_handoff_and_focuses_window(self):
        calls = []

        class Window:
            def evaluate_js(self, script):
                calls.append(script)

            def bring(self):
                calls.append("bring")

        window = Window()
        bind_window(window)
        result = request_mail_workspace({
            "draftId": "draft-1",
            "creatorName": "Ada",
            "recipientEmail": "ada@example.com",
        })
        self.assertTrue(result["ok"])
        self.assertTrue(any("draft-1" in str(item) for item in calls))
        self.assertTrue(any("KOLConnectMailWorkspace" in str(item) for item in calls))
        handed = consume_mail_handoff()
        self.assertEqual("draft-1", handed["draftId"])
        self.assertEqual("Ada", handed["creatorName"])
        self.assertIsNone(consume_mail_handoff())

    def test_open_mail_handler_maps_desktop_error(self):
        unbind_window()
        handler = Handler({"Origin": "chrome-extension://abc"})
        handled = extension_workspace_handler.handle(handler, {
            "method": "POST",
            "path": "/api/extension/workspace/open-mail",
            "query": {},
            "trace_id": "trace-open",
            "get_payload": lambda: {"context": {"draftId": "draft-1", "creatorName": "Ada"}},
        }, {"services": {"extension_workspace": mock.Mock()}})
        self.assertTrue(handled)
        self.assertEqual(409, handler.status)
        self.assertEqual("DESKTOP_APP_NOT_RUNNING", handler.payload["error"]["code"])
        self.assertEqual("请先打开 KOLConnect 桌面软件。", handler.payload["error"]["message"])


class Batch19InboxLibraryTests(unittest.TestCase):
    def test_fills_name_and_platform_without_changing_match_status(self):
        factory = FakeFactory(
            accounts=[("creator-1", "gavinedwardbrooks@gmail.com", "Instagram")],
            creators=[("creator-1", "Gavin Edward Brooks", "gavinedwardbrooks@gmail.com", "Instagram")],
        )
        messages = enrich_messages_from_creator_library(factory, [{
            "id": "msg-1",
            "from_email": "gavinedwardbrooks@gmail.com",
            "from_name": "Gavin Edward Brooks",
            "subject": "Re: KOLConnect 合作邀请",
            "matched_creator_name": "",
            "matched_platform": "",
            "match_status": "unmatched",
            "matched_creator_id": "",
        }])
        self.assertEqual(1, len(messages))
        self.assertEqual("Gavin Edward Brooks", messages[0]["matched_creator_name"])
        self.assertEqual("Instagram", messages[0]["matched_platform"])
        self.assertEqual("unmatched", messages[0]["match_status"])
        self.assertEqual("", messages[0]["matched_creator_id"])
        self.assertEqual("creator-1", messages[0]["library_creator_id"])

    def test_does_not_overwrite_existing_official_name(self):
        factory = FakeFactory(
            accounts=[("creator-1", "a@example.com", "TikTok")],
            creators=[("creator-1", "Library Name", "a@example.com", "TikTok")],
        )
        messages = enrich_messages_from_creator_library(factory, [{
            "from_email": "a@example.com",
            "matched_creator_name": "Official Name",
            "matched_platform": "YouTube",
            "match_status": "matched",
            "matched_creator_id": "official-1",
        }])
        self.assertEqual("Official Name", messages[0]["matched_creator_name"])
        self.assertEqual("YouTube", messages[0]["matched_platform"])
        self.assertEqual("official-1", messages[0]["library_creator_id"])


if __name__ == "__main__":
    unittest.main()
