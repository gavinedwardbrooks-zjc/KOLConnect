from __future__ import annotations

"""SQLite-backed execution, brief, and human content-review read/write model."""

from datetime import date, datetime, timezone
import uuid
from typing import Any, Callable

from services.campaign_asset_store import (
    CampaignAssetError,
    attachment_access_urls,
    campaign_assets_dir,
    decode_asset_payload,
    delete_asset_file,
    is_http_url,
    new_attachment_id,
    normalize_link,
    open_local_asset,
    resolve_asset_path,
    write_asset_file,
)
from storage.sqlite_workbook_store import SQLiteWorkbookStore


TERMINAL_STAGES = frozenset({"completed", "cancelled", "rejected"})
WAITING_ON = frozenset({"creator", "internal", "client", "self", "none"})
REVIEW_STATUSES = frozenset({"pending", "approved", "changes_requested", "rejected"})
CONTENT_TYPES = frozenset({"script", "copy", "video_draft", "other"})
LEGACY_BRIEF_FIELDS = (
    "title",
    "core_selling_points",
    "must_include",
    "must_avoid",
    "brand_requirements",
    "content_requirements",
    "publishing_requirements",
    "reference_notes",
    "platform_guidance",
)
LEGACY_BRIEF_TITLES = {
    "title": "Brief 标题",
    "core_selling_points": "核心卖点",
    "must_include": "必须包含",
    "must_avoid": "禁止表达",
    "brand_requirements": "品牌要求",
    "content_requirements": "内容要求",
    "publishing_requirements": "发布要求",
    "reference_notes": "参考 / 备注",
    "platform_guidance": "平台指引",
}


def _now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _date(value: object, label: str = "截止日期") -> str | None:
    text = str(value or "").strip()
    if not text:
        return None
    try:
        date.fromisoformat(text)
    except ValueError as exc:
        raise ValueError(f"{label}必须为 YYYY-MM-DD 格式。") from exc
    return text


class CampaignExecutionService:
    def __init__(self, connection_factory: Callable[[], Any], *, today_provider: Callable[[], date] = date.today) -> None:
        self._connection_factory = connection_factory
        self._today_provider = today_provider

    def update_execution(self, relation_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        allowed = {"stage", "owner", "next_action", "due_date", "waiting_on", "need_my_decision"}
        if not isinstance(payload, dict) or not set(payload).issubset(allowed):
            raise ValueError("执行字段无效。")
        with self._connection_factory().write_transaction() as connection:
            row = connection.execute("SELECT * FROM campaign_creators WHERE id=?", (relation_id,)).fetchone()
            if row is None:
                raise ValueError("Campaign 达人记录不存在。")
            updates: dict[str, Any] = {}
            for key in ("stage", "owner", "next_action"):
                if key in payload:
                    updates[key] = str(payload[key] or "").strip() or None
            if "due_date" in payload:
                updates["due_date"] = _date(payload["due_date"])
            if "waiting_on" in payload:
                waiting = str(payload["waiting_on"] or "none").strip().lower() or "none"
                if waiting not in WAITING_ON:
                    raise ValueError("等待对象无效。")
                updates["waiting_on"] = waiting
            if "need_my_decision" in payload:
                updates["need_my_decision"] = 1 if bool(payload["need_my_decision"]) else 0
            meaningful = any(row[key] != value for key, value in updates.items())
            updates["updated_at"] = _now()
            if meaningful:
                updates["last_progress_at"] = updates["updated_at"]
            connection.execute(
                f"UPDATE campaign_creators SET {','.join(f'{key}=?' for key in updates)} WHERE id=?",
                tuple(updates.values()) + (relation_id,),
            )
            SQLiteWorkbookStore.increment_business_revision(connection)
        return self.execution_for(relation_id)

    def execution_for(self, relation_id: str) -> dict[str, Any]:
        with self._connection_factory().read_connection() as connection:
            row = connection.execute("SELECT * FROM campaign_creators WHERE id=?", (relation_id,)).fetchone()
        if row is None:
            raise ValueError("Campaign 达人记录不存在。")
        return self._execution(dict(row))

    def workspace(self) -> dict[str, list[dict[str, Any]]]:
        with self._connection_factory().read_connection() as connection:
            rows = [dict(row) for row in connection.execute(
                "SELECT cc.*, c.name AS campaign_name, cr.name AS creator_name FROM campaign_creators cc "
                "JOIN campaigns c ON c.campaign_id=cc.campaign_id JOIN creators cr ON cr.creator_id=cc.creator_id "
                "WHERE COALESCE(cc.archived_at, '')=''"
            )]
        items = [{**self._execution(row), "campaign_name": row["campaign_name"], "creator_name": row["creator_name"]} for row in rows]
        today = date.today().isoformat()
        return {
            "today": [item for item in items if item.get("due_date") == today],
            "due_soon": [item for item in items if item["due_soon"]],
            "overdue": [item for item in items if item["overdue"]],
            "stalled": [item for item in items if item["stalled"]],
            "waiting_creator": [item for item in items if item.get("waiting_on") == "creator"],
            "waiting_internal": [item for item in items if item.get("waiting_on") == "internal"],
            "need_my_decision": [item for item in items if item.get("need_my_decision")],
        }

    def action_center(self) -> dict[str, Any]:
        """Project explicit campaign work without changing its authoritative state."""
        today = self._today_provider().isoformat()
        active = (
            "COALESCE(cc.archived_at, '')='' AND COALESCE(cr.archived_at, '')='' "
            "AND COALESCE(c.archived_at, '')='' AND COALESCE(c.status, '')!='completed' "
            "AND COALESCE(cc.stage, '') NOT IN ('completed', 'rejected', 'cancelled')"
        )
        with self._connection_factory().read_connection() as connection:
            relations = [dict(row) for row in connection.execute(
                "SELECT cc.id AS campaign_creator_id, cc.campaign_id, cc.creator_id, "
                "cr.name AS creator_name, c.name AS campaign_name, cc.next_action, "
                "cc.due_date, cc.need_my_decision FROM campaign_creators cc "
                "JOIN campaigns c ON c.campaign_id=cc.campaign_id "
                "JOIN creators cr ON cr.creator_id=cc.creator_id WHERE " + active
            )]
            submissions = [dict(row) for row in connection.execute(
                "SELECT cs.submission_id, cs.content_type, cc.id AS campaign_creator_id, "
                "cc.campaign_id, cc.creator_id, cr.name AS creator_name, "
                "c.name AS campaign_name FROM content_submissions cs "
                "JOIN campaign_creators cc ON cc.id=cs.campaign_creator_id "
                "JOIN campaigns c ON c.campaign_id=cc.campaign_id "
                "JOIN creators cr ON cr.creator_id=cc.creator_id "
                "WHERE cs.review_status='pending' AND " + active
            )]

        ranked: list[tuple[int, str, str, dict[str, Any]]] = []
        for row in relations:
            action = str(row.get("next_action") or "").strip()
            due = str(row.get("due_date") or "").strip()
            try:
                if due and date.fromisoformat(due).isoformat() != due:
                    due = ""
            except ValueError:
                due = ""
            decision = bool(row.get("need_my_decision"))
            due_action = bool(action and due and due <= today)
            if not due_action and not (decision and not action):
                continue
            priority = ("overdue" if due < today else "due_today") if due_action else "need_my_decision"
            item = {
                "type": "due_action" if due_action else "need_my_decision",
                "priority": priority,
                "campaign_id": row["campaign_id"],
                "campaign_creator_id": row["campaign_creator_id"],
                "submission_id": None,
                "creator_id": row["creator_id"],
                "creator_name": row["creator_name"],
                "campaign_name": row["campaign_name"],
                "next_action": action or None,
                "due_date": due or None,
                "need_my_decision": decision,
                "content_type": None,
            }
            rank = {"overdue": 0, "due_today": 1, "need_my_decision": 2}[priority]
            ranked.append((rank, due if due_action else "", str(row["campaign_creator_id"]), item))
        for row in submissions:
            item = {
                "type": "content_review",
                "priority": "pending_review",
                "campaign_id": row["campaign_id"],
                "campaign_creator_id": row["campaign_creator_id"],
                "submission_id": row["submission_id"],
                "creator_id": row["creator_id"],
                "creator_name": row["creator_name"],
                "campaign_name": row["campaign_name"],
                "next_action": None,
                "due_date": None,
                "need_my_decision": False,
                "content_type": row["content_type"],
            }
            ranked.append((3, "", str(row["submission_id"]), item))
        ranked.sort(key=lambda entry: entry[:3])
        return {"as_of_date": today, "items": [item for *_sort, item in ranked]}

    def get_brief(self, campaign_id: str) -> dict[str, Any] | None:
        with self._connection_factory().read_connection() as connection:
            row = connection.execute("SELECT * FROM campaign_briefs WHERE campaign_id=?", (campaign_id,)).fetchone()
            if row is None:
                return None
            brief = dict(row)
            brief["blocks"] = self._load_brief_blocks(connection, campaign_id)
            brief["attachments"] = self._load_brief_attachments(connection, campaign_id, None)
            if not brief["blocks"]:
                brief["blocks"] = self._legacy_blocks(brief)
            guidance = str(brief.get("platform_guidance") or "").strip()
            if guidance and not brief["attachments"] and is_http_url(guidance):
                brief["attachments"] = [{
                    "attachment_id": None,
                    "campaign_id": campaign_id,
                    "block_id": None,
                    "kind": "link",
                    "filename": None,
                    "mime_type": None,
                    "link_url": guidance,
                    "storage_key": None,
                    "legacy": True,
                }]
        return brief

    def save_brief(self, campaign_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(payload, dict):
            raise ValueError("Brief 字段无效。")
        allowed = set(LEGACY_BRIEF_FIELDS) | {"blocks", "attachments"}
        if not set(payload).issubset(allowed):
            raise ValueError("Brief 字段无效。")
        now = _now()
        blocks_payload = payload.get("blocks")
        attachments_payload = payload.get("attachments")
        with self._connection_factory().write_transaction() as connection:
            if connection.execute("SELECT 1 FROM campaigns WHERE campaign_id=?", (campaign_id,)).fetchone() is None:
                raise ValueError("Campaign 不存在。")
            existing = connection.execute("SELECT * FROM campaign_briefs WHERE campaign_id=?", (campaign_id,)).fetchone()
            values = {}
            for field in LEGACY_BRIEF_FIELDS:
                if field in payload:
                    values[field] = str(payload.get(field) or "").strip() or None
                elif existing:
                    values[field] = existing[field]
                else:
                    values[field] = None
            if existing:
                connection.execute(
                    f"UPDATE campaign_briefs SET {','.join(f'{field}=?' for field in LEGACY_BRIEF_FIELDS)}, updated_at=? WHERE campaign_id=?",
                    tuple(values[field] for field in LEGACY_BRIEF_FIELDS) + (now, campaign_id),
                )
            else:
                connection.execute(
                    f"INSERT INTO campaign_briefs(campaign_id,{','.join(LEGACY_BRIEF_FIELDS)},created_at,updated_at) VALUES ({','.join('?' for _ in range(len(LEGACY_BRIEF_FIELDS)+3))})",
                    (campaign_id,) + tuple(values[field] for field in LEGACY_BRIEF_FIELDS) + (now, now),
                )
            if isinstance(blocks_payload, list) or isinstance(attachments_payload, list):
                self._replace_brief_blocks(connection, campaign_id, blocks_payload if isinstance(blocks_payload, list) else None, attachments_payload if isinstance(attachments_payload, list) else None, now)
            elif any(field in payload for field in LEGACY_BRIEF_FIELDS):
                self._sync_legacy_brief_blocks(connection, campaign_id, values, now)
        return self.get_brief(campaign_id) or {}

    def _load_brief_blocks(self, connection, campaign_id: str) -> list[dict[str, Any]]:
        if connection.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='campaign_brief_blocks'").fetchone() is None:
            return []
        rows = connection.execute(
            "SELECT * FROM campaign_brief_blocks WHERE campaign_id=? ORDER BY position, created_at",
            (campaign_id,),
        ).fetchall()
        blocks = []
        for row in rows:
            item = dict(row)
            item["attachments"] = self._load_brief_attachments(connection, campaign_id, item["block_id"])
            blocks.append(item)
        return blocks

    def _load_brief_attachments(self, connection, campaign_id: str, block_id: str | None) -> list[dict[str, Any]]:
        if connection.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='campaign_brief_attachments'").fetchone() is None:
            return []
        if block_id is None:
            rows = connection.execute(
                "SELECT * FROM campaign_brief_attachments WHERE campaign_id=? AND block_id IS NULL ORDER BY created_at",
                (campaign_id,),
            ).fetchall()
        else:
            rows = connection.execute(
                "SELECT * FROM campaign_brief_attachments WHERE campaign_id=? AND block_id=? ORDER BY created_at",
                (campaign_id, block_id),
            ).fetchall()
        return [self._serialize_attachment(dict(row)) for row in rows]

    def _sync_legacy_brief_blocks(self, connection, campaign_id: str, values: dict[str, Any], now: str) -> None:
        if connection.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='campaign_brief_blocks'").fetchone() is None:
            return
        existing_blocks = self._load_brief_blocks(connection, campaign_id)
        if existing_blocks:
            return
        blocks = []
        attachments = []
        position = 0
        for field, title in LEGACY_BRIEF_TITLES.items():
            text = str(values.get(field) or "").strip()
            if not text:
                continue
            if field == "platform_guidance" and is_http_url(text):
                attachments.append({"kind": "link", "link_url": text})
                continue
            position += 1
            blocks.append({"title": title, "body": text, "position": position, "attachments": [], "legacy_field": field})
        if blocks or attachments:
            self._replace_brief_blocks(connection, campaign_id, blocks, attachments, now)

    def _replace_brief_blocks(self, connection, campaign_id: str, blocks: list[dict[str, Any]] | None, attachments: list[dict[str, Any]] | None, now: str) -> None:
        if connection.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='campaign_brief_blocks'").fetchone() is None:
            return
        old_keys = [
            str(row["storage_key"])
            for row in connection.execute(
                "SELECT storage_key FROM campaign_brief_attachments WHERE campaign_id=? AND COALESCE(storage_key,'')!=''",
                (campaign_id,),
            )
        ]
        connection.execute("DELETE FROM campaign_brief_attachments WHERE campaign_id=?", (campaign_id,))
        connection.execute("DELETE FROM campaign_brief_blocks WHERE campaign_id=?", (campaign_id,))
        kept_keys: list[str] = []
        if isinstance(blocks, list):
            for index, raw in enumerate(blocks):
                if not isinstance(raw, dict):
                    raise ValueError("Brief 字段无效。")
                title = str(raw.get("title") or "").strip()
                body = str(raw.get("body") or raw.get("content") or "").strip()
                if not title and not body and not raw.get("attachments"):
                    continue
                block_id = str(raw.get("block_id") or "").strip() or f"brief_block_{uuid.uuid4().hex}"
                position = int(raw.get("position") or index + 1)
                connection.execute(
                    "INSERT INTO campaign_brief_blocks(block_id,campaign_id,title,body,position,created_at,updated_at) VALUES (?,?,?,?,?,?,?)",
                    (block_id, campaign_id, title or None, body or None, position, now, now),
                )
                for attachment in raw.get("attachments") or []:
                    kept_keys.extend(self._insert_brief_attachment(connection, campaign_id, block_id, attachment, now))
        if isinstance(attachments, list):
            for attachment in attachments:
                kept_keys.extend(self._insert_brief_attachment(connection, campaign_id, None, attachment, now))
        for key in old_keys:
            if key not in kept_keys:
                delete_asset_file(key)

    def _insert_brief_attachment(self, connection, campaign_id: str, block_id: str | None, raw: dict[str, Any], now: str) -> list[str]:
        if not isinstance(raw, dict):
            raise ValueError("Brief 附件无效。")
        if raw.get("attachment_id") and raw.get("storage_key") and not raw.get("content_base64") and str(raw.get("kind") or "") != "link":
            attachment_id = str(raw["attachment_id"])
            kind = str(raw.get("kind") or "file")
            if kind not in {"file", "image", "link"}:
                raise CampaignAssetError("INVALID_ATTACHMENT", "附件类型无效。")
            connection.execute(
                "INSERT INTO campaign_brief_attachments(attachment_id,campaign_id,block_id,kind,filename,mime_type,link_url,storage_key,created_at) VALUES (?,?,?,?,?,?,?,?,?)",
                (
                    attachment_id, campaign_id, block_id, kind,
                    str(raw.get("filename") or "").strip() or None,
                    str(raw.get("mime_type") or "").strip() or None,
                    str(raw.get("link_url") or "").strip() or None,
                    str(raw.get("storage_key") or "").strip() or None,
                    now,
                ),
            )
            return [str(raw.get("storage_key") or "")] if raw.get("storage_key") else []
        decoded = decode_asset_payload(raw)
        attachment_id = str(raw.get("attachment_id") or "").strip() or new_attachment_id()
        storage_key = decoded["storage_key"]
        if decoded["content"] is not None:
            storage_key = write_asset_file(campaign_id, attachment_id, decoded["filename"], decoded["content"])
        connection.execute(
            "INSERT INTO campaign_brief_attachments(attachment_id,campaign_id,block_id,kind,filename,mime_type,link_url,storage_key,created_at) VALUES (?,?,?,?,?,?,?,?,?)",
            (
                attachment_id, campaign_id, block_id, decoded["kind"], decoded["filename"],
                decoded["mime_type"], decoded["link_url"], storage_key, now,
            ),
        )
        return [storage_key] if storage_key else []

    @staticmethod
    def _legacy_blocks(row: dict[str, Any]) -> list[dict[str, Any]]:
        blocks = []
        position = 0
        for field, title in LEGACY_BRIEF_TITLES.items():
            text = str(row.get(field) or "").strip()
            if not text:
                continue
            if field == "platform_guidance" and is_http_url(text):
                continue
            position += 1
            blocks.append({
                "block_id": f"legacy_{field}",
                "campaign_id": row.get("campaign_id"),
                "title": title,
                "body": text,
                "position": position,
                "attachments": [],
                "legacy_field": field,
            })
        return blocks

    def list_submissions(self, relation_id: str) -> list[dict[str, Any]]:
        with self._connection_factory().read_connection() as connection:
            rows = connection.execute("SELECT * FROM content_submissions WHERE campaign_creator_id=? ORDER BY created_at DESC", (relation_id,)).fetchall()
            items = [dict(row) for row in rows]
            for item in items:
                item["attachments"] = self._load_submission_attachments(connection, item["submission_id"])
        return items

    def create_submission(self, relation_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        content_type = str(payload.get("content_type") or "").strip()
        if content_type not in CONTENT_TYPES:
            raise ValueError("内容类型无效。")
        now = _now()
        record = {"submission_id": f"submission_{uuid.uuid4().hex[:16]}", "campaign_creator_id": relation_id, "account_uid": str(payload.get("account_uid") or "").strip() or None, "content_type": content_type, "content_reference": str(payload.get("content_reference") or "").strip() or None, "submitted_at": str(payload.get("submitted_at") or now).strip() or now, "submitted_by": str(payload.get("submitted_by") or "").strip() or None, "source": str(payload.get("source") or "manual").strip() or "manual", "review_status": "pending", "review_note": None, "created_at": now, "updated_at": now}
        with self._connection_factory().write_transaction() as connection:
            if connection.execute("SELECT 1 FROM campaign_creators WHERE id=?", (relation_id,)).fetchone() is None:
                raise ValueError("Campaign 达人记录不存在。")
            connection.execute(f"INSERT INTO content_submissions({','.join(record)}) VALUES ({','.join('?' for _ in record)})", tuple(record.values()))
            for attachment in payload.get("attachments") or []:
                self._insert_submission_attachment(connection, record["submission_id"], attachment, now)
            SQLiteWorkbookStore.increment_business_revision(connection)
        with self._connection_factory().read_connection() as connection:
            record["attachments"] = self._load_submission_attachments(connection, record["submission_id"])
        return record

    def review_submission(self, submission_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        status = str(payload.get("review_status") or "").strip()
        if status not in REVIEW_STATUSES:
            raise ValueError("人工审核状态无效。")
        with self._connection_factory().write_transaction() as connection:
            now = _now()
            cursor = connection.execute("UPDATE content_submissions SET review_status=?, review_note=?, updated_at=? WHERE submission_id=?", (status, str(payload.get("review_note") or "").strip() or None, now, submission_id))
            if cursor.rowcount != 1:
                raise ValueError("内容提交不存在。")
            row = connection.execute("SELECT * FROM content_submissions WHERE submission_id=?", (submission_id,)).fetchone()
            SQLiteWorkbookStore.increment_business_revision(connection)
        return dict(row)

    def ai_review_submission(self, submission_id: str) -> dict[str, Any]:
        """Persist deterministic first-pass findings without changing human review state."""
        with self._connection_factory().read_connection() as connection:
            submission = connection.execute("SELECT * FROM content_submissions WHERE submission_id=?", (submission_id,)).fetchone()
            if submission is None:
                raise ValueError("内容提交不存在。")
            campaign_id = connection.execute("SELECT campaign_id FROM campaign_creators WHERE id=?", (submission["campaign_creator_id"],)).fetchone()
            brief = connection.execute("SELECT * FROM campaign_briefs WHERE campaign_id=?", (campaign_id[0],)).fetchone() if campaign_id else None
            blocks = self._load_brief_blocks(connection, campaign_id[0]) if campaign_id else []
            attachments = self._load_submission_attachments(connection, submission["submission_id"])
        if not brief and not blocks:
            return {"status": "unavailable", "reason": "brief_not_configured", "findings": []}
        must_include = self._brief_requirement_text(brief, blocks, "must_include", "必须包含")
        must_avoid = self._brief_requirement_text(brief, blocks, "must_avoid", "禁止表达")
        if not self._brief_lines(must_include) and not self._brief_lines(must_avoid):
            return {"status": "unavailable", "reason": "brief_rules_not_configured", "findings": []}
        text = "\n".join(
            [str(submission["content_reference"] or "")]
            + [str(item.get("link_url") or item.get("filename") or "") for item in attachments]
        )
        findings = []
        for requirement in self._brief_lines(must_include):
            if requirement.lower() not in text.lower():
                findings.append(self._finding("required_missing", requirement, "高", f"未发现必须包含项：{requirement}", "补充并由人工确认。"))
        for expression in self._brief_lines(must_avoid):
            if expression.lower() in text.lower():
                findings.append(self._finding("forbidden_expression", expression, "高", f"发现禁止表达：{expression}", "删除或改写后由人工确认。"))
        now = _now()
        with self._connection_factory().write_transaction() as connection:
            # Re-running a first pass replaces only its derived findings, never the submission.
            connection.execute("DELETE FROM content_submission_ai_findings WHERE submission_id=?", (submission_id,))
            for finding in findings:
                connection.execute(
                    "INSERT INTO content_submission_ai_findings("
                    "finding_id,submission_id,location,finding_type,brief_requirement,risk_level,"
                    "description,suggestion,needs_human_confirmation,created_at) "
                    "VALUES (?,?,?,?,?,?,?,?,?,?)",
                    (
                        f"finding_{uuid.uuid4().hex[:16]}", submission_id,
                        finding["location"], finding["finding_type"], finding["brief_requirement"],
                        finding["risk_level"], finding["description"], finding["suggestion"],
                        1 if finding["needs_human_confirmation"] else 0, now,
                    ),
                )
        return {"status": "success", "findings": findings, "human_review_status": submission["review_status"]}


    def _load_submission_attachments(self, connection, submission_id: str) -> list[dict[str, Any]]:
        if connection.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='content_submission_attachments'").fetchone() is None:
            return []
        rows = connection.execute(
            "SELECT * FROM content_submission_attachments WHERE submission_id=? ORDER BY created_at",
            (submission_id,),
        ).fetchall()
        return [self._serialize_attachment(dict(row)) for row in rows]

    def _insert_submission_attachment(self, connection, submission_id: str, raw: dict[str, Any], now: str) -> None:
        if not isinstance(raw, dict):
            raise ValueError("内容附件无效。")
        decoded = decode_asset_payload(raw)
        attachment_id = new_attachment_id()
        storage_key = None
        if decoded["content"] is not None:
            storage_key = write_asset_file(submission_id, attachment_id, decoded["filename"], decoded["content"])
        connection.execute(
            "INSERT INTO content_submission_attachments(attachment_id,submission_id,kind,filename,mime_type,link_url,storage_key,created_at) VALUES (?,?,?,?,?,?,?,?)",
            (
                attachment_id, submission_id, decoded["kind"], decoded["filename"],
                decoded["mime_type"], decoded["link_url"], storage_key, now,
            ),
        )

    @staticmethod
    def _serialize_attachment(row: dict[str, Any]) -> dict[str, Any]:
        item = dict(row)
        if str(item.get("kind") or "") != "link" and item.get("attachment_id") and item.get("storage_key"):
            item.update(attachment_access_urls(
                str(item["attachment_id"]),
                str(item.get("kind") or ""),
                str(item.get("mime_type") or ""),
            ))
        return item

    def get_stored_asset(self, attachment_id: str) -> dict[str, Any]:
        normalized = str(attachment_id or "").strip()
        if not normalized:
            raise CampaignAssetError("ATTACHMENT_NOT_FOUND", "附件不存在。")
        with self._connection_factory().read_connection() as connection:
            row = None
            if connection.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='campaign_brief_attachments'"
            ).fetchone():
                row = connection.execute(
                    "SELECT attachment_id, kind, filename, mime_type, storage_key "
                    "FROM campaign_brief_attachments WHERE attachment_id=?",
                    (normalized,),
                ).fetchone()
            if row is None and connection.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='content_submission_attachments'"
            ).fetchone():
                row = connection.execute(
                    "SELECT attachment_id, kind, filename, mime_type, storage_key "
                    "FROM content_submission_attachments WHERE attachment_id=?",
                    (normalized,),
                ).fetchone()
        if row is None:
            raise CampaignAssetError("ATTACHMENT_NOT_FOUND", "附件不存在。")
        record = dict(row)
        if str(record.get("kind") or "") == "link" or not record.get("storage_key"):
            raise CampaignAssetError("ATTACHMENT_NOT_FOUND", "该附件没有可打开的本地文件。")
        path = resolve_asset_path(str(record["storage_key"]))
        if path is None:
            raise CampaignAssetError("ATTACHMENT_NOT_FOUND", "附件文件不存在或路径无效。")
        return {
            "attachment_id": str(record["attachment_id"]),
            "filename": str(record.get("filename") or path.name),
            "mime_type": str(record.get("mime_type") or "application/octet-stream"),
            "kind": str(record.get("kind") or "file"),
            "path": path,
            "content": path.read_bytes(),
        }

    def open_stored_asset(self, attachment_id: str, opener=None) -> dict[str, Any]:
        asset = self.get_stored_asset(attachment_id)
        resolved = asset["path"].resolve()
        root = campaign_assets_dir().resolve()
        if root not in resolved.parents and resolved.parent != root:
            raise CampaignAssetError("ATTACHMENT_NOT_FOUND", "附件文件不存在或路径无效。")
        open_local_asset(resolved, opener=opener)
        return {"filename": asset["filename"]}


    @staticmethod
    def _brief_mapping(brief) -> dict[str, Any]:
        if brief is None:
            return {}
        if isinstance(brief, dict):
            return brief
        try:
            return dict(brief)
        except (TypeError, ValueError):
            return {}

    @staticmethod
    def _brief_requirement_text(brief, blocks: list[dict[str, Any]], field: str, title: str) -> str:
        named = []
        for block in blocks or []:
            if str(block.get("legacy_field") or "") == field or str(block.get("title") or "").strip() == title:
                named.append(str(block.get("body") or ""))
        if named:
            return "\n".join(named)
        return str(CampaignExecutionService._brief_mapping(brief).get(field) or "")

    @staticmethod
    def _brief_lines(value: object) -> list[str]:
        return [item.strip() for item in str(value or "").replace("\r", "").split("\n") if item.strip()]

    @staticmethod
    def _finding(finding_type: str, requirement: str, risk_level: str, description: str, suggestion: str) -> dict[str, Any]:
        return {"location": "content_reference", "finding_type": finding_type, "brief_requirement": requirement, "risk_level": risk_level, "description": description, "suggestion": suggestion, "needs_human_confirmation": True}

    @staticmethod
    def _execution(row: dict[str, Any]) -> dict[str, Any]:
        current = date.today()
        terminal = str(row.get("stage") or "") in TERMINAL_STAGES
        due = _date(row.get("due_date"))
        last = str(row.get("last_progress_at") or row.get("updated_at") or "")
        try:
            last_day = datetime.fromisoformat(last.replace("Z", "+00:00")).date()
        except ValueError:
            last_day = current
        return {"campaign_creator_id": row.get("id"), "campaign_id": row.get("campaign_id"), "creator_id": row.get("creator_id"), "stage": row.get("stage"), "owner": row.get("owner"), "next_action": row.get("next_action"), "due_date": due, "waiting_on": row.get("waiting_on") or "none", "last_progress_at": row.get("last_progress_at"), "need_my_decision": bool(row.get("need_my_decision")), "overdue": bool(due and due < current.isoformat() and not terminal), "due_soon": bool(due and current.isoformat() <= due <= current.fromordinal(current.toordinal() + 2).isoformat() and not terminal), "stalled": bool(not terminal and (current - last_day).days >= 3)}
