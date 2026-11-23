from __future__ import annotations

"""Extract editable Campaign Brief blocks from user-supplied attachments or links."""

from datetime import datetime, timezone
from typing import Any, Callable
from uuid import uuid4

from services.ai_provider import AIProviderError, AIProviderErrorCode, AIRequest
from services.campaign_asset_store import CampaignAssetError, is_http_url, resolve_asset_path
from services.campaign_execution_service import CampaignExecutionService

FEATURE_NAME = "campaign_brief_extract"
OUTPUT_SCHEMA_VERSION = "campaign-brief-extract-v1"
OUTPUT_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["blocks"],
    "properties": {
        "blocks": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["title", "body"],
                "properties": {
                    "title": {"type": "string"},
                    "body": {"type": "string"},
                },
            },
        }
    },
}
INSTRUCTION = (
    "Extract a Campaign Brief as a list of custom sections. Each section needs a short title "
    "and the corresponding content. Use only information present in the supplied attachments "
    "or links. Do not invent metrics, prices, or obligations. If a section is not supported by "
    "the source, omit it. Return JSON only."
)


class CampaignBriefAiError(RuntimeError):
    def __init__(self, code: str, message: str, *, status: int = 400) -> None:
        super().__init__(message)
        self.code = code
        self.status = status


class CampaignBriefAiService:
    def __init__(
        self,
        execution_service: CampaignExecutionService,
        ai_configuration: Any,
        *,
        now: Callable[[], datetime] | None = None,
    ) -> None:
        self._execution = execution_service
        self._ai_configuration = ai_configuration
        self._now = now or (lambda: datetime.now(timezone.utc))

    def get_capability(self) -> dict[str, Any]:
        configuration_error = None
        try:
            configuration = self._ai_configuration.client_configuration()
        except (ValueError, RuntimeError):
            configuration = {}
            configuration_error = AIProviderErrorCode.UNAVAILABLE.value
        return {
            "enabled": bool(configuration.get("enabled")),
            "key_configured": bool(configuration.get("key_configured")),
            "provider": str(configuration.get("provider") or ""),
            "model": str(configuration.get("model") or ""),
            "selected_endpoint": str(configuration.get("base_url") or ""),
            "error_code": configuration_error,
        }

    def extract(self, campaign_id: str, *, trace_id: str | None = None) -> dict[str, Any]:
        brief = self._execution.get_brief(campaign_id)
        sources = self._source_payload(brief)
        if not sources:
            raise CampaignBriefAiError(
                "BRIEF_SOURCE_MISSING",
                "请先上传 Brief 附件或粘贴链接，再使用 AI 抽取。",
                status=400,
            )
        capability = self.get_capability()
        if not capability.get("key_configured"):
            raise CampaignBriefAiError(
                "AI_PROVIDER_UNAVAILABLE",
                "请先到设置中配置 AI 服务商和 API Key。",
                status=400,
            )
        if not capability.get("enabled"):
            raise CampaignBriefAiError(
                "AI_PROVIDER_DISABLED",
                "AI 未启用，请先到设置中启用所选服务商。",
                status=400,
            )
        request = AIRequest(
            trace_id=str(trace_id or f"brief_{uuid4().hex}")[:128],
            feature=FEATURE_NAME,
            instruction=INSTRUCTION,
            data={"sources": sources},
            input_schema_version=OUTPUT_SCHEMA_VERSION,
            output_schema_version=OUTPUT_SCHEMA_VERSION,
        )
        try:
            provider = self._ai_configuration.create_provider()
            response = provider.generate_structured(request, OUTPUT_SCHEMA)
        except AIProviderError as exc:
            raise CampaignBriefAiError(exc.code.value, str(exc) or "AI 抽取失败。", status=502) from exc
        except (ValueError, RuntimeError) as exc:
            raise CampaignBriefAiError(
                AIProviderErrorCode.UNAVAILABLE.value,
                "AI 抽取失败，请稍后重试。",
                status=502,
            ) from exc
        blocks = self._sanitize_blocks(response.value.get("blocks") if isinstance(response.value, dict) else None)
        if not blocks:
            raise CampaignBriefAiError(
                "AI_PROVIDER_INVALID_OUTPUT",
                "模型没有返回可编辑的 Brief 区块。",
                status=502,
            )
        return {
            "draft": True,
            "saved": False,
            "blocks": blocks,
            "attachments": (brief or {}).get("attachments") or [],
            "provider": response.metadata.provider,
            "model": response.metadata.model,
            "generated_at": self._now().replace(microsecond=0).isoformat().replace("+00:00", "Z"),
            "trace_id": response.metadata.trace_id,
            "capability": capability,
        }

    def _source_payload(self, brief: dict[str, Any] | None) -> list[dict[str, Any]]:
        sources: list[dict[str, Any]] = []
        if not brief:
            return sources
        attachments = list(brief.get("attachments") or [])
        for block in brief.get("blocks") or []:
            attachments.extend(block.get("attachments") or [])
        seen: set[str] = set()
        for item in attachments:
            kind = str(item.get("kind") or "")
            if kind == "link":
                url = str(item.get("link_url") or "").strip()
                if not is_http_url(url) or url in seen:
                    continue
                seen.add(url)
                sources.append({"kind": "link", "url": url})
                continue
            key = str(item.get("storage_key") or "")
            if key and key not in seen:
                seen.add(key)
                snippet = self._read_text_snippet(key)
                sources.append({
                    "kind": kind or "file",
                    "filename": item.get("filename"),
                    "mime_type": item.get("mime_type"),
                    "excerpt": snippet,
                })
        return sources

    @staticmethod
    def _read_text_snippet(storage_key: str) -> str:
        path = resolve_asset_path(storage_key)
        if path is None:
            return ""
        mime_guess = path.suffix.lower()
        if mime_guess not in {".txt", ".md", ".csv", ".json", ".html", ".xml"}:
            return ""
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            return ""
        return text[:8000]

    @staticmethod
    def _sanitize_blocks(raw: object) -> list[dict[str, Any]]:
        if not isinstance(raw, list):
            return []
        blocks = []
        for index, item in enumerate(raw):
            if not isinstance(item, dict):
                continue
            title = str(item.get("title") or "").strip()[:120]
            body = str(item.get("body") or item.get("content") or "").strip()[:8000]
            if not title and not body:
                continue
            blocks.append({"title": title or f"要点 {index + 1}", "body": body, "position": len(blocks) + 1, "attachments": []})
        return blocks
