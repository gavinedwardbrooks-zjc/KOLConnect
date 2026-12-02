"""Settings, health, account, and mail HTTP endpoints."""

import copy
import re
import sys
import platform

from feishu_client import FeishuClientError
from services.workbook_backup_service import (
    WorkbookBackupError,
    WorkbookBackupNotFoundError,
)
from services.mail_inbox_library import enrich_messages_from_creator_library
from services.mail_collaboration import (
    apply_collaboration_action,
    creator_history,
    possible_inbound_messages,
    visible_message,
    load_preferences,
)
from services.mail_secret_storage import MailSecretProtectionError
from services.mail_send_service import MailSendError


def _normalize_ui_language(value: object) -> str:
    normalized = str(value or "").strip().lower().replace("_", "-")
    return "en" if normalized in {"en", "en-us", "english"} else "zh"


def _merge_mail_configuration_update(payload: dict, existing_mail: dict | None, services: dict) -> dict:
    """Apply only explicitly supplied mail fields, then normalize the complete state."""
    current = services["normalize_mail_state"](existing_mail)
    supplied = services["merge_masked_mail_passwords"](payload, current)
    merged = dict(current)
    for field in ("accounts",):
        if field in supplied:
            merged[field] = supplied[field]
    return services["normalize_mail_state"](merged)


def handle(handler, request: dict, context: dict) -> bool:
    method = request["method"]
    path = request["path"]
    state_access = context["state"]
    services = context["services"]
    modules = context["modules"]

    # GET /api/system/health → 读取系统健康检查；{"ok": true, "status": "ok", "checks": [...], "debug": {...}}
    if method == "GET" and path == "/api/system/health":
        handler._json({"ok": True, **services["get_system_health"]()})
        return True

    # GET /api/state → 读取客户端设置（敏感值已遮罩）；{"ui": {...}, "profiles": [...], "selectedProfile": "...", "accounts": [...], "feishu": {...}, "creator_library": {...}, "mail": {...}}
    if method == "GET" and path == "/api/state":
        state = state_access["get"]()
        four_table_config = services["get_four_table_feishu_config"]()
        client_state = services["state_for_client"](state)
        client_feishu = client_state["feishu"]
        try:
            profiles = services["get_profiles"]()
            accounts = services["build_accounts_payload"]()
        except Exception as exc:
            code = str(getattr(exc, "code", "CHROME_CONFIG_INVALID"))
            handler._api_error(
                code,
                str(exc) if code.startswith("CHROME_") else "无法读取 Chrome 账号配置。",
                status=int(getattr(exc, "status", 500)),
                details={
                    "operation": "list_chrome_profiles",
                    "platform": sys.platform,
                    "exception_type": type(exc).__name__,
                },
            )
            return True
        handler._json(
            {
                "ui": client_state["ui"],
                "profiles": profiles,
                "selectedProfile": client_state["profiles"].get("selected", "Default"),
                "accounts": accounts,
                "feishu": {
                    "app_id": client_feishu.get("app_id", ""),
                    "app_secret": client_feishu.get("app_secret", ""),
                    "has_app_secret": bool(state["feishu"].get("app_secret")),
                    "app_token": client_feishu.get("app_token", ""),
                    "has_app_token": bool(four_table_config["app_token"]),
                    "creator_table_id": four_table_config["creator_table_id"],
                    "account_table_id": four_table_config["account_table_id"],
                    "agency_table_id": four_table_config["agency_table_id"],
                    "contact_table_id": four_table_config["contact_table_id"],
                    "chat_enabled": bool(state["feishu"].get("chat_enabled")),
                },
                "google_sheets": {
                    "client_id": client_state.get("google_sheets", {}).get("client_id", ""),
                    "client_secret": client_state.get("google_sheets", {}).get("client_secret", ""),
                    "has_client_secret": bool(state.get("google_sheets", {}).get("client_secret")),
                    "spreadsheet_id": client_state.get("google_sheets", {}).get("spreadsheet_id", ""),
                    **services["google_sheets_client"]().status(),
                },
                "fx": services["fx"].list_rates(),
                "creator_library": client_state.get("creator_library", {}),
                "mail": client_state["mail"],
            }
        )
        return True

    inbox_body = re.fullmatch(r"^/api/mail/inbox/messages/([^/]+)/body$", path)
    if inbox_body and method in {"GET", "POST"}:
        try:
            message = services["mail_workspace"].read_body(inbox_body.group(1))
            handler._json({"ok": True, "message": message})
        except MailSendError as exc:
            handler._api_error(exc.code, str(exc), status=exc.status)
        return True

    # GET /api/mail/inbox/messages → 读取最近邮件；{"ok": true, "updated_at": "...", "summary": {...}, "messages": [...], "accounts": {...}}
    if method == "GET" and path == "/api/mail/inbox/messages":
        try:
            mail_factory = services["get_mail_connection_factory"]()
        except RuntimeError:
            # Legacy workbook-only compatibility starts without SQLite authority.
            mail_factory = None
        if mail_factory is not None:
            modules["mail_sync"].reconcile_mail_cache(mail_factory)
        data = modules["mail_sync"].load_mail_messages()
        messages = data.get("messages") if isinstance(data.get("messages"), list) else []
        if mail_factory is not None:
            messages = enrich_messages_from_creator_library(mail_factory, messages)
        preferences = load_preferences()
        # Inbox shows every locally synced message, including items the heuristic
        # excluded from the possible-collaboration queue, so a mis-filter can be found.
        # Ignore / not-collaboration still only write the sidecar and do not delete IMAP mail.
        inbox_messages = [item for item in messages if isinstance(item, dict)]
        visible = [item for item in inbox_messages if visible_message(preferences, item)]
        possible = possible_inbound_messages(mail_factory, visible)
        summary = {
            "total": len(inbox_messages),
            "unread": sum(1 for item in inbox_messages if item.get("is_unread")),
            "matched": sum(1 for item in inbox_messages if item.get("reply_status") == "matched"),
            "possible": len(possible),
            "inbox": len(inbox_messages),
        }
        handler._ok(
            updated_at=str(data.get("updated_at") or ""),
            summary=summary,
            messages=possible[:50],
            inbox_messages=inbox_messages,
            possible_messages=possible[:50],
            accounts=data.get("accounts") if isinstance(data.get("accounts"), dict) else {},
            selection_mode="collaboration",
        )
        return True

    history_match = re.fullmatch(r"^/api/mail/follow-up/history$", path)
    if method == "GET" and history_match:
        try:
            mail_factory = services["get_mail_connection_factory"]()
        except RuntimeError as exc:
            handler._error(str(exc) or "邮件存储不可用。")
            return True
        raw = (request.get("query") or {}).get("creator_id") or ""
        creator_id = str(raw[0] if isinstance(raw, list) else raw).strip()
        messages = creator_history(mail_factory, creator_id)
        if mail_factory is not None:
            messages = enrich_messages_from_creator_library(mail_factory, messages)
        handler._ok(creator_id=creator_id, messages=messages)
        return True

    if method != "POST":
        if method == "GET" and path == "/api/settings/fx":
            handler._json({"ok": True, **services["fx"].list_rates()})
            return True
        return False

    settings_paths = {
        "/api/settings/ui", "/api/settings/profiles", "/api/settings/accounts",
        "/api/account/open", "/api/settings/feishu", "/api/settings/mail",
        "/api/settings/google-sheets",
        "/api/settings/fx",
        "/api/settings/creator-library", "/api/settings/creator-library/backup",
        "/api/mail/test", "/api/mail/inbox/sync", "/api/mail/sent/sync",
        "/api/mail/inbox/sync-crm-replies", "/api/mail/collaboration/actions",
    }
    if path not in settings_paths:
        return False

    payload = request["get_payload"]()
    state = state_access["get"]()

    if path == "/api/settings/creator-library/backup":
        try:
            backup = services["workbook_backup"].create_backup()
        except WorkbookBackupNotFoundError as exc:
            handler._json({"ok": False, "error": str(exc)}, status=404)
            return True
        except WorkbookBackupError as exc:
            handler._json({"ok": False, "error": str(exc)}, status=500)
            return True
        handler._json({"ok": True, "backup": backup})
        return True

    # POST /api/settings/ui → 保存界面设置；{"ok": true}
    if path == "/api/settings/ui":
        state["ui"]["language"] = _normalize_ui_language(payload.get("language"))
        state["ui"]["debug_mode"] = bool(payload.get("debug_mode"))
        state_access["save"]()
        handler._ok()
        return True

    # POST /api/settings/profiles → 保存自动化 Profile；{"ok": true}
    if path == "/api/settings/profiles":
        state["profiles"]["selected"] = (
            (payload.get("selected") or "").strip() or context["config"]["automation_profile_name"]
        )
        state_access["save"]()
        handler._ok()
        return True

    # POST /api/settings/accounts → 保存账号列表；{"ok": true}
    if path == "/api/settings/accounts":
        entries = payload.get("entries") if isinstance(payload.get("entries"), list) else []
        profiles = set(services["get_profiles"]())
        invalid_profiles = sorted({
            str(item.get("profile") or "").strip()
            for item in entries
            if isinstance(item, dict)
            and str(item.get("profile") or "").strip()
            and str(item.get("profile") or "").strip() not in profiles
        })
        if invalid_profiles:
            handler._api_error(
                "CHROME_CONFIG_INVALID",
                "账号配置包含不存在的 Chrome Profile。",
                status=400,
                details={"operation": "save_accounts", "invalid_count": len(invalid_profiles)},
            )
            return True
        state["accounts"]["entries"] = [
            {
                "profile": str(item.get("profile") or "").strip(),
                "alias": str(item.get("alias") or "").strip(),
                "note": str(item.get("note") or "").strip(),
                "usage": str(item.get("usage") or "通用").strip() or "通用",
            }
            for item in entries
            if isinstance(item, dict) and str(item.get("profile") or "").strip()
        ]
        state_access["save"]()
        handler._ok()
        return True

    # POST /api/account/open → 打开指定 Chrome Profile；{"ok": true}
    if path == "/api/account/open":
        profile = (payload.get("profile") or "").strip()
        if not profile:
            handler._error("缺少 profile。")
            return True
        try:
            services["open_chrome_profile"](profile)
        except Exception as exc:
            code = str(getattr(exc, "code", "CHROME_LAUNCH_FAILED"))
            status = int(getattr(exc, "status", 500))
            handler._api_error(
                code,
                str(exc) if code.startswith("CHROME_") else "无法启动 Google Chrome。",
                status=status,
                details={
                    "operation": "open_chrome_profile",
                    "platform": sys.platform,
                    "exception_type": type(exc).__name__,
                },
            )
            return True
        handler._ok()
        return True

    # POST /api/settings/feishu → 保存飞书配置；{"ok": true}
    if path == "/api/settings/feishu":
        state["feishu"]["app_id"] = str(payload.get("app_id") or "").strip()
        new_secret = str(payload.get("app_secret") or "").strip()
        if new_secret and not services["is_sensitive_mask"](new_secret):
            state["feishu"]["app_secret"] = new_secret
        for key in (
            "app_token", "creator_table_id", "account_table_id", "agency_table_id", "contact_table_id",
        ):
            if key in payload:
                value = str(payload.get(key) or "").strip()
                if key == "app_token" and services["is_sensitive_mask"](value):
                    continue
                state["feishu"][key] = value
        state_access["normalize_and_save"]()
        if state["feishu"].get("chat_enabled"):
            services["feishu_chat"].stop()
            services["feishu_chat"].start()
        handler._ok()
        return True

    # POST /api/settings/google-sheets saves integration configuration only.
    if path == "/api/settings/google-sheets":
        google_sheets = state.setdefault("google_sheets", {})
        google_sheets["client_id"] = str(payload.get("client_id") or "").strip()
        new_secret = str(payload.get("client_secret") or "").strip()
        if new_secret and not services["is_sensitive_mask"](new_secret):
            google_sheets["client_secret"] = new_secret
        google_sheets["spreadsheet_id"] = str(payload.get("spreadsheet_id") or "").strip()
        state_access["normalize_and_save"]()
        handler._ok()
        return True

    if path == "/api/settings/fx":
        try:
            handler._json({"ok": True, **services["fx"].save_rates(payload.get("rates"))})
        except ValueError as exc:
            handler._repository_error(exc)
        return True

    # POST /api/settings/mail → 保存邮件配置；{"ok": true}
    if path == "/api/settings/mail":
        try:
            previous_state = copy.deepcopy(state)
            previous_mail = previous_state.get("mail")
            state["mail"] = _merge_mail_configuration_update(payload, previous_mail, services)
            state_access["save"](previous_mail)
        except MailSecretProtectionError:
            state.clear()
            state.update(previous_state)
            context["logging"]["error"](
                "MailSecretStorage",
                "邮件凭据保护或 Keychain 清理失败；未在日志中记录凭据内容。",
            )
            handler._api_error(
                "MAIL_SECRET_PROTECTION_UNAVAILABLE",
                "当前平台无法安全保存邮箱密码/授权码。请在 Windows 桌面版中完成邮箱配置。",
                status=400,
            )
            return True
        except Exception:
            state.clear()
            state.update(previous_state)
            context["logging"]["error"](
                "MailSecretStorage",
                "邮箱设置保存失败；未在日志中记录凭据内容。",
            )
            handler._api_error(
                "MAIL_SETTINGS_SAVE_FAILED",
                "邮箱设置未保存，请稍后重试。",
                status=500,
            )
            return True
        handler._ok()
        return True

    # POST /api/settings/creator-library → 保存达人库工作簿路径；{"ok": true}
    if path == "/api/settings/creator-library":
        try:
            state["creator_library"]["workbook_path"] = services["normalize_creator_library_workbook_path"](
                payload.get("workbook_path")
            )
        except ValueError as exc:
            handler._error(str(exc))
            return True
        state_access["save"]()
        handler._ok()
        return True

    # POST /api/mail/test → 测试邮件账号连接；{"ok": true}
    if path == "/api/mail/test":
        raw_account = payload.get("account") if isinstance(payload.get("account"), dict) else payload
        merged_test_accounts = services["merge_masked_mail_passwords"](
            {"accounts": [raw_account]}, state.get("mail")
        ).get("accounts", [])
        account = services["normalize_mail_account"](merged_test_accounts[0] if merged_test_accounts else None)
        result = services["validate_mail_account"](account)
        imap = result["imap"]
        smtp = result["smtp"]
        context["logging"]["event"](
            "MailValidation",
            " | ".join([
                f"provider={account.get('provider') or 'custom'}",
                f"imap_host={imap.get('host')}", f"imap_port={imap.get('port')}",
                f"imap_stage={imap.get('stage')}", f"imap_result={imap.get('status')}",
                f"smtp_host={smtp.get('host')}", f"smtp_port={smtp.get('port')}",
                f"smtp_stage={smtp.get('stage')}", f"smtp_result={smtp.get('status')}",
                f"elapsed_ms={result.get('elapsed_ms')}",
                f"platform={sys.platform}", f"runtime={platform.python_version()}",
                f"trace_id={context.get('request', {}).get('trace_id', '')}",
            ]),
        )
        handler._ok(**result)
        return True

    # POST /api/mail/inbox/sync → 同步收件箱；{"ok": true, "updated_at": "...", "accounts_checked": 0, "messages_fetched": 0, "messages_new": 0, "matched_messages": 0, "messages_total": 0, "errors": [...]}
    if path == "/api/mail/inbox/sync":
        accounts = state.get("mail", {}).get("accounts") if isinstance(state.get("mail"), dict) else []
        enabled_accounts = [item for item in accounts if isinstance(item, dict) and item.get("enabled")]
        if not enabled_accounts:
            handler._error("没有启用的邮箱账户。")
            return True
        factory = services["get_mail_connection_factory"]()
        options = {"connection_factory": factory}
        # Collaboration checks need Sent observations first so replies can be correlated.
        sent = modules["mail_sync"].sync_enabled_sent_mail_accounts(enabled_accounts, options)
        result = modules["mail_sync"].sync_enabled_mail_accounts(enabled_accounts, options)
        handler._ok(
            updated_at=str(result.get("updated_at") or ""),
            accounts_checked=int(result.get("accounts_checked") or 0),
            messages_fetched=int(result.get("messages_fetched") or 0),
            messages_new=int(result.get("messages_new") or 0),
            matched_messages=int(result.get("matched_messages") or 0),
            messages_total=int(result.get("messages_total") or 0),
            errors=result.get("errors") if isinstance(result.get("errors"), list) else [],
            sent_accounts_checked=int(sent.get("accounts_checked") or 0),
            sent_messages_new=int(sent.get("messages_new") or 0),
            selection_mode="collaboration",
            limit_per_account_ignored=True,
        )
        return True

    if path == "/api/mail/collaboration/actions":
        try:
            factory = services["get_mail_connection_factory"]()
            result = apply_collaboration_action(factory, payload if isinstance(payload, dict) else {})
        except ValueError as exc:
            code = str(exc)
            if code == "MAIL_MESSAGE_NOT_FOUND":
                handler._api_error(code, "工具里找不到这封邮件。", status=404)
            elif code == "MAIL_SENDER_REQUIRED":
                handler._api_error(code, "请选择发件人。", status=400)
            else:
                handler._api_error("MAIL_ACTION_INVALID", "不支持的合作来信操作。", status=400)
            return True
        handler._ok(**{key: value for key, value in result.items() if key != "preferences"})
        return True

    # POST /api/mail/sent/sync → 发现并同步已发送邮件；仅观察，不发送邮件。
    if path == "/api/mail/sent/sync":
        accounts = state.get("mail", {}).get("accounts") if isinstance(state.get("mail"), dict) else []
        enabled_accounts = [item for item in accounts if isinstance(item, dict) and item.get("enabled")]
        if not enabled_accounts:
            handler._error("没有启用的邮箱账户。")
            return True
        result = modules["mail_sync"].sync_enabled_sent_mail_accounts(
            enabled_accounts,
            {"connection_factory": services["get_mail_connection_factory"]()},
        )
        handler._ok(
            updated_at=str(result.get("updated_at") or ""),
            accounts_checked=int(result.get("accounts_checked") or 0),
            messages_fetched=int(result.get("messages_fetched") or 0),
            messages_new=int(result.get("messages_new") or 0),
            messages_total=int(result.get("messages_total") or 0),
            errors=result.get("errors") if isinstance(result.get("errors"), list) else [],
        )
        return True

    # POST /api/mail/inbox/sync-crm-replies → 同步达人邮件回复；{"ok": true, "updated_at": "...", "updated": 0, "time_only": 0, "skipped": 0, "failed": 0, "processed_messages": 0, "errors": [...]}
    four_table_config = services["get_four_table_feishu_config"]()
    required_keys = ("app_id", "app_secret", "app_token", "creator_table_id")
    missing_keys = [key for key in required_keys if not four_table_config.get(key)]
    if missing_keys:
        handler._error(f"达人表飞书配置不完整：缺少 {', '.join(missing_keys)}。")
        return True
    try:
        result = modules["mail_sync"].sync_creator_replies(four_table_config)
    except FeishuClientError as exc:
        safe = exc.to_safe_dict()
        handler._api_error(
            str(safe["code"]),
            str(safe["message"]),
            status=502 if int(safe.get("http_status") or 0) >= 500 else 400,
            details=safe,
        )
        return True
    handler._ok(
        updated_at=str(result.get("updated_at") or ""),
        updated=int(result.get("updated") or 0),
        time_only=int(result.get("time_only") or 0),
        skipped=int(result.get("skipped") or 0),
        failed=int(result.get("failed") or 0),
        processed_messages=int(result.get("processed_messages") or 0),
        errors=result.get("errors") if isinstance(result.get("errors"), list) else [],
    )
    return True
