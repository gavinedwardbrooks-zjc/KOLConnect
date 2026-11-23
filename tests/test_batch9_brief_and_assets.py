from __future__ import annotations

import base64
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "app"
if str(APP) not in sys.path:
    sys.path.insert(0, str(APP))

from services.ai_provider import AIResponse, AIResponseMetadata, AIUsage
from services.campaign_asset_store import decode_asset_payload, is_http_url
from services.campaign_brief_ai_service import CampaignBriefAiError, CampaignBriefAiService
from services.campaign_execution_service import CampaignExecutionService
from storage.schema import CURRENT_SCHEMA_VERSION, apply_schema_migrations, schema_version
from storage.sqlite_workbook_store import SQLiteWorkbookStore
from test_support.runtime_sandbox import test_runtime_sandbox

NOW = datetime(2026, 11, 23, 8, 45, tzinfo=timezone.utc)


class FakeBriefProvider:
    def __init__(self, output=None, error=None):
        self.output = output or {"blocks": [{"title": "拍摄要求", "body": "自然光"}]}
        self.error = error
        self.calls = []

    def generate_structured(self, request, schema):
        self.calls.append((request, schema))
        if self.error:
            raise self.error
        return AIResponse(
            self.output,
            AIResponseMetadata(
                trace_id=request.trace_id,
                feature=request.feature,
                provider="openai_compatible",
                model="test-model",
                latency_ms=25,
                status="success",
                input_schema_version=request.input_schema_version,
                output_schema_version=request.output_schema_version,
                usage=AIUsage(10, 20, 30),
            ),
        )


class FakeBriefConfiguration:
    def __init__(self, provider=None, *, enabled=True, key_configured=True):
        self.provider = provider or FakeBriefProvider()
        self.enabled = enabled
        self.key_configured = key_configured

    def client_configuration(self):
        return {
            "provider": "openai_compatible",
            "base_url": "https://api.openai.com/v1",
            "model": "test-model",
            "enabled": self.enabled,
            "key_configured": self.key_configured,
        }

    def create_provider(self):
        return self.provider


class Batch9BriefAndAssetsTests(unittest.TestCase):
    def setUp(self):
        self.sandbox = test_runtime_sandbox("batch9_brief")
        runtime = self.sandbox.__enter__()
        self.store = SQLiteWorkbookStore.initialize_empty(runtime.root / "batch9.db")
        with self.store.factory.write_transaction() as connection:
            self.assertEqual(CURRENT_SCHEMA_VERSION, schema_version(connection))
            self.assertGreaterEqual(CURRENT_SCHEMA_VERSION, 12)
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

    def test_legacy_nonempty_fields_become_blocks_and_keep_original_columns(self):
        brief = self.service.save_brief("campaign", {
            "title": "Launch",
            "must_include": "Brand",
            "must_avoid": "guaranteed",
            "platform_guidance": "https://example.com/guide",
            "core_selling_points": "",
        })
        self.assertEqual("Launch", brief["title"])
        self.assertEqual("https://example.com/guide", brief["platform_guidance"])
        titles = [block["title"] for block in brief["blocks"]]
        self.assertIn("Brief 标题", titles)
        self.assertIn("必须包含", titles)
        self.assertIn("禁止表达", titles)
        self.assertNotIn("核心卖点", titles)
        self.assertTrue(any(item.get("link_url") == "https://example.com/guide" for item in brief["attachments"]))
        with self.store.factory.read_connection() as connection:
            self.assertTrue(connection.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='campaign_brief_blocks'"
            ).fetchone())

    def test_saving_custom_blocks_does_not_blank_legacy_columns(self):
        self.service.save_brief("campaign", {"title": "Launch", "must_include": "Brand"})
        updated = self.service.save_brief("campaign", {
            "blocks": [{"title": "拍摄要求", "body": "自然光", "position": 1, "attachments": []}],
            "attachments": [{"kind": "link", "link_url": "https://example.com/mood"}],
        })
        self.assertEqual("Launch", updated["title"])
        self.assertEqual("Brand", updated["must_include"])
        self.assertEqual("拍摄要求", updated["blocks"][0]["title"])
        self.assertEqual("自然光", updated["blocks"][0]["body"])
        self.assertEqual("https://example.com/mood", updated["attachments"][0]["link_url"])

    def test_content_review_accepts_link_attachments(self):
        submission = self.service.create_submission("relation", {
            "content_type": "script",
            "content_reference": "https://example.com/draft",
            "attachments": [{"kind": "link", "link_url": "https://example.com/draft"}],
        })
        self.assertEqual("pending", submission["review_status"])
        self.assertEqual("https://example.com/draft", submission["attachments"][0]["link_url"])

    def test_schema_v11_to_v12_copies_nonempty_brief_fields_only(self):
        with self.store.factory.write_transaction() as connection:
            connection.execute("UPDATE storage_metadata SET value='11' WHERE key='schema_version'")
            connection.execute("DROP TABLE IF EXISTS content_submission_attachments")
            connection.execute("DROP TABLE IF EXISTS campaign_brief_attachments")
            connection.execute("DROP TABLE IF EXISTS campaign_brief_blocks")
            connection.execute(
                "INSERT INTO campaign_briefs(campaign_id,title,must_include,core_selling_points,platform_guidance,created_at,updated_at) "
                "VALUES ('campaign','Keep me','Brand','','https://example.com/guide','2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')"
            )
        with self.store.factory.read_connection() as connection:
            self.assertEqual(CURRENT_SCHEMA_VERSION, apply_schema_migrations(connection))
            titles = [row[0] for row in connection.execute(
                "SELECT title FROM campaign_brief_blocks WHERE campaign_id='campaign' ORDER BY position"
            )]
            self.assertEqual(["Brief 标题", "必须包含"], titles)
            self.assertEqual(
                "Keep me",
                connection.execute("SELECT title FROM campaign_briefs WHERE campaign_id='campaign'").fetchone()[0],
            )
            self.assertEqual(
                "https://example.com/guide",
                connection.execute(
                    "SELECT link_url FROM campaign_brief_attachments WHERE campaign_id='campaign'"
                ).fetchone()[0],
            )

    def test_link_and_file_payloads_stay_honest(self):
        self.assertTrue(is_http_url("https://example.com/a"))
        self.assertFalse(is_http_url("javascript:alert(1)"))
        payload = decode_asset_payload({
            "kind": "file",
            "filename": "notes.txt",
            "mime_type": "text/plain",
            "content_base64": base64.b64encode(b"hello").decode("ascii"),
        })
        self.assertEqual("file", payload["kind"])
        self.assertEqual(b"hello", payload["content"])

    def brief_ai(self, configuration=None):
        return CampaignBriefAiService(self.service, configuration or FakeBriefConfiguration(), now=lambda: NOW)

    def test_brief_ai_requires_attachments_or_links(self):
        provider = FakeBriefProvider()
        with self.assertRaises(CampaignBriefAiError) as raised:
            self.brief_ai(FakeBriefConfiguration(provider)).extract("campaign")
        self.assertEqual("BRIEF_SOURCE_MISSING", raised.exception.code)
        self.assertEqual(0, len(provider.calls))

    def test_brief_ai_prompts_to_configure_or_enable_without_calling_provider(self):
        self.service.save_brief("campaign", {
            "attachments": [{"kind": "link", "link_url": "https://example.com/guide"}],
        })
        provider = FakeBriefProvider()
        with self.assertRaises(CampaignBriefAiError) as unavailable:
            self.brief_ai(FakeBriefConfiguration(provider, key_configured=False)).extract("campaign")
        self.assertEqual("AI_PROVIDER_UNAVAILABLE", unavailable.exception.code)
        with self.assertRaises(CampaignBriefAiError) as disabled:
            self.brief_ai(FakeBriefConfiguration(provider, enabled=False)).extract("campaign")
        self.assertEqual("AI_PROVIDER_DISABLED", disabled.exception.code)
        self.assertEqual(0, len(provider.calls))

    def test_brief_ai_returns_unsaved_draft_and_does_not_change_business_state(self):
        self.service.save_brief("campaign", {
            "title": "Launch",
            "must_include": "Brand",
            "attachments": [{"kind": "link", "link_url": "https://example.com/guide"}],
        })
        provider = FakeBriefProvider()
        result = self.brief_ai(FakeBriefConfiguration(provider)).extract("campaign", trace_id="brief_trace")
        self.assertTrue(result["draft"])
        self.assertFalse(result["saved"])
        self.assertEqual("拍摄要求", result["blocks"][0]["title"])
        self.assertEqual("自然光", result["blocks"][0]["body"])
        self.assertEqual("https://example.com/guide", provider.calls[0][0].data["sources"][0]["url"])
        stored = self.service.get_brief("campaign")
        self.assertEqual("Launch", stored["title"])
        self.assertEqual("Brand", stored["must_include"])
        self.assertNotIn("拍摄要求", [block["title"] for block in stored["blocks"]])
        with self.store.factory.read_connection() as connection:
            stage = connection.execute(
                "SELECT stage FROM campaign_creators WHERE id='relation'"
            ).fetchone()[0]
        self.assertEqual("executing", stage)


if __name__ == "__main__":
    unittest.main()
