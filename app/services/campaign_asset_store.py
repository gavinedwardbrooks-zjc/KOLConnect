from __future__ import annotations

"""Store campaign brief and content-review files beside the SQLite database."""

import base64
import binascii
import os
import re
import subprocess
import sys
import uuid
from collections.abc import Callable
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from runtime_paths import atomic_write_bytes, get_app_data_dir
from storage.paths import SQLiteStoragePaths

ALLOWED_KINDS = frozenset({"file", "image", "link"})
MAX_ASSET_BYTES = 8 * 1024 * 1024
SAFE_NAME = re.compile(r"[^A-Za-z0-9._-]+")


class CampaignAssetError(ValueError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


def attachment_access_urls(attachment_id: str, kind: str = "", mime_type: str = "") -> dict[str, str]:
    """Return local API paths for a stored campaign asset, never a filesystem path."""
    normalized = str(attachment_id or "").strip()
    if not normalized:
        return {}
    download_url = f"/api/campaign-assets/{normalized}"
    urls = {"download_url": download_url, "open_url": f"{download_url}/open"}
    lowered_kind = str(kind or "").strip().lower()
    mime = str(mime_type or "").strip().lower()
    if lowered_kind == "image" or mime.startswith("image/"):
        urls["preview_url"] = f"{download_url}?inline=1"
    return urls


def open_local_asset(path: Path, opener: Callable[[Path], object] | None = None) -> None:
    """Open a previously resolved campaign asset with the OS default application."""
    target = Path(path)
    if opener is not None:
        opener(target)
        return
    if sys.platform.startswith("win"):
        os.startfile(target)  # type: ignore[attr-defined]
    elif sys.platform == "darwin":
        subprocess.run(["open", str(target)], check=False)
    else:
        subprocess.run(["xdg-open", str(target)], check=False)


def campaign_assets_dir(app_data_dir: Path | None = None) -> Path:
    paths = SQLiteStoragePaths.for_app_data(app_data_dir or get_app_data_dir())
    return paths.data_dir / "campaign_assets"


def is_http_url(value: str) -> bool:
    try:
        parsed = urlparse(str(value or "").strip())
    except ValueError:
        return False
    return parsed.scheme in {"http", "https"} and bool(parsed.netloc)


def normalize_link(value: str) -> str:
    text = str(value or "").strip()
    if not is_http_url(text):
        raise CampaignAssetError("INVALID_LINK", "链接无效，仅支持 http 或 https。")
    return text


def _safe_filename(name: str) -> str:
    cleaned = SAFE_NAME.sub("_", Path(str(name or "attachment")).name).strip("._") or "attachment"
    return cleaned[:180]


def decode_asset_payload(payload: dict[str, Any]) -> dict[str, Any]:
    kind = str(payload.get("kind") or "").strip().lower()
    if kind not in ALLOWED_KINDS:
        raise CampaignAssetError("INVALID_ATTACHMENT", "附件类型无效。")
    if kind == "link":
        return {
            "kind": "link",
            "filename": None,
            "mime_type": None,
            "link_url": normalize_link(str(payload.get("link_url") or payload.get("url") or "")),
            "storage_key": None,
            "content": None,
        }
    raw = payload.get("content_base64") or payload.get("content") or ""
    if not str(raw).strip():
        raise CampaignAssetError("INVALID_ATTACHMENT", "缺少附件内容。")
    try:
        content = base64.b64decode(str(raw), validate=True)
    except (binascii.Error, ValueError) as exc:
        raise CampaignAssetError("INVALID_ATTACHMENT", "附件内容无法解码。") from exc
    if len(content) > MAX_ASSET_BYTES:
        raise CampaignAssetError("ATTACHMENT_TOO_LARGE", "附件超过 8MB 上限。")
    if not content:
        raise CampaignAssetError("INVALID_ATTACHMENT", "附件内容为空。")
    filename = _safe_filename(str(payload.get("filename") or "attachment"))
    mime = str(payload.get("mime_type") or payload.get("mime") or "").strip() or "application/octet-stream"
    if kind == "image" and not mime.startswith("image/"):
        mime = "image/jpeg" if filename.lower().endswith((".jpg", ".jpeg")) else (
            "image/png" if filename.lower().endswith(".png") else (
                "image/webp" if filename.lower().endswith(".webp") else "image/jpeg"
            )
        )
    return {
        "kind": kind,
        "filename": filename,
        "mime_type": mime,
        "link_url": None,
        "storage_key": None,
        "content": content,
    }


def write_asset_file(owner_prefix: str, attachment_id: str, filename: str, content: bytes, *, app_data_dir: Path | None = None) -> str:
    root = campaign_assets_dir(app_data_dir)
    folder = root / _safe_filename(owner_prefix)
    folder.mkdir(parents=True, exist_ok=True)
    stored_name = f"{attachment_id}_{filename}"
    path = folder / stored_name
    # Refuse to write outside the dedicated assets directory.
    if root not in path.resolve().parents and path.resolve().parent != root:
        raise CampaignAssetError("INVALID_ATTACHMENT", "附件存储路径无效。")
    atomic_write_bytes(path, content)
    return str(path.relative_to(root)).replace("\\", "/")


def resolve_asset_path(storage_key: str, *, app_data_dir: Path | None = None) -> Path | None:
    if not storage_key:
        return None
    root = campaign_assets_dir(app_data_dir).resolve()
    path = (root / str(storage_key)).resolve()
    if root not in path.parents and path.parent != root:
        return None
    return path if path.is_file() else None


def delete_asset_file(storage_key: str, *, app_data_dir: Path | None = None) -> None:
    path = resolve_asset_path(storage_key, app_data_dir=app_data_dir)
    if path is not None:
        path.unlink(missing_ok=True)


def new_attachment_id() -> str:
    return f"asset_{uuid.uuid4().hex}"
