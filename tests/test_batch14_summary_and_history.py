from __future__ import annotations

import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

APP = Path(__file__).resolve().parents[1] / "app"
if str(APP) not in sys.path:
    sys.path.insert(0, str(APP))

from services.creator_summary_service import CreatorSummaryService
from services.performance_analytics import (
    collaboration_publication_metrics,
    creator_historical_performance,
)


MATEUS_OBSERVATIONS = (
    ("2026-11-22T02:15:52Z", 644398, 47000, None),
    ("2026-11-22T03:59:37Z", 726762, 50000, None),
    ("2026-11-22T05:25:38Z", 766898, 51000, None),
    ("2026-11-22T06:16:26Z", 779212, 51000, 1101),
    ("2026-11-23T00:45:44Z", 1139473, 73000, 1517),
    ("2026-11-23T02:04:31Z", 1156789, 74000, 1529),
)


def mateus_rows(*, duplicate_joins: bool = False, extra_empty_publication: bool = False):
    rows = []
    for index, (observed_at, views, likes, comments) in enumerate(MATEUS_OBSERVATIONS, start=1):
        engagement = None if comments is None else round((likes + comments) / views * 100, 2)
        rows.append({
            "campaign_creator_id": "campaign_creator_028ed253e2414ee2",
            "campaign_id": "campaign_d74f621d54f14817",
            "campaign_name": "Brazil",
            "campaign_status": "running",
            "start_date": "2026-11-01",
            "end_date": "2026-11-30",
            "creator_id": "analysis_task_20261122T021432Z_eaddbfaf",
            "creator_name": "Mateus Pesce",
            "creator_quote": 100,
            "quote_currency": "BRL",
            "cost": 100,
            "cost_currency": "BRL",
            "publication_id": "publication_3c136a0955d2e9ddefa7d408",
            "publication_url": "https://www.youtube.com/shorts/GmT2Hf_R7lU",
            "platform": "YouTube",
            "video_id": "GmT2Hf_R7lU",
            "observation_id": f"observation_{index}",
            "observed_at": observed_at,
            "views": views,
            "likes": likes,
            "comments": comments,
            "shares": None,
            "engagement_rate": engagement,
            "source": "browser_capture",
            "confidence": "high",
            "observation_field_provenance": (
                '{"views":{"source":"browser_capture","confidence":"high"},'
                '"likes":{"source":"browser_capture","confidence":"high"}}'
            ),
        })
    if duplicate_joins:
        rows = rows + [dict(row) for row in rows]
    if extra_empty_publication:
        rows.append({
            "campaign_creator_id": "campaign_creator_028ed253e2414ee2",
            "campaign_id": "campaign_d74f621d54f14817",
            "creator_id": "analysis_task_20261122T021432Z_eaddbfaf",
            "creator_quote": 100,
            "quote_currency": "BRL",
            "cost": 100,
            "cost_currency": "BRL",
            "publication_id": "publication_empty_placeholder",
            "publication_url": "",
            "observation_id": None,
            "observed_at": None,
            "views": None,
            "likes": None,
            "comments": None,
            "shares": None,
            "engagement_rate": None,
            "source": None,
            "confidence": None,
        })
    return rows


class FakeSummaryRepository:
    def __init__(self, data, writes=None):
        self.data = data
        self.writes = writes if writes is not None else []

    def getCreatorSummarySourceData(self, creator_id):
        return dict(self.data, creator={**self.data.get("creator", {}), "creator_id": creator_id})

    def updateCreator(self, *args, **kwargs):
        self.writes.append(("updateCreator", args, kwargs))


class Batch14SummaryAndHistoryTests(unittest.TestCase):
    def test_one_short_with_six_observations_is_not_counted_as_two_or_50900(self):
        history = creator_historical_performance(mateus_rows(duplicate_joins=True))
        self.assertEqual(1, history["publication_count"])
        self.assertEqual(1, history["total_historical_publications"])
        self.assertEqual(1, history["valid_publication_views_count"])
        self.assertEqual(1156789, history["average_latest_views"])
        self.assertNotEqual(50900, history["average_latest_views"])
        self.assertNotEqual(50900.0, history["average_latest_views"])
        # Averaging every observation would not produce the latest trusted views.
        self.assertNotEqual(
            round(sum(item[1] for item in MATEUS_OBSERVATIONS) / len(MATEUS_OBSERVATIONS)),
            history["average_latest_views"],
        )

    def test_collaboration_metrics_use_latest_trusted_views_and_allow_missing_shares(self):
        summary = collaboration_publication_metrics(mateus_rows())
        self.assertEqual(1, summary["publication_count"])
        self.assertEqual(1156789, summary["average_views"])
        self.assertEqual(1, summary["valid_views_count"])
        self.assertEqual(6.53, summary["engagement_rate"])
        self.assertEqual("2026-11-23T02:04:31Z", summary["measured_at"])

    def test_summary_falls_back_to_collaboration_when_plugin_fields_are_empty(self):
        writes = []
        repository = FakeSummaryRepository({
            "creator": {"creator_id": "analysis_task_20261122T021432Z_eaddbfaf", "name": "Mateus Pesce", "quote": "", "email": ""},
            "insight": {"average_views": None, "median_views": None},
            "snapshots": [{"captured_at": "2026-11-22T02:14:32Z", "average_views": None, "median_views": None, "video_count": None}],
            "campaign_creator_count": 1,
            "collaboration_quotes": [{"creator_quote": 100, "quote_currency": "BRL"}],
        }, writes)
        service = CreatorSummaryService(
            lambda: repository,
            now_provider=lambda: datetime(2026, 11, 28, 8, 0, tzinfo=timezone.utc),
            performance_rows_provider=lambda creator_id: mateus_rows(),
        )
        result = service.get_creator_summary("analysis_task_20261122T021432Z_eaddbfaf")
        self.assertEqual("collaboration_publications", result["performance"]["average_views"]["source"])
        self.assertEqual(1156789, result["performance"]["average_views"]["value"])
        self.assertEqual(1, result["performance"]["video_count"]["value"])
        self.assertEqual("collaboration_publications", result["performance"]["video_count"]["source"])
        self.assertIsNone(result["performance"]["median_views"])
        self.assertEqual(6.53, result["performance"]["engagement_rate"]["value"])
        self.assertEqual("", result["profile"]["quote"])
        self.assertEqual([{"currency": "BRL", "amount": 100, "source": "campaign_creators"}], result["collaboration"]["quotes"])
        self.assertIn("publication_performance_observations", result["data_sources"])
        self.assertEqual([], writes)

    def test_plugin_account_performance_is_not_mixed_with_collaboration_numbers(self):
        service = CreatorSummaryService(
            lambda: FakeSummaryRepository({
                "creator": {"creator_id": "creator_one", "name": "Ada", "quote": 80},
                "insight": {},
                "snapshots": [{"captured_at": "2026-11-20T00:00:00Z", "average_views": 50000, "median_views": 40000, "video_count": 12}],
                "campaign_creator_count": 1,
                "collaboration_quotes": [{"creator_quote": 100, "quote_currency": "BRL"}],
            }),
            now_provider=lambda: datetime(2026, 11, 28, 8, 0, tzinfo=timezone.utc),
            performance_rows_provider=lambda creator_id: mateus_rows(),
        )
        result = service.get_creator_summary("creator_one")
        self.assertEqual("creator_snapshot", result["performance"]["average_views"]["source"])
        self.assertEqual(50000, result["performance"]["average_views"]["value"])
        self.assertEqual(12, result["performance"]["video_count"]["value"])
        self.assertIsNone(result["performance"].get("engagement_rate"))
        self.assertEqual(80, result["profile"]["quote"])
        self.assertNotIn("publication_performance_observations", result["data_sources"])

    def test_collaboration_quotes_group_by_currency_without_fx_or_using_cost(self):
        service = CreatorSummaryService(lambda: FakeSummaryRepository({
            "creator": {"creator_id": "creator_one", "name": "Ada", "quote": ""},
            "insight": {},
            "snapshots": [],
            "campaign_creator_count": 3,
            "collaboration_quotes": [
                {"creator_quote": 100, "quote_currency": "BRL"},
                {"creator_quote": 50, "quote_currency": "BRL"},
                {"creator_quote": 200, "quote_currency": "USD"},
                {"creator_quote": 999, "quote_currency": ""},  # still recorded, no FX
            ],
        }))
        result = service.get_creator_summary("creator_one")
        self.assertEqual("", result["profile"]["quote"])
        quotes = {(item["currency"], item["amount"]) for item in result["collaboration"]["quotes"]}
        self.assertEqual({("BRL", 150), ("USD", 200), ("", 999)}, quotes)
        self.assertTrue(all(item["source"] == "campaign_creators" for item in result["collaboration"]["quotes"]))
        self.assertNotIn(1099, [item["amount"] for item in result["collaboration"]["quotes"]])

    def test_empty_plugin_and_empty_publications_do_not_invent_zero_views(self):
        service = CreatorSummaryService(
            lambda: FakeSummaryRepository({
                "creator": {"creator_id": "creator_empty", "name": "Ada"},
                "insight": {},
                "snapshots": [],
                "campaign_creator_count": 0,
                "collaboration_quotes": [],
            }),
            performance_rows_provider=lambda creator_id: [],
        )
        result = service.get_creator_summary("creator_empty")
        self.assertIsNone(result["performance"]["average_views"])
        self.assertIsNone(result["performance"]["video_count"])
        self.assertEqual([], result["collaboration"]["quotes"])


if __name__ == "__main__":
    unittest.main()
