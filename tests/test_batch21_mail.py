"""Batch 21: English-only built-in templates, language mapping, and collaboration inbox."""

from __future__ import annotations

from email.message import EmailMessage
from pathlib import Path
import json
import sys
import tempfile
import unittest
from unittest import mock
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
APP_DIR = ROOT / "app"
for path in (ROOT, ROOT / "tests", APP_DIR):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

from domain.creator_language import CREATOR_LANGUAGE_CODES  # noqa: E402
from services.mail_collaboration import (  # noqa: E402
    AUTOMATED,
    LIBRARY,
    POSSIBLE,
    TRUNK,
    apply_collaboration_action,
    classify_message,
    creator_history,
    group_follow_up_by_creator,
    load_preferences,
    should_observe_message,
    visible_message,
)
from services.mail_template_select import (  # noqa: E402
    MAIL_LANGUAGES,
    canonical_mail_language,
    languages_match,
    select_mail_template,
)
from services.mail_template_service import BUILTIN_TEMPLATES, MailTemplateService  # noqa: E402
from storage.connection import SQLiteConnectionFactory  # noqa: E402
from storage.schema import CURRENT_SCHEMA_VERSION, apply_schema_migrations  # noqa: E402
from test_support.runtime_sandbox import test_artifact_path  # noqa: E402


class TemplateLanguageTests(unittest.TestCase):
    def setUp(self) -> None:
        root = test_artifact_path("batch21_templates", uuid4().hex)
        root.mkdir(parents=True)
        self.factory = SQLiteConnectionFactory(root / "mail.db")
        with self.factory.read_connection() as connection:
            apply_schema_migrations(connection)
        self.templates = MailTemplateService(lambda: self.factory)

    def test_builtin_listing_is_english_only_and_hidden_builtins_remain_renderable(self) -> None:
        listed = self.templates.list_templates()
        self.assertTrue(listed)
        self.assertTrue(all(item["language"] == "en" for item in listed if item["template_source"] == "builtin"))
        self.assertFalse(any(item["language"] in {"zh-CN", "pt-BR", "zh", "pt"} and item["template_source"] == "builtin" for item in listed))
        hidden = [item for item in BUILTIN_TEMPLATES if item["language"] != "en"]
        self.assertTrue(hidden)
        for item in hidden:
            rendered = self.templates.get_template(item["template_id"])
            self.assertEqual(item["language"], rendered["language"])
            self.assertEqual("builtin", rendered["template_source"])

    def test_user_saved_non_english_templates_are_kept_and_match_by_mapping(self) -> None:
        saved = self.templates.create_template({
            "draft_type": "initial_outreach",
            "language": "zh-CN",
            "name": "用户中文模板",
            "tone": "friendly",
            "subject_template": "你好",
            "body_template": "合作邀请",
            "required_variables": [],
        })
        # Do not rewrite the stored legacy tag on create if the service canonicalizes;
        # either zh-CN or zh must remain matchable and listable.
        self.assertTrue(languages_match(saved["language"], "zh"))
        listed = self.templates.list_templates()
        self.assertTrue(any(item["template_id"] == saved["template_id"] for item in listed))
        chinese = self.templates.list_templates(language="zh")
        self.assertTrue(any(item["template_id"] == saved["template_id"] for item in chinese))
        chinese_legacy = self.templates.list_templates(language="zh-CN")
        self.assertTrue(any(item["template_id"] == saved["template_id"] for item in chinese_legacy))

    def test_template_languages_align_with_library_and_auto_select_uses_mapping(self) -> None:
        self.assertEqual(MAIL_LANGUAGES, CREATOR_LANGUAGE_CODES)
        self.assertEqual("pt", canonical_mail_language("pt-BR"))
        self.assertEqual("zh", canonical_mail_language("zh-CN"))
        self.assertTrue(languages_match("pt", "pt-BR"))
        self.assertTrue(languages_match("zh", "zh-CN"))
        selected = select_mail_template(
            [
                {"template_id": "en", "language": "en", "name": "English", "audience_type": "all"},
                {"template_id": "pt-legacy", "language": "pt-BR", "name": "Portuguese", "audience_type": "all"},
            ],
            language="pt",
        )
        self.assertEqual("pt-legacy", selected["template_id"])
        self.assertEqual(12, CURRENT_SCHEMA_VERSION)


class CollaborationInboxTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.data_dir = Path(self.temp.name)
        self.path_patch = mock.patch("services.mail_collaboration.get_app_data_dir", return_value=self.data_dir)
        self.path_patch.start()
        self.addCleanup(self.path_patch.stop)

    def test_selection_keeps_trunk_library_and_narrow_possible_inbound(self) -> None:
        library = {"creator@brand.com": {"creator_id": "c1"}}
        outbound = {"kolconnect-1@example.com"}
        self.assertEqual(
            TRUNK,
            classify_message(
                direction="inbound",
                from_email="creator@brand.com",
                in_reply_to="<kolconnect-1@example.com>",
                library_emails={},
                outbound_rfc_ids=outbound,
            ),
        )
        self.assertEqual(
            LIBRARY,
            classify_message(
                direction="inbound",
                from_email="creator@brand.com",
                library_emails=library,
                outbound_rfc_ids=set(),
            ),
        )
        self.assertEqual(
            POSSIBLE,
            classify_message(
                direction="inbound",
                from_email="alex.real@gmail.com",
                from_name="Alex Real",
                library_emails={},
                outbound_rfc_ids=set(),
            ),
        )
        automated = EmailMessage()
        automated["From"] = "Newsletters <noreply@shop.com>"
        automated["List-Unsubscribe"] = "<mailto:unsub@shop.com>"
        self.assertEqual(
            AUTOMATED,
            classify_message(
                direction="inbound",
                from_email="noreply@shop.com",
                from_name="Newsletters",
                message=automated,
                library_emails={},
                outbound_rfc_ids=set(),
            ),
        )
        self.assertTrue(should_observe_message(None, direction="inbound", from_email="alex.real@gmail.com", from_name="Alex Real", library_emails={}, outbound_rfc_ids=set(), preferences=load_preferences()))
        self.assertFalse(should_observe_message(None, direction="inbound", from_email="noreply@shop.com", from_name="Newsletters", message=automated, library_emails={}, outbound_rfc_ids=set(), preferences=load_preferences()))

    def test_in_tool_delete_and_not_collaboration_never_touch_real_mailboxes(self) -> None:
        message = {
            "mail_message_id": "msg-1",
            "rfc_message_id": "rfc-1@example.com",
            "from_email": "alex.real@gmail.com",
            "correspondent_email": "alex.real@gmail.com",
            "direction": "inbound",
            "mailbox_id": "INBOX",
            "uidvalidity": "99",
            "imap_uid": "12",
            "mail_account_id": "account-1",
        }

        class Factory:
            def read_connection(self):
                raise AssertionError("action must use the provided record, not scan IMAP")

        with mock.patch("services.mail_collaboration.load_message_record", return_value=message):
            deleted = apply_collaboration_action(Factory(), {"action": "ignore", "message_id": "msg-1"})
        self.assertTrue(deleted["deleted_from_tool"])
        self.assertFalse(deleted["deleted_from_mailbox"])
        prefs = load_preferences()
        self.assertTrue(any(key.startswith("id:msg-1") or key.startswith("rfc:") for key in prefs["suppressed_message_keys"]))
        self.assertFalse(visible_message(prefs, message))
        self.assertFalse(should_observe_message(
            None,
            direction="inbound",
            from_email="alex.real@gmail.com",
            keys=["id:msg-1"],
            library_emails={},
            outbound_rfc_ids=set(),
            preferences=prefs,
        ))

        with mock.patch("services.mail_collaboration.load_message_record", return_value=message):
            marked = apply_collaboration_action(Factory(), {"action": "not_collaboration", "sender_email": "alex.real@gmail.com"})
        self.assertFalse(marked["deleted_from_mailbox"])
        prefs = load_preferences()
        self.assertIn("alex.real@gmail.com", prefs["non_collaboration_senders"])
        self.assertEqual(
            "ignored",
            classify_message(
                direction="inbound",
                from_email="alex.real@gmail.com",
                library_emails={},
                outbound_rfc_ids=set(),
                preferences=prefs,
            ),
        )

    def test_history_groups_by_creator_across_mailboxes_without_writing_official_matches(self) -> None:
        groups = group_follow_up_by_creator([
            {
                "creator_id": "c1",
                "creator_name": "Ada",
                "correspondent_email": "ada@one.com",
                "last_mail_at": "2026-12-01T01:00:00+00:00",
                "synced_inbound_count": 1,
                "synced_outbound_count": 1,
                "waiting_for": "creator",
                "actionability": "normal",
            },
            {
                "creator_id": "c1",
                "creator_name": "Ada",
                "correspondent_email": "ada@two.com",
                "last_mail_at": "2026-12-01T08:00:00+00:00",
                "synced_inbound_count": 2,
                "synced_outbound_count": 0,
                "waiting_for": "me",
                "actionability": "normal",
            },
        ])
        self.assertEqual(1, len(groups))
        self.assertEqual({"ada@one.com", "ada@two.com"}, set(groups[0]["correspondent_emails"]))
        self.assertEqual("me", groups[0]["waiting_for"])
        self.assertEqual(3, groups[0]["synced_inbound_count"])

        rows = [
            {
                "mail_message_id": "out-1",
                "direction": "outbound",
                "subject": "Hello",
                "message_at": "2026-12-01T01:00:00+00:00",
                "observed_at": "2026-12-01T01:00:00+00:00",
                "correspondent_email": "ada@one.com",
                "match_status": "",
                "matched_creator_id": "",
                "from_email": "me@brand.com",
                "to_email": "ada@one.com",
            },
            {
                "mail_message_id": "in-1",
                "direction": "inbound",
                "subject": "Re: Hello",
                "message_at": "2026-12-01T08:00:00+00:00",
                "observed_at": "2026-12-01T08:00:00+00:00",
                "correspondent_email": "ada@two.com",
                "match_status": "matched",
                "matched_creator_id": "c1",
                "from_email": "ada@two.com",
                "to_email": "me@brand.com",
            },
            {
                "mail_message_id": "other",
                "direction": "inbound",
                "subject": "Unrelated",
                "message_at": "2026-12-01T09:00:00+00:00",
                "observed_at": "2026-12-01T09:00:00+00:00",
                "correspondent_email": "other@example.com",
                "match_status": "",
                "matched_creator_id": "",
                "from_email": "other@example.com",
                "to_email": "me@brand.com",
            },
        ]

        class _Connection:
            def __init__(self, records):
                self.records = records

            def execute(self, _sql, _params=()):
                return self

            def fetchall(self):
                return self.records

            def __enter__(self):
                return self

            def __exit__(self, *_exc):
                return False

        class Factory:
            def read_connection(self):
                return _Connection(rows)

        with mock.patch("services.mail_collaboration.build_library_email_index", return_value={
            "ada@one.com": {"creator_id": "c1"},
            "ada@two.com": {"creator_id": "c1"},
        }):
            history = creator_history(Factory(), "c1", preferences=load_preferences())
        self.assertEqual(["out-1", "in-1"], [item["mail_message_id"] for item in history])
        self.assertEqual("", history[0]["matched_creator_id"])
        self.assertEqual("matched", history[1]["match_status"])
        self.assertEqual(12, CURRENT_SCHEMA_VERSION)

        source = (ROOT / "app" / "services" / "mail_collaboration.py").read_text(encoding="utf-8")
        self.assertIn("never deletes or modifies the user's real IMAP/Gmail mailboxes", source)
        self.assertNotRegex(source, r"imaplib|\.expunge\(|store\(.*\\\\Deleted")
        handler = (ROOT / "app" / "http_handlers" / "settings_handler.py").read_text(encoding="utf-8")
        self.assertIn("limit_per_account_ignored=True", handler)
        self.assertIn("selection_mode=\"collaboration\"", handler)
        self.assertIn("sync_enabled_sent_mail_accounts", handler)


if __name__ == "__main__":
    unittest.main()
