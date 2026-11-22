from __future__ import annotations

from datetime import datetime, timezone
import sys
import unittest
from pathlib import Path

APP = Path(__file__).resolve().parents[1] / "app"
if str(APP) not in sys.path:
    sys.path.insert(0, str(APP))

from services.performance_analytics import compute_cpm, cpm_windows
from services.creator_summary_service import CreatorSummaryService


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
        "observed_at": "2026-11-22T06:16:26Z",
        "views": 779212,
        "likes": 10,
        "comments": 2,
        "shares": None,
        "engagement_rate": 0.01,
        "source": "browser_capture",
        "confidence": "high",
        "observation_field_provenance": '{"views":{"source":"structured_data","confidence":"high"}}',
    }
    base.update(values)
    return base


class Batch8CpmAndSummaryTests(unittest.TestCase):
    def test_field_cost_and_trusted_views_compute_cpm_even_if_another_publication_lacks_views(self):
        now = datetime(2026, 11, 22, 8, 30, tzinfo=timezone.utc)
        rows = [
            row(),
            row(
                publication_id="publication_pending",
                observation_id=None,
                observed_at=None,
                views=None,
                likes=None,
                comments=None,
                engagement_rate=None,
                observation_field_provenance="{}",
            ),
        ]
        windows = cpm_windows(rows, now=now)
        expected = compute_cpm(400, 779212)
        self.assertIsNotNone(expected)
        self.assertEqual(expected, windows["12h"]["cpm"])
        self.assertEqual(expected, windows["24h"]["cpm"])
        self.assertEqual(expected, windows["3d"]["cpm"])
        self.assertEqual(400, windows["12h"]["by_currency"]["BRL"]["cost"])
        self.assertEqual(779212, windows["12h"]["by_currency"]["BRL"]["views"])
        self.assertNotEqual(490, windows["12h"]["by_currency"]["BRL"]["cost"])

    def test_quotes_are_not_cost_and_missing_inputs_stay_empty(self):
        now = datetime(2026, 11, 22, 8, 30, tzinfo=timezone.utc)
        no_cost = cpm_windows([row(cost=None, creator_quote=490)], now=now)
        self.assertIsNone(no_cost["12h"]["cpm"])
        self.assertEqual("CONFIRMED_COST_MISSING", no_cost["12h"]["reason"])
        no_views = cpm_windows([row(views=None, observation_id="x")], now=now)
        self.assertIsNone(no_views["12h"]["cpm"])
        self.assertEqual("TRUSTED_VIEWS_MISSING", no_views["12h"]["reason"])
        mixed = cpm_windows([
            row(campaign_creator_id="r1", publication_id="p1", cost=400, cost_currency="BRL", views=779212),
            row(campaign_creator_id="r2", publication_id="p2", cost=200, cost_currency="USD", views=100000),
        ], now=now)
        self.assertIsNone(mixed["12h"]["cpm"])
        self.assertEqual("MIXED_CURRENCY", mixed["12h"]["reason"])
        self.assertIsNotNone(mixed["12h"]["by_currency"]["BRL"]["cpm"])
        self.assertIsNotNone(mixed["12h"]["by_currency"]["USD"]["cpm"])

    def test_profile_only_summary_is_partial_not_insufficient(self):
        class Repository:
            def getCreatorSummarySourceData(self, creator_id):
                return {
                    "creator": {
                        "creator_id": creator_id,
                        "name": "Mateus Pesce",
                        "platform": "YouTube",
                        "followers": 12000,
                        "insight_level": "insufficient",
                    },
                    "insight": {},
                    "snapshots": [],
                    "campaign_creator_count": 0,
                }

        service = CreatorSummaryService(lambda: Repository())
        result = service.get_creator_summary("creator_one")
        self.assertEqual("partial", result["data_status"])
        self.assertEqual("Mateus Pesce", result["profile"]["name"])
        self.assertIsNone(result["performance"]["average_views"])
        self.assertIsNone(result["performance"]["median_views"])

    def test_empty_summary_stays_insufficient(self):
        class Repository:
            def getCreatorSummarySourceData(self, creator_id):
                return {
                    "creator": {"creator_id": creator_id},
                    "insight": {},
                    "snapshots": [],
                    "campaign_creator_count": 0,
                }

        result = CreatorSummaryService(lambda: Repository()).get_creator_summary("creator_empty")
        self.assertEqual("insufficient", result["data_status"])


if __name__ == "__main__":
    unittest.main()
