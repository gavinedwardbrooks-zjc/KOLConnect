from __future__ import annotations

"""HTTP adapter for thin, user-confirmed mail assist workflows."""

import re

from services.mail_assist_service import (
    MailAssistError,
    classify_possible_inbound,
    confirm_extracted_terms,
    extract_collaboration_terms,
    follow_up_checklist,
    generate_campaign_initial_drafts,
    list_campaigns_for_assist,
)
from services.mail_inbox_facts import mail_account_identity
from services.mail_send_service import MailSendError


CAMPAIGN_DRAFTS = re.compile(r"^/api/campaigns/([^/]+)/assist/initial-drafts$")
EXTRACT_CONFIRM = "/api/mail/assist/extract/confirm"
EXTRACT = "/api/mail/assist/extract"
CLASSIFY = "/api/mail/assist/classify-possible"
CHECKLIST = "/api/mail/assist/checklist"
CAMPAIGNS = "/api/mail/assist/campaigns"


def _factory(context: dict):
    return context["services"]["get_mail_connection_factory"]()


def _provider_factory(context: dict):
    configuration = context["services"].get("ai_provider_configuration")
    if configuration is None:
        return None
    def factory():
        return configuration.create_provider()
    return factory


def _decorate_mail_account(account: dict) -> dict | None:
    if not isinstance(account, dict):
        return None
    item = dict(account)
    if str(item.get("mail_account_id") or "").strip():
        return item
    try:
        account_id, _identity = mail_account_identity(item)
    except (TypeError, ValueError):
        return None
    item["mail_account_id"] = account_id
    return item


def _usable_mail_accounts(context: dict) -> list[dict]:
    getter = context["services"].get("enabled_mail_accounts")
    raw = getter() if callable(getter) else []
    decorated = []
    for item in raw if isinstance(raw, list) else []:
        resolved = _decorate_mail_account(item)
        if resolved is None:
            continue
        decorated.append(resolved)
    enabled = [item for item in decorated if item.get("enabled")]
    return enabled or decorated


def _default_mail_account(context: dict, payload: dict | None = None) -> dict | None:
    requested = str((payload or {}).get("mail_account_id") or "").strip()
    accounts = _usable_mail_accounts(context)
    if requested:
        for item in accounts:
            if str(item.get("mail_account_id") or "") == requested:
                return item
    return accounts[0] if accounts else None


def handle(handler, request: dict, context: dict) -> bool:
    method = request["method"]
    path = request["path"]
    drafts_match = CAMPAIGN_DRAFTS.fullmatch(path)
    if path not in {EXTRACT, EXTRACT_CONFIRM, CLASSIFY, CHECKLIST, CAMPAIGNS} and not drafts_match:
        return False
    try:
        factory = _factory(context)
        if method == "GET" and path == CAMPAIGNS:
            handler._json({"ok": True, "campaigns": list_campaigns_for_assist(factory)})
            return True
        if method == "GET" and path == CHECKLIST:
            handler._json(follow_up_checklist(factory))
            return True
        if method == "POST" and path == CLASSIFY:
            payload = request["get_payload"]() if callable(request.get("get_payload")) else {}
            if not isinstance(payload, dict):
                payload = {}
            messages = payload.get("messages") or []
            classified = classify_possible_inbound(
                factory,
                messages if isinstance(messages, list) else [],
                provider_factory=_provider_factory(context),
            )
            handler._json({"ok": True, "messages": classified, "auto_kept": False, "auto_dropped": False})
            return True
        if method == "POST" and path == EXTRACT:
            payload = request["get_payload"]() if callable(request.get("get_payload")) else {}
            if not isinstance(payload, dict):
                payload = {}
            result = extract_collaboration_terms(
                factory,
                payload,
                body_text=payload.get("body_text") or payload.get("body") or "",
                provider_factory=_provider_factory(context),
            )
            handler._json({"ok": True, "extraction": result, "business_status_changed": False})
            return True
        if method == "POST" and path == EXTRACT_CONFIRM:
            payload = request["get_payload"]() if callable(request.get("get_payload")) else {}
            if not isinstance(payload, dict):
                payload = {}
            result = confirm_extracted_terms(payload)
            handler._json({"ok": True, "extraction": result, "business_status_changed": False})
            return True
        if drafts_match and method == "POST":
            payload = request["get_payload"]() if callable(request.get("get_payload")) else {}
            if not isinstance(payload, dict):
                payload = {}
            result = generate_campaign_initial_drafts(
                factory,
                drafts_match.group(1),
                templates=context["services"]["mail_templates"],
                mail_send=context["services"]["mail_send"],
                mail_account=_default_mail_account(context, payload),
                auto_send=bool(payload.get("auto_send")),
            )
            handler._json(result)
            return True
        if drafts_match and method == "GET":
            handler._json({"ok": True, "campaign": {"campaign_id": drafts_match.group(1)}, "drafts": []})
            return True
        return False
    except MailAssistError as exc:
        handler._json({"ok": False, "error": exc.code, "message": str(exc)}, status=exc.status)
        return True
    except MailSendError as exc:
        handler._json({"ok": False, "error": getattr(exc, "code", "MAIL_SEND_ERROR"), "message": str(exc)}, status=getattr(exc, "status", 400))
        return True
    except (OSError, RuntimeError, ValueError, TypeError, KeyError) as exc:
        handler._json({"ok": False, "error": str(exc)}, status=400)
        return True
