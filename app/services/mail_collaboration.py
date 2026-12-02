from __future__ import annotations

"""Collaboration-only mail selection, in-tool suppression, and creator history.

This module never deletes or modifies the user's real IMAP/Gmail mailboxes.
Official mail_messages.match_status and matched_creator_id are left unchanged.
CURRENT_SCHEMA_VERSION stays 12: suppression lives in a sidecar JSON file.
"""

from datetime import datetime, timezone
from email.message import Message
import re
from typing import Any, Iterable, Mapping

from runtime_paths import atomic_write_json, get_app_data_dir, load_json_with_backup
from services.mail_inbox_library import build_library_email_index, normalize_email


PREFERENCES_SCHEMA = 1
TRUNK = "trunk"
LIBRARY = "library"
POSSIBLE = "possible"
CONFIRMED = "confirmed"
IGNORED = "ignored"
AUTOMATED = "automated"

_AUTOMATED_LOCAL_PARTS = frozenset({
    "noreply", "no-reply", "no_reply", "donotreply", "do-not-reply", "do_not_reply",
    "mailer-daemon", "mailerdaemon", "postmaster", "notifications", "notification",
    "notify", "newsletter", "news", "bounce", "bounces", "mailer", "updates",
    "alert", "alerts", "daemon", "automated", "auto-reply", "autoreply",
    "no-reply-notifications", "support-noreply",
})
_AUTOMATED_LOCAL_PREFIXES = (
    "noreply", "no-reply", "no_reply", "donotreply", "do-not-reply", "notifications",
    "newsletter", "bounce", "mailer-daemon",
)
_AUTOMATED_NAME_MARKERS = (
    "noreply", "no-reply", "no reply", "notification", "newsletter", "mailer-daemon",
    "自动通知", "系统通知", "邮件组",
    "google analytics", "gemini", "instagram", "linkedin", "neon",
)
_LIST_HEADERS = ("list-id", "list-unsubscribe", "list-post", "list-subscribe", "mailing-list")
_BULK_PRECEDENCE = frozenset({"bulk", "list", "junk"})
_SYSTEM_DOMAINS = frozenset({
    "google-analytics.com", "analytics.google.com", "mail.analytics.google.com",
    "gemini.google.com", "ai.google.dev",
    "instagram.com", "mail.instagram.com", "l.instagram.com", "ig.me",
    "linkedin.com", "linkedinmail.com", "e.linkedin.com",
    "neon.tech", "neon.com", "neondb.com",
    "facebookmail.com", "facebook.com",
})
_SYSTEM_NAME_MARKERS = (
    "google analytics", "gemini", "instagram", "linkedin", "neon",
)
_NOTIFICATION_SUBJECT_MARKERS = (
    "verification", "verify your", "security code", "confirmation code", "login code",
    "confirm your email", "verify your email", "one-time code", "otp",
    "product update", "what's new", "whats new", "newsletter", "notification",
    "weekly report", "security alert", "digest", "backup",
    "验证码", "验证你的", "验证您的", "邮箱验证", "产品更新", "系统通知", "备份",
)
_BACKUP_MIGRATION_SUBJECT_MARKERS = (
    "kolconnect-new-pc", "kolconnect-new-pc-migration", "new-pc-migration",
    "migration.zip", "mailbox migration", "mail migration",
    "pc-migration", "data migration", "电脑迁移", "邮箱迁移", "数据迁移", "迁移备份",
)


def _empty_preferences() -> dict[str, Any]:
    return {
        "schema_version": PREFERENCES_SCHEMA,
        "suppressed_message_keys": [],
        "non_collaboration_senders": [],
        "confirmed_senders": [],
    }


def preferences_path():
    return get_app_data_dir() / "mail_collaboration_preferences.json"


def load_preferences() -> dict[str, Any]:
    data, _source = load_json_with_backup(preferences_path())
    if not isinstance(data, dict):
        return _empty_preferences()
    result = _empty_preferences()
    for key in ("suppressed_message_keys", "non_collaboration_senders", "confirmed_senders"):
        raw = data.get(key)
        if isinstance(raw, list):
            result[key] = [str(item).strip() for item in raw if str(item).strip()]
    return result


def save_preferences(preferences: Mapping[str, Any]) -> dict[str, Any]:
    payload = _empty_preferences()
    for key in ("suppressed_message_keys", "non_collaboration_senders", "confirmed_senders"):
        values = preferences.get(key) or []
        payload[key] = list(dict.fromkeys(str(item).strip() for item in values if str(item).strip()))
    atomic_write_json(preferences_path(), payload)
    return payload


def normalize_rfc_id(value: object) -> str:
    return str(value or "").strip().strip("<>").strip()


def message_keys(
    *,
    mail_message_id: object = "",
    rfc_message_id: object = "",
    mailbox_id: object = "",
    uidvalidity: object = "",
    imap_uid: object = "",
    mail_account_id: object = "",
) -> list[str]:
    keys: list[str] = []
    message_id = str(mail_message_id or "").strip()
    if message_id:
        keys.append(f"id:{message_id}")
    rfc = normalize_rfc_id(rfc_message_id)
    account = str(mail_account_id or "").strip()
    if rfc:
        keys.append(f"rfc:{rfc}")
        if account:
            keys.append(f"rfc:{account}:{rfc}")
    mailbox = str(mailbox_id or "").strip()
    validity = str(uidvalidity or "").strip()
    uid = str(imap_uid or "").strip()
    if mailbox and validity and uid:
        keys.append(f"obs:{mailbox}:{validity}:{uid}")
    return list(dict.fromkeys(keys))


def is_suppressed_message(preferences: Mapping[str, Any], keys: Iterable[str]) -> bool:
    blocked = set(preferences.get("suppressed_message_keys") or [])
    return any(key in blocked for key in keys)


def is_non_collaboration_sender(preferences: Mapping[str, Any], email: object) -> bool:
    sender = normalize_email(email)
    blocked = {normalize_email(item) for item in preferences.get("non_collaboration_senders") or []}
    return bool(sender and sender in blocked)


def is_confirmed_sender(preferences: Mapping[str, Any], email: object) -> bool:
    sender = normalize_email(email)
    confirmed = {normalize_email(item) for item in preferences.get("confirmed_senders") or []}
    return bool(sender and sender in confirmed)


def _header(message: Message | None, name: str) -> str:
    if message is None:
        return ""
    return str(message.get(name) or "").strip()


def _domain(email: str) -> str:
    if "@" not in email:
        return ""
    return email.rsplit("@", 1)[1].casefold()


def _domain_or_parent_matches(domain: str, catalog: Iterable[str]) -> bool:
    if not domain:
        return False
    for item in catalog:
        if domain == item or domain.endswith("." + item):
            return True
    return False


def is_backup_or_migration_mail(
    *,
    from_email: object = "",
    from_name: object = "",
    subject: object = "",
    own_addresses: Iterable[str] | None = None,
    message: Message | None = None,
) -> bool:
    """Catch self-sent backups or PC-migration packages that are not collaboration mail."""
    email = normalize_email(from_email)
    name = str(from_name or "").strip().casefold()
    subject_text = str(subject or "").strip().casefold()
    if message is not None and not subject_text:
        subject_text = _header(message, "Subject").casefold()
    haystack = f"{name} {subject_text}"
    if any(marker in haystack for marker in _BACKUP_MIGRATION_SUBJECT_MARKERS):
        return True
    if "migration" in haystack or "migrate" in haystack or "迁移" in haystack:
        if ".zip" in haystack or "backup" in haystack or "备份" in haystack or "kolconnect" in haystack:
            return True
        own = {normalize_email(item) for item in (own_addresses or []) if normalize_email(item)}
        if email and email in own:
            return True
    if (".zip" in haystack or "backup" in haystack or "备份" in haystack) and "kolconnect" in haystack:
        return True
    return False


def is_system_or_notification_mail(
    *,
    from_email: object = "",
    from_name: object = "",
    subject: object = "",
    own_addresses: Iterable[str] | None = None,
    message: Message | None = None,
) -> bool:
    email = normalize_email(from_email)
    name = str(from_name or "").strip().casefold()
    subject_text = str(subject or "").strip().casefold()
    if message is not None and not subject_text:
        subject_text = _header(message, "Subject").casefold()
    if any(marker in name for marker in _SYSTEM_NAME_MARKERS):
        return True
    if _domain_or_parent_matches(_domain(email), _SYSTEM_DOMAINS):
        return True
    if any(marker in subject_text for marker in _NOTIFICATION_SUBJECT_MARKERS):
        return True
    if is_backup_or_migration_mail(
        from_email=from_email,
        from_name=from_name,
        subject=subject_text,
        own_addresses=own_addresses,
        message=message,
    ):
        return True
    own = {normalize_email(item) for item in (own_addresses or []) if normalize_email(item)}
    if email and email in own and ("backup" in subject_text or "备份" in subject_text or "backup" in name):
        return True
    if email and email in own:
        to_values = []
        if message is not None:
            to_values.extend(str(message.get(header) or "") for header in ("To", "Delivered-To"))
        joined = " ".join(to_values).casefold()
        if email in joined and ("backup" in subject_text or "备份" in subject_text):
            return True
    return False


def is_automated_or_list_sender(
    *,
    from_email: object = "",
    from_name: object = "",
    subject: object = "",
    own_addresses: Iterable[str] | None = None,
    message: Message | None = None,
) -> bool:
    email = normalize_email(from_email)
    local = email.split("@", 1)[0] if email else ""
    compact = local.replace(".", "").replace("-", "").replace("_", "")
    if local in _AUTOMATED_LOCAL_PARTS or compact in {part.replace("-", "").replace("_", "") for part in _AUTOMATED_LOCAL_PARTS}:
        return True
    lowered_local = local.casefold()
    if any(lowered_local.startswith(prefix) for prefix in _AUTOMATED_LOCAL_PREFIXES):
        return True
    name = str(from_name or "").strip().casefold()
    if any(marker in name for marker in _AUTOMATED_NAME_MARKERS):
        return True
    if message is not None:
        for header in _LIST_HEADERS:
            if _header(message, header):
                return True
        precedence = _header(message, "Precedence").casefold()
        if precedence in _BULK_PRECEDENCE:
            return True
        auto_submitted = _header(message, "Auto-Submitted").casefold()
        if auto_submitted and auto_submitted not in {"no", "n"}:
            return True
    if is_system_or_notification_mail(
        from_email=from_email,
        from_name=from_name,
        subject=subject,
        own_addresses=own_addresses,
        message=message,
    ):
        return True
    return False


def reference_ids(message: Message | None, *, in_reply_to: object = "", references: object = "") -> list[str]:
    raw = []
    if message is not None:
        raw.append(_header(message, "In-Reply-To"))
        raw.append(_header(message, "References"))
    raw.append(str(in_reply_to or ""))
    raw.append(str(references or ""))
    found: list[str] = []
    for block in raw:
        for token in re.split(r"\s+", block):
            item = normalize_rfc_id(token)
            if item and item not in found:
                found.append(item)
    return found


def kolconnect_outbound_rfc_ids(factory) -> set[str]:
    with factory.read_connection() as connection:
        rows = connection.execute(
            "SELECT rfc_message_id FROM mail_send_attempts WHERE trim(COALESCE(rfc_message_id,''))<>''"
        ).fetchall()
    return {normalize_rfc_id(row[0]) for row in rows if normalize_rfc_id(row[0])}


def classify_message(
    *,
    direction: str,
    from_email: object = "",
    from_name: object = "",
    subject: object = "",
    correspondent_emails: Iterable[object] | None = None,
    in_reply_to: object = "",
    references: object = "",
    message: Message | None = None,
    library_emails: Mapping[str, Any] | None = None,
    outbound_rfc_ids: Iterable[str] | None = None,
    preferences: Mapping[str, Any] | None = None,
    keys: Iterable[str] | None = None,
    own_addresses: Iterable[str] | None = None,
) -> str:
    prefs = preferences or _empty_preferences()
    if keys and is_suppressed_message(prefs, keys):
        return IGNORED
    people = [normalize_email(item) for item in (correspondent_emails or []) if normalize_email(item)]
    sender = normalize_email(from_email)
    if direction == "inbound" and sender and is_non_collaboration_sender(prefs, sender):
        return IGNORED
    if direction == "outbound":
        for email in people:
            if is_non_collaboration_sender(prefs, email):
                return IGNORED
    library = {normalize_email(email) for email in (library_emails or {})}
    outbound_ids = {normalize_rfc_id(item) for item in (outbound_rfc_ids or []) if normalize_rfc_id(item)}
    refs = reference_ids(message, in_reply_to=in_reply_to, references=references)
    if direction == "outbound":
        own_rfc = normalize_rfc_id(message.get("Message-ID") if message is not None else "")
        if own_rfc and own_rfc in outbound_ids:
            return TRUNK
        if any(email in library or is_confirmed_sender(prefs, email) for email in people):
            return LIBRARY
        return AUTOMATED
    if any(item in outbound_ids for item in refs):
        return TRUNK
    if sender and sender in library:
        return LIBRARY
    if any(email in library for email in people):
        return LIBRARY
    if sender and is_confirmed_sender(prefs, sender):
        return CONFIRMED
    if is_automated_or_list_sender(
        from_email=sender,
        from_name=from_name,
        subject=subject,
        own_addresses=own_addresses,
        message=message,
    ):
        return AUTOMATED
    if sender:
        return POSSIBLE
    return AUTOMATED


def should_observe_message(factory, **kwargs: Any) -> bool:
    preferences = kwargs.pop("preferences", None) or load_preferences()
    library = kwargs.pop("library_emails", None)
    if library is None and factory is not None:
        try:
            library = build_library_email_index(factory)
        except Exception:
            library = {}
    outbound = kwargs.pop("outbound_rfc_ids", None)
    if outbound is None and factory is not None:
        try:
            outbound = kolconnect_outbound_rfc_ids(factory)
        except Exception:
            outbound = set()
    category = classify_message(
        library_emails=library,
        outbound_rfc_ids=outbound,
        preferences=preferences,
        **kwargs,
    )
    return category in {TRUNK, LIBRARY, POSSIBLE, CONFIRMED}


def _add_unique(items: list[str], value: str) -> list[str]:
    if value and value not in items:
        items.append(value)
    return items


def suppress_message(keys: Iterable[str]) -> dict[str, Any]:
    preferences = load_preferences()
    stored = list(preferences["suppressed_message_keys"])
    for key in keys:
        _add_unique(stored, str(key).strip())
    preferences["suppressed_message_keys"] = stored
    return save_preferences(preferences)


def mark_sender_not_collaboration(email: object) -> dict[str, Any]:
    preferences = load_preferences()
    sender = normalize_email(email)
    stored = list(preferences["non_collaboration_senders"])
    _add_unique(stored, sender)
    confirmed = [item for item in preferences["confirmed_senders"] if normalize_email(item) != sender]
    preferences["non_collaboration_senders"] = stored
    preferences["confirmed_senders"] = confirmed
    return save_preferences(preferences)


def confirm_sender_collaboration(email: object) -> dict[str, Any]:
    preferences = load_preferences()
    sender = normalize_email(email)
    stored = list(preferences["confirmed_senders"])
    _add_unique(stored, sender)
    blocked = [item for item in preferences["non_collaboration_senders"] if normalize_email(item) != sender]
    preferences["confirmed_senders"] = stored
    preferences["non_collaboration_senders"] = blocked
    return save_preferences(preferences)


def visible_message(preferences: Mapping[str, Any], item: Mapping[str, Any]) -> bool:
    keys = message_keys(
        mail_message_id=item.get("id") or item.get("mail_message_id"),
        rfc_message_id=item.get("rfc_message_id"),
        mailbox_id=item.get("mailbox_id"),
        uidvalidity=item.get("uidvalidity"),
        imap_uid=item.get("imap_uid"),
        mail_account_id=item.get("mail_account_id") or item.get("account_key"),
    )
    if is_suppressed_message(preferences, keys):
        return False
    sender = normalize_email(item.get("from_email") or item.get("correspondent_email"))
    if item.get("direction") == "inbound" and is_non_collaboration_sender(preferences, sender):
        return False
    if item.get("direction") == "outbound":
        recipient = normalize_email(item.get("to_email") or item.get("correspondent_email"))
        if is_non_collaboration_sender(preferences, recipient):
            return False
    return True


def group_follow_up_by_creator(groups: Iterable[Mapping[str, Any]]) -> list[dict[str, Any]]:
    """Display-layer grouping by the person in the library, not by a single mailbox."""
    bundled: dict[str, dict[str, Any]] = {}
    order: list[str] = []
    for item in groups or []:
        if not isinstance(item, Mapping):
            continue
        creator_id = str(item.get("creator_id") or "").strip()
        if not creator_id:
            continue
        current = bundled.get(creator_id)
        if current is None:
            current = dict(item)
            current["correspondent_emails"] = [str(item.get("correspondent_email") or "").strip()]
            bundled[creator_id] = current
            order.append(creator_id)
            continue
        email = str(item.get("correspondent_email") or "").strip()
        emails = list(current.get("correspondent_emails") or [])
        if email and email not in emails:
            emails.append(email)
        current["correspondent_emails"] = emails
        current["correspondent_email"] = "、".join(email for email in emails if email)
        current["synced_inbound_count"] = int(current.get("synced_inbound_count") or 0) + int(item.get("synced_inbound_count") or 0)
        current["synced_outbound_count"] = int(current.get("synced_outbound_count") or 0) + int(item.get("synced_outbound_count") or 0)
        if (item.get("last_mail_at") or "") > (current.get("last_mail_at") or ""):
            for key in (
                "last_mail_at", "latest_subject", "latest_direction", "latest_mail_message_id",
                "latest_mail_account_id", "waiting_for", "days_waiting", "actionability",
            ):
                if key in item:
                    current[key] = item[key]
        if item.get("actionability") == "normal" and current.get("actionability") != "normal":
            current["actionability"] = "normal"
        if item.get("waiting_for") == "me":
            current["waiting_for"] = "me"
    return [bundled[key] for key in order]


def creator_history(factory, creator_id: object, *, preferences: Mapping[str, Any] | None = None) -> list[dict[str, Any]]:
    """Return visible correspondence for one library person, in time order."""
    normalized = str(creator_id or "").strip()
    if not normalized:
        return []
    prefs = preferences or load_preferences()
    index = build_library_email_index(factory)
    emails = {email for email, hit in index.items() if str(hit.get("creator_id") or "") == normalized}
    with factory.read_connection() as connection:
        rows = connection.execute(
            "SELECT m.mail_message_id,m.mail_account_id,m.direction,m.rfc_message_id,m.in_reply_to,"
            "m.reference_ids,m.subject,m.message_at,m.observed_at,m.correspondent_email,"
            "m.match_status,m.matched_creator_id,"
            "(SELECT normalized_address FROM mail_message_addresses a WHERE a.mail_message_id=m.mail_message_id "
            "AND a.role='from' ORDER BY a.position LIMIT 1) AS from_email,"
            "(SELECT normalized_address FROM mail_message_addresses a WHERE a.mail_message_id=m.mail_message_id "
            "AND a.role='to' ORDER BY a.position LIMIT 1) AS to_email "
            "FROM mail_messages m ORDER BY COALESCE(m.message_at,m.observed_at), m.mail_message_id"
        ).fetchall()
    result: list[dict[str, Any]] = []
    for row in rows:
        item = dict(row)
        official = str(item.get("matched_creator_id") or "").strip()
        from_email = normalize_email(item.get("from_email"))
        to_email = normalize_email(item.get("to_email"))
        correspondent = normalize_email(item.get("correspondent_email"))
        display_hit = official == normalized or from_email in emails or to_email in emails or correspondent in emails
        if not display_hit:
            continue
        if not visible_message(prefs, item):
            continue
        result.append(item)
    return result


def possible_inbound_messages(factory, messages: Iterable[Mapping[str, Any]] | None) -> list[dict[str, Any]]:
    preferences = load_preferences()
    try:
        library = build_library_email_index(factory) if factory is not None else {}
        outbound = kolconnect_outbound_rfc_ids(factory) if factory is not None else set()
    except Exception:
        library, outbound = {}, set()
    result: list[dict[str, Any]] = []
    for item in messages or []:
        if not isinstance(item, Mapping):
            continue
        row = dict(item)
        if not visible_message(preferences, row):
            continue
        own_addresses = [
            item for item in (
                row.get("account_email"),
                row.get("to_email"),
                row.get("mailbox_email"),
            )
            if item
        ]
        category = classify_message(
            direction=str(row.get("direction") or "inbound"),
            from_email=row.get("from_email") or row.get("correspondent_email"),
            from_name=row.get("from_name"),
            subject=row.get("subject"),
            correspondent_emails=[row.get("from_email") or row.get("correspondent_email")],
            in_reply_to=row.get("in_reply_to"),
            references=row.get("reference_ids") or row.get("references"),
            library_emails=library,
            outbound_rfc_ids=outbound,
            preferences=preferences,
            own_addresses=own_addresses,
            keys=message_keys(
                mail_message_id=row.get("id") or row.get("mail_message_id"),
                rfc_message_id=row.get("rfc_message_id"),
                imap_uid=row.get("imap_uid"),
                mail_account_id=row.get("mail_account_id") or row.get("account_key"),
            ),
        )
        if category == POSSIBLE:
            row["collaboration_category"] = POSSIBLE
            result.append(row)
    return result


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
    return parsed.astimezone(timezone.utc).astimezone(__import__("zoneinfo").ZoneInfo("Asia/Shanghai")).strftime("%Y-%m-%d %H:%M")


def load_message_record(factory, message_id: object) -> dict[str, Any] | None:
    normalized = str(message_id or "").strip()
    if not normalized or factory is None:
        return None
    with factory.read_connection() as connection:
        row = connection.execute(
            "SELECT m.*, "
            "(SELECT normalized_address FROM mail_message_addresses a WHERE a.mail_message_id=m.mail_message_id "
            "AND a.role='from' ORDER BY a.position LIMIT 1) AS from_email, "
            "(SELECT normalized_address FROM mail_message_addresses a WHERE a.mail_message_id=m.mail_message_id "
            "AND a.role='to' ORDER BY a.position LIMIT 1) AS to_email, "
            "(SELECT mailbox_id FROM mail_message_observations o WHERE o.mail_message_id=m.mail_message_id LIMIT 1) AS mailbox_id, "
            "(SELECT uidvalidity FROM mail_message_observations o WHERE o.mail_message_id=m.mail_message_id LIMIT 1) AS uidvalidity, "
            "(SELECT imap_uid FROM mail_message_observations o WHERE o.mail_message_id=m.mail_message_id LIMIT 1) AS imap_uid "
            "FROM mail_messages m WHERE m.mail_message_id=?",
            (normalized,),
        ).fetchone()
    return dict(row) if row is not None else None


def apply_collaboration_action(factory, payload: Mapping[str, Any]) -> dict[str, Any]:
    action = str(payload.get("action") or "").strip()
    message = load_message_record(factory, payload.get("message_id") or payload.get("mail_message_id"))
    sender = normalize_email(payload.get("sender_email") or payload.get("email") or (message or {}).get("from_email") or (message or {}).get("correspondent_email"))
    if action in {"delete", "ignore"}:
        if message is None:
            raise ValueError("MAIL_MESSAGE_NOT_FOUND")
        prefs = suppress_message(message_keys(
            mail_message_id=message.get("mail_message_id"),
            rfc_message_id=message.get("rfc_message_id"),
            mailbox_id=message.get("mailbox_id"),
            uidvalidity=message.get("uidvalidity"),
            imap_uid=message.get("imap_uid"),
            mail_account_id=message.get("mail_account_id"),
        ))
        return {"ok": True, "action": "delete", "deleted_from_tool": True, "deleted_from_mailbox": False, "preferences": prefs}
    if action in {"not_collaboration", "not-collaboration"}:
        if not sender:
            raise ValueError("MAIL_SENDER_REQUIRED")
        prefs = mark_sender_not_collaboration(sender)
        return {"ok": True, "action": "not_collaboration", "sender_email": sender, "deleted_from_mailbox": False, "preferences": prefs}
    if action in {"confirm", "confirm_collaboration"}:
        if not sender:
            raise ValueError("MAIL_SENDER_REQUIRED")
        prefs = confirm_sender_collaboration(sender)
        return {"ok": True, "action": "confirm", "sender_email": sender, "preferences": prefs}
    raise ValueError("MAIL_ACTION_INVALID")
