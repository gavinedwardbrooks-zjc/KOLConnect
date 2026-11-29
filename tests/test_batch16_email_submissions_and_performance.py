from __future__ import annotations

import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "app"
if str(APP) not in sys.path:
    sys.path.insert(0, str(APP))

from services.analytics_service import AnalyticsService
from services.campaign_execution_service import CampaignExecutionService
from services.performance_analytics import cpm_windows
from storage.schema import CURRENT_SCHEMA_VERSION, schema_version
from storage.sqlite_creator_repository import SQLiteCreatorRepository
from storage.sqlite_workbook_store import SQLiteWorkbookStore
from test_support.runtime_sandbox import test_runtime_sandbox


class Batch16EmailAndSubmissionTests(unittest.TestCase):
    def setUp(self):
        self.sandbox = test_runtime_sandbox("batch16_email_submissions")
        runtime = self.sandbox.__enter__()
        self.store = SQLiteWorkbookStore.initialize_empty(runtime.root / "batch16.db")
        with self.store.factory.write_transaction() as connection:
            self.assertEqual(12, CURRENT_SCHEMA_VERSION)
            self.assertEqual(CURRENT_SCHEMA_VERSION, schema_version(connection))
            now = "2026-11-01T00:00:00Z"
            connection.execute(
                "INSERT INTO creators(creator_id,name,email,status,created_at,updated_at) "
                "VALUES (?,?,?,?,?,?)",
                ("creator", "Mateus Pesce", "", "discovered", now, now),
            )
            connection.execute(
                "INSERT INTO creator_accounts(account_id,creator_id,account_uid,platform,username,"
                "profile_url,account_email,created_at,updated_at) "
                "VALUES (?,?,?,?,?,?,?,?,?)",
                (
                    "account", "creator", "youtube|mateus", "YouTube", "mateus",
                    "https://www.youtube.com/@mateus", "account@example.com", now, now,
                ),
            )
            connection.execute("INSERT INTO products(product_id,name) VALUES ('product','Product')")
            connection.execute(
                "INSERT INTO campaigns(campaign_id,product_id,name) VALUES ('campaign','product','Campaign')"
            )
            connection.execute(
                "INSERT INTO campaign_creators(id,campaign_id,creator_id,stage,updated_at) "
                "VALUES ('relation','campaign','creator','executing','2026-11-01T00:00:00Z')"
            )
            connection.execute(
                "INSERT INTO campaign_creators(id,campaign_id,creator_id,stage,updated_at) "
                "VALUES ('relation_two','campaign','creator','executing','2026-11-01T00:00:00Z')"
            )
        self.creators = SQLiteCreatorRepository(self.store)
        self.execution = CampaignExecutionService(lambda: self.store.factory)

    def tearDown(self):
        self.sandbox.__exit__(None, None, None)

    def _account_email(self) -> str:
        with self.store.factory.read_connection() as connection:
            row = connection.execute(
                "SELECT account_email FROM creator_accounts WHERE account_uid=?",
                ("youtube|mateus",),
            ).fetchone()
        return str(row["account_email"] if row else "")

    def test_optional_email_writes_existing_contact_field_not_account_email(self):
        updated = self.creators.updateCreator("creator", {"email": "mateus@example.com"})
        self.assertEqual("mateus@example.com", updated["email"])
        detail = self.creators.getCreatorDetail("creator")
        self.assertEqual("mateus@example.com", detail["record"]["email"])
        self.assertEqual("mateus@example.com", detail["analysis"]["creator"]["email"])
        self.assertEqual("account@example.com", self._account_email())

        cleared = self.creators.updateCreator("creator", {"email": ""})
        self.assertEqual("", cleared["email"])
        self.assertEqual("", self.creators.getCreatorDetail("creator")["record"]["email"])
        self.assertEqual("account@example.com", self._account_email())

    def test_blank_email_is_allowed_and_invalid_or_identity_fields_are_rejected(self):
        self.creators.updateCreator("creator", {"email": "   "})
        self.assertEqual("", self.creators.getCreatorDetail("creator")["record"]["email"])
        with self.assertRaisesRegex(ValueError, "邮箱格式无效"):
            self.creators.updateCreator("creator", {"email": "not-an-email"})
        with self.assertRaisesRegex(ValueError, "不允许修改达人字段"):
            self.creators.updateCreator("creator", {"account_email": "hacked@example.com"})
        self.assertEqual("account@example.com", self._account_email())

    def test_publish_platform_uses_existing_field_without_schema_bump(self):
        youtube = self.execution.create_submission("relation", {
            "content_type": "script",
            "content_reference": "https://example.com/script",
            "publish_platform": "youtube",
        })
        unset = self.execution.create_submission("relation", {
            "content_type": "copy",
            "content_reference": "plain text",
        })
        self.assertEqual("youtube", youtube["publish_platform"])
        self.assertEqual("platform:youtube", youtube["submitted_by"])
        self.assertIsNone(unset["publish_platform"])
        self.assertIsNone(unset["submitted_by"])
        listed = self.execution.list_submissions("relation")
        by_id = {item["submission_id"]: item for item in listed}
        self.assertEqual("youtube", by_id[youtube["submission_id"]]["publish_platform"])
        self.assertIsNone(by_id[unset["submission_id"]]["publish_platform"])
        with self.assertRaisesRegex(ValueError, "发布平台无效"):
            self.execution.create_submission("relation", {
                "content_type": "script",
                "publish_platform": "ins",
            })
        pending = self.execution.create_submission("relation", {
            "content_type": "other",
            "publish_platform": "tiktok",
        })
        reviewed = self.execution.review_submission(pending["submission_id"], {"review_status": "approved"})
        self.assertEqual("approved", reviewed["review_status"])
        self.assertEqual("tiktok", reviewed["publish_platform"])
        with self.store.factory.read_connection() as connection:
            self.assertEqual(12, schema_version(connection))
            columns = {
                row["name"]
                for row in connection.execute("PRAGMA table_info(content_submissions)").fetchall()
            }
        self.assertNotIn("publish_platform", columns)
        self.assertIn("submitted_by", columns)


class Batch16PerformanceFilterTests(unittest.TestCase):
    def test_campaign_performance_can_filter_to_one_creator_without_borrowing_old_views(self):
        now = datetime(2026, 11, 29, 4, 0, tzinfo=timezone.utc)
        recent = (now - timedelta(hours=2)).strftime("%Y-%m-%dT%H:%M:%SZ")
        old = (now - timedelta(days=10)).strftime("%Y-%m-%dT%H:%M:%SZ")

        class Repo:
            def __init__(self, rows):
                self._rows = rows

            def analytics_rows(self, **filters):
                campaign_id = str(filters.get("campaign_id") or "")
                return [
                    item for item in self._rows
                    if not campaign_id or item["campaign_id"] == campaign_id
                ]

        rows = [
            {
                "publication_id": "pub_one",
                "publication_url": "https://example.com/one",
                "campaign_creator_id": "relation_one",
                "campaign_id": "campaign",
                "campaign_name": "Campaign",
                "creator_id": "creator_one",
                "creator_name": "Mateus Pesce",
                "platform": "YouTube",
                "cost": 100,
                "cost_currency": "BRL",
                "creator_quote": 100,
                "quote_currency": "BRL",
                "observation_id": "obs_old",
                "observed_at": old,
                "views": 1000000,
                "likes": 1000,
                "comments": 10,
                "confidence": "high",
            },
            {
                "publication_id": "pub_two",
                "publication_url": "https://example.com/two",
                "campaign_creator_id": "relation_two",
                "campaign_id": "campaign",
                "campaign_name": "Campaign",
                "creator_id": "creator_two",
                "creator_name": "duda",
                "platform": "TikTok",
                "cost": 50,
                "cost_currency": "BRL",
                "creator_quote": 50,
                "quote_currency": "BRL",
                "observation_id": "obs_recent",
                "observed_at": recent,
                "views": 2000,
                "likes": 20,
                "comments": 2,
                "confidence": "high",
            },
        ]
        service = AnalyticsService(
            creator_repository=None,
            campaign_creator_repository=None,
            publication_performance_repository=Repo(rows),
        )
        whole = service.get_campaign_performance("campaign")
        one = service.get_campaign_performance("campaign", campaign_creator_id="relation_one")
        self.assertEqual({"pub_one", "pub_two"}, {item["publication_id"] for item in whole["publications"]})
        self.assertEqual(["pub_one"], [item["publication_id"] for item in one["publications"]])
        self.assertEqual({"BRL": 100}, one["total_cost_by_currency"])
        empty_window = cpm_windows(rows[:1], now=now)
        self.assertIsNone((empty_window["3d"].get("by_currency") or {}).get("BRL", {}).get("cpm"))
        self.assertFalse(empty_window["3d"].get("by_currency"))


if __name__ == "__main__":
    unittest.main()
