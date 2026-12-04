from __future__ import annotations

"""Per-CreatorAccount content analysis storage (SQLite schema v13).

``analysis_data`` keeps one row per Creator and remains the creator-level / CRM
record.  ``account_analysis_data`` keeps one row per CreatorAccount so that
importing or refreshing one social account never overwrites another account's
video analysis on the same Creator.

The legacy workbook projection round-trips ``analysis_json`` through an
openpyxl cell, which silently truncates text at 32,767 characters.  This module
reads and writes SQLite directly so per-account analysis is not truncated, and
recovers the complete top-level values from an already truncated legacy blob.
"""

import json
from typing import Any

ACCOUNT_ANALYSIS_TABLE_SQL = (
    "CREATE TABLE IF NOT EXISTS account_analysis_data ("
    "account_uid TEXT PRIMARY KEY REFERENCES creator_accounts(account_uid) ON DELETE CASCADE, "
    "creator_id TEXT NOT NULL REFERENCES creators(creator_id) ON DELETE RESTRICT, "
    "task_id TEXT, "
    "status_updated_at TEXT, "
    "analysis_json TEXT, "
    "source TEXT, "
    "recovered_from TEXT)"
)
ACCOUNT_ANALYSIS_INDEX_SQL = (
    "CREATE INDEX IF NOT EXISTS idx_account_analysis_creator "
    "ON account_analysis_data(creator_id)"
)
# Creator merge re-parents accounts (UPDATE creator_accounts.creator_id) and then
# deletes the secondary Creator.  Keep the per-account analysis attached to the
# account's current Creator so that delete is not blocked by a stale owner.
ACCOUNT_ANALYSIS_TRIGGER_SQL = (
    "CREATE TRIGGER IF NOT EXISTS trg_account_analysis_follow_account_owner "
    "AFTER UPDATE OF creator_id ON creator_accounts "
    "WHEN NEW.creator_id IS NOT OLD.creator_id "
    "BEGIN "
    "UPDATE account_analysis_data SET creator_id=NEW.creator_id WHERE account_uid=NEW.account_uid; "
    "END"
)


def decode_analysis_json(value: object) -> tuple[dict[str, Any], bool]:
    """Decode an analysis blob.

    Returns ``(analysis, truncated)``.  When the stored text is not valid JSON
    because it was truncated, the complete top-level members (and the complete
    leading elements of a truncated ``videos`` array) are recovered and
    ``truncated`` is True.
    """
    if not isinstance(value, str) or not value.strip():
        return {}, False
    try:
        data = json.loads(value)
        return (data if isinstance(data, dict) else {}), False
    except json.JSONDecodeError:
        return _recover_truncated_object(value), True


def _recover_truncated_object(text: str) -> dict[str, Any]:
    decoder = json.JSONDecoder()
    result: dict[str, Any] = {}
    index = 0
    length = len(text)
    while index < length and text[index] in " \r\n\t":
        index += 1
    if index >= length or text[index] != "{":
        return result
    index += 1
    while index < length:
        while index < length and text[index] in " \r\n\t,":
            index += 1
        if index >= length or text[index] == "}":
            break
        try:
            key, index = decoder.raw_decode(text, index)
        except json.JSONDecodeError:
            break
        if not isinstance(key, str):
            break
        while index < length and text[index] in " \r\n\t":
            index += 1
        if index >= length or text[index] != ":":
            break
        index += 1
        while index < length and text[index] in " \r\n\t":
            index += 1
        try:
            value, index = decoder.raw_decode(text, index)
        except json.JSONDecodeError:
            if key == "videos" and index < length and text[index] == "[":
                result[key] = _recover_truncated_array(text, index + 1)
            break
        result[key] = value
    return result


def _recover_truncated_array(text: str, index: int) -> list[Any]:
    decoder = json.JSONDecoder()
    items: list[Any] = []
    length = len(text)
    while index < length:
        while index < length and text[index] in " \r\n\t,":
            index += 1
        if index >= length or text[index] == "]":
            break
        try:
            value, index = decoder.raw_decode(text, index)
        except json.JSONDecodeError:
            break
        items.append(value)
    return items


def table_exists(connection, name: str) -> bool:
    return connection.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (name,)
    ).fetchone() is not None


def snapshot_videos_for_account(connection, creator_id: str, account_uid: str) -> list[dict[str, Any]]:
    """Videos captured in the newest snapshot of one account that has videos."""
    snapshots = connection.execute(
        "SELECT snapshot_id FROM creator_snapshots WHERE creator_id=? AND account_uid=? "
        "ORDER BY captured_at DESC, rowid DESC",
        (creator_id, account_uid),
    ).fetchall()
    for snapshot in snapshots:
        rows = connection.execute(
            "SELECT video_url, views, likes, comments, captured_at FROM video_snapshots "
            "WHERE snapshot_id=? ORDER BY rowid",
            (snapshot[0],),
        ).fetchall()
        if rows:
            return [
                {
                    "video_url": row[0] or "",
                    "views": row[1],
                    "likes": row[2],
                    "comments": row[3],
                    "captured_at": row[4] or "",
                }
                for row in rows
            ]
    return []


def _account_belongs_to_creator(connection, creator_id: str, account_uid: str) -> bool:
    return connection.execute(
        "SELECT 1 FROM creator_accounts WHERE account_uid=? AND creator_id=?",
        (account_uid, creator_id),
    ).fetchone() is not None


def backfill_account_analysis_from_legacy(connection) -> int:
    """Attach each creator-level analysis row to the account_uid stored on it.

    Rows without an account_uid, or whose account_uid is not an account of the
    same Creator, stay creator-level only.  No account identity is invented.
    """
    inserted = 0
    if not table_exists(connection, "analysis_data") or not table_exists(connection, "creator_accounts"):
        # Partial legacy fixtures without the analysis tables have nothing to attach.
        return inserted
    rows = connection.execute(
        "SELECT creator_id, task_id, account_uid, status_updated_at, analysis_json, source "
        "FROM analysis_data"
    ).fetchall()
    for row in rows:
        creator_id = str(row[0] or "").strip()
        account_uid = str(row[2] or "").strip()
        if not creator_id or not account_uid:
            continue
        if not _account_belongs_to_creator(connection, creator_id, account_uid):
            continue
        if connection.execute(
            "SELECT 1 FROM account_analysis_data WHERE account_uid=?", (account_uid,)
        ).fetchone() is not None:
            continue
        analysis, truncated = decode_analysis_json(row[4])
        recovered_from = "analysis_data"
        stored_json = row[4]
        if truncated:
            recovered_from = "analysis_data_truncated"
            snapshot_videos = snapshot_videos_for_account(connection, creator_id, account_uid)
            existing_videos = analysis.get("videos") if isinstance(analysis.get("videos"), list) else []
            if snapshot_videos and len(snapshot_videos) >= len(existing_videos):
                analysis["videos"] = snapshot_videos
                recovered_from = "analysis_data_truncated+video_snapshots"
            if not str(analysis.get("account_uid") or "").strip():
                analysis["account_uid"] = account_uid
            stored_json = json.dumps(analysis, ensure_ascii=False)
        connection.execute(
            "INSERT INTO account_analysis_data(account_uid,creator_id,task_id,status_updated_at,"
            "analysis_json,source,recovered_from) VALUES (?,?,?,?,?,?,?)",
            (account_uid, creator_id, row[1], row[3], stored_json, row[5], recovered_from),
        )
        inserted += 1
    return inserted


def _has_content(analysis: dict[str, Any]) -> bool:
    videos = analysis.get("videos") if isinstance(analysis.get("videos"), list) else []
    if any(isinstance(video, dict) for video in videos):
        return True
    metrics = analysis.get("video_analysis")
    return isinstance(metrics, dict) and any(
        value not in (None, "", {}, []) for value in metrics.values()
    )


def store_account_analysis(
    connection,
    creator_id: str,
    account_uid: str,
    analysis: dict[str, Any],
    *,
    task_id: object = None,
    source: object = None,
) -> bool:
    """Upsert one account's analysis without touching any other account."""
    creator_id = str(creator_id or "").strip()
    account_uid = str(account_uid or "").strip()
    if not creator_id or not account_uid or not isinstance(analysis, dict):
        return False
    if not _account_belongs_to_creator(connection, creator_id, account_uid):
        return False
    stored = dict(analysis)
    stored["account_uid"] = account_uid
    existing_row = connection.execute(
        "SELECT analysis_json FROM account_analysis_data WHERE account_uid=?", (account_uid,)
    ).fetchone()
    if existing_row is not None and not _has_content(stored):
        existing, _truncated = decode_analysis_json(existing_row[0])
        if _has_content(existing):
            # A profile-only refresh (for example a task import without videos)
            # must not erase this account's previously captured content analysis.
            return False
    connection.execute(
        "INSERT INTO account_analysis_data(account_uid,creator_id,task_id,status_updated_at,"
        "analysis_json,source,recovered_from) VALUES (?,?,?,?,?,?,?) "
        "ON CONFLICT(account_uid) DO UPDATE SET creator_id=excluded.creator_id, "
        "task_id=excluded.task_id, analysis_json=excluded.analysis_json, source=excluded.source, "
        "recovered_from=excluded.recovered_from",
        (
            account_uid,
            creator_id,
            None if task_id in (None, "") else str(task_id),
            None,
            json.dumps(stored, ensure_ascii=False),
            None if source in (None, "") else str(source),
            "import",
        ),
    )
    return True


def load_account_analyses(connection, creator_id: str) -> dict[str, dict[str, Any]]:
    """Return per-account analyses for a Creator keyed by account_uid."""
    if not table_exists(connection, "account_analysis_data"):
        return {}
    result: dict[str, dict[str, Any]] = {}
    rows = connection.execute(
        "SELECT a.account_uid, a.analysis_json FROM account_analysis_data AS a "
        "JOIN creator_accounts AS ca ON ca.account_uid=a.account_uid AND ca.creator_id=a.creator_id "
        "WHERE a.creator_id=?",
        (creator_id,),
    ).fetchall()
    for account_uid, raw in rows:
        analysis, truncated = decode_analysis_json(raw)
        if truncated and not analysis.get("videos"):
            videos = snapshot_videos_for_account(connection, creator_id, str(account_uid))
            if videos:
                analysis["videos"] = videos
        analysis["account_uid"] = str(account_uid)
        result[str(account_uid)] = analysis
    return result
