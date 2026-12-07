from __future__ import annotations

import re
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "app"
sys.path.insert(0, str(APP))
sys.path.insert(0, str(ROOT / "tests"))

import scraper
from http_handlers import creator_handler
from services.creator_service import CreatorService
from storage.connection import SQLiteConnectionFactory
from storage.schema import CURRENT_SCHEMA_VERSION, apply_schema_migrations
from storage.sqlite_creator_repository import SQLiteCreatorRepository
from storage.sqlite_workbook_store import SQLiteWorkbookStore
from creator_data_compat import build_creator_uid
from test_support.runtime_sandbox import test_runtime_sandbox


class _Handler:
    def __init__(self):
        self.payload = None
        self.status = None

    def _json(self, payload, status=200):
        self.payload = payload
        self.status = status

    def _ok(self, **payload):
        self._json({"ok": True, **payload})

    def _error(self, message, status=400):
        self._json({"ok": False, "error": message}, status=status)


class ProfileInsightAccessTests(unittest.TestCase):
    def test_warning_only_page_still_platform_error(self) -> None:
        access_status, reason = scraper.detect_scrape_access(
            "TikTok", "<html><body>出错了</body></html>", "browser"
        )
        self.assertEqual("platform_error", access_status)
        self.assertIn("warning_text_detected", reason)

    def test_warning_inside_profile_html_is_partial_success(self) -> None:
        page = """
        <html><body>出错了
        <script>window.__UNIVERSAL_DATA_FOR_REHYDRATION__={"__DEFAULT_SCOPE__":{"webapp.user-detail":{"userInfo":{"user":{"uniqueId":"mrbeast"},"stats":{"followerCount":149500000}}}}}</script>
        </body></html>
        """
        access_status, reason = scraper.detect_scrape_access("TikTok", page, "browser")
        self.assertEqual("partial_success", access_status)
        self.assertIn("warning_text_detected", reason)

    def test_tiktok_insights_run_even_when_access_is_platform_error(self) -> None:
        page = """
        <html><body>
        <script>{"uniqueId":"demo","followerCount":12345,"signature":"hello bio"}</script>
        出错了
        </body></html>
        """
        with mock.patch.object(scraper, "load_page_source_with_context", return_value=(page, "browser")), \
             mock.patch.object(scraper, "collect_page_emails", return_value=([], {"email": "", "link": "", "source": "", "status": ""})), \
             mock.patch.object(scraper, "detect_scrape_access", return_value=("platform_error", "warning_text_detected:出错了")), \
             mock.patch.object(scraper, "extract_profile_followers", return_value="12345"), \
             mock.patch.object(scraper, "extract_profile_bio", return_value="hello bio"), \
             mock.patch.object(scraper, "extract_profile_language", return_value="en"):
            result = scraper.scrape_tiktok("https://www.tiktok.com/@demo")
        self.assertEqual("12345", result.get("follower_count"))
        self.assertEqual("hello bio", result.get("bio"))
        self.assertEqual("en", result.get("language"))
        self.assertIn(result.get("scrape_status"), {"partial_success", "platform_error", "success"})


class LinkExistingRescrapeTests(unittest.TestCase):
    def setUp(self):
        self.runtime_context = test_runtime_sandbox("batch26_link_rescrape")
        self.runtime = self.runtime_context.__enter__()
        database = self.runtime.root / "data" / "kolconnect.db"
        self.factory = SQLiteConnectionFactory(database)
        with self.factory.read_connection() as connection:
            apply_schema_migrations(connection, migration_reference="batch26_link_rescrape")
        self.repository = SQLiteCreatorRepository(SQLiteWorkbookStore(database))
        self.service = CreatorService(lambda: self.repository, lambda: None)
        with self.factory.write_transaction() as connection:
            connection.execute(
                "INSERT INTO creators(creator_id,name,status) VALUES (?,?,?)",
                ("creator_a", "Creator A", "contacted"),
            )
        self.url = "https://www.instagram.com/batch26/"
        self.uid = build_creator_uid({"platform": "Instagram", "url": self.url})

    def tearDown(self):
        self.runtime_context.__exit__(None, None, None)

    def test_link_handler_queues_profile_rescrape_after_change(self) -> None:
        queued = {}

        def queue_profile_rescrape(**kwargs):
            queued.update(kwargs)
            return {"queued": True, "started": True, "task": {"id": "task_demo"}}

        handler = _Handler()
        handled = creator_handler.handle(
            handler,
            {
                "method": "POST",
                "path": "/api/extension/accounts/link-existing-creator",
                "query": {},
                "get_payload": lambda: {
                    "action": "LINK_EXISTING_CREATOR",
                    "creator_id": "creator_a",
                    "platform": "Instagram",
                    "profile_url": self.url,
                },
            },
            {
                "services": {
                    "creator": self.service,
                    "queue_profile_rescrape": queue_profile_rescrape,
                    "agency": None,
                    "creator_delete_impact": None,
                    "creator_hard_delete": None,
                    "creator_merge": None,
                },
                "config": {
                    "legacy_cooperation_pattern": re.compile(r"/api/creator-library/[^/]+/cooperations"),
                },
                "logging": {},
            },
        )
        self.assertTrue(handled)
        self.assertTrue(handler.payload.get("ok"))
        self.assertTrue(handler.payload.get("changed"))
        self.assertEqual(self.url, queued.get("profile_url"))
        self.assertTrue(handler.payload.get("profile_rescrape", {}).get("started"))

    def test_schema_version_unchanged_by_this_batch(self) -> None:
        self.assertEqual(13, CURRENT_SCHEMA_VERSION)


if __name__ == "__main__":
    unittest.main()
