from __future__ import annotations

"""SQLite-specific indexed read boundary for snapshot-heavy Creator views."""

from contextlib import contextmanager
from datetime import datetime
import hashlib
import json
from typing import Iterator
from urllib.parse import urlparse
from domain.creator_language import normalize_creator_language

from creator_repository import CreatorRepository, ExtensionMutationError, _mutation_synchronized, _utc_now
from domain.creator_url_resolver import CreatorURLResolver
from domain.creator_naming import preserved_or_default_creator_name
from storage.sqlite_runtime import sqlite_module
from storage.migration import _value
from storage.sqlite_workbook_store import SQLiteWorkbookStore


class SQLiteCreatorRepository(CreatorRepository):
    """Preserve CreatorRepository contracts while scoping expensive reads."""

    store: SQLiteWorkbookStore

    @contextmanager
    def _creator_scope(
        self, creator_id: str, sources: tuple[str, ...]
    ) -> Iterator[None]:
        with self.store.projection_scope(sources), self.store.creator_read_scope(creator_id):
            yield

    @contextmanager
    def _projection(self, *sources: str) -> Iterator[None]:
        with self.store.projection_scope(tuple(sources)):
            yield

    def getCreatorSnapshots(self, creator_id: str):
        with self._creator_scope(creator_id, ("CreatorSnapshots",)):
            return super().getCreatorSnapshots(creator_id)

    def getCreatorTrend(self, creator_id: str):
        with self._creator_scope(creator_id, ("Creators", "CreatorSnapshots")):
            return super().getCreatorTrend(creator_id)

    def getCreatorDetail(self, analysis_id: str):
        with self._creator_scope(analysis_id, (
            "Creators", "CreatorAccounts", "Videos", "Insights",
            "CreatorSnapshots", "Cooperations", "Agencies", "_AnalysisData",
        )):
            detail = super().getCreatorDetail(analysis_id)
        detail["account_analyses"] = self._account_analyses(str(analysis_id or "").strip(), detail)
        return detail

    def _account_analyses(self, creator_id: str, detail: dict) -> dict:
        """Per-account content analyses keyed by account_uid.

        Stored per-account rows win.  Otherwise the creator-level analysis is
        used only for the account it was captured from (its recorded
        account_uid), or for the only account of a single-account Creator.
        Another platform's analysis is never substituted.
        """
        from storage.account_analysis_store import load_account_analyses

        with self.store.factory.read_connection() as connection:
            analyses = load_account_analyses(connection, creator_id)
        accounts = detail.get("accounts") if isinstance(detail.get("accounts"), list) else []
        account_uids = [
            str(account.get("account_uid") or "").strip()
            for account in accounts
            if isinstance(account, dict) and str(account.get("account_uid") or "").strip()
        ]
        legacy = detail.get("analysis") if isinstance(detail.get("analysis"), dict) else {}
        if legacy:
            # Only the account recorded on the analysis itself.  The record's
            # account_uid is a display default and is not an attribution.
            legacy_uid = str(legacy.get("account_uid") or "").strip()
            target = ""
            if legacy_uid and legacy_uid in account_uids:
                target = legacy_uid
            elif not legacy_uid and len(account_uids) == 1:
                target = account_uids[0]
            if target and target not in analyses:
                analyses[target] = {**legacy, "account_uid": target}
        return analyses

    def getCreatorSummarySourceData(self, creator_id: str):
        with self._creator_scope(creator_id, (
            "Creators", "Insights", "CreatorSnapshots", "CampaignCreators",
        )):
            return super().getCreatorSummarySourceData(creator_id)

    def getCreatorIntelligenceSourceData(self, creator_id: str):
        with self._creator_scope(creator_id, (
            "Creators", "CreatorAccounts", "CreatorSnapshots",
            "CampaignCreators", "_AnalysisData",
        )):
            return super().getCreatorIntelligenceSourceData(creator_id)

    def getSimilarCreatorSourceData(self):
        with self._projection(
            "Creators", "CreatorAccounts", "CreatorSnapshots", "CampaignCreators"
        ):
            return super().getSimilarCreatorSourceData()

    def getCreatorCooperations(self, creator_id: str, workbook=None):
        if workbook is not None:
            return super().getCreatorCooperations(creator_id, workbook)
        with self._creator_scope(creator_id, ("Cooperations",)):
            return super().getCreatorCooperations(creator_id)

    def getCreators(self, include_archived: bool = False):
        with self._projection(
            "Creators", "CreatorAccounts", "Insights", "CreatorSnapshots",
            "Agencies", "_AnalysisData",
        ):
            return super().getCreators(include_archived)

    def getCreatorLibrarySnapshot(self):
        with self._projection(
            "Creators", "CreatorAccounts", "Insights", "CreatorSnapshots",
            "Agencies", "AgencyContacts", "_AnalysisData",
        ):
            return super().getCreatorLibrarySnapshot()

    def getCreatorAccounts(self, creator_id: str = ""):
        with self._projection("CreatorAccounts"):
            return super().getCreatorAccounts(creator_id)

    def getCreatorInventoryRows(self):
        with self._projection(
            "Creators", "CreatorAccounts", "Insights", "CreatorSnapshots"
        ):
            return super().getCreatorInventoryRows()

    def getCreatorAccountIdentityRows(self):
        with self._projection("Creators", "CreatorAccounts"):
            return super().getCreatorAccountIdentityRows()

    def getExtensionAccountLookup(self, account_uid: str) -> dict | None:
        """Read one CreatorAccount ownership summary without materializing the workbook view."""
        account_uid = str(account_uid or "").strip()
        if not account_uid:
            return None
        with self.store.factory.read_connection() as connection:
            row = connection.execute(
                "SELECT a.*, c.name AS creator_name FROM creator_accounts AS a "
                "JOIN creators AS c ON c.creator_id=a.creator_id "
                "WHERE a.account_uid=?",
                (account_uid,),
            ).fetchone()
            if row is None:
                return None
            account = dict(row)
            linked_accounts = [
                dict(linked) for linked in connection.execute(
                    "SELECT account_uid, creator_id, platform, username, profile_url, updated_at "
                    "FROM creator_accounts WHERE creator_id=? "
                    "ORDER BY platform, created_at, account_uid",
                    (account["creator_id"],),
                )
            ]
        return {
            "creator": {
                "creator_id": account["creator_id"],
                "name": account.get("creator_name") or "",
            },
            "account": account,
            "linked_accounts": linked_accounts,
        }

    def getExistingCreatorAccountUids(self, account_uids: set[str]):
        with self._projection("Creators", "CreatorAccounts"):
            return super().getExistingCreatorAccountUids(account_uids)

    def getCreatorsByAgency(self, agency_id: str):
        with self._projection("Creators"):
            return super().getCreatorsByAgency(agency_id)

    def getCreatorCountsByAgency(self):
        with self._projection("Creators"):
            return super().getCreatorCountsByAgency()

    def getCooperations(self):
        with self._projection("Cooperations"):
            return super().getCooperations()

    @_mutation_synchronized
    def updateCreator(self, creator_id: str, payload: dict, *, agency_port=None):
        if not isinstance(payload, dict) or not payload:
            raise ValueError("缺少可更新的达人资料。")
        allowed = {
            "creator_name", "profile_url", "followers", "country", "language",
            "content_category", "bio", "email", "whatsapp", "agency_id", "archived_at",
        }
        unknown = set(payload) - allowed
        if unknown:
            raise ValueError(f"不允许修改达人字段：{', '.join(sorted(unknown))}")
        creator_id = str(creator_id or "").strip()
        now = _utc_now()
        with self.store.factory.write_transaction() as connection:
            row = connection.execute(
                "SELECT * FROM creators WHERE creator_id=?", (creator_id,)
            ).fetchone()
            if row is None:
                raise ValueError("未找到达人记录。")
            creator = dict(row)
            metadata_row = connection.execute(
                "SELECT * FROM analysis_data WHERE creator_id=?", (creator_id,)
            ).fetchone()
            metadata = dict(metadata_row) if metadata_row else {}
            try:
                analysis = json.loads(str(metadata.get("analysis_json") or "{}"))
            except (TypeError, ValueError):
                analysis = {}
            if not isinstance(analysis, dict):
                analysis = {}
            analysis_creator = dict(
                analysis.get("creator") if isinstance(analysis.get("creator"), dict) else {}
            )
            crm = dict(analysis.get("_crm") if isinstance(analysis.get("_crm"), dict) else {})
            updates = {"updated_at": now}
            if "creator_name" in payload:
                value = str(payload.get("creator_name") or "").strip()
                if not value:
                    raise ValueError("达人名称不能为空。")
                updates["name"] = value
                analysis_creator["creator_name"] = crm["creator_name"] = value
            if "profile_url" in payload:
                value = str(payload.get("profile_url") or "").strip()
                parsed = urlparse(value)
                if not value or parsed.scheme not in {"http", "https"} or not parsed.netloc:
                    raise ValueError("主页链接必须是有效的 HTTP 或 HTTPS 地址。")
                updates["profile_url"] = value
                analysis_creator["profile_url"] = crm["profile_url"] = value
            if "followers" in payload:
                raw = str(payload.get("followers") or "").strip()
                updates["followers"] = _value("followers", raw)
                analysis_creator["followers"] = crm["followers"] = raw
            for field in ("country", "language", "bio", "email", "whatsapp"):
                if field in payload:
                    value = str(payload.get(field) or "").strip()
                    if field == "language":
                        value = normalize_creator_language(value) or ""
                    if field == "email" and value and "@" not in value:
                        raise ValueError("邮箱格式无效。")
                    updates[field] = value or None
                    analysis_creator[field] = crm[field] = value
            if "content_category" in payload:
                value = str(payload.get("content_category") or "").strip()
                updates["content_category"] = value or None
                analysis["content_category"] = value
                crm["content_category"] = value
            if "agency_id" in payload:
                value = str(payload.get("agency_id") or "").strip()
                if value:
                    if agency_port is not None:
                        agency_port.get_agency(value)
                    elif connection.execute(
                        "SELECT 1 FROM agencies WHERE agency_id=?", (value,)
                    ).fetchone() is None:
                        raise ValueError("关联的 Agency 不存在。")
                updates["agency_id"] = value or None
                crm["agency_id"] = value
            if "archived_at" in payload:
                value = payload.get("archived_at")
                if value is not None:
                    value = str(value or "").strip()
                    try:
                        datetime.fromisoformat(value.replace("Z", "+00:00"))
                    except ValueError as exc:
                        raise ValueError("归档时间必须是有效的 ISO 时间。") from exc
                updates["archived_at"] = value or None
                crm["archived_at"] = value
            connection.execute(
                f"UPDATE creators SET {','.join(f'{field}=?' for field in updates)} "
                "WHERE creator_id=?",
                tuple(updates.values()) + (creator_id,),
            )
            if "profile_url" in payload or "followers" in payload:
                account = connection.execute(
                    "SELECT * FROM creator_accounts WHERE creator_id=? "
                    "ORDER BY CASE WHEN account_uid=? THEN 0 ELSE 1 END, created_at, account_uid LIMIT 1",
                    (creator_id, str(metadata.get("account_uid") or "")),
                ).fetchone()
                if account:
                    account_updates = {"updated_at": now}
                    if "profile_url" in payload:
                        account_updates["profile_url"] = updates["profile_url"]
                    if "followers" in payload:
                        account_updates["followers"] = updates["followers"]
                    connection.execute(
                        f"UPDATE creator_accounts SET {','.join(f'{field}=?' for field in account_updates)} "
                        "WHERE account_uid=?",
                        tuple(account_updates.values()) + (str(account["account_uid"]),),
                    )
            manual = {str(item) for item in (crm.get("manual_fields") or []) if str(item)}
            manual.update(field for field in ("followers", "bio", "language") if field in payload)
            if manual:
                crm["manual_fields"] = sorted(manual)
            analysis["creator"] = analysis_creator
            analysis["_crm"] = crm
            connection.execute(
                "INSERT INTO analysis_data(creator_id,task_id,account_uid,status_updated_at,analysis_json,source) "
                "VALUES (?,?,?,?,?,?) ON CONFLICT(creator_id) DO UPDATE SET analysis_json=excluded.analysis_json",
                (creator_id, metadata.get("task_id"), metadata.get("account_uid"),
                 metadata.get("status_updated_at"), json.dumps(analysis, ensure_ascii=False),
                 metadata.get("source")),
            )
            self.store.increment_business_revision(connection)
        updated_row = {**creator, **updates}
        return {
            "creator_id": creator_id,
            "creator_name": str(updated_row.get("name") or ""),
            "profile_url": str(updated_row.get("profile_url") or ""),
            "followers": str(updated_row.get("followers") or ""),
            "content_category": str(updated_row.get("content_category") or ""),
            "whatsapp": str(updated_row.get("whatsapp") or ""),
            "email": str(updated_row.get("email") or ""),
            "bio": str(updated_row.get("bio") or crm.get("bio") or ""),
            "agency_id": str(updated_row.get("agency_id") or ""),
            "archived_at": updated_row.get("archived_at") or None,
            "updated_at": now,
        }

    @_mutation_synchronized
    def addCreatorAccount(self, creator_id: str, profile_url: object) -> dict:
        creator_id = str(creator_id or "").strip()
        resolver = CreatorURLResolver.from_repository(self)
        resolved = resolver.resolve(profile_url)
        if resolved.get("resolution_status") != "resolved" or resolved.get("input_type") != "profile":
            raise ValueError("主页链接必须是受支持平台的达人主页链接。")
        platform = str(resolved.get("platform") or "")
        canonical_url = str(resolved.get("canonical_profile_url") or "")
        account_uid = self._build_account_uid(platform, canonical_url)
        now = _utc_now()
        with self.store.factory.write_transaction() as connection:
            if connection.execute("SELECT 1 FROM creators WHERE creator_id=?", (creator_id,)).fetchone() is None:
                raise ValueError("未找到达人记录。")
            existing = connection.execute(
                "SELECT a.*, c.name AS creator_name FROM creator_accounts a "
                "JOIN creators c ON c.creator_id=a.creator_id WHERE a.account_uid=?",
                (account_uid,),
            ).fetchone()
            if existing is not None:
                account = dict(existing)
                if str(account.get("creator_id") or "") == creator_id:
                    repaired_name = preserved_or_default_creator_name(
                        account.get("creator_name"), username=account.get("username")
                    )
                    if repaired_name and not str(account.get("creator_name") or "").strip():
                        connection.execute(
                            "UPDATE creators SET name=?, updated_at=? WHERE creator_id=?",
                            (repaired_name, now, creator_id),
                        )
                        self.store.increment_business_revision(connection)
                    return {"created": False, "account": account}
                return {
                    "created": False,
                    "conflict": "ACCOUNT_OWNED_BY_OTHER_CREATOR",
                    "account": account,
                    "owner": {"creator_id": account["creator_id"], "creator_name": account.get("creator_name") or ""},
                }
            account = {
                "account_uid": account_uid,
                "account_id": self._account_id(account_uid),
                "creator_id": creator_id,
                "platform": platform,
                "username": str(resolved.get("username") or ""),
                "profile_url": canonical_url,
                "platform_account_id": str(resolved.get("platform_account_id") or "") or None,
                "created_at": now,
                "updated_at": now,
            }
            columns = tuple(account)
            connection.execute(
                f"INSERT INTO creator_accounts({','.join(columns)}) VALUES ({','.join('?' for _ in columns)})",
                tuple(account.values()),
            )
            repaired_name = preserved_or_default_creator_name(
                "", username=account["username"]
            )
            if repaired_name:
                connection.execute(
                    "UPDATE creators SET name=?, updated_at=? "
                    "WHERE creator_id=? AND TRIM(COALESCE(name,''))=''",
                    (repaired_name, now, creator_id),
                )
            self.store.increment_business_revision(connection)
        return {"created": True, "account": account}

    @_mutation_synchronized
    def linkNewAccountToCreator(
        self, creator_id: str, platform: str, profile_url: str, account_uid: str
    ) -> dict:
        """Link a newly observed identity without changing existing ownership."""
        with self.store.factory.write_transaction() as connection:
            creator = connection.execute(
                "SELECT archived_at FROM creators WHERE creator_id=?", (creator_id,)
            ).fetchone()
            if creator is None:
                raise ExtensionMutationError("CREATOR_NOT_FOUND", "目标达人不存在。", 404)
            if creator["archived_at"]:
                raise ExtensionMutationError("CREATOR_ARCHIVED", "目标达人已归档。", 409)

            rows = [dict(row) for row in connection.execute(
                "SELECT account_uid, creator_id, platform, username, profile_url, platform_account_id "
                "FROM creator_accounts"
            )]
            resolved = CreatorURLResolver().resolve(profile_url, account_rows=rows)
            match_state = resolved["account_match_status"]
            if match_state == "ambiguous":
                raise ExtensionMutationError("ACCOUNT_IDENTITY_AMBIGUOUS", "账号身份存在歧义。", 409)
            matched_uid = str(resolved.get("account_uid") or "")
            if matched_uid and matched_uid != account_uid:
                raise ExtensionMutationError("ACCOUNT_IDENTITY_CONFLICT", "账号身份与现有记录不一致。", 409)
            existing = connection.execute(
                "SELECT creator_id FROM creator_accounts WHERE account_uid=?", (account_uid,)
            ).fetchone()
            if existing is not None:
                if existing["creator_id"] != creator_id:
                    raise ExtensionMutationError(
                        "ACCOUNT_OWNED_BY_OTHER_CREATOR", "账号已关联其他达人；此操作不支持重新关联。", 409
                    )
                repaired_name = preserved_or_default_creator_name(
                    "", username=resolved.get("username")
                )
                repaired = bool(
                    repaired_name
                    and connection.execute(
                        "UPDATE creators SET name=?, updated_at=? "
                        "WHERE creator_id=? AND TRIM(COALESCE(name,''))=''",
                        (repaired_name, _utc_now(), creator_id),
                    ).rowcount
                )
                if repaired:
                    self.store.increment_business_revision(connection)
                changed = repaired
            else:
                now = _utc_now()
                try:
                    connection.execute(
                        "INSERT INTO creator_accounts "
                        "(account_uid, account_id, creator_id, platform, username, profile_url, "
                        "platform_account_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
                        (account_uid, self._account_id(account_uid), creator_id, platform,
                         str(resolved.get("username") or ""), profile_url,
                         resolved.get("platform_account_id"), now, now),
                    )
                    repaired_name = preserved_or_default_creator_name(
                        "", username=resolved.get("username")
                    )
                    if repaired_name:
                        connection.execute(
                            "UPDATE creators SET name=?, updated_at=? "
                            "WHERE creator_id=? AND TRIM(COALESCE(name,''))=''",
                            (repaired_name, now, creator_id),
                        )
                except sqlite_module().IntegrityError as exc:
                    raise ExtensionMutationError(
                        "ACCOUNT_IDENTITY_CONFLICT", "账号身份已被其他记录占用。", 409
                    ) from exc
                self.store.increment_business_revision(connection)
                changed = True
        return {
            "action": "LINK_EXISTING_CREATOR", "changed": changed,
            "account_uid": account_uid, "creator_id": creator_id,
            "relationship_state": "LINKED", "platform": platform,
            "profile_url": profile_url, "warnings": [],
        }

    @_mutation_synchronized
    def removeCreatorAccount(self, creator_id: str, account_uid: str) -> dict:
        creator_id, account_uid = str(creator_id or "").strip(), str(account_uid or "").strip()
        with self.store.factory.write_transaction() as connection:
            account = connection.execute(
                "SELECT * FROM creator_accounts WHERE account_uid=? AND creator_id=?", (account_uid, creator_id)
            ).fetchone()
            if account is None:
                raise ValueError("未找到该达人账号。")
            references = sum(int(connection.execute(query, (account_uid,)).fetchone()[0]) for query in (
                "SELECT COUNT(*) FROM creator_snapshots WHERE account_uid=?",
                "SELECT COUNT(*) FROM campaign_creator_accounts WHERE account_uid=?",
                "SELECT COUNT(*) FROM campaign_creator_publish_links WHERE actual_account_uid=?",
            ))
            if references:
                raise ValueError("该账号已有合作或表现历史，不能移除。")
            connection.execute("DELETE FROM creator_accounts WHERE account_uid=?", (account_uid,))
            self.store.increment_business_revision(connection)
        return {"removed": True, "account_uid": account_uid}

    @_mutation_synchronized
    def createSnapshot(
        self,
        analysis: dict,
        creator_id: str,
        workbook=None,
        *,
        extension_action: str | None = None,
    ):
        if workbook is not None:
            return super().createSnapshot(
                analysis,
                creator_id,
                workbook,
                extension_action=extension_action,
            )
        creator_id = str(creator_id or "").strip()
        snapshot_id = f"snapshot_{analysis['task_id']}"
        creator = analysis.get("creator") if isinstance(analysis.get("creator"), dict) else {}
        metrics = analysis.get("video_analysis") if isinstance(analysis.get("video_analysis"), dict) else {}
        insight = analysis.get("creator_insight") if isinstance(analysis.get("creator_insight"), dict) else {}
        captured_at = str(analysis.get("imported_at") or _utc_now())
        snapshot = {
            "snapshot_id": snapshot_id, "creator_id": creator_id,
            "platform": str(creator.get("platform") or ""),
            "account_uid": str(analysis.get("account_uid") or "") or None,
            "followers": _value("followers", creator.get("followers")),
            "average_views": _value("average_views", metrics.get("average_views")),
            "median_views": _value("median_views", metrics.get("median_views")),
            "video_count": len(analysis.get("videos") if isinstance(analysis.get("videos"), list) else []),
            "creator_score": _value("creator_score", insight.get("creator_score", insight.get("rule_score"))),
            "insight_level": str(insight.get("level") or insight.get("grade") or "insufficient"),
            "captured_at": captured_at, "source": str(analysis.get("source") or ""),
        }
        with self.store.factory.write_transaction() as connection:
            if connection.execute("SELECT 1 FROM creators WHERE creator_id=?", (creator_id,)).fetchone() is None:
                raise ValueError("未找到达人记录。")
            if snapshot["account_uid"] and connection.execute(
                "SELECT 1 FROM creator_accounts WHERE account_uid=? AND creator_id=?",
                (snapshot["account_uid"], creator_id),
            ).fetchone() is None:
                raise ValueError("达人账号不属于所选达人。")
            columns = tuple(snapshot)
            connection.execute(
                f"INSERT INTO creator_snapshots({','.join(columns)}) VALUES "
                f"({','.join('?' for _ in columns)}) ON CONFLICT(snapshot_id) DO UPDATE SET "
                + ",".join(f"{field}=excluded.{field}" for field in columns if field != "snapshot_id"),
                tuple(snapshot.values()),
            )
            connection.execute("DELETE FROM video_snapshots WHERE snapshot_id=?", (snapshot_id,))
            for index, video in enumerate(analysis.get("videos") if isinstance(analysis.get("videos"), list) else []):
                if not isinstance(video, dict):
                    continue
                video_url = str(video.get("video_url") or "")
                video_id = str(video.get("video_id") or video.get("video_key") or "").strip()
                if not video_id:
                    video_id = hashlib.sha256(video_url.encode("utf-8")).hexdigest()[:16] if video_url else str(index + 1)
                connection.execute(
                    "INSERT INTO video_snapshots(video_snapshot_id,snapshot_id,creator_id,video_id,video_url,platform,views,likes,comments,captured_at) "
                    "VALUES (?,?,?,?,?,?,?,?,?,?)",
                    (f"{snapshot_id}:{video_id}", snapshot_id, creator_id, video_id, video_url,
                     str(video.get("platform") or ""), _value("views", video.get("views")),
                     _value("likes", video.get("likes")), _value("comments", video.get("comments")),
                     str(video.get("captured_at") or captured_at)),
                )
            self.store.increment_business_revision(connection)
        return snapshot

    @_mutation_synchronized
    def saveCreator(self, analysis: dict, *, extension_action: str | None = None):
        result = super().saveCreator(analysis, extension_action=extension_action)
        creator_id = str(result.get("creator_id") or "").strip()
        account_uid = str(analysis.get("account_uid") or "").strip()
        if not account_uid:
            account_id = str(result.get("account_id") or "").strip()
            if account_id:
                with self.store.factory.read_connection() as connection:
                    row = connection.execute(
                        "SELECT account_uid FROM creator_accounts WHERE account_id=? AND creator_id=?",
                        (account_id, creator_id),
                    ).fetchone()
                account_uid = str(row[0] or "") if row else ""
        self._store_account_analysis(creator_id, account_uid, analysis)
        return result

    @_mutation_synchronized
    def importTaskResults(
        self,
        task_id: str,
        records: list[dict],
        *,
        source: str,
        imported_at: str = "",
    ):
        summary = super().importTaskResults(
            task_id, records, source=source, imported_at=imported_at
        )
        self._store_task_account_analyses(records)
        return summary

    def _store_task_account_analyses(self, records) -> None:
        """Mirror the creator-level analysis row into the per-account store.

        Only when that row is recorded for the imported account itself, so a
        task import never attributes another account's analysis.
        """
        from storage.account_analysis_store import decode_analysis_json, store_account_analysis

        account_uids = {
            str(record.get("account_uid") or "").strip()
            for record in (records if isinstance(records, list) else [])
            if isinstance(record, dict) and str(record.get("account_uid") or "").strip()
        }
        if not account_uids:
            return
        with self.store.factory.write_transaction() as connection:
            for account_uid in sorted(account_uids):
                row = connection.execute(
                    "SELECT a.creator_id, a.task_id, a.analysis_json, a.source FROM analysis_data AS a "
                    "JOIN creator_accounts AS ca ON ca.account_uid=a.account_uid AND ca.creator_id=a.creator_id "
                    "WHERE a.account_uid=?",
                    (account_uid,),
                ).fetchone()
                if row is None:
                    continue
                analysis, truncated = decode_analysis_json(row[2])
                if not analysis or truncated:
                    # A truncated legacy blob is not a reliable per-account copy.
                    continue
                store_account_analysis(
                    connection, str(row[0]), account_uid, analysis, task_id=row[1], source=row[3]
                )

    def _store_account_analysis(self, creator_id: str, account_uid: str, analysis: dict) -> None:
        from storage.account_analysis_store import store_account_analysis

        if not creator_id or not account_uid:
            return
        with self.store.factory.write_transaction() as connection:
            store_account_analysis(
                connection,
                creator_id,
                account_uid,
                analysis,
                task_id=analysis.get("task_id"),
                source=analysis.get("source"),
            )
