from __future__ import annotations

"""Bound pywebview desktop window: focus it and hand off a mail-workspace context."""

from datetime import datetime, timedelta, timezone
import ctypes
import json
import sys
import threading
from typing import Any, Callable, Mapping


HANDOFF_TTL_SECONDS = 60


class DesktopShellError(RuntimeError):
    def __init__(self, code: str, message: str, *, status: int = 409) -> None:
        super().__init__(message)
        self.code = code
        self.status = status


class DesktopShell:
    def __init__(self, window: object) -> None:
        self._window = window
        self._lock = threading.Lock()
        self._pending: dict[str, Any] | None = None

    def available(self) -> bool:
        return self._window is not None

    def bring_to_front(self) -> None:
        window = self._window
        for method_name in ("restore", "show"):
            method = getattr(window, method_name, None)
            if callable(method):
                try:
                    method()
                except Exception:
                    pass
        if sys.platform == "win32":
            _focus_windows_window(window)
            return
        if sys.platform == "darwin":
            _focus_macos_app()

    def request_mail_workspace(self, context: Mapping[str, object] | None) -> dict[str, Any]:
        payload = _normalized_context(context)
        expires_at = datetime.now(timezone.utc) + timedelta(seconds=HANDOFF_TTL_SECONDS)
        with self._lock:
            self._pending = {"context": payload, "expires_at": expires_at}
        self.bring_to_front()
        script = _handoff_script(payload)
        evaluate = getattr(self._window, "evaluate_js", None)
        if callable(evaluate):
            try:
                evaluate(script)
            except Exception:
                # The web page also polls consume_mail_handoff() as a fallback.
                pass
        return {"ok": True, "handoff": "queued"}

    def consume_mail_handoff(self) -> dict[str, Any] | None:
        now = datetime.now(timezone.utc)
        with self._lock:
            pending = self._pending
            if not pending:
                return None
            expires_at = pending.get("expires_at")
            if not isinstance(expires_at, datetime) or now >= expires_at:
                self._pending = None
                return None
            self._pending = None
            context = pending.get("context")
            return dict(context) if isinstance(context, dict) else None


_shell: DesktopShell | None = None
_registry_lock = threading.Lock()


def _start_handoff_polling(window: object) -> None:
    evaluate = getattr(window, "evaluate_js", None)
    if not callable(evaluate):
        return
    try:
        evaluate(
            "window.KOLConnectMailWorkspace && "
            "window.KOLConnectMailWorkspace.startDesktopHandoffPolling && "
            "window.KOLConnectMailWorkspace.startDesktopHandoffPolling()"
        )
    except Exception:
        pass


def bind_window(window: object) -> DesktopShell:
    global _shell
    shell = DesktopShell(window)
    with _registry_lock:
        _shell = shell
    events = getattr(window, "events", None)
    loaded = getattr(events, "loaded", None)
    if loaded is not None:
        try:
            loaded += lambda: _start_handoff_polling(window)
        except Exception:
            pass
    _start_handoff_polling(window)
    return shell


def unbind_window(window: object | None = None) -> None:
    global _shell
    with _registry_lock:
        if window is not None and _shell is not None and _shell._window is not window:
            return
        _shell = None


def current_shell() -> DesktopShell | None:
    with _registry_lock:
        return _shell


def desktop_available() -> bool:
    shell = current_shell()
    return bool(shell and shell.available())


def request_mail_workspace(context: Mapping[str, object] | None) -> dict[str, Any]:
    shell = current_shell()
    if shell is None or not shell.available():
        raise DesktopShellError("DESKTOP_APP_NOT_RUNNING", "请先打开 KOLConnect 桌面软件。", status=409)
    return shell.request_mail_workspace(context)


def consume_mail_handoff() -> dict[str, Any] | None:
    shell = current_shell()
    if shell is None:
        return None
    return shell.consume_mail_handoff()


def _normalized_context(context: Mapping[str, object] | None) -> dict[str, Any]:
    raw = dict(context) if isinstance(context, Mapping) else {}
    mode = str(raw.get("mode") or "draft").strip()
    if mode not in {"draft", "manage_templates", "reply", "follow_up"}:
        mode = "draft"
    return {
        "creatorId": str(raw.get("creatorId") or raw.get("creator_id") or ""),
        "creatorName": str(raw.get("creatorName") or raw.get("creator_name") or ""),
        "recipientEmail": str(raw.get("recipientEmail") or raw.get("recipient_email") or ""),
        "language": str(raw.get("language") or ""),
        "creatorTier": str(raw.get("creatorTier") or raw.get("audience_type") or ""),
        "country": str(raw.get("country") or ""),
        "mode": mode,
        "draftId": str(raw.get("draftId") or raw.get("draft_id") or ""),
        "templateName": str(raw.get("templateName") or raw.get("template_name") or ""),
        "mailMessageId": str(raw.get("mailMessageId") or raw.get("mail_message_id") or ""),
        "subject": str(raw.get("subject") or ""),
        "draftType": str(raw.get("draftType") or raw.get("draft_type") or ""),
        "mailAccountId": str(raw.get("mailAccountId") or raw.get("mail_account_id") or ""),
    }


def _handoff_script(context: Mapping[str, Any]) -> str:
    payload = json.dumps(context, ensure_ascii=False)
    return (
        "(function(){"
        f"const context = {payload};"
        "const run = function(){"
        "const pages = window.KOLConnectPages;"
        "const workspace = window.KOLConnectMailWorkspace;"
        "if (workspace && typeof workspace.startDesktopHandoffPolling === 'function') workspace.startDesktopHandoffPolling();"
        "if (!workspace || typeof workspace.open !== 'function') return false;"
        "const openWorkspace = function(){ return workspace.open(context); };"
        "if (pages && typeof pages.navigate === 'function') {"
        "Promise.resolve(pages.navigate('mail')).then(openWorkspace, openWorkspace);"
        "} else { openWorkspace(); }"
        "return true;"
        "};"
        "if (!run()) setTimeout(run, 400);"
        "return true;"
        "})()"
    )


def _hwnd(window: object) -> int | None:
    native = getattr(window, "native", None)
    if isinstance(native, int):
        return native
    for attr in ("Handle", "handle", "hwnd"):
        value = getattr(native, attr, None)
        if value is None:
            continue
        for converter in ("ToInt64", "ToInt32"):
            method = getattr(value, converter, None)
            if callable(method):
                try:
                    return int(method())
                except (TypeError, ValueError):
                    continue
        try:
            return int(value)
        except (TypeError, ValueError):
            continue
    return None


def _focus_windows_window(window: object) -> None:
    hwnd = _hwnd(window)
    if not hwnd:
        return
    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32
    sw_restore = 9
    try:
        user32.ShowWindow(hwnd, sw_restore)
        foreground = user32.GetForegroundWindow()
        if foreground == hwnd:
            user32.BringWindowToTop(hwnd)
            return
        current_thread = kernel32.GetCurrentThreadId()
        foreground_thread = user32.GetWindowThreadProcessId(foreground, None)
        attached = False
        if foreground_thread and foreground_thread != current_thread:
            attached = bool(user32.AttachThreadInput(current_thread, foreground_thread, True))
        user32.SetForegroundWindow(hwnd)
        user32.BringWindowToTop(hwnd)
        if attached:
            user32.AttachThreadInput(current_thread, foreground_thread, False)
    except Exception:
        pass


def _focus_macos_app() -> None:
    try:
        import AppKit  # type: ignore
        AppKit.NSRunningApplication.currentApplication().activateWithOptions_(
            AppKit.NSApplicationActivateIgnoringOtherApps
        )
    except Exception:
        pass
