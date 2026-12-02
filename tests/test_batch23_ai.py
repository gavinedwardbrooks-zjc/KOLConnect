"""Batch 23: short AI decision cards and remembered auto network path."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import requests

ROOT = Path(__file__).resolve().parents[1]
APP_DIR = ROOT / "app"
if str(APP_DIR) not in sys.path:
    sys.path.insert(0, str(APP_DIR))

from services.ai_provider_configuration import AIProviderConfigurationService  # noqa: E402
from services.ai_secret_storage import AISecretStorage  # noqa: E402
from services.creator_ai_decision_service import (  # noqa: E402
    CREATOR_DECISION_OUTPUT_SCHEMA,
    CREATOR_DECISION_OUTPUT_SCHEMA_VERSION,
    CreatorAIDecisionService,
    DECISION_INSTRUCTION,
)
from services.openai_compatible_ai_provider import validate_json_schema  # noqa: E402
from services.operator_ai_copy import sanitize_decision  # noqa: E402
from services.safe_ai_http_transport import (  # noqa: E402
    AIConnectTimeout,
    AIReadTimeout,
    SafePinnedHTTPSession,
)


class _FakeSecretStorage(AISecretStorage):
    def __init__(self, path: Path, profile_id: str = "openai") -> None:
        super().__init__(
            path,
            platform="win32",
            profile_id=profile_id,
            protect_bytes=lambda value: value[::-1].hex(),
            unprotect_bytes=lambda value: bytes.fromhex(value)[::-1],
        )


class DecisionCardSchemaTests(unittest.TestCase):
    def test_output_schema_is_a_short_card(self) -> None:
        self.assertEqual("m9.1-b-output-v2", CREATOR_DECISION_OUTPUT_SCHEMA_VERSION)
        self.assertEqual(
            ["recommendation", "confidence", "insights"],
            CREATOR_DECISION_OUTPUT_SCHEMA["required"],
        )
        self.assertEqual(3, CREATOR_DECISION_OUTPUT_SCHEMA["properties"]["insights"]["maxItems"])
        self.assertEqual(1, CREATOR_DECISION_OUTPUT_SCHEMA["properties"]["insights"]["minItems"])
        self.assertEqual(2, CREATOR_DECISION_OUTPUT_SCHEMA["properties"]["next_actions"]["maxItems"])
        self.assertNotIn("next_actions", CREATOR_DECISION_OUTPUT_SCHEMA["required"])
        self.assertFalse(CREATOR_DECISION_OUTPUT_SCHEMA["additionalProperties"])
        for retired in ("summary", "reasons", "risks", "missing_information", "suggested_next_actions"):
            self.assertNotIn(retired, CREATOR_DECISION_OUTPUT_SCHEMA["properties"])
        validate_json_schema(
            {
                "recommendation": "consider",
                "confidence": "medium",
                "insights": ["合作历史显示交付周期不稳定。"],
            },
            CREATOR_DECISION_OUTPUT_SCHEMA,
        )
        self.assertIn("Do not restate visible homepage metrics", DECISION_INSTRUCTION)
        self.assertIn("quotes", DECISION_INSTRUCTION)

    def test_insufficient_evidence_stays_local_and_uses_short_copy(self) -> None:
        decision = CreatorAIDecisionService._insufficient_decision(
            ["missing_country", "account_metrics_missing:acc-1"]
        )
        self.assertEqual("insufficient_data", decision["recommendation"])
        self.assertEqual("low", decision["confidence"])
        self.assertEqual(1, len(decision["insights"]))
        self.assertIn("不足", decision["insights"][0])
        self.assertLessEqual(len(decision.get("next_actions") or []), 2)
        validate_json_schema(decision, CREATOR_DECISION_OUTPUT_SCHEMA)

    def test_sanitize_decision_cleans_new_text_fields(self) -> None:
        cleaned = sanitize_decision({
            "recommendation": "consider",
            "confidence": "low",
            "insights": ["average_views 2026-11-28T08:47:59Z", "  ", "third", "fourth"],
            "next_actions": ["review evidence_level", "extra", "ignored"],
        })
        self.assertEqual(3, len(cleaned["insights"]))
        self.assertEqual(2, len(cleaned["next_actions"]))
        self.assertNotIn("2026-11-28T08:47:59Z", cleaned["insights"][0])
        self.assertNotIn("evidence_level", cleaned["next_actions"][0])


class AutoNetworkMemoryTests(unittest.TestCase):
    def test_auto_mode_remembers_and_prefers_last_successful_path(self) -> None:
        used = {"proxy": 0, "direct": 0}
        session = SafePinnedHTTPSession(
            network_mode="auto",
            preferred_auto_path="system",
            system_proxy_resolver=lambda: used.__setitem__("proxy", used["proxy"] + 1) or ("127.0.0.1", 7897),
        )
        with mock.patch.object(session, "_post_via_proxy", return_value="via-proxy") as proxied:
            with mock.patch.object(session, "_post_direct", return_value="via-direct") as direct:
                result = session._dispatch("api.x.ai", 443, "/v1/chat/completions", b"{}", {}, 10, 90)
        self.assertEqual("via-proxy", result)
        self.assertEqual("system", session.last_used_path)
        proxied.assert_called_once()
        direct.assert_not_called()
        self.assertEqual(1, used["proxy"])

    def test_preferred_system_path_falls_back_to_direct_after_connect_failure(self) -> None:
        remembered = []
        session = SafePinnedHTTPSession(
            network_mode="auto",
            preferred_auto_path="system",
            system_proxy_resolver=lambda: ("127.0.0.1", 7897),
            on_auto_success=remembered.append,
        )
        with mock.patch.object(session, "_post_via_proxy", side_effect=AIConnectTimeout("proxy down")):
            with mock.patch.object(session, "_post_direct", return_value="via-direct"):
                result = session._dispatch("api.x.ai", 443, "/v1/chat/completions", b"{}", {}, 10, 90)
        self.assertEqual("via-direct", result)
        self.assertEqual("direct", session.last_used_path)
        self.assertEqual(["direct"], remembered)

    def test_read_timeout_does_not_failover_when_preferred_path_is_system(self) -> None:
        session = SafePinnedHTTPSession(
            network_mode="auto",
            preferred_auto_path="system",
            system_proxy_resolver=lambda: ("127.0.0.1", 7897),
        )
        with mock.patch.object(session, "_post_via_proxy", side_effect=AIReadTimeout("still generating")):
            with mock.patch.object(session, "_post_direct", return_value="via-direct") as direct:
                with self.assertRaises(AIReadTimeout):
                    session._dispatch("api.x.ai", 443, "/v1/chat/completions", b"{}", {}, 10, 90)
        direct.assert_not_called()

    def test_custom_mode_never_uses_remembered_auto_path(self) -> None:
        session = SafePinnedHTTPSession(
            network_mode="custom",
            proxy_address="127.0.0.1:7897",
            preferred_auto_path="direct",
            system_proxy_resolver=lambda: (_ for _ in ()).throw(AssertionError("system proxy must not be used")),
        )
        with mock.patch.object(session, "_post_via_proxy", return_value="via-custom") as proxied:
            with mock.patch.object(session, "_post_direct", return_value="via-direct") as direct:
                result = session._dispatch("api.x.ai", 443, "/v1/chat/completions", b"{}", {}, 10, 90)
        self.assertEqual("via-custom", result)
        direct.assert_not_called()
        proxied.assert_called_once()

    def test_configuration_remembers_path_without_changing_mode_or_model(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        storage = _FakeSecretStorage(root / "grok.secret.json", "grok")

        def factory(provider: str) -> AISecretStorage:
            return _FakeSecretStorage(root / f"{provider}.secret.json", provider)

        service = AIProviderConfigurationService(root / "ai_provider.json", storage, secret_storage_factory=factory)
        service.update({
            "provider": "grok",
            "model": "grok-4.7",
            "enabled": True,
            "network_mode": "auto",
            "api_key": "test-key-not-for-logging",
        })
        before = json.loads((root / "ai_provider.json").read_text(encoding="utf-8"))
        self.assertEqual("auto", before["network_mode"])
        self.assertEqual("grok-4.7", before["profiles"]["grok"]["model"])
        self.assertNotIn("auto_last_successful_path", before)
        service.remember_auto_successful_path("system")
        stored = json.loads((root / "ai_provider.json").read_text(encoding="utf-8"))
        self.assertEqual("system", stored["auto_last_successful_path"])
        self.assertEqual("auto", stored["network_mode"])
        self.assertEqual("grok-4.7", stored["profiles"]["grok"]["model"])
        self.assertEqual("auto", service.client_configuration()["network_mode"])
        self.assertEqual("grok-4.7", service.client_configuration()["model"])
        service.update({"display_name": ""}) if False else service.update({"timeout": 40})
        again = json.loads((root / "ai_provider.json").read_text(encoding="utf-8"))
        self.assertEqual("system", again["auto_last_successful_path"])
        self.assertEqual("auto", again["network_mode"])
        self.assertEqual("grok-4.7", again["profiles"]["grok"]["model"])


if __name__ == "__main__":
    unittest.main()
