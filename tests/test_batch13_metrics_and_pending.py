from __future__ import annotations

from datetime import date, datetime, timezone
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "app"
if str(APP) not in sys.path:
    sys.path.insert(0, str(APP))

from dashboard_service import DashboardService
from repositories.publication_performance_repository import PublicationPerformanceRepository
from services.campaign_execution_service import CampaignExecutionService
from services.performance_analytics import publication_metric_totals_by_relation, publication_trend
from services.publication_tracking_service import (
    MANUAL_VIEW_CONFIDENCE,
    MANUAL_VIEW_SOURCE,
    PublicationTrackingService,
)
from storage.schema import CURRENT_SCHEMA_VERSION, schema_version
from storage.sqlite_workbook_store import SQLiteWorkbookStore
from test_support.runtime_sandbox import test_runtime_sandbox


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


def observation_row(**values):
    base = {
        "campaign_creator_id": "relation_1",
        "campaign_id": "campaign_1",
        "creator_id": "creator_1",
        "publication_id": "publication_1",
        "cost": 400,
        "cost_currency": "BRL",
        "observation_id": "o1",
        "observed_at": "2026-11-27T08:00:00Z",
        "views": 1000,
        "likes": 10,
        "comments": 2,
        "shares": None,
        "engagement_rate": 1.2,
        "source": "browser_capture",
        "confidence": "high",
        "observation_field_provenance": "{}",
    }
    base.update(values)
    return base


class Batch13MetricsAndPendingTests(unittest.TestCase):
    def setUp(self):
        self.sandbox = test_runtime_sandbox("batch13_metrics")
        runtime = self.sandbox.__enter__()
        self.store = SQLiteWorkbookStore.initialize_empty(runtime.root / "batch13.db")
        self.repository = PublicationPerformanceRepository(self.store)
        with self.store.factory.write_transaction() as connection:
            self.assertEqual(CURRENT_SCHEMA_VERSION, schema_version(connection))
            connection.execute("INSERT INTO creators(creator_id,name) VALUES ('creator_1','Creator')")
            connection.execute("INSERT INTO products(product_id,name) VALUES ('product_1','Product')")
            connection.execute("INSERT INTO campaigns(campaign_id,product_id,name,status) VALUES ('campaign_1','product_1','One','running')")
            connection.execute(
                "INSERT INTO campaign_creators(id,campaign_id,creator_id,stage,views,likes,comments,performance_note,next_action,due_date,need_my_decision) "
                "VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                ("relation_1", "campaign_1", "creator_1", "agreed", 999999, 888, 77, "old recap", "Send brief", "2026-11-20", 1),
            )
            connection.execute(
                "INSERT INTO campaign_creator_publish_links("
                "campaign_creator_id,position,publish_link,publication_id,platform,video_id,source) "
                "VALUES (?,?,?,?,?,?,?)",
                ("relation_1", 0, "https://www.instagram.com/reel/DfpTwF9hRBP/", "publication_1", "Instagram", "DfpTwF9hRBP", "manual"),
            )
        self.tracking = PublicationTrackingService(
            _Relations,
            _Campaigns,
            lambda: self.repository,
            clock=lambda: "2026-11-28T10:00:00Z",
        )
        self.execution = CampaignExecutionService(lambda: self.store.factory, today_provider=lambda: date(2026, 11, 28))

    def tearDown(self):
        self.sandbox.__exit__(None, None, None)

    def test_manual_shares_append_recompute_engagement_and_keep_history(self):
        first = self.repository.append({
            "observation_id": "observation_auto",
            "publication_id": "publication_1",
            "refresh_operation_id": "capture_1",
            "observed_at": "2026-11-28T09:00:00Z",
            "views": 2000,
            "likes": 40,
            "comments": 10,
            "shares": None,
            "engagement_rate": 2.5,
            "source": "browser_capture",
            "confidence": "high",
        })[0]
        result = self.tracking.record_manual_shares("relation_1", "publication_1", "1.2千")
        self.assertEqual("SUCCESS", result["status"])
        observation = result["observation"]
        self.assertEqual(1200, observation["shares"])
        self.assertIsNone(observation["views"])
        self.assertIsNone(observation["likes"])
        self.assertIsNone(observation["comments"])
        self.assertEqual(MANUAL_VIEW_SOURCE, observation["source"])
        self.assertEqual(MANUAL_VIEW_CONFIDENCE, observation["confidence"])
        self.assertEqual(round((40 + 10) / 2000 * 100, 2), observation["engagement_rate"])
        history = self.repository.history("publication_1")
        self.assertEqual(2, len(history))
        self.assertEqual(first["observation_id"], history[0]["observation_id"])
        self.assertIsNone(history[0]["shares"])
        with self.assertRaises(ValueError):
            self.tracking.record_manual_shares("relation_1", "publication_1", "")
        with self.assertRaises(ValueError):
            self.tracking.record_manual_shares("relation_1", "publication_1", "120 VPH")

    def test_missing_shares_do_not_block_engagement_or_overwrite_manual_shares(self):
        self.repository.append({
            "observation_id": "manual_shares",
            "publication_id": "publication_1",
            "refresh_operation_id": "manual_1",
            "observed_at": "2026-11-28T09:50:00Z",
            "views": None,
            "likes": None,
            "comments": None,
            "shares": 88,
            "engagement_rate": None,
            "source": "operator_manual",
            "confidence": "high",
        })
        self.repository.append({
            "observation_id": "auto_missing_shares",
            "publication_id": "publication_1",
            "refresh_operation_id": "capture_2",
            "observed_at": "2026-11-28T10:05:00Z",
            "views": 4000,
            "likes": 80,
            "comments": 20,
            "shares": None,
            "engagement_rate": 2.5,
            "source": "browser_capture",
            "confidence": "high",
        })
        trend = publication_trend({
            "publication_id": "publication_1",
            "campaign_creator_id": "relation_1",
            "observations": [
                {
                    "observation_id": "manual_shares",
                    "observed_at": "2026-11-28T09:50:00Z",
                    "views": None, "likes": None, "comments": None, "shares": 88,
                    "engagement_rate": None, "source": "operator_manual", "confidence": "high",
                },
                {
                    "observation_id": "auto_missing_shares",
                    "observed_at": "2026-11-28T10:05:00Z",
                    "views": 4000, "likes": 80, "comments": 20, "shares": None,
                    "engagement_rate": 2.5, "source": "browser_capture", "confidence": "high",
                },
            ],
        })
        self.assertEqual(88, trend["latest_metrics"]["shares"]["value"])
        self.assertEqual(4000, trend["latest_metrics"]["views"]["value"])
        self.assertEqual(2.5, trend["latest_metrics"]["engagement_rate"]["value"])

        totals = publication_metric_totals_by_relation([
            observation_row(
                observation_id="manual_shares", observed_at="2026-11-28T09:50:00Z",
                views=None, likes=None, comments=None, shares=88, engagement_rate=None,
                source="operator_manual",
            ),
            observation_row(
                observation_id="auto_missing_shares", observed_at="2026-11-28T10:05:00Z",
                views=4000, likes=80, comments=20, shares=None, engagement_rate=2.5,
            ),
        ])
        self.assertEqual(4000, totals["relation_1"]["views"])
        self.assertEqual(88, totals["relation_1"]["shares"])
        self.assertEqual(2.5, totals["relation_1"]["engagement_rate"])

    def test_relation_totals_sum_trusted_views_and_require_complete_engagement(self):
        complete = publication_metric_totals_by_relation([
            observation_row(publication_id="publication_1", views=1000, likes=10, comments=2),
            observation_row(
                publication_id="publication_2", campaign_creator_id="relation_1",
                observation_id="o2", views=3000, likes=30, comments=6,
            ),
        ])
        self.assertEqual(4000, complete["relation_1"]["views"])
        self.assertEqual(1.2, complete["relation_1"]["engagement_rate"])

        incomplete = publication_metric_totals_by_relation([
            observation_row(publication_id="publication_1", views=1000, likes=10, comments=2),
            observation_row(
                publication_id="publication_2", campaign_creator_id="relation_1",
                observation_id="o2", views=3000, likes=None, comments=6, engagement_rate=None,
            ),
        ])
        self.assertEqual(4000, incomplete["relation_1"]["views"])
        self.assertIsNone(incomplete["relation_1"]["engagement_rate"])

        later_capture_clears_nothing = publication_metric_totals_by_relation([
            observation_row(observation_id="manual", observed_at="2026-11-28T09:00:00Z", views=159000, likes=10, comments=2, source="operator_manual"),
            observation_row(observation_id="auto", observed_at="2026-11-28T10:00:00Z", views=None, likes=12, comments=3, engagement_rate=None),
        ])
        self.assertEqual(159000, later_capture_clears_nothing["relation_1"]["views"])
        self.assertEqual(round((12 + 3) / 159000 * 100, 2), later_capture_clears_nothing["relation_1"]["engagement_rate"])

    def test_dashboard_performance_ignores_old_campaign_creator_fields(self):
        class Repo:
            def get_creators(self):
                return [{"creator_id": "creator_1", "name": "Creator"}]

            def get_campaign_creator_records(self, _creators):
                return [{
                    "id": "relation_1",
                    "creator_id": "creator_1",
                    "creator_name": "Creator",
                    "campaign_id": "campaign_1",
                    "stage": "completed",
                    "views": 999999,
                    "likes": 888,
                    "comments": 77,
                    "cost": 100,
                    "cost_currency": "USD",
                }]

        without_repo = DashboardService(Repo()).getCooperationPerformance()
        self.assertEqual(999999, without_repo["total_views"])
        service = DashboardService(Repo(), publication_performance_repository=self.repository)
        empty = service.getCooperationPerformance()
        self.assertEqual(0, empty["total_views"])
        self.assertEqual(0.0, empty["top_creators"][0]["total_views"])

        self.repository.append({
            "observation_id": "trusted",
            "publication_id": "publication_1",
            "refresh_operation_id": "manual_views",
            "observed_at": "2026-11-28T09:00:00Z",
            "views": 1500,
            "likes": 15,
            "comments": 5,
            "shares": None,
            "engagement_rate": 1.33,
            "source": "operator_manual",
            "confidence": "high",
        })
        filled = service.getCooperationPerformance()
        self.assertEqual(1500, filled["total_views"])
        self.assertEqual(1500, filled["top_creators"][0]["total_views"])
        self.assertNotEqual(999999, filled["total_views"])

    def test_pending_complete_and_ignore_write_back_collaboration_records(self):
        center = self.execution.action_center()
        self.assertEqual(1, len(center["items"]))
        self.assertEqual("due_action", center["items"][0]["type"])
        self.assertEqual("Send brief", center["items"][0]["next_action"])

        ignored = self.execution.update_execution("relation_1", {"due_date": "", "need_my_decision": False})
        self.assertIsNone(ignored["due_date"])
        self.assertFalse(ignored["need_my_decision"])
        self.assertEqual("Send brief", ignored["next_action"])
        self.assertEqual([], self.execution.action_center()["items"])

        self.execution.update_execution("relation_1", {
            "next_action": "Send brief",
            "due_date": "2026-11-20",
            "need_my_decision": True,
        })
        done = self.execution.update_execution("relation_1", {
            "next_action": "",
            "due_date": "",
            "need_my_decision": False,
        })
        self.assertIsNone(done["next_action"])
        self.assertIsNone(done["due_date"])
        self.assertFalse(done["need_my_decision"])
        self.assertEqual([], self.execution.action_center()["items"])


if __name__ == "__main__":
    unittest.main()
