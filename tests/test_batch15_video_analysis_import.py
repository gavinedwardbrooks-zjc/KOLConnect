from __future__ import annotations

import shutil
import sys
import unittest
import uuid
from pathlib import Path
from unittest import mock


ROOT = Path(__file__).resolve().parents[1]
APP_DIR = ROOT / "app"
sys.path.insert(0, str(APP_DIR))
sys.path.insert(0, str(ROOT / "tests"))

import app_logging  # noqa: E402

with (
    mock.patch.object(app_logging, "log_event"),
    mock.patch.object(app_logging, "log_error"),
):
    import server  # noqa: E402

from creator_repository import CreatorRepository  # noqa: E402
from test_support.runtime_sandbox import test_artifact_path  # noqa: E402


def _views_for_index(index: int, total: int) -> int:
    if index == 0:
        return 450_000
    if index == total - 1:
        return 12_000
    return 15_000 + index


def _videos(count: int) -> list[dict]:
    return [
        {
            "video_url": f"https://www.instagram.com/reel/batch15_{index:02d}/",
            "video_id": f"batch15_{index:02d}",
            "views": _views_for_index(index, count),
            "likes": 10 + index,
            "comments": 2 + index,
        }
        for index in range(count)
    ]


def _payload(videos: list[dict], video_analysis: dict | None) -> dict:
    return {
        "creator": {
            "creator_name": "INSA",
            "platform": "Instagram",
            "profile_url": "https://www.instagram.com/insa.example/",
            "username": "insa.example",
            "followers": "100000",
        },
        "videos": videos,
        "video_analysis": {} if video_analysis is None else video_analysis,
        "creator_insight": {},
        "content_category": "Lifestyle",
    }


def _summary(count: int, *, minimum: int = 12_000, maximum: int = 450_000) -> dict:
    return {
        "capture_status": "success",
        "valid_views_count": count,
        "average_views": 50_000,
        "median_views": 20_000,
        "summary_validation": {
            "valid_views_count": count,
            "minimum_views": minimum,
            "maximum_views": maximum,
            "average_views": 50_000,
            "median_views": 20_000,
        },
    }


class Batch15VideoAnalysisImportTests(unittest.TestCase):
    def setUp(self) -> None:
        self.root = test_artifact_path("batch15_test", uuid.uuid4().hex)
        self.root.mkdir()
        self.repository = CreatorRepository(self.root / "Creator_Library.xlsx")
        self.log_patcher = mock.patch("creator_repository.log_event")
        self.log_patcher.start()

    def tearDown(self) -> None:
        self.log_patcher.stop()
        shutil.rmtree(self.root, ignore_errors=True)

    def analysis(self, videos: list[dict], video_analysis: dict | None, task_id: str) -> dict:
        return server._extension_analysis_payload(
            _payload(videos, video_analysis),
            {"id": task_id},
            "Instagram|https://www.instagram.com/insa.example/",
        )

    def test_import_keeps_more_than_twenty_videos_and_summary_fields(self) -> None:
        videos = _videos(30)
        analysis = self.analysis(
            videos,
            _summary(30),
            "task_20261128T101500Z_abcd1234",
        )
        self.assertEqual(30, len(analysis["videos"]))
        self.assertEqual(
            [item["video_id"] for item in videos],
            [item["video_id"] for item in analysis["videos"]],
        )
        self.assertEqual(12_000, analysis["videos"][-1]["views"])
        self.assertEqual(450_000, analysis["videos"][0]["views"])
        self.assertEqual(30, analysis["video_analysis"]["valid_views_count"])
        self.assertEqual(30, analysis["video_analysis"]["summary_validation"]["valid_views_count"])
        self.assertEqual(12_000, analysis["video_analysis"]["summary_validation"]["minimum_views"])
        self.assertEqual(450_000, analysis["video_analysis"]["summary_validation"]["maximum_views"])
        self.assertNotIn("sample_size", analysis["video_analysis"])

        saved = self.repository.saveCreator(analysis, extension_action="ADD")
        detail = self.repository.getCreatorDetail(saved["creator_id"])
        stored = detail["analysis"]
        self.assertEqual(30, len(stored["videos"]))
        self.assertEqual("https://www.instagram.com/reel/batch15_29/", stored["videos"][-1]["video_url"])
        self.assertEqual(12_000, stored["videos"][-1]["views"])
        self.assertEqual(30, stored["video_analysis"]["valid_views_count"])
        self.assertEqual(12_000, stored["video_analysis"]["summary_validation"]["minimum_views"])
        self.assertEqual(450_000, stored["video_analysis"]["summary_validation"]["maximum_views"])

    def test_imported_count_follows_capture_and_is_not_fixed_at_thirty(self) -> None:
        analysis = self.analysis(
            _videos(7),
            _summary(7, minimum=1_000, maximum=9_000),
            "task_20261128T101501Z_abcd1235",
        )
        self.assertEqual(7, len(analysis["videos"]))
        self.assertEqual(7, analysis["video_analysis"]["valid_views_count"])
        self.assertEqual(7, analysis["video_analysis"]["summary_validation"]["valid_views_count"])
        saved = self.repository.saveCreator(analysis, extension_action="ADD")
        stored = self.repository.getCreatorDetail(saved["creator_id"])["analysis"]
        self.assertEqual(7, len(stored["videos"]))
        self.assertEqual(7, stored["video_analysis"]["valid_views_count"])

    def test_empty_summary_is_not_filled_with_sample_size_or_hardcoded_thirty(self) -> None:
        videos = _videos(25)
        analysis = self.analysis(videos, {}, "task_20261128T101502Z_abcd1236")
        self.assertEqual(25, len(analysis["videos"]))
        self.assertEqual({}, analysis["video_analysis"])
        self.assertNotIn("sample_size", analysis["video_analysis"])
        self.assertNotIn("valid_views_count", analysis["video_analysis"])


if __name__ == "__main__":
    unittest.main()