"""Batch 22: language preservation, tighter inbound heuristic, and thin assist workflows."""

from __future__ import annotations

from email.message import EmailMessage
from pathlib import Path
import sys
import unittest
from unittest import mock
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
APP_DIR = ROOT / "app"
for path in (ROOT, ROOT / "tests", APP_DIR):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

from storage.connection import SQLiteConnectionFactory  # noqa: E402
from storage.schema import CURRENT_SCHEMA_VERSION, apply_schema_migrations  # noqa: E402
from services.mail_collaboration import (  # noqa: E402
    AUTOMATED,
    POSSIBLE,
    classify_message,
    is_automated_or_list_sender,
    possible_inbound_messages,
    visible_message,
    load_preferences,
    mark_sender_not_collaboration,
    suppress_message,
    message_keys,
)
from services.mail_template_service import MailTemplateService  # noqa: E402
from services.mail_assist_service import (  # noqa: E402
    confirm_extracted_terms,
    extract_collaboration_terms,
    follow_up_checklist,
    generate_campaign_initial_drafts,
    MailAssistError,
    classify_possible_inbound,
)
from test_support.runtime_sandbox import test_artifact_path  # noqa: E402

def _isolate_sidecar_dir(test_case: unittest.TestCase) -> Path:
    root = test_artifact_path("batch22_sidecars", uuid4().hex)
    root.mkdir(parents=True)
    for target in (
        "services.mail_collaboration.get_app_data_dir",
        "services.mail_assist_service.get_app_data_dir",
        "runtime_paths.get_app_data_dir",
    ):
        patcher = mock.patch(target, return_value=root)
        patcher.start()
        test_case.addCleanup(patcher.stop)
    return root




def _message(from_email, from_name="", subject="", body="Hello") -> EmailMessage:
    message = EmailMessage()
    message["From"] = f"{from_name} <{from_email}>" if from_name else from_email
    message["To"] = "me@brand.com"
    message["Subject"] = subject
    message.set_content(body)
    return message


class LanguagePreserveTests(unittest.TestCase):
    def setUp(self) -> None:
        root = test_artifact_path("batch22_templates", uuid4().hex)
        root.mkdir(parents=True)
        self.factory = SQLiteConnectionFactory(root / "mail.db")
        with self.factory.read_connection() as connection:
            apply_schema_migrations(connection)
        self.templates = MailTemplateService(lambda: self.factory)

    def test_saving_legacy_language_tags_does_not_rewrite_them(self) -> None:
        created = self.templates.create_template({
            "draft_type": "initial_outreach",
            "language": "pt-BR",
            "name": "Legacy Portuguese",
            "subject_template": "Oi",
            "body_template": "Vamos colaborar",
            "required_variables": [],
        })
        self.assertEqual("pt-BR", created["language"])
        updated = self.templates.update_template(created["template_id"], {
            "template_version": created["template_version"],
            "language": "pt-BR",
            "name": created["name"],
            "subject_template": "Oi de novo",
            "body_template": created["body_template"],
        })
        self.assertEqual("pt-BR", updated["language"])
        chinese = self.templates.create_template({
            "draft_type": "initial_outreach",
            "language": "zh-CN",
            "name": "旧中文模板",
            "subject_template": "你好",
            "body_template": "合作邀请",
            "required_variables": [],
        })
        self.assertEqual("zh-CN", chinese["language"])
        again = self.templates.update_template(chinese["template_id"], {
            "template_version": chinese["template_version"],
            "name": "旧中文模板（修订）",
            "subject_template": "你好",
            "body_template": "合作邀请",
        })
        self.assertEqual("zh-CN", again["language"])
        self.assertEqual(12, CURRENT_SCHEMA_VERSION)


class HeuristicTests(unittest.TestCase):
    def setUp(self) -> None:
        _isolate_sidecar_dir(self)

    def test_system_and_notification_mail_is_excluded(self) -> None:
        cases = [
            ("noreply-analytics@google-analytics.com", "Google Analytics", "Your Analytics report"),
            ("notifications@gemini.google.com", "Gemini", "Gemini product update"),
            ("security@mail.instagram.com", "Instagram", "Instagram verification code"),
            ("messages-noreply@linkedin.com", "LinkedIn", "You have a new notification"),
            ("no-reply@neon.tech", "Neon", "Your project update"),
            ("me@brand.com", "Mailbox Backup", "Daily backup of your mailbox"),
        ]
        for email, name, subject in cases:
            with self.subTest(email=email):
                self.assertTrue(is_automated_or_list_sender(
                    from_email=email,
                    from_name=name,
                    subject=subject,
                    own_addresses=["me@brand.com"],
                    message=_message(email, name, subject),
                ))
                self.assertEqual(AUTOMATED, classify_message(
                    direction="inbound",
                    from_email=email,
                    from_name=name,
                    subject=subject,
                    own_addresses=["me@brand.com"],
                    message=_message(email, name, subject),
                ))

    def test_human_collaboration_mail_still_possible(self) -> None:
        self.assertEqual(POSSIBLE, classify_message(
            direction="inbound",
            from_email="ada@creator.com",
            from_name="Ada",
            subject="Collaboration idea for your campaign",
            message=_message("ada@creator.com", "Ada", "Collaboration idea for your campaign"),
        ))

    def test_suppressed_items_stay_hidden_and_schema_is_unchanged(self) -> None:
        prefs = suppress_message(message_keys(mail_message_id="mail-hidden"))
        item = {"id": "mail-hidden", "from_email": "ada@creator.com", "subject": "Hi", "direction": "inbound"}
        self.assertFalse(visible_message(prefs, item))
        marked = mark_sender_not_collaboration("notify@ads.com")
        self.assertFalse(visible_message(marked, {"id": "x", "from_email": "notify@ads.com", "direction": "inbound"}))
        self.assertEqual(12, CURRENT_SCHEMA_VERSION)
        source = (ROOT / "app" / "services" / "mail_inbox_facts.py").read_text(encoding="utf-8")
        self.assertIn("is_suppressed_message", source)
        self.assertIn("is_non_collaboration_sender", source)


class AssistWorkflowTests(unittest.TestCase):
    def setUp(self) -> None:
        _isolate_sidecar_dir(self)
        root = test_artifact_path("batch22_assist", uuid4().hex)
        root.mkdir(parents=True)
        self.factory = SQLiteConnectionFactory(root / "mail.db")
        with self.factory.read_connection() as connection:
            apply_schema_migrations(connection)
            connection.execute(
                "INSERT INTO campaigns(campaign_id,name,status,created_at,updated_at) VALUES (?,?,?,?,?)",
                ("camp-1", "Summer Launch", "active", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z"),
            )
            connection.execute(
                "INSERT INTO creators(creator_id,name,language,email,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?)",
                ("c1", "Ada", "pt-BR", "ada@one.com", "active", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z"),
            )
            connection.execute(
                "INSERT INTO campaign_creators(id,campaign_id,creator_id,stage,created_at,updated_at) VALUES (?,?,?,?,?,?)",
                ("cc-1", "camp-1", "c1", "outreach", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z"),
            )
            connection.commit()
        self.templates = MailTemplateService(lambda: self.factory)

    def test_campaign_drafts_are_not_auto_sent(self) -> None:
        created = []

        class Sender:
            def create_draft(self, payload):
                created.append(payload)
                if "send" in payload:
                    raise AssertionError("draft creation must not include a send action")
                return {
                    "draft_id": "draft-1",
                    "version": 1,
                    "subject": payload["subject"],
                    "body_text": payload["body_text"],
                }

        with self.assertRaises(MailAssistError):
            generate_campaign_initial_drafts(
                self.factory, "camp-1", templates=self.templates, mail_send=Sender(),
                mail_account={"mail_account_id": "acc-1", "email": "me@brand.com", "name": "Me"},
                auto_send=True,
            )
        result = generate_campaign_initial_drafts(
            self.factory, "camp-1", templates=self.templates, mail_send=Sender(),
            mail_account={"mail_account_id": "acc-1", "email": "me@brand.com", "name": "Me"},
            auto_send=False,
        )
        self.assertFalse(result["auto_sent"])
        self.assertEqual(1, len(result["drafts"]))
        self.assertEqual("pending_review", result["drafts"][0]["status"])
        self.assertFalse(result["drafts"][0]["auto_sent"])
        self.assertEqual("ada@one.com", created[0]["to_addresses"][0])
        with self.factory.read_connection() as connection:
            stage = connection.execute("SELECT stage FROM campaign_creators WHERE id='cc-1'").fetchone()[0]
        self.assertEqual("outreach", stage)

    def test_classification_does_not_auto_keep_or_drop(self) -> None:
        messages = [{
            "id": "mail-1",
            "mail_message_id": "mail-1",
            "direction": "inbound",
            "from_email": "evan@new.com",
            "from_name": "Evan",
            "subject": "Let's collaborate",
        }]
        classified = classify_possible_inbound(self.factory, messages, provider_factory=None)
        self.assertTrue(classified)
        self.assertTrue(all(item.get("user_decision_required") for item in classified))
        self.assertTrue(all(item.get("ai_preclass") in {"unclassified", "notification_or_ad", "likely_collaboration"} for item in classified))

    def test_extraction_stays_pending_and_does_not_change_business_status(self) -> None:
        pending = extract_collaboration_terms(
            self.factory,
            {"id": "mail-1", "mail_message_id": "mail-1", "subject": "Quote", "from_email": "ada@one.com"},
            body_text="Rate is 2000 USD, 3 videos in December.",
            provider_factory=None,
        )
        self.assertEqual("pending_confirmation", pending["status"])
        self.assertFalse(pending["business_status_changed"])
        confirmed = confirm_extracted_terms({
            "message_id": "mail-1",
            "quote": "2000 USD",
            "deliverables": "3 videos",
            "schedule": "December",
        })
        self.assertTrue(confirmed["confirmed"])
        self.assertFalse(confirmed["business_status_changed"])
        self.assertFalse(confirmed["campaign_synced"])
        with self.factory.read_connection() as connection:
            stage = connection.execute("SELECT stage FROM campaign_creators WHERE id='cc-1'").fetchone()[0]
        self.assertEqual("outreach", stage)

    def test_checklist_lists_are_simple_and_disjoint(self) -> None:
        groups = [
            {"creator_id": "c1", "correspondent_email": "a@x.com", "creator_name": "Ada", "waiting_for": "me", "days_waiting": 1, "last_mail_at": "2026-12-01T08:00:00Z", "latest_subject": "Hi", "actionability": "normal", "synced_inbound_count": 1, "synced_outbound_count": 1, "latest_direction": "inbound"},
            {"creator_id": "c2", "correspondent_email": "b@x.com", "creator_name": "Bea", "waiting_for": "creator", "days_waiting": 12, "last_mail_at": "2026-11-20T08:00:00Z", "latest_subject": "Ping", "actionability": "normal", "synced_inbound_count": 1, "synced_outbound_count": 1, "latest_direction": "outbound"},
            {"creator_id": "c3", "correspondent_email": "c@x.com", "creator_name": "Cara", "waiting_for": "creator", "days_waiting": 2, "last_mail_at": "2026-11-30T08:00:00Z", "latest_subject": "Next", "actionability": "normal", "synced_inbound_count": 1, "synced_outbound_count": 1, "latest_direction": "outbound"},
        ]
        with mock.patch("services.mail_assist_service.follow_up_state", return_value=groups):
            with mock.patch("services.mail_assist_service._with_creator_names", side_effect=lambda _factory, items: items):
                checklist = follow_up_checklist(self.factory)
        self.assertEqual(["c1"], [item["creator_id"] for item in checklist["needs_reply"]])
        self.assertEqual(["c2"], [item["creator_id"] for item in checklist["long_waiting"]])
        self.assertEqual(["c3"], [item["creator_id"] for item in checklist["can_advance"]])
        self.assertNotIn("T08:00:00Z", checklist["needs_reply"][0]["last_mail_at"])
        ids = (
            [item["creator_id"] for item in checklist["needs_reply"]]
            + [item["creator_id"] for item in checklist["long_waiting"]]
            + [item["creator_id"] for item in checklist["can_advance"]]
        )
        self.assertEqual(len(ids), len(set(ids)))


if __name__ == "__main__":
    unittest.main()
