"""Batch 23: default mail account, inbox vs possible queue, and backup-mail exclusion."""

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

from http_handlers.mail_assist_handler import _default_mail_account  # noqa: E402
from services.mail_assist_service import MailAssistError, generate_campaign_initial_drafts  # noqa: E402
from services.mail_collaboration import (  # noqa: E402
    AUTOMATED,
    POSSIBLE,
    classify_message,
    is_backup_or_migration_mail,
    possible_inbound_messages,
)
from services.mail_inbox_facts import mail_account_identity  # noqa: E402
from services.mail_template_service import MailTemplateService  # noqa: E402
from storage.connection import SQLiteConnectionFactory  # noqa: E402
from storage.schema import CURRENT_SCHEMA_VERSION, apply_schema_migrations  # noqa: E402
from test_support.runtime_sandbox import test_artifact_path  # noqa: E402


def _message(from_email, from_name="", subject="", body="Hello") -> EmailMessage:
    message = EmailMessage()
    message["From"] = f"{from_name} <{from_email}>" if from_name else from_email
    message["To"] = "me@brand.com"
    message["Subject"] = subject
    message.set_content(body)
    return message


class DefaultMailAccountTests(unittest.TestCase):
    def test_existing_settings_account_is_auto_selected_with_identity(self) -> None:
        raw = {
            "name": "Work",
            "email": "me@brand.com",
            "username": "me@brand.com",
            "imap_host": "imap.gmail.com",
            "imap_port": "993",
            "enabled": True,
        }
        context = {"services": {"enabled_mail_accounts": lambda: [raw]}}
        account = _default_mail_account(context, {"auto_send": False})
        self.assertIsNotNone(account)
        expected, _identity = mail_account_identity(raw)
        self.assertEqual(expected, account["mail_account_id"])
        self.assertEqual("me@brand.com", account["email"])

    def test_missing_account_still_requires_setup(self) -> None:
        context = {"services": {"enabled_mail_accounts": lambda: []}}
        self.assertIsNone(_default_mail_account(context, {"auto_send": False}))

    def test_auto_send_remains_forbidden(self) -> None:
        root = test_artifact_path("batch23_mail", uuid4().hex)
        root.mkdir(parents=True)
        factory = SQLiteConnectionFactory(root / "mail.db")
        with factory.read_connection() as connection:
            apply_schema_migrations(connection)
            connection.execute(
                "INSERT INTO campaigns(campaign_id,name,status,created_at,updated_at) VALUES (?,?,?,?,?)",
                ("camp-1", "Summer", "active", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z"),
            )
            connection.commit()
        templates = MailTemplateService(lambda: factory)
        with self.assertRaises(MailAssistError) as caught:
            generate_campaign_initial_drafts(
                factory, "camp-1", templates=templates, mail_send=object(),
                mail_account={"mail_account_id": "acc-1", "email": "me@brand.com"},
                auto_send=True,
            )
        self.assertEqual("AUTO_SEND_FORBIDDEN", caught.exception.code)
        with self.assertRaises(MailAssistError) as missing:
            generate_campaign_initial_drafts(
                factory, "camp-1", templates=templates, mail_send=object(),
                mail_account=None,
                auto_send=False,
            )
        self.assertEqual("MAIL_ACCOUNT_REQUIRED", missing.exception.code)
        self.assertIn("请先在设置里添加并选择发件邮箱，再生成初稿。", str(missing.exception))
        self.assertEqual(12, CURRENT_SCHEMA_VERSION)


class BackupMigrationHeuristicTests(unittest.TestCase):
    def test_migration_zip_is_excluded_from_possible_but_not_deleted(self) -> None:
        subject = "KOLConnect-New-PC-Migration.zip"
        self.assertTrue(is_backup_or_migration_mail(
            from_email="me@brand.com",
            from_name="Me",
            subject=subject,
            own_addresses=["me@brand.com"],
            message=_message("me@brand.com", "Me", subject),
        ))
        self.assertEqual(AUTOMATED, classify_message(
            direction="inbound",
            from_email="me@brand.com",
            from_name="Me",
            subject=subject,
            own_addresses=["me@brand.com"],
            message=_message("me@brand.com", "Me", subject),
        ))
        self.assertEqual(POSSIBLE, classify_message(
            direction="inbound",
            from_email="ada@creator.com",
            from_name="Ada",
            subject="Collaboration idea for your campaign",
            message=_message("ada@creator.com", "Ada", "Collaboration idea for your campaign"),
        ))

    def test_possible_queue_hides_migration_mail_while_inbox_keeps_it(self) -> None:
        messages = [
            {
                "id": "mail-migration",
                "mail_message_id": "mail-migration",
                "direction": "inbound",
                "from_email": "me@brand.com",
                "from_name": "Me",
                "subject": "KOLConnect-New-PC-Migration.zip",
                "account_email": "me@brand.com",
            },
            {
                "id": "mail-collab",
                "mail_message_id": "mail-collab",
                "direction": "inbound",
                "from_email": "ada@creator.com",
                "from_name": "Ada",
                "subject": "Collaboration idea for your campaign",
            },
        ]
        with mock.patch("services.mail_collaboration.build_library_email_index", return_value={}):
            with mock.patch("services.mail_collaboration.kolconnect_outbound_rfc_ids", return_value=set()):
                possible = possible_inbound_messages(None, messages)
        self.assertEqual(["mail-collab"], [item["id"] for item in possible])
        inbox_ids = [item["id"] for item in messages]
        self.assertEqual(["mail-migration", "mail-collab"], inbox_ids)


if __name__ == "__main__":
    unittest.main()
