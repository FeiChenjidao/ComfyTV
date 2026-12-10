"""Install ComfyTV ZIP releases from the team registry, without Git."""
from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import shutil
import stat
import tempfile
import threading
import time
import tomllib
import uuid
import zipfile
from pathlib import Path
from typing import Any, Optional
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

from aiohttp import web
from ..plugin_release import MANIFEST, MAX_FILES, MAX_UNPACKED, PACKAGE, PRODUCT, destination, digest_file, is_link, validate_manifest, version_key
from ..settings import load_properties
from ._common import routes
from .capabilities import VERSION

_log = logging.getLogger(__name__)
_UPDATE_LOCK = threading.Lock()
_PROCESS = uuid.uuid4().hex
_UPDATE_DIR = ".comfytv-update"
_MAX_DOWNLOAD, _MAX_JSON = 512 * 1024 * 1024, 4 * 1024 * 1024
_DEPENDENCY_FILES = {"pyproject.toml", "requirements.txt", "package.json", "package-lock.json"}


def _plugin_root() -> Path:
    return Path(__file__).resolve().parents[1]


def _json_read(path: Path, default=None):
    # A damaged journal must never be mistaken for a fresh installation.
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else default


def _json_write(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + ".tmp")
    with temp.open("w", encoding="utf-8") as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2)
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(temp, path)


def _is_link(path: Path) -> bool:
    return is_link(path)


def _data_dir(root: Path) -> Path:
    path = root / _UPDATE_DIR
    if _is_link(path):
        raise ValueError("Update directory cannot be a link")
    path.mkdir(exist_ok=True)
    if any(_is_link(child) for child in path.rglob("*")):
        raise ValueError("Update data cannot contain links")
    return path


def _config(root: Path) -> dict:
    props = load_properties(str(root / "comfytv.properties"))
    server = os.environ.get("COMFYTV_UPDATE_SERVER", props.get("plugin-update-server", "http://funplus-2026TXR:8787")).rstrip("/")
    channel = os.environ.get("COMFYTV_UPDATE_CHANNEL", props.get("plugin-update-channel", "stable"))
    parts = urlsplit(server)
    if (parts.scheme not in ("http", "https") or not parts.hostname or parts.username
            or parts.password or parts.path or parts.query or parts.fragment):
        raise ValueError("Update server must be an HTTP(S) origin")
    if not re.fullmatch(r"[a-zA-Z0-9._-]+", channel):
        raise ValueError("Invalid update channel")
    return {"server": server, "channel": channel}


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _open(url: str, timeout: int = 15):
    # Internal registry requests must not go through a system HTTP proxy.
    return build_opener(ProxyHandler({}), _NoRedirect()).open(
        Request(url, headers={"Accept": "application/json, application/zip"}), timeout=timeout)


def _request_json(url: str) -> dict:
    with _open(url) as response:
        raw = response.read(_MAX_JSON + 1)
    if len(raw) > _MAX_JSON:
        raise ValueError("Registry response is too large")
    data = json.loads(raw)
    if not isinstance(data, dict):
        raise ValueError("Invalid registry response")
    return data


def _artifact(release: dict) -> dict:
    value = release.get("artifact")
    if (not isinstance(value, dict) or type(value.get("size")) is not int
            or not 0 < value["size"] <= _MAX_DOWNLOAD
            or not re.fullmatch(r"[a-f0-9]{64}", str(value.get("sha256", "")))
            or value.get("platform") != "any"
            or not re.fullmatch(r"[a-zA-Z0-9._-]+\.zip", str(value.get("fileName", "")))
            or value.get("url") != f'/api/v1/artifacts/{value["sha256"]}/{value["fileName"]}'):
        raise ValueError("Invalid registry artifact")
    return value


def _registry_check(config: dict, current: str) -> dict:
    query = urlencode({"product": PRODUCT, "package": PACKAGE, "currentVersion": current,
                       "channel": config["channel"], "platform": "any"})
    data = _request_json(config["server"] + "/api/v1/update-check?" + query)
    if (data.get("schemaVersion") != 1 or data.get("product") != PRODUCT
            or data.get("package") != PACKAGE or data.get("currentVersion") != current
            or data.get("channel") != config["channel"] or data.get("platform") != "any"
            or type(data.get("updateAvailable")) is not bool):
        raise ValueError("Unexpected registry response")
    release = data.get("release")
    if release is not None:
        if not isinstance(release, dict) or release.get("channel") != config["channel"]:
            raise ValueError("Unexpected release channel")
        version_key(release.get("version", ""))
        if data.get("latestVersion") != release["version"]:
            raise ValueError("Unexpected registry version")
        if config["channel"] == "stable" and "-" in release["version"].split("+")[0]:
            raise ValueError("Prerelease in stable channel")
        _artifact(release)
    if data["updateAvailable"] and (not release or version_key(release["version"]) <= version_key(current)):
        raise ValueError("Registry update does not upgrade the installed version")
    return data


def _installed(data_dir: Path, root: Path) -> Optional[dict]:
    data = _json_read(data_dir / "installed.json")
    if data is None:
        data = _json_read(root / MANIFEST)
    return validate_manifest(data) if data is not None else None


def _local_version(root: Path) -> str:
    path = root / "pyproject.toml"
    return str(tomllib.loads(path.read_text(encoding="utf-8"))["project"]["version"]) if path.is_file() else VERSION


def _empty_payload(**extra: Any) -> dict[str, Any]:
    # Retain old response fields for clients migrating from the Git updater.
    payload = dict(ok=False, source="registry", is_repo=False, has_git=False,
        update_available=False, local_version=VERSION, remote_version="", local_sha="", remote_sha="",
        behind=0, ahead=0, dirty=False, repair_available=False, branch="", remote="team-registry", remote_url="",
        update_log=[], restart_required=False, update_in_progress=False, rollback_available=False,
        rollback_sha="", rollback_version="", backup_path="", local_backups=[], dependency_files_changed=[],
        rolled_back=False, error="", error_code="")
    payload.update(extra)
    return payload


def _journal(data_dir: Path) -> dict:
    state = _json_read(data_dir / "state.json", {})
    if not isinstance(state, dict):
        raise ValueError("Invalid update journal")
    if state and (state.get("phase") not in ("applying", "complete", "rolled_back")
                  or not re.fullmatch(r"[a-f0-9]{32}", str(state.get("backup", "")))):
        raise ValueError("Invalid recovery state")
    return state


def _recovery(payload: dict, data_dir: Path) -> None:
    state = _journal(data_dir)
    if not state:
        return
    payload.update(rollback_available=state["phase"] in ("applying", "complete"),
        rollback_version=state.get("previous_version", ""),
        backup_path=str(data_dir / "backups" / state["backup"]),
        local_backups=state.get("local_backups", []), dependency_files_changed=state.get("dependency_files_changed", []),
        restart_required=bool(state.get("restart_required") and state.get("process") == _PROCESS))
    if state["phase"] == "applying":
        payload.update(ok=False, error="An interrupted update must be rolled back before updating again", error_code="recovery_required")


def check_plugin_update(*, fetch: bool = True, root: Optional[Path] = None) -> dict[str, Any]:
    root = (root or _plugin_root()).resolve()
    payload = _empty_payload(ok=True, update_in_progress=_UPDATE_LOCK.locked())
    try:
        data_dir = _data_dir(root)
        _recovery(payload, data_dir)
        if payload["error"]:
            return payload
        config = _config(root)
        payload["remote_url"] = config["server"]
        current = _local_version(root)
        version_key(current)
        payload["local_version"] = current
        if fetch:
            data = _registry_check(config, current)
            _json_write(data_dir / "check.json", {"config": config, "current": current, "data": data})
        else:
            cache = _json_read(data_dir / "check.json", {})
            data = cache.get("data") if cache.get("config") == config and cache.get("current") == current else None
        if data:
            release = data.get("release")
            if not release:
                payload.update(ok=False, error="No compatible ComfyTV release is published for this channel", error_code="no_compatible_release")
                return payload
            payload["remote_version"] = release["version"] if release else ""
            payload["remote_sha"] = _artifact(release)["sha256"] if release else ""
            payload["update_available"] = data["updateAvailable"]
            changelog = data.get("changelog") or {}
            releases = changelog.get("releases") or []
            payload["behind"] = changelog.get("total", len(releases))
            payload["update_log"] = [{"sha": str(item.get("version", "")), "subject": str(item.get("notes", ""))} for item in releases]
            if release and version_key(release["version"]) == version_key(current):
                manifest = _installed(data_dir, root)
                if manifest:
                    payload["dirty"] = any(not _matches(destination(root, rel), info) for rel, info in manifest["files"].items())
                    payload["repair_available"] = payload["dirty"]
        return payload
    except Exception as error:
        _log.warning("plugin update check failed: %s", error)
        payload.update(ok=False, update_available=False, repair_available=False, error=str(error), error_code="registry_check_failed")
        return payload


def _matches(path: Path, info: dict) -> bool:
    return path.is_file() and path.stat().st_size == info["size"] and digest_file(path) == info["sha256"]


def _download(config: dict, artifact: dict, output: Path) -> None:
    started, count = time.monotonic(), 0
    with _open(config["server"] + artifact["url"], timeout=30) as response, output.open("wb") as stream:
        while chunk := response.read(1024 * 1024):
            count += len(chunk)
            if count > artifact["size"] or time.monotonic() - started > 300:
                raise ValueError("Download exceeded its size or time limit")
            stream.write(chunk)
    if count != artifact["size"] or digest_file(output) != artifact["sha256"]:
        raise ValueError("ZIP size or SHA-256 verification failed")


def _extract(archive: Path, stage: Path, version: str) -> dict:
    with zipfile.ZipFile(archive) as package:
        entries = package.infolist()
        names = [item.filename for item in entries]
        if len(entries) > MAX_FILES + 1 or len(set(names)) != len(names) or names.count(MANIFEST) != 1:
            raise ValueError("Invalid ZIP file list")
        if package.getinfo(MANIFEST).file_size > _MAX_JSON:
            raise ValueError("Release manifest is too large")
        manifest = validate_manifest(json.loads(package.read(MANIFEST)), version)
        if set(names) != {MANIFEST, *manifest["files"]}:
            raise ValueError("ZIP contents do not match the release manifest")
        if sum(item.file_size for item in entries) > MAX_UNPACKED + _MAX_JSON:
            raise ValueError("ZIP expands beyond its limit")
        for item in entries:
            if item.is_dir() or stat.S_IFMT(item.external_attr >> 16) not in (0, stat.S_IFREG):
                raise ValueError("ZIP may contain only regular files")
            if item.filename == MANIFEST:
                continue
            info = manifest["files"][item.filename]
            if item.file_size != info["size"]:
                raise ValueError("ZIP file size does not match manifest")
            target = destination(stage, item.filename)
            target.parent.mkdir(parents=True, exist_ok=True)
            with package.open(item) as source, target.open("wb") as output:
                shutil.copyfileobj(source, output)
            if not _matches(target, info):
                raise ValueError(f"File checksum mismatch: {item.filename}")
        project = tomllib.loads((stage / "pyproject.toml").read_text(encoding="utf-8"))["project"]
        if project.get("name") != "ComfyTV" or project.get("version") != version:
            raise ValueError("pyproject.toml does not match release identity/version")
    return manifest


def _replace(source: Path, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(prefix=".comfytv-", dir=target.parent)
    os.close(fd)
    temp = Path(name)
    try:
        shutil.copy2(source, temp)
        os.replace(temp, target)
    finally:
        temp.unlink(missing_ok=True)


def _dependency_changed(root: Path, stage: Path, paths: list[str]) -> list[str]:
    changed = []
    for rel in sorted(set(paths) & _DEPENDENCY_FILES):
        old = (root / rel).read_text(encoding="utf-8") if (root / rel).is_file() else ""
        new = (stage / rel).read_text(encoding="utf-8") if (stage / rel).is_file() else ""
        if rel == "pyproject.toml":
            def deps(text):
                data = tomllib.loads(text) if text else {}
                project = data.get("project", {})
                return project.get("dependencies"), project.get("optional-dependencies"), data.get("tool", {}).get("poetry")
            differs = deps(old) != deps(new)
        elif rel == "package.json":
            before, after = json.loads(old or "{}"), json.loads(new or "{}")
            differs = any(before.get(key) != after.get(key) for key in ("dependencies", "devDependencies", "optionalDependencies", "peerDependencies"))
        else:
            differs = old != new
        if differs:
            changed.append(rel)
    return changed


def _clear_bytecode(root: Path, paths: list[str]) -> None:
    for rel in paths:
        if not rel.endswith(".py"):
            continue
        source = destination(root, rel)
        cache = source.parent / "__pycache__"
        if _is_link(cache):
            continue
        for item in cache.glob(source.stem + ".*.pyc"):
            if item.is_file() and not _is_link(item):
                item.unlink(missing_ok=True)


def _restore(root: Path, data_dir: Path, state: dict) -> None:
    backup = data_dir / "backups" / state["backup"]
    # Verify every backup before changing the installation.
    for item in state["paths"]:
        destination(root, item["path"])
        source = destination(backup / "files", item["path"])
        if item["existed"] and (not source.is_file() or digest_file(source) != item["sha256"]):
            raise ValueError(f"Recovery backup missing or damaged: {item['path']}")
    for item in reversed(state["paths"]):
        target = destination(root, item["path"])
        if item["existed"]:
            _replace(backup / "files" / item["path"], target)
        else:
            target.unlink(missing_ok=True)
    if state["installed_before"] is None:
        (data_dir / "installed.json").unlink(missing_ok=True)
    else:
        _json_write(data_dir / "installed.json", state["installed_before"])
    _clear_bytecode(root, [item["path"] for item in state["paths"]])


def _rescan_workflows_after_update() -> dict[str, Any]:
    try:
        from ..runners import seed_workflows
        return seed_workflows()
    except Exception as error:
        _log.exception("workflow rescan after plugin update failed")
        return {"ok": False, "error": str(error)}


def _prune_backups(data_dir: Path, current: str) -> None:
    backup_root = (data_dir / "backups").resolve()
    if not backup_root.is_relative_to(data_dir.resolve()):
        raise ValueError("Backup directory escapes update storage")
    backups = sorted((path for path in backup_root.iterdir() if path.is_dir()), key=lambda path: path.stat().st_mtime, reverse=True)
    keep = {current}
    keep.update(path.name for path in [p for p in backups if p.name != current][:2])
    for path in backups:
        if path.name not in keep:
            resolved = path.resolve()
            if not resolved.is_relative_to(backup_root) or _is_link(path):
                raise ValueError("Invalid backup cleanup path")
            shutil.rmtree(resolved)


def apply_plugin_update(*, root: Optional[Path] = None) -> dict[str, Any]:
    root = (root or _plugin_root()).resolve()
    if not _UPDATE_LOCK.acquire(blocking=False):
        return _empty_payload(error="Another update or rollback is running", error_code="update_in_progress", update_in_progress=True)
    state, data_dir = None, None
    try:
        status = check_plugin_update(fetch=True, root=root)
        if not status["ok"]:
            return status
        if status["restart_required"]:
            return {**status, "ok": False, "error": "Restart ComfyUI before updating again", "error_code": "restart_required"}
        if not status["update_available"] and not status["repair_available"]:
            return {**status, "error": "Already up to date", "error_code": "up_to_date"}
        config, data_dir = _config(root), _data_dir(root)
        release = _json_read(data_dir / "check.json")["data"]["release"]
        artifact, previous = _artifact(release), _installed(data_dir, root)
        with tempfile.TemporaryDirectory(prefix="stage-", dir=data_dir) as work:
            work = Path(work)
            archive, stage = work / "release.zip", work / "files"
            stage.mkdir()
            _download(config, artifact, archive)
            manifest = _extract(archive, stage, release["version"])
            old_files, files = previous["files"] if previous else {}, manifest["files"]
            changed = [rel for rel, info in files.items() if not _matches(destination(root, rel), info)]
            removed = sorted(set(old_files) - set(files))
            paths = sorted(set(changed + removed))
            backup_name = uuid.uuid4().hex
            backup = data_dir / "backups" / backup_name
            backup.mkdir(parents=True)
            records, collisions = [], []
            for rel in paths:
                target = destination(root, rel)
                if target.exists() and not target.is_file():
                    raise ValueError(f"Update path is occupied by a directory: {rel}")
                record = {"path": rel, "existed": target.is_file()}
                if record["existed"]:
                    saved = destination(backup / "files", rel)
                    saved.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(target, saved)
                    record["sha256"] = digest_file(saved)
                    if rel.startswith("workflows/") and rel.lower().endswith(".json") and rel not in old_files and rel in files:
                        collision = Path(str(target) + ".local-backup")
                        index = 1
                        while collision.exists():
                            index += 1
                            collision = Path(str(target) + f".local-backup-{index}")
                        if _is_link(collision):
                            raise ValueError("Workflow backup cannot be a link")
                        shutil.copy2(target, collision)
                        collisions.append(collision.relative_to(root).as_posix())
                records.append(record)
            state = dict(phase="applying", backup=backup_name, paths=records,
                previous_version=status["local_version"], updated_version=manifest["version"],
                installed_before=previous, local_backups=collisions,
                dependency_files_changed=_dependency_changed(root, stage, paths), restart_required=False)
            _json_write(data_dir / "state.json", state)
            for rel in changed:
                _replace(stage / rel, destination(root, rel))
            for rel in removed:
                destination(root, rel).unlink(missing_ok=True)
            if any(not _matches(destination(root, rel), info) for rel, info in files.items()):
                raise ValueError("Installed file verification failed")
            _clear_bytecode(root, paths)
            _json_write(data_dir / "installed.json", manifest)
            state.update(phase="complete", restart_required=True, process=_PROCESS)
            _json_write(data_dir / "state.json", state)
        try:
            _prune_backups(data_dir, state["backup"])
        except OSError:
            _log.warning("Could not prune old update backups", exc_info=True)
        refreshed = check_plugin_update(fetch=False, root=root)
        refreshed.update(ok=True, error="", error_code="", update_available=False, restart_required=True,
            update_in_progress=False, files_changed=len(changed), files_removed=len(removed),
            workflow_rescan=_rescan_workflows_after_update())
        return refreshed
    except Exception as error:
        _log.exception("plugin ZIP update failed")
        restored, recovery_error = False, ""
        if state and data_dir:
            try:
                state["phase"] = "applying"
                _json_write(data_dir / "state.json", state)
                _restore(root, data_dir, state)
                state.update(phase="rolled_back", restart_required=True, process=_PROCESS)
                _json_write(data_dir / "state.json", state)
                restored = True
            except Exception as restore_error:
                recovery_error = f"; recovery requires rollback: {restore_error}"
                _log.exception("automatic update recovery failed")
        result = check_plugin_update(fetch=False, root=root)
        result.update(ok=False, error=str(error) + recovery_error, error_code="update_failed",
            rolled_back=restored, restart_required=bool(state), update_in_progress=False)
        return result
    finally:
        _UPDATE_LOCK.release()


def rollback_plugin_update(*, root: Optional[Path] = None) -> dict[str, Any]:
    root = (root or _plugin_root()).resolve()
    if not _UPDATE_LOCK.acquire(blocking=False):
        return _empty_payload(error="Another update or rollback is running", error_code="update_in_progress", update_in_progress=True)
    try:
        data_dir = _data_dir(root)
        state = _journal(data_dir)
        if not state or state["phase"] == "rolled_back":
            return _empty_payload(error="No rollback version is available", error_code="no_rollback")
        state["phase"] = "applying"
        _json_write(data_dir / "state.json", state)
        _restore(root, data_dir, state)
        state.update(phase="rolled_back", restart_required=True, process=_PROCESS)
        _json_write(data_dir / "state.json", state)
        result = check_plugin_update(fetch=False, root=root)
        result.update(ok=True, error="", error_code="", rolled_back=True, restart_required=True, update_in_progress=False,
            workflow_rescan=_rescan_workflows_after_update())
        return result
    except Exception as error:
        _log.exception("plugin rollback failed")
        result = check_plugin_update(fetch=False, root=root)
        result.update(ok=False, error=str(error), error_code="rollback_failed", update_in_progress=False)
        return result
    finally:
        _UPDATE_LOCK.release()


@routes.get("/comfytv/plugin/update")
async def get_plugin_update(request: web.Request) -> web.Response:
    return web.json_response(await asyncio.to_thread(check_plugin_update, fetch=request.rel_url.query.get("fetch", "1") != "0"))


@routes.post("/comfytv/plugin/update")
async def post_plugin_update(request: web.Request) -> web.Response:
    return web.json_response(await asyncio.to_thread(apply_plugin_update))


@routes.post("/comfytv/plugin/rollback")
async def post_plugin_rollback(request: web.Request) -> web.Response:
    return web.json_response(await asyncio.to_thread(rollback_plugin_update))
