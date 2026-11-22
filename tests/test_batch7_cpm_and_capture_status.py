from __future__ import annotations

from datetime import datetime, timezone
import sys
import unittest
from pathlib import Path

APP = Path(__file__).resolve().parents[1] / "app"
if str(APP) not in sys.path:
    sys.path.insert(0, str(APP))

from services.performance_analytics import compute_cpm, cpm_windows


def row(**values):
    base = {
        "campaign_creator_id": "relation_1",
        "campaign_id": "campaign_1",
        "creator_id": "creator_1",
        "publication_id": "publication_1",
        "cost": 200,
        "cost_currency": "USD",
        "creator_quote": 9999,
        "quote_currency": "USD",
        "observation_id": "o1",
        "observed_at": "2026-11-22T00:00:00Z",
        "views": 100000,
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


class Batch7CpmAndCaptureStatusTests(unittest.TestCase):
    def test_cpm_formula_and_empty_cases(self):
        self.assertEqual(2, compute_cpm(200, 100000))
        self.assertIsNone(compute_cpm(None, 100000))
        self.assertIsNone(compute_cpm(200, None))
        self.assertIsNone(compute_cpm(200, 0))
        self.assertIsNone(compute_cpm(0, 100000))

    def test_windows_use_latest_trusted_views_and_ignore_quotes(self):
        now = datetime(2026, 11, 22, 8, 0, tzinfo=timezone.utc)
        rows = [
            row(observation_id="old", observed_at="2026-11-21T08:30:00Z", views=50000),
            row(observation_id="fresh", observed_at="2026-11-22T07:00:00Z", views=100000),
            row(observation_id="low", observed_at="2026-11-22T07:30:00Z", views=1, confidence="low", observation_field_provenance='{"views":{"confidence":"low"}}'),
        ]
        windows = cpm_windows(rows, now=now)
        self.assertEqual(2, windows["12h"]["cpm"])
        self.assertEqual(2, windows["24h"]["cpm"])
        self.assertEqual(2, windows["3d"]["cpm"])
        self.assertEqual(100000, windows["12h"]["by_currency"]["USD"]["views"])
        self.assertNotEqual(9999, windows["12h"]["by_currency"]["USD"]["cost"])
        self.assertEqual(200, windows["12h"]["by_currency"]["USD"]["cost"])

    def test_missing_cost_or_views_and_mixed_currency_stay_empty(self):
        now = datetime(2026, 11, 22, 8, 0, tzinfo=timezone.utc)
        no_cost = cpm_windows([row(cost=None, creator_quote=800)], now=now)
        self.assertIsNone(no_cost["12h"]["cpm"])
        self.assertEqual("CONFIRMED_COST_MISSING", no_cost["12h"]["reason"])
        no_views = cpm_windows([row(views=None, observation_id="x", observed_at="2026-11-22T07:00:00Z")], now=now)
        self.assertIsNone(no_views["12h"]["cpm"])
        self.assertIn(no_views["12h"]["reason"], {"TRUSTED_VIEWS_MISSING", "TRUSTED_VIEWS_INCOMPLETE"})
        mixed = cpm_windows([
            row(campaign_creator_id="r1", publication_id="p1", cost=200, cost_currency="USD", views=100000),
            row(campaign_creator_id="r2", publication_id="p2", cost=100, cost_currency="BRL", views=50000),
        ], now=now)
        self.assertIsNone(mixed["12h"]["cpm"])
        self.assertEqual("MIXED_CURRENCY", mixed["12h"]["reason"])
        self.assertIsNotNone(mixed["12h"]["by_currency"]["USD"]["cpm"])
        self.assertIsNotNone(mixed["12h"]["by_currency"]["BRL"]["cpm"])


if __name__ == "__main__":
    unittest.main()
