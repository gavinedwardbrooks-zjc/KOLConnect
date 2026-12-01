from __future__ import annotations

"""Display-only creator-library lookup for inbox rows, keyed by email address."""

from typing import Any, Iterable, Mapping


def normalize_email(value: object) -> str:
    return str(value or "").strip().casefold()


def _merge_hit(index: dict[str, dict[str, str]], email: str, name: str, platform: str, creator_id: str) -> None:
    if not email:
        return
    current = index.setdefault(email, {"creator_name": "", "platform": "", "creator_id": ""})
    if name and not current["creator_name"]:
        current["creator_name"] = name
    if creator_id and not current["creator_id"]:
        current["creator_id"] = creator_id
    platforms = [part.strip() for part in str(current["platform"] or "").split(",") if part.strip()]
    if platform and platform not in platforms:
        platforms.append(platform)
        current["platform"] = ", ".join(platforms)


def build_library_email_index(factory) -> dict[str, dict[str, str]]:
    index: dict[str, dict[str, str]] = {}
    with factory.read_connection() as connection:
        for row in connection.execute(
            "SELECT lower(trim(a.account_email)) AS email, c.name AS creator_name, a.platform, c.creator_id "
            "FROM creator_accounts a "
            "LEFT JOIN creators c ON c.creator_id=a.creator_id "
            "WHERE trim(COALESCE(a.account_email,''))<>''"
        ):
            _merge_hit(
                index,
                normalize_email(row["email"]),
                str(row["creator_name"] or "").strip(),
                str(row["platform"] or "").strip(),
                str(row["creator_id"] or "").strip(),
            )
        for row in connection.execute(
            "SELECT lower(trim(email)) AS email, name, platform, creator_id "
            "FROM creators WHERE trim(COALESCE(email,''))<>''"
        ):
            _merge_hit(
                index,
                normalize_email(row["email"]),
                str(row["name"] or "").strip(),
                str(row["platform"] or "").strip(),
                str(row["creator_id"] or "").strip(),
            )
    return index


def _candidate_emails(message: Mapping[str, Any]) -> list[str]:
    emails: list[str] = []
    for key in ("from_email", "to_email", "matched_creator_email"):
        email = normalize_email(message.get(key))
        if email and email not in emails:
            emails.append(email)
    return emails


def enrich_messages_from_creator_library(
    factory,
    messages: Iterable[Mapping[str, Any]] | None,
) -> list[dict[str, Any]]:
    """Fill visible creator name/platform from the library without changing match_status."""
    items = [dict(item) for item in messages or [] if isinstance(item, Mapping)]
    if factory is None or not items:
        return items
    try:
        index = build_library_email_index(factory)
    except Exception:
        return items
    if not index:
        return items
    for item in items:
        hit = None
        for email in _candidate_emails(item):
            if email in index:
                hit = index[email]
                break
        if not hit:
            continue
        if not str(item.get("matched_creator_name") or "").strip():
            item["matched_creator_name"] = hit["creator_name"]
        if not str(item.get("matched_platform") or "").strip():
            item["matched_platform"] = hit["platform"]
        item["library_creator_id"] = str(item.get("matched_creator_id") or hit["creator_id"] or "")
    return items
