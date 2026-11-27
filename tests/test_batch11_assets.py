from __future__ import annotations

import base64
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "app"
if str(APP) not in sys.path:
    sys.path.insert(0, str(APP))

from services.campaign_asset_store import (  # noqa: E402
    CampaignAssetError,
    campaign_assets_dir,
    resolve_asset_path,
)
from services.campaign_execution_service import CampaignExecutionService  # noqa: E402
from storage.schema import CURRENT_SCHEMA_VERSION, schema_version  # noqa: E402
from storage.sqlite_workbook_store import SQLiteWorkbookStore  # noqa: E402
from test_support.runtime_sandbox import test_runtime_sandbox  # noqa: E402


class Batch11AssetOpenTests(unittest.TestCase):
    def setUp(self):
        self.sandbox = test_runtime_sandbox("batch11_assets")
        runtime = self.sandbox.__enter__()
        self.store = SQLiteWorkbookStore.initialize_empty(runtime.root / "batch11.db")
        with self.store.factory.write_transaction() as connection:
            self.assertEqual(CURRENT_SCHEMA_VERSION, schema_version(connection))
            connection.execute("INSERT INTO products(product_id,name) VALUES ('product','Product')")
            connection.execute("INSERT INTO campaigns(campaign_id,product_id,name) VALUES ('campaign','product','Campaign')")
            connection.execute("INSERT INTO creators(creator_id,name) VALUES ('creator','Creator')")
            connection.execute(
                "INSERT INTO campaign_creators(id,campaign_id,creator_id,stage,updated_at) "
                "VALUES ('relation','campaign','creator','executing','2026-01-01T00:00:00Z')"
            )
        self.service = CampaignExecutionService(lambda: self.store.factory)

    def tearDown(self):
        self.sandbox.__exit__(None, None, None)

    def test_saved_file_gets_open_urls_and_stays_inside_campaign_assets(self):
        payload = base64.b64encode(b"brief notes").decode("ascii")
        brief = self.service.save_brief("campaign", {
            "attachments": [{
                "kind": "file",
                "filename": "notes.txt",
                "mime_type": "text/plain",
                "content_base64": payload,
            }],
            "blocks": [],
        })
        attachment = brief["attachments"][0]
        self.assertEqual("notes.txt", attachment["filename"])
        self.assertTrue(attachment["download_url"].startswith("/api/campaign-assets/"))
        self.assertTrue(attachment["open_url"].endswith("/open"))
        self.assertNotIn("preview_url", attachment)
        path = resolve_asset_path(attachment["storage_key"])
        self.assertIsNotNone(path)
        root = campaign_assets_dir().resolve()
        self.assertTrue(root in path.resolve().parents or path.resolve().parent == root)
        asset = self.service.get_stored_asset(attachment["attachment_id"])
        self.assertEqual(b"brief notes", asset["content"])
        opened = []
        result = self.service.open_stored_asset(attachment["attachment_id"], opener=opened.append)
        self.assertEqual("notes.txt", result["filename"])
        self.assertEqual([path.resolve()], opened)

        image = self.service.save_brief("campaign", {
            "attachments": [{
                "kind": "image",
                "filename": "cover.png",
                "mime_type": "image/png",
                "content_base64": base64.b64encode(b"\x89PNG").decode("ascii"),
            }],
            "blocks": [],
        })
        self.assertTrue(image["attachments"][0]["preview_url"].endswith("?inline=1"))

    def test_content_review_file_can_be_opened_and_traversal_is_rejected(self):
        submission = self.service.create_submission("relation", {
            "content_type": "script",
            "attachments": [{
                "kind": "file",
                "filename": "draft.txt",
                "mime_type": "text/plain",
                "content_base64": base64.b64encode(b"draft").decode("ascii"),
            }],
        })
        attachment = submission["attachments"][0]
        self.assertTrue(attachment["open_url"].endswith("/open"))
        opened = []
        self.service.open_stored_asset(attachment["attachment_id"], opener=opened.append)
        self.assertEqual(1, len(opened))
        self.assertIsNone(resolve_asset_path("../secret.txt"))
        self.assertIsNone(resolve_asset_path("..\\secret.txt"))
        self.assertIsNone(resolve_asset_path("/tmp/secret.txt"))
        with self.assertRaises(CampaignAssetError) as raised:
            self.service.get_stored_asset("missing-asset")
        self.assertEqual("ATTACHMENT_NOT_FOUND", raised.exception.code)


if __name__ == "__main__":
    unittest.main()
