from __future__ import annotations

"""Thin, user-confirmed assistive mail workflows. Never auto-sends or changes business status."""

from datetime import datetime, timezone
from typing import Any, Callable, Mapping
from uuid import uuid4

from domain.creator_language import normalize_creator_language
from runtime_paths import atomic_write_json, get_app_data_dir, load_json_with_backup
from services.mail_collaboration import (
    load_preferences,
    possible_inbound_messages,
    shanghai_display,
    visible_message,
)
from services.mail_follow_up_preferences import follow_up_state
from services.mail_inbox_library import build_library_email_index, normalize_email
from services.mail_template_select import select_mail_template
from services.operator_ai_copy import (
    OPERATOR_LANGUAGE_INSTRUCTION,
    sanitize_operator_fields,
    sanitize_operator_text,
)
from services.ai_provider import AIProviderError, AIRequest
from services.openai_compatible_ai_provider import validate_json_schema


ASSIST_SCHEMA = 1
LONG_WAITING_DAYS = 7
CAN_ADVANCE_DAYS = 14

CLASSIFY_SCHEMA = {
    "type": "object",
    "properties": {
        "category": {"type": "string", "enum": ["notification_or_ad", "likely_collaboration"]},
        "reason": {"type": "string", "minLength": 1, "maxLength": 300},
    },
    "required": ["category", "reason"],
    "additionalProperties": False,
}

EXTRACT_SCHEMA = {
    "type": "object",
    "properties": {
        "quote": {"type": "string", "maxLength": 500},
        "deliverables": {"type": "string", "maxLength": 1000},
        "schedule": {"type": "string", "maxLength": 500},
        "notes": {"type": "string", "maxLength": 500},
    },
    "required": ["quote", "deliverables", "schedule"],
    "additionalProperties": False,
}

CLASSIFY_INSTRUCTION = (
    "Classify one inbound email as either an obvious notification/advertisement "
    "or mail that looks like a creator collaboration. "
    + OPERATOR_LANGUAGE_INSTRUCTION
    + " reason must be a short Simplified Chinese sentence. Do not decide to keep or drop the message."
)

EXTRACT_INSTRUCTION = (
    "From the inbound email, extract only quote/price, deliverables, and schedule/dates if they are clearly present. "
    "Leave a field empty when the letter does not state it. Do not invent values. "
    "Do not change any collaboration or business status. "
    + OPERATOR_LANGUAGE_INSTRUCTION
    + " quote, deliverables, and schedule must be concise Simplified Chinese or the original wording if it is a price/date."
)


class MailAssistError(ValueError):
    def __init__(self, code: str, message: str, *, status: int = 400) -> None:
        super().__init__(message)
        self.code = code
        self.status = status


def assist_path():
    return get_app_data_dir() / "mail_assist_pending.json"


def _empty_store() -> dict[str, Any]:
    return {"schema_version": ASSIST_SCHEMA, "classifications": {}, "extractions": {}}


def load_assist_store() -> dict[str, Any]:
    data, _source = load_json_with_backup(assist_path())
    if not isinstance(data, dict):
        return _empty_store()
    store = _empty_store()
    for key in ("classifications", "extractions"):
        raw = data.get(key)
        if isinstance(raw, dict):
            store[key] = raw
    return store


def save_assist_store(store: Mapping[str, Any]) -> dict[str, Any]:
    payload = _empty_store()
    for key in ("classifications", "extractions"):
        raw = store.get(key) or {}
        if isinstance(raw, dict):
            payload[key] = raw
    atomic_write_json(assist_path(), payload)
    return payload


def _campaign_row(factory, campaign_id: object) -> dict[str, Any]:
    normalized = str(campaign_id or "").strip()
    if not normalized:
        raise MailAssistError("CAMPAIGN_ID_REQUIRED", "请选择一个活动。")
    with factory.read_connection() as connection:
        row = connection.execute(
            "SELECT campaign_id,name FROM campaigns WHERE campaign_id=?",
            (normalized,),
        ).fetchone()
    if row is None:
        raise MailAssistError("CAMPAIGN_NOT_FOUND", "找不到该活动。", status=404)
    return dict(row)


def _campaign_creators(factory, campaign_id: str) -> list[dict[str, Any]]:
    with factory.read_connection() as connection:
        rows = connection.execute(
            """
            SELECT c.creator_id, c.name, c.language, c.country, c.email, cc.id AS campaign_creator_id
            FROM campaign_creators cc
            JOIN creators c ON c.creator_id = cc.creator_id
            WHERE cc.campaign_id=?
              AND (cc.archived_at IS NULL OR trim(cc.archived_at)='')
              AND lower(trim(COALESCE(c.status,''))) NOT IN ('archived','rejected')
            ORDER BY c.name COLLATE NOCASE, c.creator_id
            """,
            (campaign_id,),
        ).fetchall()
    library = build_library_email_index(factory)
    result = []
    for row in rows:
        item = dict(row)
        email = normalize_email(item.get("email"))
        if not email:
            for address, info in library.items():
                if str((info or {}).get("creator_id") or "") == str(item["creator_id"]):
                    email = address
                    break
        item["email"] = email
        result.append(item)
    return result


def list_campaigns_for_assist(factory) -> list[dict[str, Any]]:
    with factory.read_connection() as connection:
        rows = connection.execute(
            """
            SELECT campaign_id, name FROM campaigns
            WHERE archived_at IS NULL OR trim(archived_at)=''
            ORDER BY updated_at DESC, name COLLATE NOCASE
            """
        ).fetchall()
    return [dict(row) for row in rows]


def generate_campaign_initial_drafts(
    factory,
    campaign_id: object,
    *,
    templates: Any,
    mail_send: Any,
    mail_account: Mapping[str, Any] | None,
    auto_send: bool = False,
) -> dict[str, Any]:
    """Create one unsent initial draft per campaign creator. Never sends mail."""
    if auto_send:
        raise MailAssistError("AUTO_SEND_FORBIDDEN", "活动初稿不会自动发送，请逐封查看后再发送。")
    campaign = _campaign_row(factory, campaign_id)
    if not mail_account or not mail_account.get("mail_account_id"):
        raise MailAssistError("MAIL_ACCOUNT_REQUIRED", "请先在设置里添加并选择发件邮箱，再生成初稿。")
    catalog = templates.list_templates(draft_type="initial_outreach")
    drafts = []
    skipped = []
    for creator in _campaign_creators(factory, campaign["campaign_id"]):
        email = creator.get("email") or ""
        if not email:
            skipped.append({
                "creator_id": creator["creator_id"],
                "creator_name": creator.get("name") or "",
                "reason": "该达人资料里还没有邮箱，已跳过。",
            })
            continue
        language = creator.get("language") or "en"
        template = select_mail_template(catalog, language=language, country=creator.get("country")) or (
            select_mail_template(catalog, language="en")
        )
        variables = {
            "creator_name": creator.get("name") or "Creator",
            "sender_name": mail_account.get("sender_name") or mail_account.get("name") or "KOLConnect",
            "brand_name": "KOLConnect",
            "campaign_name": campaign.get("name") or "",
            "game_name": "",
            "collaboration_type": "creator",
        }
        subject = f"Collaboration with {variables['creator_name']}"
        body = f"Hello {variables['creator_name']},\n\nWe would like to collaborate on {variables['campaign_name'] or 'our campaign'}.\n"
        template_id = ""
        if template:
            required = {name: variables.get(name, "") for name in (template.get("required_variables") or [])}
            rendered = templates.render(template["template_id"], {**variables, **required})
            subject = rendered["subject"]
            body = rendered["body"]
            template_id = template["template_id"]
        draft = mail_send.create_draft({
            "context_type": "initial",
            "mail_account_id": mail_account["mail_account_id"],
            "from_address": mail_account.get("email") or "",
            "to_addresses": [email],
            "cc_addresses": [],
            "subject": subject,
            "body_text": body,
        })
        drafts.append({
            "draft_id": draft.get("draft_id"),
            "version": draft.get("version"),
            "creator_id": creator["creator_id"],
            "creator_name": creator.get("name") or "",
            "email": email,
            "language": language,
            "canonical_language": normalize_creator_language(language) or language,
            "template_id": template_id,
            "subject": draft.get("subject") or subject,
            "body_text": draft.get("body_text") or body,
            "auto_sent": False,
            "status": "pending_review",
        })
    return {
        "ok": True,
        "campaign_id": campaign["campaign_id"],
        "campaign_name": campaign.get("name") or "",
        "auto_sent": False,
        "drafts": drafts,
        "skipped": skipped,
    }


def _message_key(item: Mapping[str, Any]) -> str:
    return str(item.get("id") or item.get("mail_message_id") or "").strip()


def classify_possible_inbound(
    factory,
    messages: list[Mapping[str, Any]] | None,
    *,
    provider_factory: Callable[[], Any] | None = None,
) -> list[dict[str, Any]]:
    """Attach a simple AI/heuristic pre-class. Never auto-keeps or auto-drops."""
    prefs = load_preferences()
    visible = [dict(item) for item in possible_inbound_messages(factory, messages or []) if visible_message(prefs, item)]
    store = load_assist_store()
    classifications = store.setdefault("classifications", {})
    provider = None
    if provider_factory is not None:
        try:
            provider = provider_factory()
        except Exception:
            provider = None
    for item in visible:
        key = _message_key(item)
        stored = classifications.get(key) if key else None
        if isinstance(stored, dict) and stored.get("category") in {"notification_or_ad", "likely_collaboration"}:
            item["ai_preclass"] = stored.get("category")
            item["ai_preclass_reason"] = sanitize_operator_text(stored.get("reason") or "")
            item["ai_preclass_source"] = stored.get("source") or "saved"
            item["user_decision_required"] = True
            continue
        category = "unclassified"
        reason = "尚未分类，请你决定留下或忽略。"
        source = "pending"
        if provider is not None:
            try:
                request = AIRequest(
                    trace_id=f"assist_classify_{uuid4().hex}",
                    feature="mail_assist_classify",
                    instruction=CLASSIFY_INSTRUCTION,
                    data={
                        "subject": item.get("subject") or "",
                        "from_name": item.get("from_name") or "",
                        "from_email": item.get("from_email") or item.get("correspondent_email") or "",
                    },
                    input_schema_version="batch22-classify-v1",
                    output_schema_version="batch22-classify-v1",
                )
                response = provider.generate_structured(request, CLASSIFY_SCHEMA)
                validate_json_schema(response.value, CLASSIFY_SCHEMA)
                cleaned = sanitize_operator_fields(response.value, ("reason",))
                category = cleaned["category"]
                reason = cleaned.get("reason") or reason
                source = "ai"
                if key:
                    classifications[key] = {"category": category, "reason": reason, "source": source, "status": "pending_user"}
            except (AIProviderError, ValueError, RuntimeError, TypeError, KeyError):
                category = "unclassified"
                reason = "初步分类暂时不可用，请你根据来信内容决定留下或忽略。"
                source = "unavailable"
        item["ai_preclass"] = category
        item["ai_preclass_reason"] = reason
        item["ai_preclass_source"] = source
        item["user_decision_required"] = True
    save_assist_store(store)
    return visible


def extract_collaboration_terms(
    factory,
    message: Mapping[str, Any],
    *,
    body_text: object = "",
    provider_factory: Callable[[], Any] | None = None,
) -> dict[str, Any]:
    key = _message_key(message)
    if not key:
        raise MailAssistError("MAIL_MESSAGE_REQUIRED", "请先选择一封来信。")
    store = load_assist_store()
    existing = store.get("extractions", {}).get(key)
    if isinstance(existing, dict) and existing.get("status") == "confirmed":
        return {**existing, "message_id": key, "business_status_changed": False}
    fields = {"quote": "", "deliverables": "", "schedule": "", "notes": ""}
    source = "empty"
    if provider_factory is not None:
        try:
            provider = provider_factory()
            request = AIRequest(
                trace_id=f"assist_extract_{uuid4().hex}",
                feature="mail_assist_extract",
                instruction=EXTRACT_INSTRUCTION,
                data={
                    "subject": message.get("subject") or "",
                    "from_email": message.get("from_email") or message.get("correspondent_email") or "",
                    "body": str(body_text or "")[:8000],
                },
                input_schema_version="batch22-extract-v1",
                output_schema_version="batch22-extract-v1",
            )
            response = provider.generate_structured(request, EXTRACT_SCHEMA)
            validate_json_schema(response.value, EXTRACT_SCHEMA)
            cleaned = sanitize_operator_fields(response.value, ("quote", "deliverables", "schedule", "notes"))
            fields.update({name: str(cleaned.get(name) or "") for name in fields})
            source = "ai"
        except (AIProviderError, ValueError, RuntimeError, TypeError, KeyError, AttributeError):
            source = "unavailable"
    pending = {
        "message_id": key,
        "status": "pending_confirmation",
        "source": source,
        "business_status_changed": False,
        "confirmed": False,
        **fields,
    }
    store.setdefault("extractions", {})[key] = pending
    save_assist_store(store)
    return pending


def confirm_extracted_terms(payload: Mapping[str, Any]) -> dict[str, Any]:
    key = str(payload.get("message_id") or payload.get("mail_message_id") or "").strip()
    if not key:
        raise MailAssistError("MAIL_MESSAGE_REQUIRED", "请先选择一封来信。")
    store = load_assist_store()
    current = dict(store.get("extractions", {}).get(key) or {})
    confirmed = {
        "message_id": key,
        "quote": sanitize_operator_text(payload.get("quote") if "quote" in payload else current.get("quote") or ""),
        "deliverables": sanitize_operator_text(
            payload.get("deliverables") if "deliverables" in payload else current.get("deliverables") or ""
        ),
        "schedule": sanitize_operator_text(
            payload.get("schedule") if "schedule" in payload else current.get("schedule") or ""
        ),
        "notes": sanitize_operator_text(payload.get("notes") if "notes" in payload else current.get("notes") or ""),
        "status": "confirmed",
        "confirmed": True,
        "business_status_changed": False,
        "campaign_synced": False,
        "updated_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
    }
    store.setdefault("extractions", {})[key] = confirmed
    save_assist_store(store)
    return confirmed


def _with_creator_names(factory, groups: list[dict[str, Any]]) -> list[dict[str, Any]]:
    rows = [dict(group) for group in groups]
    creator_ids = sorted({str(row.get("creator_id") or "").strip() for row in rows if row.get("creator_id")})
    if not creator_ids:
        return rows
    placeholders = ",".join("?" for _creator_id in creator_ids)
    with factory.read_connection() as connection:
        names = {
            str(row["creator_id"]): str(row["name"] or "")
            for row in connection.execute(
                f"SELECT creator_id,name FROM creators WHERE creator_id IN ({placeholders})",
                creator_ids,
            )
        }
    for row in rows:
        row["creator_name"] = names.get(str(row.get("creator_id") or ""), row.get("creator_name") or "")
    return rows


def follow_up_checklist(factory, *, now: datetime | None = None) -> dict[str, Any]:
    groups = _with_creator_names(factory, follow_up_state(factory, now=now))
    needs_reply = []
    long_waiting = []
    can_advance = []
    used = set()

    def stamp(group: Mapping[str, Any]) -> dict[str, Any]:
        return {
            "creator_id": group.get("creator_id"),
            "creator_name": group.get("creator_name") or "",
            "correspondent_email": group.get("correspondent_email"),
            "waiting_for": group.get("waiting_for"),
            "days_waiting": group.get("days_waiting"),
            "last_mail_at": shanghai_display(group.get("last_mail_at")),
            "latest_subject": group.get("latest_subject") or "",
            "latest_mail_message_id": group.get("latest_mail_message_id"),
        }

    def key(group: Mapping[str, Any]) -> tuple:
        return (str(group.get("creator_id") or ""), str(group.get("correspondent_email") or ""))

    for group in groups:
        if group.get("actionability") in {"stopped", "snoozed"}:
            continue
        marker = key(group)
        if group.get("waiting_for") == "me":
            needs_reply.append(stamp(group))
            used.add(marker)
        elif group.get("waiting_for") == "creator" and isinstance(group.get("days_waiting"), int) and group["days_waiting"] >= LONG_WAITING_DAYS:
            long_waiting.append(stamp(group))
            used.add(marker)
    for group in groups:
        if group.get("actionability") in {"stopped", "snoozed"}:
            continue
        marker = key(group)
        if marker in used:
            continue
        days = group.get("days_waiting")
        two_way = (group.get("synced_inbound_count") or 0) > 0 and (group.get("synced_outbound_count") or 0) > 0
        if two_way and group.get("waiting_for") == "creator" and isinstance(days, int) and days < LONG_WAITING_DAYS:
            can_advance.append(stamp(group))
            used.add(marker)
    return {
        "ok": True,
        "needs_reply": needs_reply,
        "long_waiting": long_waiting,
        "can_advance": can_advance,
    }
