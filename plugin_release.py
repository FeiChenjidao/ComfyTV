"""Dependency-free format shared by the registry updater and release builder."""
from __future__ import annotations

import hashlib
import re
import stat
from pathlib import Path, PurePosixPath

PRODUCT, PACKAGE = "comfyui", "comfytv"
MANIFEST = "comfytv-release.json"
MAX_FILES, MAX_UNPACKED = 10000, 1024 * 1024 * 1024
RUNTIME_DIRS = {"api", "assets", "bot", "js", "locales", "mesh3d", "nodes", "photoshop", "runners", "runtime", "skills", "storage", "workflows"}
ROOT_FILES = {
    "__init__.py", "backup.py", "db.py", "db_migrations.py", "git_runtime.py",
    "plugin_release.py", "settings.py", "skill_store.py", "storage_cleanup.py",
    "pyproject.toml", "requirements.txt", "package.json", "package-lock.json", "LICENSE",
}


def version_key(version: str) -> tuple:
    match = re.fullmatch(r"(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?", version)
    if not match:
        raise ValueError(f"Invalid release version: {version}")
    major, minor, patch, pre, build = match.groups()
    for part in (pre, build):
        if part is not None and any(not item for item in part.split(".")):
            raise ValueError("Empty version identifier")
    identifiers = []
    for item in pre.split(".") if pre else []:
        if item.isdigit() and len(item) > 1 and item.startswith("0"):
            raise ValueError("Invalid prerelease number")
        identifiers.append((0, int(item)) if item.isdigit() else (1, item))
    return int(major), int(minor), int(patch), pre is None, tuple(identifiers)


def release_path(value: str) -> str:
    if not isinstance(value, str) or not value or "\\" in value:
        raise ValueError(f"Invalid release path: {value!r}")
    parts = value.split("/")
    reserved = {"con", "prn", "aux", "nul", *(f"com{i}" for i in range(1, 10)), *(f"lpt{i}" for i in range(1, 10))}
    for part in parts:
        if (not part or part in (".", "..") or part.endswith((".", " "))
                or any(ord(c) < 32 or c in ':<>"|?*' for c in part)
                or ".local-backup" in part.lower() or part.lower().endswith(".pyc")
                or part.lower().split(".")[0] in reserved or part == "__pycache__"
                or (part.startswith(".") and value != "workflows/.gitignore")):
            raise ValueError(f"Unsafe release path: {value}")
    if value not in ROOT_FILES and (len(parts) < 2 or parts[0] not in RUNTIME_DIRS):
        raise ValueError(f"Not a runtime release path: {value}")
    if value.startswith("photoshop/data/") or value == "runners/config.json":
        raise ValueError(f"Local data cannot be shipped: {value}")
    return value


def is_link(path: Path) -> bool:
    try:
        return path.is_symlink() or bool(getattr(path.lstat(), "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)
    except FileNotFoundError:
        return False


def destination(root: Path, rel: str) -> Path:
    release_path(rel)
    root = root.resolve()
    target, current = root / rel, root / rel
    while current != root:
        if is_link(current):
            raise ValueError(f"Release path uses a link: {rel}")
        current = current.parent
    if not target.resolve().is_relative_to(root):
        raise ValueError(f"Release path escapes installation: {rel}")
    return target


def digest_file(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def validate_manifest(data, version: str | None = None) -> dict:
    if (not isinstance(data, dict) or data.get("schemaVersion") != 1
            or data.get("product") != PRODUCT or data.get("package") != PACKAGE):
        raise ValueError("Package is not a ComfyTV release")
    version_key(data.get("version", ""))
    if version is not None and data["version"] != version:
        raise ValueError("Package version does not match registry version")
    files = data.get("files")
    if not isinstance(files, dict) or not files or len(files) > MAX_FILES:
        raise ValueError("Invalid release file list")
    seen, total = set(), 0
    for rel, info in files.items():
        release_path(rel)
        key = rel.casefold()
        if key in seen:
            raise ValueError("Case-insensitive duplicate release path")
        seen.add(key)
        if (not isinstance(info, dict) or not isinstance(info.get("sha256"), str)
                or not re.fullmatch(r"[a-f0-9]{64}", info["sha256"])
                or type(info.get("size")) is not int or info["size"] < 0):
            raise ValueError(f"Invalid file metadata: {rel}")
        total += info["size"]
    for rel in seen:
        if any(parent.as_posix() in seen for parent in PurePosixPath(rel).parents if str(parent) != "."):
            raise ValueError("File/directory collision in release")
    if total > MAX_UNPACKED:
        raise ValueError("Unpacked release is too large")
    if not {"__init__.py", "pyproject.toml", "js/main.js", "api/plugin_update.py", "plugin_release.py"} <= files.keys():
        raise ValueError("Release is missing required runtime files")
    return data
