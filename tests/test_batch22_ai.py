"""Batch 22: operator-facing Chinese AI copy and campaign/classify/extract assists."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
APP_DIR = ROOT / "app"
if str(APP_DIR) not in sys.path:
    sys.path.insert(0, str(APP_DIR))

from services.creator_ai_decision_service import (  # noqa: E402
    CREATOR_DECISION_OUTPUT_SCHEMA,
    CreatorAIDecisionService,
    DECISION_INSTRUCTION,
)
from services.mail_ai_draft_service import MAIL_DRAFT_INSTRUCTION  # noqa: E402
from services.operator_ai_copy import (  # noqa: E402
    OPERATOR_LANGUAGE_INSTRUCTION,
    contains_internal_field_names,
    humanize_limitation,
    sanitize_decision,
    sanitize_operator_text,
    shanghai_display,
)


class OperatorCopyTests(unittest.TestCase):
    def test_instruction_requires_chinese_operator_text(self) -> None:
        self.assertIn(OPERATOR_LANGUAGE_INSTRUCTION, DECISION_INSTRUCTION)
        self.assertIn(OPERATOR_LANGUAGE_INSTRUCTION, MAIL_DRAFT_INSTRUCTION)
        self.assertIn("简体中文", DECISION_INSTRUCTION)
        self.assertIn("北京时间", DECISION_INSTRUCTION)

    def test_sanitize_strips_field_names_and_iso_z(self) -> None:
        raw = (
            "average_views is low and video_count is missing; "
            "recorded_collaboration_count=0, evidence_level limited, "
            "decision_context empty, freshness 2026-11-28T08:47:59Z, "
            "source chrome_extension."
        )
        cleaned = sanitize_operator_text(raw)
        self.assertFalse(contains_internal_field_names(cleaned))
        self.assertNotIn("2026-11-28T08:47:59Z", cleaned)
        self.assertIn("2026-11-28 16:47", cleaned)
        self.assertIn("平均播放量", cleaned)
        self.assertIn("视频数量", cleaned)
        self.assertNotIn("北京时间", cleaned)
        self.assertEqual("2026-11-28 16:47", shanghai_display("2026-11-28T08:47:59Z"))

    def test_insufficient_decision_has_no_internal_codes(self) -> None:
        decision = CreatorAIDecisionService._insufficient_decision(
            ["missing_country", "account_metrics_missing:acc-1"]
        )
        blob = " ".join(
            [decision["summary"], *decision["missing_information"], *decision["risks"], *decision["suggested_next_actions"]]
        )
        self.assertFalse(contains_internal_field_names(blob))
        self.assertNotIn("missing_country", blob)
        self.assertTrue(any("国家" in item or "地区" in item for item in decision["missing_information"]))

    def test_sanitize_decision_keeps_schema_keys_but_cleans_text(self) -> None:
        cleaned = sanitize_decision({
            "recommendation": "consider",
            "confidence": "medium",
            "summary": "freshness 2026-11-28T08:47:59Z",
            "reasons": ["average_views looks fine"],
            "risks": [],
            "missing_information": ["video_count"],
            "suggested_next_actions": ["review evidence_level"],
        })
        self.assertEqual("consider", cleaned["recommendation"])
        self.assertNotIn("2026-11-28T08:47:59Z", cleaned["summary"])
        self.assertFalse(contains_internal_field_names(cleaned["reasons"][0]))
        self.assertIn("国家", humanize_limitation("missing_country"))


class DecisionSanitizePathTests(unittest.TestCase):
    def test_successful_decision_is_sanitized(self) -> None:
        class Provider:
            def provider_metadata(self):
                return mock.Mock(provider="grok", model="grok-4.7", available=True)

            def generate_structured(self, request, schema):
                self.request = request
                self.schema = schema
                return mock.Mock(
                    value={
                        "recommendation": "consider",
                        "confidence": "medium",
                        "summary": "average_views and freshness 2026-11-28T08:47:59Z",
                        "reasons": ["video_count is recorded"],
                        "risks": [],
                        "missing_information": [],
                        "suggested_next_actions": ["check evidence_level"],
                    },
                    metadata=mock.Mock(
                        provider="grok",
                        model="grok-4.7",
                        trace_id="trace",
                        latency_ms=10,
                        input_schema_version="v",
                        output_schema_version="v",
                        usage=mock.Mock(input_tokens=1, output_tokens=1, total_tokens=2),
                    ),
                )

        provider = Provider()
        service = CreatorAIDecisionService(lambda: mock.Mock(), mock.Mock())
        service._ai_configuration.create_provider = lambda: provider
        service._build_input = lambda *_args, **_kwargs: (
            mock.Mock(
                evidence_level="sufficient",
                fingerprint=lambda: "fp",
                provider_data=lambda: {"creator_id": "c1"},
            ),
            {},
        )
        with mock.patch("services.creator_ai_decision_service.validate_json_schema"), mock.patch.object(
            CreatorAIDecisionService, "_enforce_evidence_policy"
        ):
            result = service.generate_decision("c1", trace_id="trace")
        self.assertEqual("success", result["status"])
        self.assertIs(provider.schema, CREATOR_DECISION_OUTPUT_SCHEMA)
        self.assertFalse(contains_internal_field_names(result["decision"]["summary"]))
        self.assertNotIn("2026-11-28T08:47:59Z", result["decision"]["summary"])


if __name__ == "__main__":
    unittest.main()
