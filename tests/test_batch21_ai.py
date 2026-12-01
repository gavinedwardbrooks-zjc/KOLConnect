"""Batch 21: structured output request shape, reasoning timeouts, and failure logs."""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path
from unittest import mock

import requests

ROOT = Path(__file__).resolve().parents[1]
APP_DIR = ROOT / "app"
if str(APP_DIR) not in sys.path:
    sys.path.insert(0, str(APP_DIR))

from services.ai_provider import AIProviderError, AIProviderErrorCode, AIRequest  # noqa: E402
from services.ai_provider_configuration import AIProviderConfigurationService  # noqa: E402
from services.ai_secret_storage import AISecretStorage  # noqa: E402
from services.openai_compatible_ai_provider import (  # noqa: E402
    OpenAICompatibleAIProvider,
    describe_output_schema,
    supports_json_schema_response_format,
    validate_json_schema,
)
from services.safe_ai_http_transport import (  # noqa: E402
    AIConnectTimeout,
    AIReadTimeout,
    DEFAULT_CONNECT_TIMEOUT,
    REASONING_READ_TIMEOUT,
    SafePinnedHTTPSession,
    is_reasoning_model,
    request_timeouts,
)


API_KEY = "test-secret-key-never-log"
SCHEMA = {
    "type": "object",
    "properties": {
        "decision": {"type": "string", "enum": ["pass", "fail"]},
        "reasons": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["decision"],
    "additionalProperties": False,
}


class Response:
    def __init__(self, status=200, payload=None, *, content=None):
        self.status_code = status
        self._payload = payload
        self.content = content if content is not None else json.dumps(payload or {}).encode()

    def json(self):
        return self._payload


class Session:
    def __init__(self, outcomes):
        self.outcomes = list(outcomes)
        self.calls = []

    def post(self, url, **kwargs):
        self.calls.append((url, kwargs))
        outcome = self.outcomes.pop(0)
        if isinstance(outcome, Exception):
            raise outcome
        return outcome


def success(content='{"decision":"pass"}', usage=None, finish_reason="stop"):
    return Response(200, {
        "choices": [{"message": {"content": content}, "finish_reason": finish_reason}],
        "usage": usage or {"prompt_tokens": 4, "completion_tokens": 2, "total_tokens": 6},
    })


def request(**kwargs):
    payload = dict(
        trace_id="trace_batch21",
        feature="creator_decision",
        instruction="Classify the supplied record.",
        data={"creator_name": "Example"},
        input_schema_version="input-1",
        output_schema_version="m9.1-b-output-v1",
    )
    payload.update(kwargs)
    return AIRequest(**payload)


class _FakeSecretStorage(AISecretStorage):
    def __init__(self, path: Path, profile_id: str = "openai") -> None:
        super().__init__(
            path,
            platform="win32",
            profile_id=profile_id,
            protect_bytes=lambda value: value[::-1].hex(),
            unprotect_bytes=lambda value: bytes.fromhex(value)[::-1],
        )


class StructuredOutputRequestTests(unittest.TestCase):
    def provider(self, outcomes, **kwargs):
        self.session = Session(outcomes)
        self.events = []
        return OpenAICompatibleAIProvider(
            api_key=API_KEY,
            base_url="http://provider.test/v1",
            model=kwargs.pop("model", "grok-4.7"),
            timeout=kwargs.pop("timeout", 30),
            max_retries=kwargs.pop("max_retries", 0),
            session=self.session,
            sleep=kwargs.pop("sleep", lambda _delay: None),
            monotonic=kwargs.pop("monotonic", lambda: 1.0),
            observer=self.events.append,
            trusted_test_endpoint=True,
            provider_name=kwargs.pop("provider_name", "grok"),
            **kwargs,
        )

    def _user_payload(self, call):
        body = call[1]["json"]
        content = body["messages"][1]["content"]
        return body, json.loads(content)

    def test_supported_providers_send_json_schema_and_prompt_fields(self):
        provider = self.provider([success()])
        result = provider.generate_structured(request(), SCHEMA)
        self.assertEqual({"decision": "pass"}, result.value)
        body, user = self._user_payload(self.session.calls[0])
        self.assertEqual("json_schema", body["response_format"]["type"])
        schema_block = body["response_format"]["json_schema"]
        self.assertTrue(schema_block["strict"])
        self.assertEqual(SCHEMA, schema_block["schema"])
        self.assertIn("m9", schema_block["name"])
        self.assertEqual(SCHEMA, user["output_schema"])
        self.assertIn("decision", user["output_fields"])
        self.assertIn("pass", user["output_fields"])
        self.assertIn("fail", user["output_fields"])
        self.assertIn((self.session.calls[0][1]["timeout"][0], self.session.calls[0][1]["timeout"][1]), [
            request_timeouts(30, model="grok-4.7", provider="grok"),
        ])

    def test_unsupported_providers_fall_back_to_json_object_with_schema_in_prompt(self):
        provider = self.provider([success()], provider_name="custom", model="local-model")
        provider.generate_structured(request(), SCHEMA)
        body, user = self._user_payload(self.session.calls[0])
        self.assertEqual({"type": "json_object"}, body["response_format"])
        self.assertEqual(SCHEMA, user["output_schema"])
        self.assertIn("decision", user["output_fields"])
        self.assertFalse(supports_json_schema_response_format("custom"))
        self.assertFalse(supports_json_schema_response_format("qwen"))
        self.assertFalse(supports_json_schema_response_format("openai_compatible"))
        for name in ("claude", "grok", "openai", "gemini", "deepseek"):
            self.assertTrue(supports_json_schema_response_format(name))

    def test_compose_and_polish_paths_use_the_same_structured_request(self):
        provider = self.provider([success('{"decision":"pass"}')])
        polish = request(feature="mail_ai_draft", output_schema_version="mail-draft-v1")
        provider.generate_structured(polish, SCHEMA)
        body, user = self._user_payload(self.session.calls[0])
        self.assertEqual("json_schema", body["response_format"]["type"])
        self.assertEqual(SCHEMA, body["response_format"]["json_schema"]["schema"])
        self.assertEqual(SCHEMA, user["output_schema"])

    def test_local_validation_and_additional_properties_stay_strict(self):
        validate_json_schema({"decision": "pass"}, SCHEMA)
        with self.assertRaises(AIProviderError):
            validate_json_schema({"decision": "pass", "extra": True}, SCHEMA)
        self.assertIn("Do not include any additional properties.", describe_output_schema(SCHEMA))
        self.assertEqual(False, SCHEMA["additionalProperties"])

    def test_markdown_fence_is_only_a_helper_after_json_parse_failure(self):
        provider = self.provider([success('```json\n{"decision":"pass"}\n```')])
        result = provider.generate_structured(request(), SCHEMA)
        self.assertEqual({"decision": "pass"}, result.value)

    def test_schema_rejection_logs_safe_details_not_raw_text_or_secrets(self):
        provider = self.provider([success('{"decision":"maybe"}', finish_reason="stop")])
        with self.assertRaises(AIProviderError) as caught:
            provider.generate_structured(request(), SCHEMA)
        self.assertEqual(AIProviderErrorCode.INVALID_OUTPUT, caught.exception.code)
        event = self.events[-1]
        self.assertEqual("schema_mismatch", event["rejection_category"])
        self.assertTrue(str(event.get("schema_path") or "").startswith("$"))
        self.assertEqual("stop", event["finish_reason"])
        self.assertTrue(event["content_is_string"])
        self.assertEqual(6, event["usage"]["total_tokens"])
        dumped = json.dumps(event)
        self.assertNotIn("maybe", dumped)
        self.assertNotIn(API_KEY, dumped)
        self.assertNotIn("test-secret", dumped)


class ReasoningTimeoutTests(unittest.TestCase):
    def test_reasoning_models_use_short_connect_and_long_read_timeouts(self):
        self.assertTrue(is_reasoning_model("grok-4.7", "grok"))
        self.assertTrue(is_reasoning_model("o3-mini", "openai"))
        self.assertFalse(is_reasoning_model("gpt-6.2-astra", "openai"))
        connect, read = request_timeouts(30, model="grok-4.7", provider="grok")
        self.assertEqual(DEFAULT_CONNECT_TIMEOUT, connect)
        self.assertEqual(REASONING_READ_TIMEOUT, read)
        connect, read = request_timeouts(30, model="gpt-6.2-astra", provider="openai")
        self.assertEqual(DEFAULT_CONNECT_TIMEOUT, connect)
        self.assertEqual(30, read)

    def test_provider_passes_split_timeouts_and_does_not_retry_read_timeout(self):
        session = Session([AIReadTimeout("still generating")])
        slept = []
        provider = OpenAICompatibleAIProvider(
            api_key=API_KEY,
            base_url="http://provider.test/v1",
            model="grok-4.7",
            timeout=30,
            max_retries=2,
            session=session,
            sleep=slept.append,
            monotonic=lambda: 1.0,
            observer=lambda _event: None,
            trusted_test_endpoint=True,
            provider_name="grok",
        )
        with self.assertRaises(AIProviderError) as caught:
            provider.generate_structured(request(), SCHEMA)
        self.assertEqual(AIProviderErrorCode.TIMEOUT, caught.exception.code)
        self.assertEqual("read_timeout", caught.exception.details["rejection_category"])
        self.assertEqual(1, len(session.calls))
        self.assertEqual((DEFAULT_CONNECT_TIMEOUT, REASONING_READ_TIMEOUT), session.calls[0][1]["timeout"])
        self.assertEqual([], slept)

    def test_auto_mode_does_not_treat_generation_read_timeout_as_proxy_failover(self):
        used = {"proxy": False}
        session = SafePinnedHTTPSession(
            network_mode="auto",
            system_proxy_resolver=lambda: used.__setitem__("proxy", True) or ("127.0.0.1", 7897),
        )
        with mock.patch.object(session, "_post_direct", side_effect=AIReadTimeout("still generating")):
            with self.assertRaises(AIReadTimeout):
                session._dispatch("api.x.ai", 443, "/v1/chat/completions", b"{}", {}, 10, 90)
        self.assertFalse(used["proxy"])

    def test_auto_mode_still_fails_over_after_connect_timeout(self):
        used = {"proxy": False}
        session = SafePinnedHTTPSession(
            network_mode="auto",
            system_proxy_resolver=lambda: used.__setitem__("proxy", True) or ("127.0.0.1", 7897),
        )
        with mock.patch.object(session, "_post_direct", side_effect=AIConnectTimeout("connect failed")):
            with mock.patch.object(session, "_post_via_proxy", return_value="via-proxy") as proxied:
                result = session._dispatch("api.x.ai", 443, "/v1/chat/completions", b"{}", {}, 10, 90)
        self.assertEqual("via-proxy", result)
        self.assertTrue(used["proxy"])
        proxied.assert_called_once()


class QwenCatalogTests(unittest.TestCase):
    def setUp(self) -> None:
        import tempfile
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.dir = Path(self.temp.name)

    def _storage(self, provider: str) -> AISecretStorage:
        return _FakeSecretStorage(self.dir / f"{provider}.secret.json", provider)

    def _service(self) -> AIProviderConfigurationService:
        return AIProviderConfigurationService(
            self.dir / "ai_provider.json",
            self._storage("openai"),
            secret_storage_factory=self._storage,
        )

    def test_qwen_is_hidden_unless_selected_or_key_is_configured(self) -> None:
        service = self._service()
        catalog = {item["id"] for item in service.client_configuration()["provider_catalog"]}
        self.assertNotIn("qwen", catalog)
        self.assertIn("grok", catalog)
        service.update({"provider": "qwen", "api_key": "qwen-key", "enabled": True})
        self.assertIn("qwen", {item["id"] for item in service.client_configuration()["provider_catalog"]})
        self.assertTrue(service.client_configuration()["profiles"]["qwen"]["key_configured"])
        service.update({"provider": "openai", "model": "gpt-6.2-astra"})
        self.assertIn("qwen", {item["id"] for item in service.client_configuration()["provider_catalog"]})
        self.assertTrue(self._storage("qwen").is_configured())


if __name__ == "__main__":
    unittest.main()
