from __future__ import annotations

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "app"
if str(APP) not in sys.path:
    sys.path.insert(0, str(APP))

from services.campaign_execution_service import CampaignExecutionService
from storage.sqlite_runtime import sqlite_module
from storage.sqlite_workbook_store import SQLiteWorkbookStore
from test_support.runtime_sandbox import test_runtime_sandbox


class Batch12BriefRulesReviewTests(unittest.TestCase):
    def setUp(self):
        self.sandbox = test_runtime_sandbox("batch12_brief_rules")
        runtime = self.sandbox.__enter__()
        self.store = SQLiteWorkbookStore.initialize_empty(runtime.root / "batch12.db")
        with self.store.factory.write_transaction() as connection:
            connection.execute("INSERT INTO products(product_id,name) VALUES ('product','Product')")
            connection.execute("INSERT INTO campaigns(campaign_id,product_id,name) VALUES ('campaign','product','Campaign')")
            connection.execute("INSERT INTO creators(creator_id,name) VALUES ('creator','Creator')")
            connection.execute(
                "INSERT INTO campaign_creators(id,campaign_id,creator_id,stage,updated_at) "
                "VALUES ('relation','campaign','creator','executing','2026-11-27T00:00:00Z')"
            )
        self.service = CampaignExecutionService(lambda: self.store.factory)

    def tearDown(self):
        self.sandbox.__exit__(None, None, None)

    def _insert_legacy_brief(self, **fields):
        sqlite3 = sqlite_module()
        now = "2026-11-27T12:00:00+08:00"
        columns = ["campaign_id", "created_at", "updated_at", *fields.keys()]
        values = ["campaign", now, now, *fields.values()]
        with self.store.factory.write_transaction() as connection:
            connection.execute(
                f"INSERT INTO campaign_briefs({','.join(columns)}) VALUES ({','.join('?' for _ in columns)})",
                values,
            )
            row = connection.execute(
                "SELECT * FROM campaign_briefs WHERE campaign_id=?",
                ("campaign",),
            ).fetchone()
            self.assertIsInstance(row, sqlite3.Row)
            self.assertFalse(hasattr(row, "get"))
            return row

    def test_brief_requirement_text_reads_sqlite_row_without_get(self):
        sqlite3 = sqlite_module()
        connection = sqlite3.connect(":memory:")
        connection.row_factory = sqlite3.Row
        connection.execute("CREATE TABLE campaign_briefs (must_include TEXT, must_avoid TEXT)")
        connection.execute("INSERT INTO campaign_briefs VALUES ('BrandName', 'guaranteed')")
        row = connection.execute("SELECT * FROM campaign_briefs").fetchone()
        self.assertIsInstance(row, sqlite3.Row)
        with self.assertRaises(AttributeError):
            row.get("must_include")
        self.assertEqual(
            "BrandName",
            CampaignExecutionService._brief_requirement_text(row, [], "must_include", "必须包含"),
        )
        self.assertEqual(
            "guaranteed",
            CampaignExecutionService._brief_requirement_text(row, [], "must_avoid", "禁止表达"),
        )
        self.assertEqual(
            "from-block",
            CampaignExecutionService._brief_requirement_text(
                row,
                [{"title": "必须包含", "body": "from-block"}],
                "must_include",
                "必须包含",
            ),
        )
        self.assertEqual(
            "dict-value",
            CampaignExecutionService._brief_requirement_text(
                {"must_include": "dict-value"},
                [],
                "must_include",
                "必须包含",
            ),
        )
        self.assertEqual("", CampaignExecutionService._brief_requirement_text(None, [], "must_include", "必须包含"))

    def test_ai_review_reads_legacy_brief_columns_from_sqlite_row(self):
        self._insert_legacy_brief(title="Launch", must_include="BrandName", must_avoid="guaranteed")
        submission = self.service.create_submission(
            "relation",
            {"content_type": "script", "content_reference": "draft mentions guaranteed result"},
        )
        reviewed = self.service.review_submission(
            submission["submission_id"],
            {"review_status": "approved", "review_note": "先通过"},
        )
        self.assertEqual("approved", reviewed["review_status"])
        ai = self.service.ai_review_submission(submission["submission_id"])
        self.assertEqual("success", ai["status"])
        self.assertEqual("approved", ai["human_review_status"])
        finding_types = {item["finding_type"] for item in ai["findings"]}
        self.assertIn("required_missing", finding_types)
        self.assertIn("forbidden_expression", finding_types)
        with self.store.factory.read_connection() as connection:
            row = connection.execute(
                "SELECT review_status, review_note FROM content_submissions WHERE submission_id=?",
                (submission["submission_id"],),
            ).fetchone()
            self.assertEqual("approved", row["review_status"])
            self.assertEqual("先通过", row["review_note"])

    def test_ai_review_unavailable_when_brief_has_no_must_include_or_must_avoid(self):
        self._insert_legacy_brief(title="Launch only")
        submission = self.service.create_submission(
            "relation",
            {"content_type": "copy", "content_reference": "draft text"},
        )
        self.service.review_submission(
            submission["submission_id"],
            {"review_status": "changes_requested", "review_note": "补充卖点"},
        )
        ai = self.service.ai_review_submission(submission["submission_id"])
        self.assertEqual("unavailable", ai["status"])
        self.assertEqual("brief_rules_not_configured", ai["reason"])
        self.assertEqual([], ai["findings"])
        with self.store.factory.read_connection() as connection:
            row = connection.execute(
                "SELECT review_status FROM content_submissions WHERE submission_id=?",
                (submission["submission_id"],),
            ).fetchone()
            self.assertEqual("changes_requested", row["review_status"])
            self.assertEqual(
                0,
                connection.execute(
                    "SELECT COUNT(*) FROM content_submission_ai_findings WHERE submission_id=?",
                    (submission["submission_id"],),
                ).fetchone()[0],
            )

    def test_ai_review_unavailable_when_brief_is_not_configured(self):
        submission = self.service.create_submission(
            "relation",
            {"content_type": "script", "content_reference": "draft text"},
        )
        ai = self.service.ai_review_submission(submission["submission_id"])
        self.assertEqual("unavailable", ai["status"])
        self.assertEqual("brief_not_configured", ai["reason"])
        self.assertEqual([], ai["findings"])
        with self.store.factory.read_connection() as connection:
            self.assertEqual(
                "pending",
                connection.execute(
                    "SELECT review_status FROM content_submissions WHERE submission_id=?",
                    (submission["submission_id"],),
                ).fetchone()[0],
            )


if __name__ == "__main__":
    unittest.main()
