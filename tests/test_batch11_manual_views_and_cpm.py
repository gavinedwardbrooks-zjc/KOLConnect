from __future__ import annotations

from datetime import datetime, timezone
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "app"
if str(APP) not in sys.path:
    sys.path.insert(0, str(APP))

from domain.normalization import is_views_per_hour_text, parse_human_count  # noqa: E402
from repositories.publication_performance_repository import PublicationPerformanceRepository  # noqa: E402
from services.performance_analytics import compute_cpm, cpm_windows  # noqa: E402
from services.publication_tracking_service import (  # noqa: E402
    MANUAL_VIEW_CONFIDENCE,
    MANUAL_VIEW_SOURCE,
    PublicationTrackingService,
)
from storage.schema import CURRENT_SCHEMA_VERSION, schema_version  # noqa: E402
from storage.sqlite_workbook_store import SQLiteWorkbookStore  # noqa: E402
from test_support.runtime_sandbox import test_runtime_sandbox  # noqa: E402


class _Campaigns:
    def getCampaign(self, campaign_id):
        if campaign_id != "campaign_1":
            raise ValueError("Campaign 不存在。")
        return {"campaign_id": campaign_id}


class _Relations:
    def getCampaignCreator(self, record_id):
        if record_id != "relation_1":
            raise ValueError("Campaign 达人关系不存在。")
        return {
            "id": "relation_1",
            "campaign_id": "campaign_1",
            "creator_id": "creator_1",
            "publications": [
                {
                    "publication_id": "publication_1",
                    "platform": "Instagram",
                    "video_id": "DfpTwF9hRBP",
                    "actual_publish_url": "https://www.instagram.com/reel/DfpTwF9hRBP/",
                }
            ],
        }

    def getCampaignCreators(self, campaign_id="", **_kwargs):
        return [self.getCampaignCreator("relation_1")] if campaign_id in {"", "campaign_1"} else []


def row(**values):
    base = {
        "campaign_creator_id": "relation_1",
        "campaign_id": "campaign_1",
        "creator_id": "creator_1",
        "publication_id": "publication_1",
        "cost": 400,
        "cost_currency": "BRL",
        "creator_quote": 490,
        "quote_currency": "BRL",
        "observation_id": "o1",
        "observed_at": "2026-11-22T08:00:00Z",
        "views": 159000,
        "likes": 6491,
        "comments": 28,
        "shares": None,
        "engagement_rate": 4.09,
        "source": "operator_manual",
        "confidence": "high",
        "observation_field_provenance": "{}",
    }
    base.update(values)
    return base


class Batch11ManualViewsAndCpmTests(unittest.TestCase):
    def setUp(self):
        self.sandbox = test_runtime_sandbox("batch11_views")
        runtime = self.sandbox.__enter__()
        self.store = SQLiteWorkbookStore.initialize_empty(runtime.root / "batch11.db")
        self.repository = PublicationPerformanceRepository(self.store)
        with self.store.factory.write_transaction() as connection:
            self.assertEqual(CURRENT_SCHEMA_VERSION, schema_version(connection))
            connection.execute("INSERT INTO creators(creator_id,name) VALUES ('creator_1','Creator')")
            connection.execute("INSERT INTO products(product_id,name) VALUES ('product_1','Product')")
            connection.execute("INSERT INTO campaigns(campaign_id,product_id,name) VALUES ('campaign_1','product_1','One')")
            connection.execute(
                "INSERT INTO campaign_creators(id,campaign_id,creator_id,cost,cost_currency) VALUES (?,?,?,?,?)",
                ("relation_1", "campaign_1", "creator_1", 400, "BRL"),
            )
            connection.execute(
                "INSERT INTO campaign_creator_publish_links("
                "campaign_creator_id,position,publish_link,publication_id,platform,video_id,source) "
                "VALUES (?,?,?,?,?,?,?)",
                ("relation_1", 0, "https://www.instagram.com/reel/DfpTwF9hRBP/", "publication_1", "Instagram", "DfpTwF9hRBP", "manual"),
            )
        self.service = PublicationTrackingService(
            _Relations,
            _Campaigns,
            lambda: self.repository,
            clock=lambda: "2026-11-23T10:00:00Z",
        )

    def tearDown(self):
        self.sandbox.__exit__(None, None, None)

    def test_parse_human_count_accepts_required_examples(self):
        cases = {
            "159000": 159000,
            "15.9万": 159000,
            "1.4M": 1400000,
            "461 mil": 461000,
            "1,5 mio": 1500000,
            "15.9千": 15900,
            0: 0,
            "0": 0,
            "0K": 0,
        }
        for raw, expected in cases.items():
            self.assertEqual(expected, parse_human_count(raw), raw)
        self.assertIsNone(parse_human_count(""))
        self.assertIsNone(parse_human_count(None))
        self.assertIsNone(parse_human_count("—"))
        self.assertIsNone(parse_human_count("  "))
        self.assertTrue(is_views_per_hour_text("120 VPH"))
        self.assertTrue(is_views_per_hour_text("views per hour 80"))

    def test_manual_views_append_and_keep_history(self):
        first = self.repository.append({
            "observation_id": "observation_auto",
            "publication_id": "publication_1",
            "refresh_operation_id": "capture_1",
            "observed_at": "2026-11-23T09:00:00Z",
            "views": None,
            "likes": 6491,
            "comments": 28,
            "shares": None,
            "engagement_rate": None,
            "source": "browser_capture",
            "confidence": "high",
        })[0]
        result = self.service.record_manual_views("relation_1", "publication_1", "15.9万")
        self.assertEqual("SUCCESS", result["status"])
        observation = result["observation"]
        self.assertEqual(159000, observation["views"])
        self.assertIsNone(observation["likes"])
        self.assertIsNone(observation["comments"])
        self.assertEqual(MANUAL_VIEW_SOURCE, observation["source"])
        self.assertEqual(MANUAL_VIEW_CONFIDENCE, observation["confidence"])
        self.assertEqual(round((6491 + 28) / 159000 * 100, 2), observation["engagement_rate"])
        history = self.repository.history("publication_1")
        self.assertEqual(2, len(history))
        self.assertEqual(first["observation_id"], history[0]["observation_id"])
        self.assertEqual(159000, history[1]["views"])
        explicit_zero = self.service.record_manual_views("relation_1", "publication_1", "0")
        self.assertEqual(0, explicit_zero["observation"]["views"])
        self.assertIsNone(explicit_zero["observation"]["engagement_rate"])
        with self.assertRaises(ValueError):
            self.service.record_manual_views("relation_1", "publication_1", "")
        with self.assertRaises(ValueError):
            self.service.record_manual_views("relation_1", "publication_1", "120 VPH")
        self.assertEqual(3, len(self.repository.history("publication_1")))

    def test_later_capture_without_views_does_not_clear_trusted_or_manual_views(self):
        now = datetime(2026, 11, 23, 10, 4, tzinfo=timezone.utc)
        rows = [
            row(observation_id="manual", observed_at="2026-11-23T09:50:00Z", views=159000, source="operator_manual", confidence="high"),
            row(
                observation_id="auto_missing",
                observed_at="2026-11-23T10:04:00Z",
                views=None,
                likes=6491,
                comments=28,
                engagement_rate=None,
                source="browser_capture",
                confidence="high",
                observation_field_provenance="{}",
            ),
        ]
        windows = cpm_windows(rows, now=now)
        expected = compute_cpm(400, 159000)
        self.assertIsNotNone(expected)
        for window_id in ("12h", "24h", "3d"):
            self.assertEqual(expected, windows[window_id]["cpm"], window_id)
            self.assertEqual(159000, windows[window_id]["by_currency"]["BRL"]["views"])
            self.assertEqual(400, windows[window_id]["by_currency"]["BRL"]["cost"])
            self.assertNotEqual(490, windows[window_id]["by_currency"]["BRL"]["cost"])

        later = datetime(2026, 11, 23, 10, 6, tzinfo=timezone.utc)
        replaced = cpm_windows(
            rows + [
                row(
                    observation_id="auto_new",
                    observed_at="2026-11-23T10:05:00Z",
                    views=200000,
                    source="browser_capture",
                    confidence="high",
                    observation_field_provenance='{"views":{"source":"grid","confidence":"medium"}}',
                )
            ],
            now=later,
        )
        self.assertEqual(compute_cpm(400, 200000), replaced["12h"]["cpm"])


if __name__ == "__main__":
    unittest.main()
