from __future__ import annotations

import sys
import unittest
from pathlib import Path

APP = Path(__file__).resolve().parents[1] / "app"
if str(APP) not in sys.path:
    sys.path.insert(0, str(APP))

from dashboard_service import DashboardService  # noqa: E402


class _PublishedCountRepository:
    def __init__(self, records, campaigns):
        self._records = records
        self._campaigns = campaigns

    def get_creators(self):
        return []

    def get_creator_accounts(self):
        return []

    def get_campaign_creator_records(self, creators=None):
        return self._records

    def get_campaigns(self):
        return self._campaigns


class Batch10PublicationCountTests(unittest.TestCase):
    def test_counts_publication_rows_not_a_missing_publish_links_column(self):
        records = [
            {"campaign_id": "campaign_one", "creator_id": "a", "publish_links": None, "publications": [
                {"publication_id": "p1", "actual_publish_url": "https://www.instagram.com/reel/DfpTwF9hRBP/"},
            ]},
            {"campaign_id": "campaign_one", "creator_id": "b", "publish_links": "", "publications": [
                {"publication_id": "p2", "publication_url": "https://www.instagram.com/reel/OTHERCODE1/"},
                {"publication_id": "p3", "publish_link": "https://www.instagram.com/reel/OTHERCODE2/"},
            ]},
            {"campaign_id": "campaign_one", "creator_id": "c"},
        ]
        snapshot = DashboardService(_PublishedCountRepository(
            records,
            [{"campaign_id": "campaign_one", "name": "One", "status": "running", "start_date": "2026-11-01"}],
        )).getV2Snapshot()
        self.assertEqual(3, snapshot["campaigns"][0]["published_count"])

    def test_legacy_publish_links_strings_still_count(self):
        self.assertEqual(1, DashboardService._published_count([
            {"publish_links": "https://example.test/post"},
        ]))
        self.assertEqual(0, DashboardService._published_count([
            {"publish_links": ""},
            {"publish_links": "[]"},
        ]))
        self.assertEqual(2, DashboardService._published_count([
            {"publish_links": ["https://a.test/1", "https://a.test/2"]},
        ]))


if __name__ == "__main__":
    unittest.main()
