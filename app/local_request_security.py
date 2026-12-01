from __future__ import annotations

"""Pure localhost request checks shared by the local HTTP handler tests."""

from urllib.parse import urlparse


MUTATING_METHODS = frozenset({"POST", "PATCH", "PUT", "DELETE"})
EXTENSION_MUTATION_PATHS = frozenset({
    "/api/extension/import",
    "/api/extension/accounts/link-existing-creator",
    "/api/extension/workspace/template-preview",
    "/api/extension/workspace/drafts",
    "/api/extension/workspace/open-mail",
    "/api/extension/discovery/candidates/lookup",
    "/api/extension/publication-capture/result",
    "/api/tasks",
})
EXTENSION_MUTATION_PREFIXES = (
    "/api/extension/publication-capture/batches/",
)
STORAGE_MIGRATION_PREFIX = "/api/settings/storage-migration/"


def allowed_host_header(host_header: object, port: int) -> bool:
    host = str(host_header or "").strip().lower()
    return host in {f"127.0.0.1:{port}", f"localhost:{port}"}


def allowed_mutation_origin(origin_header: object, path: str, port: int) -> bool:
    origin = str(origin_header or "").strip()
    if not origin:
        return not path.startswith(STORAGE_MIGRATION_PREFIX)
    try:
        parsed = urlparse(origin)
        origin_port = parsed.port
    except ValueError:
        return False
    if (
        parsed.scheme == "http"
        and parsed.hostname in {"127.0.0.1", "localhost"}
        and origin_port == port
        and not parsed.username
        and not parsed.password
        and not parsed.path
    ):
        return True
    return bool(
        (path in EXTENSION_MUTATION_PATHS or any(path.startswith(prefix) for prefix in EXTENSION_MUTATION_PREFIXES))
        and parsed.scheme == "chrome-extension"
        and parsed.netloc
        and not parsed.path
    )
