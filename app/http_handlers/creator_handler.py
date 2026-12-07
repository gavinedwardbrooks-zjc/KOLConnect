"""Creator Library, Agency, Extension, and legacy cooperation endpoints."""

import re
import json

from app_logging import log_sanitized_exception
from creator_batch_import import CreatorBatchImportError
from api_contract import error_payload
from creator_repository import ExtensionMutationError
from storage.errors import StorageError
from services.creator_hard_delete_service import CreatorHardDeleteError
from services.creator_delete_impact_service import CreatorDeleteImpactError
from services.creator_merge_service import CreatorMergeError
from services.creator_ai_decision_service import CreatorAIDecisionError


XLSX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
CREATOR_IMPORT_TEMPLATE_FILENAME = "KOLConnect_Creator_Import_Template.xlsx"
CREATOR_EXPORT_FILENAME = "KOLConnect_Creator_Export.xlsx"


def handle(handler, request: dict, context: dict) -> bool:
    method = request["method"]
    path = request["path"]
    query = request["query"]
    services = context["services"]
    creator_service = services["creator"]
    agency_service = services["agency"]
    delete_impact_service = services["creator_delete_impact"]
    hard_delete_service = services["creator_hard_delete"]
    if method == "POST" and path in {
        "/api/creator-library/merge/preview",
        "/api/creator-library/merge/execute",
    }:
        payload = request["get_payload"]()
        merge_service = services["creator_merge"]
        if not isinstance(payload, dict):
            payload = {}
        try:
            if path.endswith("/preview"):
                result = merge_service.preview(
                    payload.get("primary_creator_id"),
                    payload.get("secondary_creator_id"),
                )
            else:
                result = merge_service.execute(
                    payload.get("primary_creator_id"),
                    payload.get("secondary_creator_id"),
                    confirm=payload.get("confirm"),
                    preview_fingerprint=payload.get("preview_fingerprint"),
                )
            handler._json({"ok": True, **result})
        except CreatorMergeError as exc:
            handler._json(exc.to_response(), status=exc.status)
        return True

    # POST /api/creator-library/{creator_id}/cooperations → 拒绝新增 Legacy Cooperation；{"ok": false, "error": "请使用 Campaign 创建新的合作。"}
    # PATCH /api/creator-library/{creator_id}/cooperations → 拒绝修改 Legacy Cooperation；{"ok": false, "error": "请使用 Campaign 创建新的合作。"}
    # PUT /api/creator-library/{creator_id}/cooperations → 拒绝替换 Legacy Cooperation；{"ok": false, "error": "请使用 Campaign 创建新的合作。"}
    # DELETE /api/creator-library/{creator_id}/cooperations → 拒绝删除 Legacy Cooperation；{"ok": false, "error": "请使用 Campaign 创建新的合作。"}
    if method in {"POST", "PATCH", "PUT", "DELETE"} and context["config"][
        "legacy_cooperation_pattern"
    ].fullmatch(path):
        handler._error(context["config"]["legacy_cooperation_read_only_message"], status=403)
        return True

    # GET /api/creator-library → 分页读取达人库；{"ok": true, "total": 0, "page": 1, "page_size": 24, "pages": 0, "creators": [...], "filter_options": {...}, "records": [...]}
    if method == "GET" and path == "/api/creator-library":
        include_archived = query.get("include_archived", [""])[0].lower() == "true"
        try:
            payload = creator_service.get_creator_library(
                include_archived=include_archived,
                page=int(query.get("page", ["1"])[0]),
                page_size=int(query.get("page_size", ["24"])[0]),
                sort=str(query.get("sort", ["created_at"])[0]),
                order=str(query.get("order", ["desc"])[0]).lower(),
                filters={
                    key: query.get(key, [""])[0]
                    for key in (
                        "search", "platform", "country", "language", "content_category",
                        "agency_id", "tag", "ai_tag", "followers_min", "followers_max",
                        "insight_level", "status",
                    )
                    if query.get(key, [""])[0]
                },
            )
        except (TypeError, ValueError) as exc:
            handler._error(str(exc), status=400)
            return True
        handler._json({"ok": True, **payload})
        return True

    # GET /api/creator-library/import-template → 下载 Creator Excel 导入模板；XLSX binary
    if method == "GET" and path == "/api/creator-library/import-template":
        handler._binary(
            creator_service.get_creator_import_template(),
            XLSX_CONTENT_TYPE,
            CREATOR_IMPORT_TEMPLATE_FILENAME,
        )
        return True

    # POST /api/creator-library/export → 导出指定 Creator；XLSX binary
    if method == "POST" and path == "/api/creator-library/export":
        payload = request["get_payload"]()
        creator_ids = payload.get("creator_ids") if isinstance(payload, dict) else None
        try:
            handler._binary(
                creator_service.export_creators(creator_ids),
                XLSX_CONTENT_TYPE,
                CREATOR_EXPORT_FILENAME,
            )
        except ValueError as exc:
            handler._json({"ok": False, "error": str(exc)}, status=400)
        except LookupError:
            handler._json({"ok": False, "error": "CREATOR_NOT_FOUND"}, status=404)
        except RuntimeError as exc:
            handler._json({"ok": False, "error": str(exc)}, status=500)
        return True

    # POST /api/creator-library/email-capture -> Resolve a supported profile/content URL,
    # then capture only profile-page email data without following external bio links.
    if method == "POST" and path == "/api/creator-library/email-capture":
        payload = request["get_payload"]()
        raw_url = payload.get("url") if isinstance(payload, dict) else None
        try:
            result = services["email_url_capture"].capture(raw_url)
            handler._json({"ok": True, **result})
        except Exception:
            handler._json({"ok": False, "error": "EMAIL_CAPTURE_FAILED"}, status=500)
        return True

    # POST /api/creator-library/import → 批量导入 Creator；{"ok": true, "data": {"total_rows": 0, "created": 0, "skipped_existing": 0}}
    if method == "POST" and path == "/api/creator-library/import":
        content_type = str(handler.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
        if content_type != XLSX_CONTENT_TYPE:
            handler._json({"ok": False, "error": "INVALID_FILE"}, status=400)
            return True
        try:
            result = creator_service.import_creator_batch(request["get_raw_body"]())
            handler._json({"ok": True, "data": result})
        except CreatorBatchImportError as exc:
            status = 500 if exc.code == "BATCH_IMPORT_WRITE_FAILED" else 400
            handler._json(exc.to_response(), status=status)
        return True

    trend_match = re.fullmatch(r"/api/creator-library/([^/]+)/trend", path)
    # GET /api/creator-library/{creator_id}/trend → 读取达人趋势；{"ok": true, "creator_id": "...", "snapshots": [...], "latest": {...}, "previous": {...}, "changes": {...}, "freshness": {...}}
    if method == "GET" and trend_match:
        try:
            handler._json({"ok": True, **creator_service.get_creator_trend(trend_match.group(1))})
        except ValueError as exc:
            handler._error(str(exc), status=404)
        return True

    snapshots_match = re.fullmatch(r"/api/creator-library/([^/]+)/snapshots", path)
    # GET /api/creator-library/{creator_id}/snapshots → 读取达人快照；{"ok": true, "creator_id": "...", "snapshots": [...]}
    if method == "GET" and snapshots_match:
        try:
            handler._json({"ok": True, **creator_service.get_creator_snapshots(snapshots_match.group(1))})
        except ValueError as exc:
            handler._error(str(exc), status=404)
        return True

    similar_match = re.fullmatch(r"/api/creator-library/([^/]+)/similar", path)
    if method == "GET" and similar_match:
        try:
            limit = int(query.get("limit", ["30"])[0])
            include_ai = query.get("include_ai", ["false"])[0].lower()
            if include_ai not in {"true", "false"}:
                raise ValueError("include_ai 必须为 true 或 false。")
            handler._json({"ok": True, **services["similar_creator_search"].find_scored(
                similar_match.group(1), limit=limit, include_ai=include_ai == "true",
            )})
        except ValueError as exc:
            handler._error(str(exc), status=404 if "未找到" in str(exc) else 400)
        return True

    historical_performance_match = re.fullmatch(
        r"/api/creator-library/([^/]+)/historical-performance", path
    )
    if method == "GET" and historical_performance_match:
        try:
            creator_service.get_creator_detail(historical_performance_match.group(1))
            handler._json({
                "ok": True,
                **services["analytics"].get_creator_historical_performance(
                    historical_performance_match.group(1)
                ),
            })
        except ValueError as exc:
            handler._error(str(exc), status=404)
        except RuntimeError as exc:
            handler._repository_error(exc)
        return True

    ai_summary_match = re.fullmatch(r"/api/creator-library/([^/]+)/ai-summary", path)
    # GET /api/creator-library/{creator_id}/ai-summary -> deterministic local Creator summary.
    if method == "GET" and ai_summary_match:
        try:
            handler._json({
                "ok": True,
                **services["creator_summary"].get_creator_summary(ai_summary_match.group(1)),
            })
        except ValueError as exc:
            handler._error(str(exc), status=404)
        return True

    ai_decision_match = re.fullmatch(r"/api/creator-library/([^/]+)/ai-decision", path)
    if method in {"GET", "POST"} and ai_decision_match:
        decision_service = services["creator_ai_decision"]
        try:
            if method == "GET":
                result = decision_service.get_capability_and_facts(ai_decision_match.group(1))
                handler._json({"ok": True, **result})
                return True
            payload = request["get_payload"]()
            if not isinstance(payload, dict) or set(payload) - {"decision_context"}:
                raise CreatorAIDecisionError(
                    "INVALID_AI_DECISION_REQUEST",
                    "AI decision request contains unsupported fields.",
                )
            result = decision_service.generate_decision(
                ai_decision_match.group(1),
                trace_id=str(request.get("trace_id") or context["request"]["trace_id"]),
                decision_context=payload.get("decision_context"),
            )
            if result.get("status") == "provider_error":
                code = str((result.get("provider_error") or {}).get("code") or "AI_PROVIDER_UNAVAILABLE")
                handler._json({
                    "ok": False,
                    **result,
                    "error": {"code": code, "message": "AI judgment is unavailable; deterministic facts remain available."},
                }, status=503)
            else:
                handler._json({"ok": True, **result})
        except CreatorAIDecisionError as exc:
            handler._api_error(exc.code, str(exc), status=exc.status)
        except ValueError as exc:
            handler._error(str(exc), status=404)
        except RuntimeError as exc:
            handler._repository_error(exc)
        return True

    delete_impact_match = re.fullmatch(
        r"/api/creator-library/([^/]+)/delete-impact", path
    )
    # GET /api/creator-library/{creator_id}/delete-impact → 只读预览未来硬删除影响；{"ok": true, "creator": {...}, "impact": {...}, "retained": {...}, "unresolved": [...], "warnings": [...], "blockers": [...], "can_delete": false, "preview_fingerprint": "..."}
    if method == "GET" and delete_impact_match:
        try:
            handler._json(
                {
                    "ok": True,
                    **delete_impact_service.get_delete_impact(
                        delete_impact_match.group(1)
                    ),
                }
            )
        except ValueError as exc:
            handler._error(str(exc), status=404)
        except CreatorDeleteImpactError as exc:
            handler._json(exc.to_response(), status=500)
        except RuntimeError as exc:
            handler._error(str(exc), status=500)
        return True

    creator_match = re.fullmatch(r"/api/creator-library/([^/]+)", path)
    # DELETE /api/creator-library/{creator_id} → 确认后永久删除安全可执行的 Creator 及关联数据；{"ok": true, "data": {"creator_id": "...", "deleted": true}}
    if method == "DELETE" and creator_match:
        try:
            payload = request["get_payload"]()
            if not isinstance(payload, dict):
                payload = {}
            result = hard_delete_service.delete_creator(
                creator_match.group(1),
                confirm=payload.get("confirm"),
                preview_fingerprint=payload.get("preview_fingerprint"),
            )
            handler._json({"ok": True, "data": result})
        except json.JSONDecodeError:
            handler._json(
                {"ok": False, "error": "DELETE_CONFIRMATION_REQUIRED"},
                status=400,
            )
        except CreatorHardDeleteError as exc:
            handler._json(exc.to_response(), status=exc.status)
        return True

    # GET /api/creator-library/{creator_id} → 读取达人详情；{"ok": true, "record": {...}, "analysis": {...}, "accounts": [...], "snapshots": [...], "trend": {...}, "history_analysis_times": [...], "cooperations": [...], "cooperation_statistics": {...}}
    if method == "GET" and creator_match:
        try:
            handler._json({"ok": True, **creator_service.get_creator_detail(creator_match.group(1))})
        except ValueError as exc:
            handler._error(str(exc), status=404)
        return True

    # GET /api/local/agencies → 读取本地 Agency；{"ok": true, "agencies": [...]}
    if method == "GET" and path == "/api/local/agencies":
        handler._json({"ok": True, **agency_service.get_agencies()})
        return True

    agency_match = re.fullmatch(r"/api/local/agencies/([^/]+)", path)
    # GET /api/local/agencies/{agency_id} → 读取 Agency 详情；{"ok": true, "agency": {...}, "contacts": [...], "creators": [...]}
    if method == "GET" and agency_match:
        try:
            handler._json({"ok": True, **agency_service.get_agency_detail(agency_match.group(1))})
        except ValueError as exc:
            handler._error(str(exc), status=404)
        return True

    if method == "DELETE" and agency_match:
        try:
            handler._ok(**agency_service.delete_agency(agency_match.group(1)))
        except ValueError as exc:
            handler._error(str(exc), status=409)
        return True

    # GET /api/local/agency-contacts → 读取本地 Agency 联系人；{"ok": true, "contacts": [...]}
    if method == "GET" and path == "/api/local/agency-contacts":
        handler._json({"ok": True, **agency_service.get_agency_contacts()})
        return True

    agency_contact_match = re.fullmatch(r"/api/local/agency-contacts/([^/]+)", path)
    if method == "DELETE" and agency_contact_match:
        try:
            handler._ok(**agency_service.delete_agency_contact(agency_contact_match.group(1)))
        except ValueError as exc:
            handler._error(str(exc), status=409)
        return True

    # GET /api/agency-contacts → 读取可选 Agency 联系人；{"ok": true, "configured": true, "contacts": [...]}
    if method == "GET" and path == "/api/agency-contacts":
        try:
            handler._ok(**services["get_agency_contact_options"]())
        except RuntimeError as exc:
            handler._error(str(exc))
        return True

    # GET /api/extension/accounts/lookup → SQLite-authoritative, read-only account awareness.
    if method == "GET" and path == "/api/extension/accounts/lookup":
        result = creator_service.lookup_extension_account(
            query.get("platform", [""])[0],
            query.get("profile_url", [""])[0],
        )
        handler._json({"ok": True, **result})
        return True

    if method == "POST" and path == "/api/extension/accounts/link-existing-creator":
        try:
            result = creator_service.link_existing_creator_account(request["get_payload"]())
            if result.get("changed"):
                queue = services.get("queue_profile_rescrape")
                if callable(queue):
                    try:
                        result["profile_rescrape"] = queue(
                            profile_url=result.get("profile_url") or "",
                            platform=result.get("platform") or "",
                            name=str(result.get("profile_url") or "").rstrip("/").rsplit("/", 1)[-1],
                            auto_start=True,
                        )
                    except Exception as exc:  # noqa: BLE001 - linking already succeeded
                        result["profile_rescrape"] = {
                            "queued": False,
                            "started": False,
                            "start_error": str(exc),
                        }
            handler._json({"ok": True, **result})
        except ExtensionMutationError as exc:
            handler._json(error_payload(exc.code, str(exc)), status=exc.status)
        except (json.JSONDecodeError, UnicodeDecodeError):
            handler._json(error_payload("INVALID_REQUEST", "请求正文不是有效的 JSON。"), status=400)
        except StorageError:
            handler._json(error_payload("LOCAL_AUTHORITY_UNAVAILABLE", "本地数据暂不可用。"), status=503)
        except Exception:
            handler._json(error_payload("LINK_INTERNAL_ERROR", "账号关联未完成。"), status=500)
        return True

    # POST /api/extension/import → 导入插件达人数据；{"ok": true, "duplicate": false, "is_new_creator": true, "task": {...}, "account_uid": "...", "analysis_id": "...", "account_id": "...", "snapshot_id": "..."}
    if method == "POST" and path == "/api/extension/import":
        payload = request["get_payload"]()
        try:
            action = payload.get("action") if isinstance(payload, dict) else None
            result = services["import_extension_capture"](payload, action)
            creator = payload.get("creator") if isinstance(payload.get("creator"), dict) else {}
            services["record_diagnostic"](
                "last_extension_import",
                {
                    "status": "success",
                    "time": services["utc_now"](),
                    "creator": str(creator.get("creator_name") or "").strip(),
                    "platform": str(creator.get("platform") or "").strip(),
                },
            )
            context["logging"]["event"](
                "Extension",
                f"导入成功 | creator={creator.get('creator_name') or '--'} | platform={creator.get('platform') or '--'}",
            )
            handler._json(
                {"ok": True, **result},
                status=201 if result.get("action") == "ADD" else 200,
            )
        except (RuntimeError, ValueError) as exc:
            services["record_diagnostic"](
                "last_extension_import", {"status": "failed", "time": services["utc_now"]()}
            )
            code = getattr(exc, "code", "")
            status = getattr(exc, "status", 0)
            if code and status in {404, 409, 422}:
                handler._json(error_payload(code, str(exc)), status=status)
            else:
                handler._error(str(exc))
        return True

    status_match = re.fullmatch(r"/api/creator-library/([^/]+)/status", path)
    # POST /api/creator-library/{creator_id}/status → 更新达人状态；{"ok": true, "analysis_id": "...", "status": "...", "updated_at": "..."}
    if method == "POST" and status_match:
        payload = request["get_payload"]()
        try:
            handler._ok(**creator_service.update_creator_status(status_match.group(1), payload.get("status")))
        except ValueError as exc:
            handler._error(str(exc))
        return True

    relations_match = re.fullmatch(r"/api/creator-library/([^/]+)/relations", path)
    # POST /api/creator-library/{creator_id}/relations → 更新达人 Agency 关系；{"ok": true, "creator_id": "...", "agency_id": "...", "current_contact_id": "...", "source_contact_id": "..."}
    if method == "POST" and relations_match:
        payload = request["get_payload"]()
        try:
            handler._ok(**creator_service.update_creator_relations(relations_match.group(1), payload))
        except ValueError as exc:
            handler._error(str(exc))
        return True

    account_match = re.fullmatch(r"/api/creator-library/([^/]+)/accounts", path)
    if method == "POST" and account_match:
        payload = request["get_payload"]()
        try:
            result = creator_service.add_creator_account(
                account_match.group(1), (payload or {}).get("profile_url")
            )
            handler._json({"ok": not bool(result.get("conflict")), **result}, status=409 if result.get("conflict") else 200)
        except ValueError as exc:
            handler._error(str(exc), status=400)
        return True

    account_delete_match = re.fullmatch(r"/api/creator-library/([^/]+)/accounts/([^/]+)", path)
    if method == "DELETE" and account_delete_match:
        try:
            handler._ok(**creator_service.remove_creator_account(
                account_delete_match.group(1), account_delete_match.group(2)
            ))
        except ValueError as exc:
            handler._error(str(exc), status=409)
        return True

    account_rescrape_match = re.fullmatch(
        r"/api/creator-library/([^/]+)/accounts/([^/]+)/rescrape-profile", path
    )
    if method == "POST" and account_rescrape_match:
        creator_id = account_rescrape_match.group(1)
        account_uid = account_rescrape_match.group(2)
        try:
            detail = creator_service.get_creator_detail(creator_id)
            accounts = detail.get("accounts") if isinstance(detail, dict) else []
            account = next(
                (
                    item for item in (accounts or [])
                    if str(item.get("account_uid") or "") == account_uid
                ),
                None,
            )
            if not account:
                handler._error("未找到该社媒账号。", status=404)
                return True
            queue = services.get("queue_profile_rescrape")
            if not callable(queue):
                handler._error("补采主页暂不可用。", status=503)
                return True
            result = queue(
                profile_url=str(account.get("profile_url") or ""),
                platform=str(account.get("platform") or ""),
                name=str(account.get("username") or account.get("profile_url") or ""),
                auto_start=True,
            )
            handler._ok(**result)
        except ValueError as exc:
            handler._error(str(exc), status=400)
        except RuntimeError as exc:
            handler._error(str(exc), status=409)
        return True

    # POST /api/local/agencies → 保存本地 Agency；{"ok": true, "agency": {...}}
    if method == "POST" and path == "/api/local/agencies":
        payload = request["get_payload"]()
        creating = not str(payload.get("agency_id") or "").strip() if isinstance(payload, dict) else True
        try:
            handler._ok(**agency_service.save_agency(payload))
        except ValueError as exc:
            message = str(exc)
            if "名称不能为空" in message:
                handler._api_error("AGENCY_NAME_REQUIRED", message, status=400)
            else:
                handler._api_error(
                    "AGENCY_CREATE_FAILED" if creating else "AGENCY_UPDATE_FAILED",
                    message,
                    status=404 if "未找到" in message else 400,
                )
        except Exception as exc:
            log_sanitized_exception(
                "Agency",
                f"Agency 保存失败 | operation={'create' if creating else 'update'} | exception_type={type(exc).__name__}",
                exc,
            )
            handler._api_error(
                "AGENCY_CREATE_FAILED" if creating else "AGENCY_UPDATE_FAILED",
                "Agency 创建失败，请稍后重试。" if creating else "Agency 保存失败，请稍后重试。",
                status=500,
            )
        return True

    # POST /api/local/agency-contacts → 保存本地 Agency 联系人；{"ok": true, "contact": {...}}
    if method == "POST" and path == "/api/local/agency-contacts":
        try:
            handler._ok(**agency_service.save_agency_contact(request["get_payload"]()))
        except ValueError as exc:
            handler._error(str(exc))
        return True

    create_task_match = re.fullmatch(r"/api/creator-library/([^/]+)/create-task", path)
    # POST /api/creator-library/{creator_id}/create-task → 打开达人关联审核任务；{"ok": true, "task": {...}, "created": false, "message": "..."}
    if method == "POST" and create_task_match:
        request["get_payload"]()
        try:
            handler._ok(**creator_service.get_creator_task(create_task_match.group(1)))
        except ValueError as exc:
            handler._error(str(exc))
        return True

    # PATCH /api/creator-library/{creator_id} → 更新达人资料；{"ok": true, "creator": {...}}
    if method == "PATCH" and creator_match:
        payload = request["get_payload"]()
        try:
            handler._json({"ok": True, **creator_service.update_creator_profile(creator_match.group(1), payload)})
        except ValueError as exc:
            handler._repository_error(exc)
        return True

    return False
