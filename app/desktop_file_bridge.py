from __future__ import annotations

"""Narrow pywebview bridge for user-confirmed XLSX saves only."""

import base64
import binascii
import os
import re
import socket
import subprocess
import sys
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any
from urllib.error import URLError
from urllib.parse import urlparse
from urllib.request import ProxyHandler, build_opener


_INVALID_FILENAME_CHARS = re.compile(r'[<>:"/\\|?*\x00-\x1f]+')


class DesktopFileBridge:
    """Expose a single Save As operation to the desktop WebView."""

    def __init__(
        self,
        webview_module: Any,
        window: Any | None = None,
        *,
        service_url: str = "",
        backend_alive=None,
    ) -> None:
        self._webview = webview_module
        self._window = window
        self._service_url = str(service_url or "").rstrip("/") + "/" if service_url else ""
        self._backend_alive = backend_alive

    def bind_window(self, window: Any) -> None:
        self._window = window

    def open_external_url(self, url: object = "") -> dict[str, object]:
        """Open an allowlisted homepage in the system browser, not the in-app webview."""
        return open_system_browser(url)

    def local_service_status(self, page_url: object = "") -> dict[str, object]:
        """Return safe desktop-local service diagnostics without exposing user data."""
        if callable(self._backend_alive) and not self._backend_alive():
            return {"reachable": False, "code": "LOCAL_SERVICE_BACKEND_EXITED"}
        if not self._service_url:
            return {"reachable": False, "code": "DESKTOP_BRIDGE_FAILED"}
        page_origin = _safe_origin(page_url)
        expected_origin = _safe_origin(self._service_url)
        if page_origin and page_origin != expected_origin:
            return {
                "reachable": False,
                "code": "LOCAL_SERVICE_URL_MISMATCH",
                "expected_origin": expected_origin,
            }
        try:
            response = build_opener(ProxyHandler({})).open(self._service_url, timeout=1.0)
            response.close()
        except (TimeoutError, socket.timeout):
            return {"reachable": False, "code": "LOCAL_SERVICE_TIMEOUT"}
        except URLError as exc:
            reason = getattr(exc, "reason", None)
            code = "LOCAL_SERVICE_TIMEOUT" if isinstance(reason, (TimeoutError, socket.timeout)) else "LOCAL_SERVICE_CONNECTION_REFUSED"
            return {"reachable": False, "code": code}
        except OSError:
            return {"reachable": False, "code": "LOCAL_SERVICE_CONNECTION_REFUSED"}
        return {"reachable": True, "code": "LOCAL_SERVICE_READY", "origin": expected_origin}

    def save_xlsx(self, suggested_filename: object, base64_payload: object) -> dict[str, object]:
        """Save a validated XLSX payload only after a native Save As choice."""
        filename = _safe_xlsx_filename(suggested_filename)
        try:
            payload = _decode_xlsx_payload(base64_payload)
        except (TypeError, ValueError):
            return {"saved": False, "canceled": False, "error": "无效的 XLSX 文件内容。"}

        if self._window is None:
            return {"saved": False, "canceled": False, "error": "桌面保存窗口不可用。"}
        try:
            selected = self._window.create_file_dialog(
                self._webview.FileDialog.SAVE,
                save_filename=filename,
                file_types=("Excel files (*.xlsx)",),
            )
        except (AttributeError, OSError, RuntimeError):
            return {
                "saved": False,
                "canceled": False,
                "error_code": "FILE_DIALOG_UNAVAILABLE",
                "error": "无法打开保存对话框。",
            }
        if not selected:
            return {"saved": False, "canceled": True, "path": None}

        try:
            target = _resolve_save_target(_first_dialog_path(selected), filename)
        except (TypeError, ValueError):
            return {
                "saved": False,
                "canceled": False,
                "error_code": "FILE_SELECTION_INVALID",
                "error": "请选择有效的 XLSX 保存位置。",
            }
        if _is_inside_application_bundle(target):
            return {
                "saved": False,
                "canceled": False,
                "error_code": "FILE_DESTINATION_READ_ONLY",
                "error": "请选择应用程序外的保存位置。",
            }
        if not target.parent.is_dir():
            return {
                "saved": False,
                "canceled": False,
                "error_code": "FILE_DESTINATION_UNAVAILABLE",
                "error": "保存位置不可用。",
            }
        if target.exists():
            return {
                "saved": False,
                "canceled": False,
                "error_code": "FILE_ALREADY_EXISTS",
                "error": "目标文件已存在，请选择其他文件名。",
            }
        try:
            with open(target, "wb") as handle:
                handle.write(payload)
        except OSError:
            return {
                "saved": False,
                "canceled": False,
                "error_code": "FILE_WRITE_FAILED",
                "error": "文件保存失败。",
            }
        return {"saved": True, "canceled": False, "path": str(target)}

    def open_xlsx(self) -> dict[str, object]:
        """Read one user-selected XLSX without exposing its local path to JavaScript."""
        if self._window is None:
            return {
                "selected": False,
                "canceled": False,
                "error_code": "FILE_DIALOG_UNAVAILABLE",
                "error": "桌面文件选择窗口不可用。",
            }
        try:
            selected = self._window.create_file_dialog(
                self._webview.FileDialog.OPEN,
                allow_multiple=False,
                file_types=("Excel files (*.xlsx)",),
            )
        except (AttributeError, OSError, RuntimeError):
            return {
                "selected": False,
                "canceled": False,
                "error_code": "FILE_DIALOG_UNAVAILABLE",
                "error": "无法打开文件选择窗口。",
            }
        if not selected:
            return {"selected": False, "canceled": True}
        try:
            source = Path(_first_dialog_path(selected)).expanduser()
        except (TypeError, ValueError):
            return {
                "selected": False,
                "canceled": False,
                "error_code": "FILE_SELECTION_INVALID",
                "error": "请选择有效的 XLSX 文件。",
            }
        if source.suffix.lower() != ".xlsx" or not source.is_file():
            return {
                "selected": False,
                "canceled": False,
                "error_code": "INVALID_FILE",
                "error": "请选择有效的 XLSX 文件。",
            }
        try:
            payload = source.read_bytes()
        except OSError:
            return {
                "selected": False,
                "canceled": False,
                "error_code": "IMPORT_UPLOAD_FAILED",
                "error": "无法读取所选 XLSX 文件。",
            }
        if not payload:
            return {
                "selected": False,
                "canceled": False,
                "error_code": "INVALID_FILE",
                "error": "所选 XLSX 文件为空。",
            }
        return {
            "selected": True,
            "canceled": False,
            "filename": source.name,
            "payload": base64.b64encode(payload).decode("ascii"),
        }


def _safe_xlsx_filename(value: object) -> str:
    candidate = str(value or "").replace("\\", "/").rsplit("/", 1)[-1]
    candidate = _INVALID_FILENAME_CHARS.sub("_", candidate).strip(". ")
    if not candidate:
        candidate = "KOLConnect_Export"
    return f"{Path(candidate).stem or 'KOLConnect_Export'}.xlsx"


def _safe_origin(value: object) -> str:
    parsed = urlparse(str(value or ""))
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        return ""
    port = f":{parsed.port}" if parsed.port is not None else ""
    return f"{parsed.scheme}://{parsed.hostname}{port}"


def _resolve_save_target(selected_path: object, suggested_filename: str) -> Path:
    """Turn a native Save dialog selection into a real non-empty XLSX filename."""
    selected = Path(str(selected_path or "")).expanduser()
    if not str(selected_path or "").strip():
        raise ValueError("missing selection")
    if selected.is_dir() or not selected.name:
        return selected / suggested_filename
    return selected if selected.suffix.lower() == ".xlsx" else selected.with_suffix(".xlsx")


def _first_dialog_path(selection: object) -> str:
    """Normalize pywebview's platform-specific dialog return shape."""
    if isinstance(selection, (str, Path)):
        value = str(selection).strip()
    elif isinstance(selection, Sequence) and selection:
        value = str(selection[0] or "").strip()
    else:
        value = ""
    if not value:
        raise ValueError("missing selection")
    return value


def _is_inside_application_bundle(target: Path) -> bool:
    """A packaged macOS app must not use its read-only bundle as export storage."""
    if not getattr(sys, "frozen", False):
        return False
    executable = Path(sys.executable).resolve()
    app_bundle = next((parent for parent in executable.parents if parent.suffix == ".app"), None)
    try:
        return app_bundle is not None and target.resolve().is_relative_to(app_bundle)
    except OSError:
        return False


def _decode_xlsx_payload(value: object) -> bytes:
    if not isinstance(value, str) or not value:
        raise ValueError("missing payload")
    try:
        payload = base64.b64decode(value.encode("ascii"), validate=True)
    except (UnicodeEncodeError, binascii.Error) as exc:
        raise ValueError("invalid base64") from exc
    if not payload:
        raise ValueError("empty payload")
    return payload

AUTHOR_HOMEPAGE_URL = "https://github.com/gavinedwardbrooks-zjc"


def open_system_browser(
    url: object,
    *,
    launcher: Callable[[str], None] | None = None,
) -> dict[str, object]:
    """Open only the allowlisted author homepage in the operating system browser."""
    target = str(url or "").strip()
    if target != AUTHOR_HOMEPAGE_URL:
        return {"ok": False, "error": "URL is not allowed."}
    try:
        (launcher or _launch_system_browser)(target)
    except OSError:
        return {"ok": False, "error": "Unable to open the system browser."}
    return {"ok": True, "url": target}


def _launch_system_browser(url: str) -> None:
    if sys.platform == "win32":
        os.startfile(url)  # type: ignore[attr-defined]
        return
    command = ["open", url] if sys.platform == "darwin" else ["xdg-open", url]
    subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

