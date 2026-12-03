from __future__ import annotations

"""Creator workflows over request-aware repository and port providers."""

import re
from datetime import datetime, timezone
from typing import Any, Callable, Protocol

import creator_data_compat as scraper_module
from domain.creator_language import normalize_creator_language
from creator_batch_import import (
    CreatorBatchImportError,
    IGNORED_IMPORT_HEADERS,
    build_creator_import_template,
    parse_creator_import_workbook,
)
from creator_library_export import build_creator_export_workbook
from ports.agency_port import AgencyPort
from ports.creator_port import (
    CreatorImportItem,
    CreatorImportResult,
    CreatorImportSummary,
    EmailRecheckCandidate,
    EmailRecheckCandidateScan,
    ExternalAgencyContact,
    ExternalAgencyContactCommand,
    FourTableSyncCommand,
    FourTableSyncResult,
    ImportTaskResultsCommand,
    ManualTaskPreparationCommand,
    ManualTaskProtectionCommand,
    PreparedFourTableSync,
    PreparedTaskResultUpdate,
    PreparedManualTask,
    TaskResultImportCommand,
    TaskResultUpdateCommand,
)
from ports.task_port import TaskPort
from local_storage_lock import shared_storage_lock
from domain.creator_url_resolver import CreatorURLResolver
from creator_repository import ExtensionMutationError, validate_extension_action


REVIEW_FIELD_WHATSAPP = "WhatsApp"
REVIEW_FIELD_NOTE = "备注"
REVIEW_FIELD_DATA_STATUS = "数据状态"
REVIEW_FIELD_MODIFIED_AT = "最后修改时间"
REVIEW_CSV_FIELDS = (
    REVIEW_FIELD_WHATSAPP,
    REVIEW_FIELD_NOTE,
    REVIEW_FIELD_DATA_STATUS,
    REVIEW_FIELD_MODIFIED_AT,
)
REVIEW_EDITABLE_FIELDS = {
    scraper_module.FIELD_NAME,
    scraper_module.FIELD_ACCOUNT_NAME,
    scraper_module.FIELD_EMAIL,
    scraper_module.FIELD_FOLLOWER_COUNT,
    REVIEW_FIELD_WHATSAPP,
    REVIEW_FIELD_NOTE,
}
REVIEW_EMAIL_PATTERN = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
REVIEW_WHATSAPP_PATTERN = re.compile(r"^[0-9+()\- ]+$")
PROTECTED_DATA_FIELDS = REVIEW_EDITABLE_FIELDS
DATA_PROTECTION_PRIORITY = {
    "人工维护": 50,
    "人工录入": 40,
    "审核修改": 30,
    "系统补全": 20,
    "邮箱补全": 20,
    "人工+系统补充": 20,
    "人工补充": 20,
    "系统抓取": 10,
}
BLOCKING_SCRAPE_STATUSES = {
    "missing_data",
    "failed",
    "login_required",
    "platform_error",
}


def normalize_email_for_deduplication(value: object) -> str:
    """Normalize only the comparison identity; never rewrite persisted email data."""
    return str(value or "").strip().casefold()


def build_email_deduplication_payload(
    source_lines: list[object], database_matches: dict[str, list[dict[str, str]]]
) -> dict[str, Any]:
    """Produce a read-only account-email deduplication result for pasted lines."""
    first_line_by_email: dict[str, int] = {}
    unique_inputs: dict[str, dict[str, Any]] = {}
    input_duplicates: list[dict[str, Any]] = []
    invalid_inputs: list[dict[str, Any]] = []
    line_results: list[dict[str, Any]] = []

    for line_number, raw_value in enumerate(source_lines, start=1):
        original = str(raw_value or "").strip()
        if not original:
            continue
        email = normalize_email_for_deduplication(original)
        if not REVIEW_EMAIL_PATTERN.fullmatch(email):
            invalid = {
                "line_number": line_number,
                "original": original,
                "reason": "邮箱格式无效",
            }
            invalid_inputs.append(invalid)
            line_results.append({**invalid, "email": "", "input_duplicate_of_line": None, "database_matches": []})
            continue

        duplicate_of_line = first_line_by_email.get(email)
        matches = [dict(match) for match in database_matches.get(email, [])]
        result = {
            "line_number": line_number,
            "original": original,
            "email": email,
            "input_duplicate_of_line": duplicate_of_line,
            "database_matches": matches,
        }
        line_results.append(result)
        if duplicate_of_line is not None:
            input_duplicates.append(result)
            continue
        first_line_by_email[email] = line_number
        unique_inputs[email] = result

    existing_emails = [
        {
            "email": email,
            "line_number": result["line_number"],
            "database_matches": result["database_matches"],
        }
        for email, result in unique_inputs.items()
        if result["database_matches"]
    ]
    unrecorded_emails = [
        email for email, result in unique_inputs.items() if not result["database_matches"]
    ]
    return {
        "email_results": line_results,
        "existing_emails": existing_emails,
        "input_duplicates": input_duplicates,
        "unrecorded_emails": unrecorded_emails,
        "invalid_inputs": invalid_inputs,
        "summary": {
            "non_empty_count": len(line_results),
            "valid_unique_count": len(unique_inputs),
            "input_duplicate_count": len(input_duplicates),
            "existing_database_count": len(existing_emails),
            "unrecorded_count": len(unrecorded_emails),
            "invalid_count": len(invalid_inputs),
        },
    }


class CreatorRepositoryReader(Protocol):
    def saveCreator(
        self,
        analysis: dict[str, Any],
        *,
        extension_action: str | None = None,
    ) -> dict[str, Any]: ...

    def getCreatorsPage(self, **kwargs: Any) -> dict[str, Any]: ...

    def getCreatorLibrarySnapshot(self) -> dict[str, Any]: ...

    def getCreatorsPageFromSnapshot(
        self, snapshot: dict[str, Any], **kwargs: Any
    ) -> dict[str, Any]: ...

    def getCreatorDetail(self, creator_id: str) -> dict[str, Any]: ...

    def getCreatorTrend(self, creator_id: str) -> dict[str, Any]: ...

    def getCreatorSnapshots(self, creator_id: str) -> list[dict[str, Any]]: ...

    def getCreatorAccounts(self, creator_id: str = "") -> list[dict[str, Any]]: ...

    def getCreatorInventoryRows(self) -> dict[str, list[dict[str, Any]]]: ...

    def getExistingCreatorAccountUids(self, account_uids: set[str]) -> set[str]: ...

    def getExtensionAccountLookup(self, account_uid: str) -> dict[str, Any] | None: ...

    def createCreatorsBatch(self, records: list[dict[str, Any]]) -> dict[str, int]: ...

    def updateCreator(
        self,
        creator_id: str,
        payload: dict[str, Any],
        *,
        agency_port: AgencyPort | None = None,
    ) -> dict[str, Any]: ...

    def updateCreatorStatus(self, creator_id: str, status: object) -> dict[str, Any]: ...

    def addCreatorAccount(self, creator_id: str, profile_url: object) -> dict[str, Any]: ...

    def removeCreatorAccount(self, creator_id: str, account_uid: str) -> dict[str, Any]: ...

    def updateCreatorRelations(
        self,
        creator_id: str,
        payload: dict[str, Any],
        *,
        agency_port: AgencyPort | None = None,
    ) -> dict[str, Any]: ...

    def importTaskResults(
        self,
        task_id: str,
        records: list[dict[str, Any]],
        *,
        source: str,
        imported_at: str,
    ) -> dict[str, Any]: ...

    def upsertExternalAgencyContact(
        self,
        external_record_id: str,
        *,
        name: str,
        whatsapp: str = "",
        source: str = "feishu_compat",
    ) -> dict[str, Any]: ...


RepositoryProvider = Callable[[], CreatorRepositoryReader]
TaskPortProvider = Callable[[], TaskPort]
AgencyPortProvider = Callable[[], AgencyPort]
DataProtectionLoader = Callable[[], dict]
DataProtectionSaver = Callable[[dict], None]
SourceContactResolver = Callable[[object], dict | None]
FourTableConfigProvider = Callable[[], dict]
CreatorLibraryCacheProvider = Callable[[], Any]
DashboardResponseCacheInvalidator = Callable[[], None]


class CreatorService:
    """Resolve a repository per operation instead of retaining scoped state."""

    def __init__(
        self,
        repository_provider: RepositoryProvider,
        task_port_provider: TaskPortProvider,
        data_protection_loader: DataProtectionLoader | None = None,
        data_protection_saver: DataProtectionSaver | None = None,
        source_contact_resolver: SourceContactResolver | None = None,
        four_table_config_provider: FourTableConfigProvider | None = None,
        agency_port_provider: AgencyPortProvider | None = None,
        creator_library_cache_provider: CreatorLibraryCacheProvider | None = None,
        dashboard_response_cache_invalidator: DashboardResponseCacheInvalidator | None = None,
    ) -> None:
        self._repository_provider = repository_provider
        self._task_port_provider = task_port_provider
        self._data_protection_loader = data_protection_loader or (lambda: {})
        self._data_protection_saver = data_protection_saver or (lambda _data: None)
        self._source_contact_resolver = source_contact_resolver or (lambda _value: None)
        self._four_table_config_provider = four_table_config_provider or (lambda: {})
        self._agency_port_provider = agency_port_provider
        self._creator_library_cache_provider = creator_library_cache_provider
        self._dashboard_response_cache_invalidator = dashboard_response_cache_invalidator

    def _invalidate_creator_library_cache(self) -> None:
        if self._creator_library_cache_provider is not None:
            self._creator_library_cache_provider().invalidate()

    def _invalidate_dashboard_response_cache(self) -> None:
        if self._dashboard_response_cache_invalidator is not None:
            self._dashboard_response_cache_invalidator()

    def _invalidate_creator_read_caches(self, payload: dict[str, Any] | None = None) -> None:
        self._invalidate_creator_library_cache()
        # Agency-only reassignment is not represented in the current Dashboard payload.
        if payload is None or set(payload) != {"agency_id"}:
            self._invalidate_dashboard_response_cache()

    def prepare_four_table_sync(
        self, command: FourTableSyncCommand
    ) -> PreparedFourTableSync:
        task = dict(command.task)
        rows = [dict(row) for row in command.rows]
        email_recheck_only = task.get("task_type") == "email_recheck"
        results: list[dict[str, Any]] = []
        validation_errors: list[str] = []
        skipped_records: list[str] = []
        success_records = 0
        partial_records = 0
        skipped_abnormal = 0
        for index, row in enumerate(rows, start=1):
            result = scraper_module.row_to_result(row)
            account_uid = scraper_module.build_creator_uid(result) or f"第 {index} 条"
            scrape_status = str(result.get("scrape_status") or "success").strip()
            if scrape_status not in {"success", "partial_success"}:
                skipped_abnormal += 1
                skipped_records.append(
                    f"{account_uid}：抓取状态为 {scrape_status}，已跳过。"
                )
                continue
            row_results, row_errors = self._validate_four_table_sync_rows([row])
            if email_recheck_only:
                row_errors = [
                    error for error in row_errors if "抓取状态为" in error
                ]
            if row_errors:
                validation_errors.extend(row_errors)
                skipped_records.extend(row_errors)
                continue
            results.extend(row_results)
            if scrape_status == "partial_success":
                partial_records += 1
            else:
                success_records += 1
        warnings = self._partial_scrape_warnings(rows)
        if not rows:
            validation_errors.append("当前任务没有可同步的抓取结果。")
        return PreparedFourTableSync(
            task_id=command.task_id,
            record_count=len(rows),
            results=tuple(results),
            validation_errors=tuple(validation_errors),
            warnings=tuple(warnings),
            skipped=tuple(skipped_records),
            success_records=success_records,
            partial_records=partial_records,
            skipped_abnormal=skipped_abnormal,
            email_recheck_only=email_recheck_only,
            data_source=self._task_data_source(task),
            email_source=self._task_email_source(task),
            source_contact_record_id=(
                str(task.get("source_contact_record_id") or "").strip()
                if task.get("task_type") == "manual"
                else ""
            ),
        )

    def execute_four_table_sync(
        self, prepared: PreparedFourTableSync
    ) -> FourTableSyncResult:
        data_protection = self._data_protection_loader()
        results = [dict(result) for result in prepared.results]
        summary = scraper_module.push_to_feishu_four_tables(
            results,
            self._four_table_config_provider(),
            email_recheck_only=prepared.email_recheck_only,
            data_source=prepared.data_source,
            email_source=prepared.email_source,
            data_protection=data_protection,
            source_contact_record_id=prepared.source_contact_record_id,
        )
        sync_logs = tuple(
            dict(item)
            for item in summary.get("sync_logs", [])
            if isinstance(item, dict)
        )
        result_by_uid = {
            scraper_module.build_creator_uid(result): result
            for result in results
            if scraper_module.build_creator_uid(result)
        }
        with shared_storage_lock():
            current_protection = self._data_protection_loader()
            protection_changed = False
            now = self._utc_now()
            for entry in sync_logs:
                if (
                    scraper_module.FOUR_TABLE_ACCOUNT_FIELD_EMAIL
                    not in entry.get("updated_fields", [])
                ):
                    continue
                account_uid = str(entry.get("account_uid") or "")
                result = result_by_uid.get(account_uid) or {}
                email = str(result.get("email_display") or "")
                if email and email != scraper_module.NO_EMAIL:
                    protection_changed = self.merge_data_protection(
                        current_protection,
                        account_uid,
                        {scraper_module.FIELD_EMAIL: email},
                        prepared.data_source,
                        prepared.task_id,
                        str(entry.get("updated_at") or now),
                    ) or protection_changed
            if protection_changed:
                self._data_protection_saver(current_protection)
        return FourTableSyncResult(
            created_creators=int(summary.get("created_creators") or 0),
            created_accounts=int(summary.get("created_accounts") or 0),
            updated_accounts=int(summary.get("updated_accounts") or 0),
            updated_creators=int(summary.get("updated_creators") or 0),
            skipped=int(summary.get("skipped") or 0),
            errors=tuple(str(item) for item in summary.get("errors", [])),
            sync_logs=sync_logs,
        )

    def prepare_manual_task(
        self, command: ManualTaskPreparationCommand
    ) -> PreparedManualTask:
        payload = dict(command.payload)
        profile_url = str(payload.get("profile_url") or "").strip()
        if not profile_url:
            raise ValueError("主页链接不能为空。")

        normalized = scraper_module.normalize_link_record(profile_url)
        if not normalized.get("valid"):
            raise ValueError(str(normalized.get("reason") or "主页链接无效。"))
        platform_by_key = {
            "tiktok": "TikTok",
            "instagram": "Instagram",
            "youtube": "YouTube",
        }
        normalized_platform = platform_by_key.get(
            str(normalized.get("platform") or "").lower(), ""
        )
        selected_platform = str(payload.get("platform") or "").strip()
        if selected_platform not in {"TikTok", "Instagram", "YouTube"}:
            raise ValueError("请选择平台。")
        if selected_platform != normalized_platform:
            raise ValueError(f"主页链接属于 {normalized_platform}，请确认所选平台。")

        name = str(payload.get("name") or "").strip()
        email = str(payload.get("email") or "").strip()
        whatsapp = str(payload.get("whatsapp") or "").strip()
        note = str(payload.get("note") or "")
        source_contact = self._source_contact_resolver(
            payload.get("source_contact_record_id")
        )
        raw_followers = str(payload.get("follower_count") or "").strip()
        follower_count = scraper_module.normalize_follower_count(raw_followers)
        if raw_followers and not follower_count:
            raise ValueError("粉丝数格式错误，请填写如 10K、1.2M 或 100000。")
        if email:
            self.validate_task_result_updates(
                {scraper_module.FIELD_NAME: name or "未命名"},
                {scraper_module.FIELD_EMAIL: email},
            )
        if whatsapp:
            self.validate_task_result_updates(
                {scraper_module.FIELD_NAME: name or "未命名"},
                {REVIEW_FIELD_WHATSAPP: whatsapp},
            )
        if follower_count:
            self.validate_task_result_updates(
                {scraper_module.FIELD_NAME: name or "未命名"},
                {scraper_module.FIELD_FOLLOWER_COUNT: follower_count},
            )
        protected_values = {
            field: value
            for field, value in {
                scraper_module.FIELD_NAME: name,
                scraper_module.FIELD_EMAIL: email,
                scraper_module.FIELD_FOLLOWER_COUNT: follower_count,
                REVIEW_FIELD_WHATSAPP: whatsapp,
                REVIEW_FIELD_NOTE: note,
            }.items()
            if value
        }
        return PreparedManualTask(
            task_name=str(payload.get("task_name") or ""),
            creator_name=name,
            platform=selected_platform,
            profile_url=str(normalized.get("normalized_url") or "").strip(),
            follower_count=follower_count,
            email=email,
            whatsapp=whatsapp,
            note=note,
            source_contact_record_id=str(
                (source_contact or {}).get("record_id") or ""
            ),
            source_contact_name=str((source_contact or {}).get("name") or ""),
            source_contact_whatsapp=str(
                (source_contact or {}).get("whatsapp") or ""
            ),
            protected_values=protected_values,
        )

    def commit_manual_task_protection(
        self, command: ManualTaskProtectionCommand
    ) -> None:
        with shared_storage_lock():
            protection = self._data_protection_loader()
            if self.merge_data_protection(
                protection,
                command.account_uid,
                dict(command.values),
                "人工录入",
                command.task_id,
                command.updated_at,
            ):
                self._data_protection_saver(protection)

    def upsert_external_agency_contact(
        self, contact: ExternalAgencyContactCommand
    ) -> ExternalAgencyContact:
        if self._agency_port_provider is None:
            # Compatibility for existing injected CreatorRepository test doubles.
            saved = self._repository_provider().upsertExternalAgencyContact(
                contact.external_record_id,
                name=contact.name,
                whatsapp=contact.whatsapp,
                source=contact.source,
            )
        else:
            saved = self._agency_port_provider().upsert_external_contact(
                contact.external_record_id,
                name=contact.name,
                whatsapp=contact.whatsapp,
                source=contact.source,
            )
        self._invalidate_creator_library_cache()
        return ExternalAgencyContact(
            contact_id=str(saved.get("contact_id") or ""),
            external_record_id=str(saved.get("external_record_id") or ""),
            name=str(saved.get("name") or ""),
            agency_id=str(saved.get("agency_id") or ""),
            whatsapp=str(saved.get("whatsapp") or ""),
            source=str(saved.get("source") or ""),
            created_at=str(saved.get("created_at") or ""),
            updated_at=str(saved.get("updated_at") or ""),
        )

    def get_creator_library(
        self,
        *,
        include_archived: bool = False,
        page: int = 1,
        page_size: int = 24,
        sort: str = "created_at",
        order: str = "desc",
        filters: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        repository = self._repository_provider()
        query = {
            "include_archived": include_archived,
            "page": page,
            "page_size": page_size,
            "sort": sort,
            "order": order,
            "filters": filters,
        }
        if self._creator_library_cache_provider is None:
            result = repository.getCreatorsPage(**query)
        else:
            result = repository.getCreatorsPageFromSnapshot(
                self._get_creator_library_snapshot(repository), **query
            )
        # Preserve the legacy records alias while clients migrate to creators.
        return {**result, "records": result["creators"]}

    def import_creator_batch(self, payload: bytes) -> dict[str, int]:
        parsed_rows = parse_creator_import_workbook(payload)
        repository = self._repository_provider()
        prepared: list[dict[str, Any]] = []
        errors: list[dict[str, Any]] = []

        for parsed in parsed_rows:
            values = {
                key: value
                for key, value in parsed.values.items()
                if key not in IGNORED_IMPORT_HEADERS
            }
            platform_value = str(values.get("platform") or "").strip()
            profile_url = str(values.get("profile_url") or "").strip()
            if not platform_value:
                errors.append(self._batch_row_error(parsed.excel_row, "MISSING_REQUIRED_FIELD", "platform"))
            if not profile_url:
                errors.append(self._batch_row_error(parsed.excel_row, "MISSING_REQUIRED_FIELD", "profile_url"))
            if not platform_value or not profile_url:
                continue

            platform = self._canonical_platform(platform_value)
            if not platform:
                errors.append(self._batch_row_error(parsed.excel_row, "INVALID_PLATFORM", "platform"))
                continue
            normalized = scraper_module.normalize_link_record(profile_url)
            normalized_url = str(normalized.get("normalized_url") or "").strip()
            normalized_platform = self._canonical_platform(normalized.get("platform"))
            if not normalized.get("valid") or not normalized_url or normalized_platform != platform:
                errors.append(self._batch_row_error(parsed.excel_row, "INVALID_PROFILE_URL", "profile_url"))
                continue
            account_uid = scraper_module.build_creator_uid(
                {"platform": platform, "url": normalized_url}
            )
            if not account_uid:
                errors.append(self._batch_row_error(parsed.excel_row, "INVALID_PROFILE_URL", "profile_url"))
                continue
            prepared.append(
                {
                    **{header: str(values.get(header) or "").strip() for header in values},
                    "excel_row": parsed.excel_row,
                    "platform": platform,
                    "profile_url": normalized_url,
                    "account_uid": account_uid,
                }
            )

        rows_by_uid: dict[str, list[dict[str, Any]]] = {}
        for row in prepared:
            rows_by_uid.setdefault(row["account_uid"], []).append(row)
        duplicate_rows = {
            row["excel_row"]
            for rows in rows_by_uid.values()
            if len(rows) > 1
            for row in rows
        }
        errors.extend(
            self._batch_row_error(row_number, "DUPLICATE_IN_FILE")
            for row_number in sorted(duplicate_rows)
        )

        agency_cache: dict[str, bool] = {}
        for row in prepared:
            agency_id = str(row.get("agency_id") or "")
            if not agency_id or row["excel_row"] in duplicate_rows:
                continue
            if agency_id not in agency_cache:
                try:
                    if self._agency_port_provider is None:
                        raise ValueError("Agency boundary unavailable")
                    self._agency_port_provider().get_agency(agency_id)
                    agency_cache[agency_id] = True
                except ValueError:
                    agency_cache[agency_id] = False
            if not agency_cache[agency_id]:
                errors.append(
                    self._batch_row_error(row["excel_row"], "UNKNOWN_AGENCY", "agency_id")
                )

        invalid_row_numbers = {int(error["row"]) for error in errors}
        valid_rows = [
            row
            for row in prepared
            if row["excel_row"] not in invalid_row_numbers
        ]
        # Only validation failures need the legacy "valid_new_rows" preview.
        # A successful batch resolves existing identities inside the one write scope.
        existing_uids = (
            repository.getExistingCreatorAccountUids(
                {row["account_uid"] for row in valid_rows}
            )
            if errors
            else set()
        )
        summary = {
            "total_rows": len(parsed_rows),
            "valid_new_rows": sum(
                1 for row in valid_rows if row["account_uid"] not in existing_uids
            ),
            "skipped_existing": sum(
                1 for row in valid_rows if row["account_uid"] in existing_uids
            ),
            "invalid_rows": len(invalid_row_numbers),
        }
        if errors:
            errors.sort(key=lambda item: (int(item["row"]), str(item["code"])))
            raise CreatorBatchImportError(
                "BATCH_IMPORT_VALIDATION_FAILED", summary=summary, rows=errors
            )

        try:
            result = repository.createCreatorsBatch(valid_rows)
        except Exception as exc:
            raise CreatorBatchImportError("BATCH_IMPORT_WRITE_FAILED") from exc
        self._invalidate_creator_read_caches()
        return {
            "total_rows": len(parsed_rows),
            "created": int(result.get("created") or 0),
            "skipped_existing": int(result.get("skipped_existing") or 0),
        }

    def export_creators(self, creator_ids: object) -> bytes:
        """Export a complete, all-or-nothing selection from the Creator Library."""
        if not isinstance(creator_ids, list) or not creator_ids:
            raise ValueError("CREATOR_IDS_REQUIRED")
        normalized_ids = [str(creator_id or "").strip() for creator_id in creator_ids]
        if not all(normalized_ids):
            raise ValueError("CREATOR_IDS_REQUIRED")

        repository = self._repository_provider()
        snapshot = self._get_creator_library_snapshot(repository)
        index = snapshot.get("creator_id_index") if isinstance(snapshot, dict) else None
        if not isinstance(index, dict):
            raise RuntimeError("CREATOR_EXPORT_FAILED")
        missing = [creator_id for creator_id in normalized_ids if creator_id not in index]
        if missing:
            raise LookupError("CREATOR_NOT_FOUND")
        return build_creator_export_workbook([dict(index[creator_id]) for creator_id in normalized_ids])

    def _get_creator_library_snapshot(self, repository: CreatorRepositoryReader) -> dict[str, Any]:
        if self._creator_library_cache_provider is None:
            return repository.getCreatorLibrarySnapshot()
        return self._creator_library_cache_provider().get_snapshot(
            repository.workbook_path,
            repository.getCreatorLibrarySnapshot,
        )

    @staticmethod
    def get_creator_import_template() -> bytes:
        return build_creator_import_template()

    @staticmethod
    def _canonical_platform(value: object) -> str:
        return {
            "tiktok": "TikTok",
            "instagram": "Instagram",
            "youtube": "YouTube",
        }.get(str(value or "").strip().casefold(), "")

    @staticmethod
    def _batch_row_error(row: int, code: str, field: str = "") -> dict[str, Any]:
        error: dict[str, Any] = {"row": row, "status": "INVALID", "code": code}
        if field:
            error["field"] = field
        return error

    def get_creator_detail(self, creator_id: str) -> dict[str, Any]:
        return self._repository_provider().getCreatorDetail(creator_id)

    def get_creator_trend(self, creator_id: str) -> dict[str, Any]:
        return self._repository_provider().getCreatorTrend(creator_id)

    def get_creator_snapshots(self, creator_id: str) -> dict[str, Any]:
        return {
            "creator_id": creator_id,
            "snapshots": self._repository_provider().getCreatorSnapshots(creator_id),
        }

    def update_creator_profile(
        self, creator_id: str, payload: dict[str, Any]
    ) -> dict[str, Any]:
        agency_port = (
            self._agency_port_provider()
            if self._agency_port_provider is not None and "agency_id" in payload
            else None
        )
        repository = self._repository_provider()
        result = {
            "creator": (
                repository.updateCreator(creator_id, payload)
                if agency_port is None
                else repository.updateCreator(
                    creator_id, payload, agency_port=agency_port
                )
            )
        }
        self._invalidate_creator_read_caches(payload)
        return result

    def update_creator_status(self, creator_id: str, status: object) -> dict[str, Any]:
        result = self._repository_provider().updateCreatorStatus(creator_id, status)
        self._invalidate_creator_read_caches()
        return result

    def add_creator_account(self, creator_id: str, profile_url: object) -> dict[str, Any]:
        result = self._repository_provider().addCreatorAccount(creator_id, profile_url)
        self._invalidate_creator_read_caches()
        return result

    def link_existing_creator_account(self, payload: object) -> dict[str, Any]:
        if not isinstance(payload, dict) or payload.get("action") != "LINK_EXISTING_CREATOR":
            raise ExtensionMutationError("EXPLICIT_ACTION_REQUIRED", "必须明确指定关联操作。", 422)
        creator_id = str(payload.get("creator_id") or "").strip()
        platform = str(payload.get("platform") or "").strip().casefold()
        profile_url = payload.get("profile_url")
        labels = {"tiktok": "TikTok", "instagram": "Instagram", "youtube": "YouTube"}
        resolved = CreatorURLResolver.resolve_syntax(profile_url)
        if (
            not creator_id or platform not in labels
            or resolved.get("resolution_status") != "resolved"
            or resolved.get("input_type") != "profile"
            or resolved.get("platform") != labels.get(platform)
        ):
            raise ExtensionMutationError("ACCOUNT_IDENTITY_INVALID", "达人或账号主页身份无效。", 422)
        canonical_url = str(resolved["canonical_profile_url"])
        account_uid = scraper_module.build_creator_uid({
            "platform": labels[platform], "url": canonical_url,
        })
        expected_uid = str(payload.get("expected_account_uid") or "").strip()
        if expected_uid and expected_uid != account_uid:
            raise ExtensionMutationError("ACCOUNT_IDENTITY_STALE", "页面账号身份已变化。", 409)
        result = self._repository_provider().linkNewAccountToCreator(
            creator_id, labels[platform], canonical_url, account_uid
        )
        if result["changed"]:
            self._invalidate_creator_read_caches()
        return result

    def remove_creator_account(self, creator_id: str, account_uid: str) -> dict[str, Any]:
        result = self._repository_provider().removeCreatorAccount(creator_id, account_uid)
        self._invalidate_creator_read_caches()
        return result

    def update_creator_relations(
        self, creator_id: str, payload: dict[str, Any]
    ) -> dict[str, Any]:
        agency_port = (
            self._agency_port_provider()
            if self._agency_port_provider is not None
            else None
        )
        repository = self._repository_provider()
        result = (
            repository.updateCreatorRelations(creator_id, payload)
            if agency_port is None
            else repository.updateCreatorRelations(
                creator_id, payload, agency_port=agency_port
            )
        )
        self._invalidate_creator_read_caches(payload)
        return result

    def import_creator_from_extension(
        self,
        analysis: dict[str, Any],
        *,
        action: str,
        compensation_task_id: str,
    ) -> dict[str, Any]:
        """Persist one prepared Extension analysis through the Creator boundary."""
        action = validate_extension_action(action)
        try:
            creator = (
                analysis.get("creator")
                if isinstance(analysis.get("creator"), dict)
                else {}
            )
            agency_id = str(creator.get("agency_id") or "").strip() if action == "ADD" else ""
            if agency_id:
                if self._agency_port_provider is None:
                    raise ValueError("Agency boundary unavailable.")
                self._agency_port_provider().get_agency(agency_id)
            result = self._repository_provider().saveCreator(
                analysis,
                extension_action=action,
            )
            self._invalidate_creator_read_caches()
            return result
        except Exception:
            # Preserve the original import failure even when task cleanup also fails.
            try:
                self._task_port_provider().delete_task(compensation_task_id)
            except Exception:
                pass
            raise

    def assert_extension_mutation_allowed(
        self,
        action: str,
        account_uid: str,
    ) -> None:
        """Fail before task creation while the caller holds the mutation lock."""
        action = validate_extension_action(action)
        lookup = self._repository_provider().getExtensionAccountLookup(account_uid)
        if lookup is not None and lookup.get("ambiguous"):
            raise ExtensionMutationError(
                "AMBIGUOUS",
                "该平台账号存在多条身份记录，无法安全执行操作。",
                409,
            )
        if action == "ADD" and lookup is not None:
            raise ExtensionMutationError(
                "ACCOUNT_ALREADY_EXISTS",
                "该平台账号已存在，不能重复添加。",
                409,
            )
        if action == "UPDATE" and lookup is None:
            raise ExtensionMutationError(
                "ACCOUNT_NOT_FOUND",
                "未找到要更新的平台账号。",
                404,
            )

    def import_url_email_capture(
        self,
        task_id: str,
        record: dict[str, Any],
        *,
        imported_at: str,
    ) -> dict[str, Any]:
        """Persist one email-only profile result through the existing task import path."""
        result = self._repository_provider().importTaskResults(
            task_id,
            [record],
            source="m8_7_profile_email_capture",
            imported_at=imported_at,
        )
        self._invalidate_creator_read_caches()
        return result

    def get_creator_accounts(self) -> list[dict[str, Any]]:
        """Expose the existing account read model to bounded service workflows."""
        repository = self._repository_provider()
        accounts = repository.getCreatorAccounts("")
        names_by_creator = {
            str(record.get("creator_id") or ""): str(record.get("creator_name") or "")
            for record in self._get_creator_library_snapshot(repository).get("creators", [])
            if str(record.get("creator_id") or "")
        }
        return [
            {
                **account,
                "creator_name": names_by_creator.get(str(account.get("creator_id") or ""), ""),
            }
            for account in accounts
        ]

    def lookup_extension_account(self, platform: object, profile_url: object) -> dict[str, Any]:
        """Resolve extension account awareness through authoritative URL and SQLite identity."""
        platform_key = str(platform or "").strip().casefold()
        platform_labels = {
            "tiktok": "TikTok",
            "instagram": "Instagram",
            "youtube": "YouTube",
        }
        expected_platform = platform_labels.get(platform_key)
        resolved = CreatorURLResolver.resolve_syntax(profile_url)
        if (
            expected_platform is None
            or resolved.get("resolution_status") != "resolved"
            or resolved.get("input_type") != "profile"
            or resolved.get("platform") != expected_platform
        ):
            return {"state": "INVALID_REQUEST"}

        canonical_url = str(resolved.get("canonical_profile_url") or "")
        account_uid = scraper_module.build_creator_uid({
            "platform": expected_platform,
            "url": canonical_url,
        })
        lookup = self._repository_provider().getExtensionAccountLookup(account_uid)
        if lookup is None:
            return {"state": "ACCOUNT_NOT_FOUND"}
        if lookup.get("ambiguous"):
            return {"state": "AMBIGUOUS"}

        creator = lookup.get("creator") if isinstance(lookup.get("creator"), dict) else {}
        account = lookup.get("account") if isinstance(lookup.get("account"), dict) else {}
        linked_accounts = lookup.get("linked_accounts") if isinstance(lookup.get("linked_accounts"), list) else []

        def account_summary(row: dict[str, Any], *, include_updated: bool = False) -> dict[str, Any]:
            summary = {
                "platform": str(row.get("platform") or ""),
                "profile_url": str(row.get("profile_url") or ""),
                "handle": str(row.get("username") or ""),
            }
            if include_updated:
                # Account updated_at is the latest persisted account refresh; never synthesize it.
                summary["updated_at"] = str(row.get("updated_at") or "") or None
            return summary

        return {
            "state": "ACCOUNT_EXISTS",
            "creator": {"display_name": str(creator.get("name") or creator.get("creator_name") or "")},
            "account": account_summary(account, include_updated=True),
            "linked_accounts": [account_summary(row) for row in linked_accounts],
        }

    def get_extension_account_context(self, platform: object, profile_url: object) -> dict[str, Any]:
        """Return bounded authoritative identity for trusted extension workflows."""
        platform_key = str(platform or "").strip().casefold()
        platform_labels = {"tiktok": "TikTok", "instagram": "Instagram", "youtube": "YouTube"}
        expected_platform = platform_labels.get(platform_key)
        resolved = CreatorURLResolver.resolve_syntax(profile_url)
        if (expected_platform is None or resolved.get("resolution_status") != "resolved"
                or resolved.get("input_type") != "profile" or resolved.get("platform") != expected_platform):
            return {"state": "invalid", "canonical_url": ""}
        canonical_url = str(resolved.get("canonical_profile_url") or "")
        account_uid = scraper_module.build_creator_uid({"platform": expected_platform, "url": canonical_url})
        lookup = self._repository_provider().getExtensionAccountLookup(account_uid)
        if lookup is None:
            return {"state": "not_recorded", "canonical_url": canonical_url}
        if lookup.get("ambiguous"):
            return {"state": "ambiguous", "canonical_url": canonical_url}
        creator = lookup.get("creator") if isinstance(lookup.get("creator"), dict) else {}
        account = lookup.get("account") if isinstance(lookup.get("account"), dict) else {}
        email = str(account.get("account_email") or "").strip()
        return {
            "state": "recorded", "canonical_url": canonical_url,
            "creator_id": str(creator.get("creator_id") or ""),
            "creator_name": str(creator.get("name") or creator.get("creator_name") or ""),
            "account_uid": str(account.get("account_uid") or account_uid),
            "account_email": email,
            "email_state": "present" if email else "missing",
            "language": str(creator.get("language") or ""),
            "country": str(creator.get("country") or ""),
        }

    def lookup_extension_candidates(self, profile_urls: object) -> list[dict[str, Any]]:
        values = profile_urls if isinstance(profile_urls, list) else []
        if len(values) > 200:
            raise ValueError("候选账号数量超过单次查询上限。")
        results = []
        for raw_url in values:
            resolved = CreatorURLResolver.resolve_syntax(raw_url)
            platform = str(resolved.get("platform") or "")
            context = self.get_extension_account_context(platform, raw_url) if platform else {
                "state": "invalid", "canonical_url": ""
            }
            results.append({
                "input_url": str(raw_url or "").strip(),
                "canonical_url": context.get("canonical_url", ""),
                "record_state": context.get("state", "invalid"),
                "email_state": context.get("email_state", "unknown") if context.get("state") == "recorded" else "unknown",
            })
        return results

    def check_email_deduplication(self, source_lines: list[object]) -> dict[str, Any]:
        """Classify pasted emails against the authoritative CreatorAccount emails.

        This is deliberately a read-only check. Email ownership is account-scoped;
        Creator-level CRM email fields are not used as account identities here.
        """
        inventory = self._repository_provider().getCreatorInventoryRows()
        creators = {
            str(row.get("creator_id") or "").strip(): str(row.get("name") or "").strip()
            for row in inventory.get("creators", [])
            if str(row.get("creator_id") or "").strip()
        }
        database_matches: dict[str, list[dict[str, str]]] = {}
        for account in inventory.get("accounts", []):
            stored_email = str(account.get("account_email") or "").strip()
            normalized_email = normalize_email_for_deduplication(stored_email)
            if not normalized_email or not REVIEW_EMAIL_PATTERN.fullmatch(normalized_email):
                continue
            creator_id = str(account.get("creator_id") or "").strip()
            database_matches.setdefault(normalized_email, []).append({
                "creator_id": creator_id,
                "creator_name": creators.get(creator_id, ""),
                "account_uid": str(account.get("account_uid") or "").strip(),
                "platform": str(account.get("platform") or "").strip(),
                "username": str(account.get("username") or "").strip(),
                "profile_url": str(account.get("profile_url") or "").strip(),
                # The persisted account model has no authoritative email-source field.
                "email_source": str(account.get("email_source") or "").strip(),
            })
        return build_email_deduplication_payload(source_lines, database_matches)

    def get_creator_task(self, creator_id: str) -> dict[str, Any]:
        """Return the existing review task linked to one Creator."""
        detail = self._repository_provider().getCreatorDetail(creator_id)
        task_id = str(detail["record"].get("task_id") or "")
        task = self._task_port_provider().get_task(task_id)
        return {
            "task": task.to_response(),
            "created": False,
            "message": "已打开关联的审核任务。",
        }

    def get_email_recheck_candidates(self) -> EmailRecheckCandidateScan:
        accounts = self._repository_provider().getCreatorAccounts("")
        duplicate_uids: set[str] = set()
        seen_uids: set[str] = set()
        candidates: list[EmailRecheckCandidate] = []
        skipped: list[str] = []
        supported_platforms = {"TikTok", "Instagram", "YouTube"}
        for account in accounts:
            account_uid = str(account.get("account_uid") or "").strip()
            if not account_uid:
                skipped.append("missing_uid: 账号唯一ID为空")
                continue
            if account_uid in seen_uids:
                duplicate_uids.add(account_uid)
                skipped.append(f"duplicate_uid: {account_uid}")
                continue
            seen_uids.add(account_uid)
            account_email = str(account.get("account_email") or "").strip()
            if account_email and account_email != scraper_module.NO_EMAIL:
                continue
            platform = str(account.get("platform") or "").strip()
            profile_url = str(account.get("profile_url") or "").strip()
            if platform not in supported_platforms or not profile_url:
                skipped.append(f"{account_uid}: 平台或主页链接不完整")
                continue
            normalized = scraper_module.normalize_link_record(profile_url)
            normalized_url = str(normalized.get("normalized_url") or "")
            identity_result = scraper_module.build_result(
                url=normalized_url,
                platform=platform,
                name=str(account.get("username") or "").strip(),
            )
            if (
                not normalized.get("valid")
                or scraper_module.build_creator_uid(identity_result) != account_uid
            ):
                skipped.append(
                    f"{account_uid}: 账号唯一ID、平台或主页链接不完整/不一致"
                )
                continue
            candidates.append(
                EmailRecheckCandidate(
                    creator_id=str(account.get("creator_id") or ""),
                    account_id=str(account.get("account_id") or ""),
                    account_uid=account_uid,
                    platform=platform,
                    profile_url=normalized_url,
                    username=str(account.get("username") or "").strip(),
                    account_email=account_email,
                )
            )
        return EmailRecheckCandidateScan(
            scanned_accounts=len(accounts),
            candidates=tuple(candidates),
            skipped=tuple(skipped),
            duplicate_uids=tuple(sorted(duplicate_uids)),
        )

    def prepare_task_result_update(
        self, command: TaskResultUpdateCommand
    ) -> PreparedTaskResultUpdate:
        result_rows = [dict(row) for row in command.result_rows]
        progress_rows = [dict(row) for row in command.progress_rows]
        result_matches = [
            row for row in result_rows if self._account_uid_for_row(row) == command.account_uid
        ]
        if len(result_matches) != 1:
            raise ValueError("未找到唯一的任务结果记录。")
        if not any(
            self._account_uid_for_row(row) == command.account_uid
            for row in progress_rows
        ):
            raise ValueError("未找到对应的任务进度记录。")

        target_row = result_matches[0]
        updates = self.validate_task_result_updates(target_row, command.fields)
        modified_fields = {
            field: {"old": str(target_row.get(field) or ""), "new": value}
            for field, value in updates.items()
            if str(target_row.get(field) or "") != value
        }
        if not modified_fields:
            raise ValueError("没有检测到需要保存的修改。")

        task_result_fields = (scraper_module.FIELD_FOLLOWER_COUNT, *REVIEW_CSV_FIELDS)
        for rows in (result_rows, progress_rows):
            for row in rows:
                for field in task_result_fields:
                    row.setdefault(
                        field, "待检查" if field == REVIEW_FIELD_DATA_STATUS else ""
                    )
                if self._account_uid_for_row(row) == command.account_uid:
                    row.update(updates)
                    row[REVIEW_FIELD_DATA_STATUS] = "待同步"
                    row[REVIEW_FIELD_MODIFIED_AT] = command.updated_at

        result_fieldnames = tuple(
            dict.fromkeys((*command.result_fieldnames, *task_result_fields))
        )
        progress_fieldnames = tuple(
            dict.fromkeys((*command.progress_fieldnames, *task_result_fields))
        )
        return PreparedTaskResultUpdate(
            account_uid=command.account_uid,
            modified_fields=modified_fields,
            updated_at=command.updated_at,
            data_status="待同步",
            result_fieldnames=result_fieldnames,
            result_rows=tuple(result_rows),
            progress_fieldnames=progress_fieldnames,
            progress_rows=tuple(progress_rows),
            protection_values=updates,
            protection_source=(
                "人工录入" if command.task_type == "manual" else "审核修改"
            ),
        )

    def commit_task_result_protection(
        self, task_id: str, update: PreparedTaskResultUpdate
    ) -> None:
        with shared_storage_lock():
            protection = self._data_protection_loader()
            if self.merge_data_protection(
                protection,
                update.account_uid,
                dict(update.protection_values),
                update.protection_source,
                task_id,
                update.updated_at,
            ):
                self._data_protection_saver(protection)

    def import_task_results(
        self, command: ImportTaskResultsCommand | TaskResultImportCommand
    ) -> CreatorImportSummary | CreatorImportResult:
        if isinstance(command, ImportTaskResultsCommand):
            summary = self._repository_provider().importTaskResults(
                command.task_id,
                [self._creator_import_item_record(item) for item in command.items],
                source=command.source,
                imported_at=command.imported_at,
            )
            self._invalidate_creator_read_caches()
            return CreatorImportSummary(
                input_records=int(summary.get("input_records") or 0),
                created_creators=int(summary.get("created_creators") or 0),
                created_accounts=int(summary.get("created_accounts") or 0),
                updated_accounts=int(summary.get("updated_accounts") or 0),
                duplicate_records=int(summary.get("duplicate_records") or 0),
                skipped_failed=int(summary.get("skipped_failed") or 0),
                skipped_invalid=int(summary.get("skipped_invalid") or 0),
                creator_ids=tuple(str(value) for value in summary.get("creator_ids", [])),
                account_ids=tuple(str(value) for value in summary.get("account_ids", [])),
            )
        task = dict(command.task)
        if not bool(task.get("creator_library_import_eligible")):
            return CreatorImportResult(
                {"status": "skipped", "reason": "historical_task_requires_manual_import"}
            )
        if (
            str(task.get("task_type") or "scrape") == "email_recheck"
            and not str(task.get("email_recheck_source") or "").strip()
        ):
            return CreatorImportResult(
                {"status": "skipped", "reason": "email_recheck_task"}
            )
        if str(task.get("status") or "") not in set(command.allowed_statuses):
            return CreatorImportResult(
                {"status": "skipped", "reason": "task_not_completed"}
            )

        summary = self._repository_provider().importTaskResults(
            command.task_id,
            self._task_rows_for_creator_library(task, command.rows),
            source=self._task_data_source(task),
            imported_at=str(
                task.get("finished_at") or task.get("created_at") or self._utc_now()
            ),
        )
        self._invalidate_creator_read_caches()
        imported_at = self._utc_now()
        public_summary = {
            key: value
            for key, value in summary.items()
            if key not in {"creator_ids", "account_ids"}
        }
        return CreatorImportResult(
            response={"status": "success", **summary},
            imported_at=imported_at,
            creator_ids=tuple(str(value) for value in summary["creator_ids"]),
            account_ids=tuple(str(value) for value in summary["account_ids"]),
            summary=public_summary,
        )

    @staticmethod
    def _creator_import_item_record(item: CreatorImportItem) -> dict[str, Any]:
        return {
            field: getattr(item, field)
            for field in CreatorImportItem.__dataclass_fields__
        }

    @staticmethod
    def validate_task_result_updates(
        row: dict, fields: Any
    ) -> dict[str, str]:
        if not isinstance(fields, dict) or not fields:
            raise ValueError("缺少可保存的审核字段。")
        unknown_fields = set(fields) - REVIEW_EDITABLE_FIELDS
        if unknown_fields:
            raise ValueError(f"不允许修改字段：{', '.join(sorted(unknown_fields))}")

        final_email = str(
            fields.get(scraper_module.FIELD_EMAIL, row.get(scraper_module.FIELD_EMAIL) or "")
        ).strip()
        email_for_validation = "" if final_email == scraper_module.NO_EMAIL else final_email
        if email_for_validation:
            if any(char.isspace() for char in email_for_validation):
                raise ValueError("邮箱格式错误：邮箱不能包含空格。")
            for email in email_for_validation.split(","):
                if not REVIEW_EMAIL_PATTERN.fullmatch(email):
                    raise ValueError("邮箱格式错误。")
        final_whatsapp = str(
            fields.get(REVIEW_FIELD_WHATSAPP, row.get(REVIEW_FIELD_WHATSAPP) or "")
        ).strip()
        if final_whatsapp:
            if not REVIEW_WHATSAPP_PATTERN.fullmatch(final_whatsapp):
                raise ValueError("WhatsApp号码格式异常。")
            digits = re.sub(r"\D", "", final_whatsapp)
            if not 7 <= len(digits) <= 20:
                raise ValueError("WhatsApp号码格式异常。")
        raw_followers = fields.get(
            scraper_module.FIELD_FOLLOWER_COUNT,
            row.get(scraper_module.FIELD_FOLLOWER_COUNT) or "",
        )
        final_followers = scraper_module.normalize_follower_count(str(raw_followers or "").strip())
        if str(raw_followers or "").strip() and not final_followers:
            raise ValueError("粉丝数格式错误，请填写如 10K、1.2M 或 100000。")

        normalized: dict[str, str] = {}
        for field, value in (
            (scraper_module.FIELD_NAME, str(fields.get(scraper_module.FIELD_NAME) or "").strip()),
            (scraper_module.FIELD_ACCOUNT_NAME, str(fields.get(scraper_module.FIELD_ACCOUNT_NAME) or "").strip()),
            (scraper_module.FIELD_EMAIL, final_email),
            (scraper_module.FIELD_FOLLOWER_COUNT, final_followers),
            (REVIEW_FIELD_WHATSAPP, final_whatsapp),
            (REVIEW_FIELD_NOTE, str(fields.get(REVIEW_FIELD_NOTE) or "")),
        ):
            if field in fields:
                normalized[field] = value
        return normalized

    @staticmethod
    def merge_data_protection(
        protection: dict,
        account_uid: str,
        values: dict[str, str],
        source: str,
        task_id: str,
        updated_at: str,
    ) -> bool:
        if not account_uid:
            return False
        changed = False
        account_fields = protection.setdefault(account_uid, {})
        incoming_priority = DATA_PROTECTION_PRIORITY.get(source, 0)
        for field, value in values.items():
            if field not in PROTECTED_DATA_FIELDS or not str(value or "").strip():
                continue
            current = account_fields.get(field)
            current_priority = DATA_PROTECTION_PRIORITY.get(
                str((current or {}).get("source") or ""), 0
            )
            if (
                isinstance(current, dict)
                and str(current.get("value") or "").strip()
                and current_priority > incoming_priority
            ):
                continue
            account_fields[field] = {
                "value": str(value),
                "source": source,
                "task_id": task_id,
                "updated_at": updated_at,
            }
            changed = True
        return changed

    @staticmethod
    def _account_uid_for_row(row: dict) -> str:
        return scraper_module.build_creator_uid(scraper_module.row_to_result(row))

    @classmethod
    def _task_rows_for_creator_library(
        cls, task: dict, rows: tuple[Any, ...]
    ) -> list[dict[str, Any]]:
        records: list[dict[str, Any]] = []
        source_contact_id = str(task.get("local_source_contact_id") or "").strip()
        extension_crm = (
            task.get("extension_crm")
            if isinstance(task.get("extension_crm"), dict)
            else {}
        )
        task_type = str(task.get("task_type") or "scrape").strip()
        for raw_row in rows:
            row = dict(raw_row)
            result = scraper_module.row_to_result(row)
            profile_url = str(result.get("url") or "").strip()
            normalized = scraper_module.normalize_link_record(profile_url)
            platform = str(
                result.get("platform") or normalized.get("platform") or ""
            ).strip()
            email = str(result.get("email_display") or "").strip()
            if email == scraper_module.NO_EMAIL:
                email = ""
            records.append(
                {
                    "account_uid": scraper_module.build_creator_uid(result),
                    "platform": platform,
                    "profile_url": str(normalized.get("normalized_url") or profile_url),
                    # Scrapers no longer supply page-title names. Retain only
                    # explicit/manual or historical result values here.
                    "creator_name": str(
                        result.get("name")
                        or task.get("manual_creator_name")
                        or ""
                    ).strip(),
                    "followers": str(result.get("follower_count") or "").strip(),
                    "email": email,
                    "whatsapp": str(result.get("whatsapp") or "").strip(),
                    "country": str(
                        result.get("country") or extension_crm.get("country") or ""
                    ).strip(),
                    "language": normalize_creator_language(
                        result.get("language") or extension_crm.get("language") or ""
                    ) or "",
                    "content_category": str(
                        result.get("content_category")
                        or extension_crm.get("content_category")
                        or ""
                    ).strip(),
                    "bio": str(result.get("bio") or "").strip(),
                    "note": str(result.get("note") or ""),
                    "latest_post_date": str(
                        result.get("latest_publish_date") or ""
                    ).strip(),
                    "last_scrape_time": str(result.get("last_scrape_time") or "").strip(),
                    "data_source": cls._task_data_source(task),
                    "scrape_status": str(result.get("scrape_status") or "").strip(),
                    "source_contact_id": source_contact_id,
                    "email_recheck": task_type == "email_recheck",
                }
            )
        return records

    @staticmethod
    def _task_data_source(task: dict) -> str:
        task_type = str(task.get("task_type") or "scrape")
        if task_type == "email_recheck":
            return "系统抓取"
        if task_type == "manual":
            return "人工+系统补充" if task.get("has_system_supplement") else "人工录入"
        return "系统抓取"

    @staticmethod
    def _task_email_source(task: dict) -> str:
        task_type = str(task.get("task_type") or "scrape")
        if task_type == "email_recheck":
            return "邮箱补全"
        if task_type == "manual":
            return "人工+系统补充" if task.get("has_system_supplement") else "人工录入"
        return "系统抓取"

    @staticmethod
    def _validate_four_table_sync_rows(
        rows: list[dict]
    ) -> tuple[list[dict], list[str]]:
        results: list[dict] = []
        errors: list[str] = []
        for index, row in enumerate(rows, start=1):
            result = scraper_module.row_to_result(row)
            account_uid = scraper_module.build_creator_uid(result)
            reference = account_uid or f"第 {index} 条"
            scrape_status = str(result.get("scrape_status") or "success").strip()
            if scrape_status in BLOCKING_SCRAPE_STATUSES:
                errors.append(
                    f"{reference}：抓取状态为 {scrape_status}，请重新抓取后再同步。"
                )
            email_display = str(row.get(scraper_module.FIELD_EMAIL) or "").strip()
            if email_display and email_display != scraper_module.NO_EMAIL:
                if any(char.isspace() for char in email_display):
                    errors.append(f"{reference}：邮箱格式错误，邮箱不能包含空格。")
                else:
                    for email in email_display.split(","):
                        if not REVIEW_EMAIL_PATTERN.fullmatch(email.strip()):
                            errors.append(
                                f"{reference}：邮箱格式错误：{email.strip() or email_display}"
                            )
            whatsapp = str(row.get(REVIEW_FIELD_WHATSAPP) or "").strip()
            if whatsapp:
                digits = re.sub(r"\D", "", whatsapp)
                if (
                    not REVIEW_WHATSAPP_PATTERN.fullmatch(whatsapp)
                    or not 7 <= len(digits) <= 20
                ):
                    errors.append(f"{reference}：WhatsApp号码格式异常。")
            raw_followers = str(
                row.get(scraper_module.FIELD_FOLLOWER_COUNT) or ""
            ).strip()
            if raw_followers and not scraper_module.normalize_follower_count(
                raw_followers
            ):
                errors.append(
                    f"{reference}：粉丝数格式错误，请填写如 10K、1.2M 或 100000。"
                )
            results.append(result)
        return results, errors

    @staticmethod
    def _partial_scrape_warnings(rows: list[dict]) -> list[str]:
        warnings: list[str] = []
        for index, row in enumerate(rows, start=1):
            result = scraper_module.row_to_result(row)
            if str(result.get("scrape_status") or "success").strip() != "partial_success":
                continue
            account_uid = scraper_module.build_creator_uid(result)
            warnings.append(
                f"{account_uid or f'第 {index} 条'}：部分抓取成功，请确认数据后继续管理。"
            )
        return warnings

    @staticmethod
    def _utc_now() -> str:
        return (
            datetime.now(timezone.utc)
            .replace(microsecond=0)
            .isoformat()
            .replace("+00:00", "Z")
        )
