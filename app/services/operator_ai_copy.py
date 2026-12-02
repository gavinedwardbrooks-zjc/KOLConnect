from __future__ import annotations

"""Operator-facing AI copy helpers: Simplified Chinese, no internal keys, Shanghai times."""

from datetime import datetime, timezone
from typing import Any, Iterable, Mapping
from zoneinfo import ZoneInfo
import re


SHANGHAI = ZoneInfo("Asia/Shanghai")

OPERATOR_LANGUAGE_INSTRUCTION = (
    "面向操作者的说明文字必须使用通顺的简体中文，不要用达人语言来写这些说明。"
    "不要出现内部字段名、英文 schema 键名或原始 ISO 时间（例如 2026-11-28T08:47:59Z）。"
    "时间一律写成 Asia/Shanghai 可读格式，例如 2026-11-28 16:47；不要写「北京时间」。"
    "JSON 的键名保持英文。"
)

# Internal keys that must never appear in operator-facing sentences.
FIELD_LABELS: dict[str, str] = {
    "average_views": "平均播放量",
    "median_views": "播放量中位数",
    "video_count": "视频数量",
    "recorded_collaboration_count": "已记录合作次数",
    "evidence_level": "证据充分程度",
    "decision_context": "判断背景",
    "freshness": "数据新鲜度",
    "chrome_extension": "浏览器插件",
    "source": "来源",
    "followers": "粉丝数",
    "content_category": "内容类型",
    "missing_information": "缺失信息",
    "suggested_next_actions": "建议下一步",
    "insights": "要点",
    "next_actions": "建议下一步",
    "account_uid": "账号",
    "creator_id": "达人",
    "schema_version": "结构版本",
    "input_fingerprint": "输入指纹",
    "decision_context": "判断背景",
}

_LIMITATION_LABELS: dict[str, str] = {
    "missing_country": "资料里还没有国家/地区",
    "missing_language": "资料里还没有语言",
    "missing_content_category": "资料里还没有内容类型",
}

_ISO_Z_RE = re.compile(
    r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})"
)
_SNAKE_RE = re.compile(r"\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b")
_LIMITATION_RE = re.compile(r"\b(missing_[a-z_]+|account_metrics_missing|account_data_(?:stale|unknown)|account_data_fresh)(?::[A-Za-z0-9_-]+)?")


def shanghai_display(value: object) -> str:
    raw = str(value or "").strip()
    if not raw:
        return ""
    try:
        parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        return raw
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(SHANGHAI).strftime("%Y-%m-%d %H:%M")


def _replace_iso(match: re.Match[str]) -> str:
    return shanghai_display(match.group(0)) or match.group(0)


def humanize_limitation(value: object) -> str:
    raw = str(value or "").strip()
    if not raw:
        return ""
    if raw in _LIMITATION_LABELS:
        return _LIMITATION_LABELS[raw]
    if raw.startswith("missing_"):
        field = raw.split(":", 1)[0][len("missing_"):]
        label = FIELD_LABELS.get(field, field.replace("_", " "))
        return f"资料里还缺少{label}"
    if raw.startswith("account_metrics_missing"):
        return "该账号还没有可用的公开表现数据"
    if raw.startswith("account_data_stale"):
        return "该账号的公开数据已经较旧，建议更新后再判断"
    if raw.startswith("account_data_unknown"):
        return "该账号的数据新鲜度不明"
    return sanitize_operator_text(raw)


def sanitize_operator_text(value: object) -> str:
    text = str(value or "")
    if not text:
        return ""
    text = _ISO_Z_RE.sub(_replace_iso, text)
    text = text.replace("北京时间", "").replace("  ", " ")

    def replace_limitation(match: re.Match[str]) -> str:
        return humanize_limitation(match.group(0))

    text = _LIMITATION_RE.sub(replace_limitation, text)

    def replace_field(match: re.Match[str]) -> str:
        token = match.group(0)
        return FIELD_LABELS.get(token, token.replace("_", " "))

    text = _SNAKE_RE.sub(replace_field, text)
    for key, label in sorted(FIELD_LABELS.items(), key=lambda item: len(item[0]), reverse=True):
        text = re.sub(rf"\b{re.escape(key)}\b", label, text, flags=re.I)
    text = re.sub(r"来源\s+浏览器插件", "来源为浏览器插件", text)
    text = re.sub(r"\bsource\s+浏览器插件\b", "来源为浏览器插件", text, flags=re.I)
    text = re.sub(r"\bsource\s+", "来源 ", text, flags=re.I)
    return text.strip()


def sanitize_operator_fields(payload: Mapping[str, Any] | None, fields: Iterable[str]) -> dict[str, Any]:
    result = dict(payload or {})
    for field in fields:
        value = result.get(field)
        if isinstance(value, list):
            result[field] = [sanitize_operator_text(item) for item in value if str(item or "").strip()]
        elif isinstance(value, str):
            result[field] = sanitize_operator_text(value)
    return result


DECISION_TEXT_FIELDS = ("insights", "next_actions")


def sanitize_decision(decision: Mapping[str, Any] | None) -> dict[str, Any] | None:
    if not isinstance(decision, Mapping):
        return None if decision is None else dict()
    cleaned = sanitize_operator_fields(decision, DECISION_TEXT_FIELDS)
    insights = [item for item in (cleaned.get("insights") or []) if str(item or "").strip()][:3]
    if not insights:
        insights = ["现有记录不足以形成更多可展示的要点。"]
    cleaned["insights"] = insights
    actions = [item for item in (cleaned.get("next_actions") or []) if str(item or "").strip()][:2]
    if actions:
        cleaned["next_actions"] = actions
    elif "next_actions" in cleaned:
        cleaned["next_actions"] = []
    return cleaned


def contains_internal_field_names(value: object) -> bool:
    text = str(value or "")
    if _ISO_Z_RE.search(text):
        return True
    if "北京时间" in text:
        return True
    lowered = text
    for key in FIELD_LABELS:
        if re.search(rf"\b{re.escape(key)}\b", lowered):
            return True
    if _LIMITATION_RE.search(text):
        return True
    return False
