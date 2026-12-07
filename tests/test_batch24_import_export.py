from __future__ import annotations

import io
import shutil
import sys
import unittest
import uuid
from pathlib import Path
from unittest import mock

from openpyxl import Workbook, load_workbook


ROOT = Path(__file__).resolve().parents[1]
APP_DIR = ROOT / "app"
sys.path.insert(0, str(APP_DIR))
sys.path.insert(0, str(ROOT / "tests"))

from creator_batch_import import (  # noqa: E402
    IGNORED_IMPORT_HEADERS,
    TEMPLATE_HEADERS,
    build_creator_import_template,
    parse_creator_import_workbook,
)
from creator_library_export import CREATOR_EXPORT_HEADERS, build_creator_export_workbook  # noqa: E402
from creator_repository import CreatorRepository  # noqa: E402
from services.creator_service import CreatorService  # noqa: E402
from test_support.runtime_sandbox import test_artifact_path  # noqa: E402


LEGACY_EXPORT_HEADERS = (
    "platform",
    "profile_url",
    "name",
    "country",
    "language",
    "content_category",
    "agency_id",
    "followers",
    "insight_level",
    "status",
    "created_at",
)


class FakeAgencyPort:
    def get_agency(self, agency_id: str) -> dict:
        raise ValueError("未找到 Agency。")


def workbook_bytes(headers: tuple[str, ...] | list[str], rows: list[list[object]]) -> bytes:
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Creators"
    sheet.append(list(headers))
    for row in rows:
        sheet.append(row)
    buffer = io.BytesIO()
    workbook.save(buffer)
    workbook.close()
    return buffer.getvalue()


class Batch24ImportExportTests(unittest.TestCase):
    def setUp(self) -> None:
        self.log_patcher = mock.patch("creator_repository.log_event")
        self.log_patcher.start()
        self.root = test_artifact_path("batch24_import_export", uuid.uuid4().hex)
        self.root.mkdir()
        self.workbook_path = self.root / "Creator_Library.xlsx"
        self.repository = CreatorRepository(self.workbook_path)
        self.service = CreatorService(
            lambda: self.repository,
            lambda: None,
            agency_port_provider=lambda: FakeAgencyPort(),
        )

    def tearDown(self) -> None:
        shutil.rmtree(self.root, ignore_errors=True)
        self.log_patcher.stop()

    def test_blank_template_and_export_omit_reserved_columns(self) -> None:
        for header in ("insight_level", "status", "created_at"):
            self.assertNotIn(header, TEMPLATE_HEADERS)
            self.assertNotIn(header, CREATOR_EXPORT_HEADERS)
            self.assertIn(header, IGNORED_IMPORT_HEADERS)

        template = load_workbook(
            io.BytesIO(build_creator_import_template()),
            read_only=True,
            data_only=True,
        )
        try:
            headers = [cell.value for cell in template.active[1]]
            self.assertEqual(list(TEMPLATE_HEADERS), headers)
            self.assertEqual(1, template.active.max_row)
            for header in ("insight_level", "status", "created_at"):
                self.assertNotIn(header, headers)
        finally:
            template.close()

        exported = load_workbook(
            io.BytesIO(
                build_creator_export_workbook(
                    [
                        {
                            "platform": "Instagram",
                            "profile_url": "https://www.instagram.com/gavin__brooks/",
                            "creator_name": "Gavin Edward Brooks",
                            "country": "cn",
                            "language": "zh",
                            "content_category": "Lifestyle",
                            "agency_id": "",
                            "followers": "1000",
                            "insight_level": "insufficient",
                            "status": "discovered",
                            "created_at": "2026-12-01T08:03:03Z",
                        }
                    ]
                )
            ),
            read_only=True,
            data_only=True,
        )
        try:
            rows = list(exported.active.iter_rows(values_only=True))
            self.assertEqual(
                (
                    "platform",
                    "profile_url",
                    "name",
                    "country",
                    "language",
                    "content_category",
                    "email",
                    "agency_id",
                    "followers",
                ),
                rows[0],
            )
            self.assertEqual(
                (
                    "Instagram",
                    "https://www.instagram.com/gavin__brooks/",
                    "Gavin Edward Brooks",
                    "cn",
                    "zh",
                    "Lifestyle",
                ),
                rows[1][:6],
            )
            self.assertIn(rows[1][6], ("", None))
            self.assertIn(rows[1][7], ("", None))
            self.assertEqual("1000", rows[1][8])
            self.assertNotIn("insight_level", rows[0])
            self.assertNotIn("status", rows[0])
            self.assertNotIn("created_at", rows[0])
            self.assertNotIn("insufficient", rows[1])
            self.assertNotIn("discovered", rows[1])
            self.assertNotIn("2026-12-01T08:03:03Z", rows[1])
        finally:
            exported.close()

    def test_legacy_workbook_columns_are_ignored_and_do_not_overwrite_existing_values(self) -> None:
        created = self.service.import_creator_batch(
            workbook_bytes(
                TEMPLATE_HEADERS,
                [["Instagram", "https://www.instagram.com/gavin__brooks/", "Gavin Edward Brooks", "cn", "zh", "Lifestyle"]],
            )
        )
        self.assertEqual({"total_rows": 1, "created": 1, "skipped_existing": 0}, created)
        record = self.repository.getCreators(include_archived=True)[0]
        creator_id = record["creator_id"]
        original_created_at = record["created_at"]
        self.assertEqual("discovered", record["status"])
        self.assertEqual("insufficient", record["insight_level"])
        self.assertTrue(original_created_at)

        self.repository.updateCreatorStatus(creator_id, "contacted")
        workbook = self.repository._load_workbook()
        creator_row = self.repository._creator_row(workbook["Creators"], creator_id)
        self.repository._upsert_row(
            workbook["Creators"],
            "creator_id",
            creator_id,
            {
                **creator_row,
                "insight_level": "good",
                "created_at": original_created_at,
                "status": "contacted",
            },
        )
        self.repository._save_workbook(workbook)

        before = self.repository.getCreators(include_archived=True)[0]
        self.assertEqual("contacted", before["status"])
        self.assertEqual("good", before["insight_level"])
        self.assertEqual(original_created_at, before["created_at"])

        parsed = parse_creator_import_workbook(
            workbook_bytes(
                LEGACY_EXPORT_HEADERS,
                [[
                    "Instagram",
                    "https://www.instagram.com/gavin__brooks/",
                    "Must Not Apply",
                    "us",
                    "en",
                    "Fashion",
                    "",
                    "999999",
                    "excellent",
                    "rejected",
                    "2020-01-01T00:00:00Z",
                ]],
            )
        )
        self.assertEqual(1, len(parsed))
        for header in ("insight_level", "status", "created_at", "followers"):
            self.assertNotIn(header, parsed[0].values)

        result = self.service.import_creator_batch(
            workbook_bytes(
                LEGACY_EXPORT_HEADERS,
                [[
                    "Instagram",
                    "https://www.instagram.com/gavin__brooks/",
                    "Must Not Apply",
                    "us",
                    "en",
                    "Fashion",
                    "",
                    "999999",
                    "excellent",
                    "rejected",
                    "2020-01-01T00:00:00Z",
                ]],
            )
        )
        self.assertEqual({"total_rows": 1, "created": 0, "skipped_existing": 1}, result)
        after = self.repository.getCreators(include_archived=True)[0]
        self.assertEqual(1, len(self.repository.getCreators(include_archived=True)))
        self.assertEqual("contacted", after["status"])
        self.assertEqual("good", after["insight_level"])
        self.assertEqual(original_created_at, after["created_at"])
        self.assertEqual("Gavin Edward Brooks", after["creator_name"])

    def test_legacy_columns_are_not_applied_to_new_creators(self) -> None:
        result = self.service.import_creator_batch(
            workbook_bytes(
                LEGACY_EXPORT_HEADERS,
                [[
                    "Instagram",
                    "https://www.instagram.com/new_creator_24/",
                    "New Creator",
                    "cn",
                    "zh",
                    "Lifestyle",
                    "",
                    "8888",
                    "excellent",
                    "rejected",
                    "2020-01-01T00:00:00Z",
                ]],
            )
        )
        self.assertEqual({"total_rows": 1, "created": 1, "skipped_existing": 0}, result)
        record = self.repository.getCreators(include_archived=True)[0]
        self.assertEqual("New Creator", record["creator_name"])
        self.assertEqual("discovered", record["status"])
        self.assertEqual("insufficient", record["insight_level"])
        self.assertNotEqual("2020-01-01T00:00:00Z", record["created_at"])
        self.assertNotEqual("8888", str(record.get("followers") or ""))


    def test_export_includes_email_for_reimport(self) -> None:
        self.assertIn("email", CREATOR_EXPORT_HEADERS)
        self.assertIn("email", TEMPLATE_HEADERS)
        exported = build_creator_export_workbook([{
            "platform": "TikTok",
            "profile_url": "https://www.tiktok.com/@email_export",
            "creator_name": "Email Export",
            "country": "US",
            "language": "en",
            "content_category": "Gaming",
            "email": "roundtrip@example.com",
            "agency_id": "agency_one",
            "followers": "1200",
        }])
        workbook = load_workbook(io.BytesIO(exported), read_only=True, data_only=True)
        try:
            headers = [cell.value for cell in workbook.active[1]]
            values = [cell.value for cell in workbook.active[2]]
        finally:
            workbook.close()
        self.assertEqual(list(CREATOR_EXPORT_HEADERS), headers)
        self.assertEqual("roundtrip@example.com", values[headers.index("email")])
        parsed = parse_creator_import_workbook(exported)
        self.assertEqual("roundtrip@example.com", parsed[0].values.get("email"))
        self.assertEqual("agency_one", parsed[0].values.get("agency_id"))


if __name__ == "__main__":
    unittest.main()
