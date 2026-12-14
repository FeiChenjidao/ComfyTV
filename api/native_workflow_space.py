"""ComfyUI adapter for personal workflow accounts and the shared template cache."""
from __future__ import annotations

import asyncio
import json
import os
import re
import shutil
import tempfile
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path

from aiohttp import web

from ..settings import load_properties
from ..runtime.workflow_space import WorkflowSpaceClient, SpaceError, create_bundle, digest, read_json, safe_path, unpack_bundle, write_json, resolve_external_assets, reuse_external_assets
from ._common import routes

_LOCK = threading.Lock()


def _template_root():
    from ..runners.workflow_db.link import _template_workflows_dir
    return _template_workflows_dir()


def _user_root(user_id=None):
    from ..runners.workflow_db.link import _native_workflows_dir
    root = _native_workflows_dir(user_id)
    if root is None:
        raise SpaceError("User workflow directory is unavailable")
    return root


def _user_id(request):
    from ..runners.workflow_db.link import resolve_request_user_id
    return resolve_request_user_id(request)


def _server():
    root = Path(__file__).resolve().parents[1]
    props = load_properties(str(root / "comfytv.properties"))
    return os.environ.get("COMFYTV_WORKFLOW_SERVER", props.get("workflow-space-server", "http://10.9.55.167:8787")).rstrip("/")


def _session_path(user_id=None):
    path = _user_root(user_id).parent / ".comfytv-workflow-space-session.json"
    if path.is_symlink() or (path.exists() and path.resolve() != path.absolute()):
        raise SpaceError("Workflow session path cannot be redirected")
    return path


def _session(user_id=None):
    value = read_json(_session_path(user_id), {})
    if value.get("server") != _server():
        return {}
    try:
        if datetime.fromisoformat(value["expiresAt"].replace("Z", "+00:00")) <= datetime.now(timezone.utc):
            return {}
    except (KeyError, ValueError, TypeError):
        return {}
    return value


def session_status(user_id=None, *, verify=True):
    result = {"ok": True, "configured": False, "authenticated": False, "username": "", "display_name": "", "server_url": _server(), "error": "", "error_code": ""}
    try:
        current = _session(user_id)
        if current:
            user = WorkflowSpaceClient(_server(), current["token"]).request("me")["user"] if verify else current["user"]
            result.update(configured=True, authenticated=True, username=user["username"], display_name=user["displayName"])
    except Exception as error:
        result.update(ok=False, error=str(error), error_code=getattr(error, "code", "session_failed"))
        if getattr(error, "code", "") == "auth_failed":
            _session_path(user_id).unlink(missing_ok=True)
    return result


def login(username, password, *, register=False, display_name="", user_id=None):
    try:
        result = WorkflowSpaceClient(_server()).login(username, password, register=register, display_name=display_name)
        # Only the expiring personal token is saved. Passwords never reach disk or the browser response.
        write_json(_session_path(user_id), {"server": _server(), "token": result["token"], "expiresAt": result["expiresAt"], "user": result["user"]})
        return session_status(user_id, verify=False)
    except Exception as error:
        return {"ok": False, "configured": False, "authenticated": False, "server_url": _server(), "error": str(error), "error_code": getattr(error, "code", "login_failed")}


def logout(user_id=None):
    current = _session(user_id)
    try:
        if current:
            WorkflowSpaceClient(_server(), current["token"]).request("logout", method="POST")
    finally:
        _session_path(user_id).unlink(missing_ok=True)
    return session_status(user_id, verify=False)


def comfy_session(token):
    """Exchange only this browser request's ComfyUI identity; never save it to disk."""
    result = {"ok": True, "configured": False, "authenticated": False, "username": "", "display_name": "",
        "email": "", "identity_provider": "comfyui", "server_url": _server(), "error": "", "error_code": ""}
    client = WorkflowSpaceClient(_server())
    if not token:
        result.update(error="请先在 ComfyUI 中登录带有已验证邮箱的账号，再发布工作流。", error_code="comfy_login_required")
        return result, client
    try:
        session = client.login_comfy(token)
        user = session["user"]
        if user.get("identityProvider") != "comfyui" or not isinstance(user.get("email"), str) or not user["email"]:
            raise SpaceError("服务器未返回已验证的 ComfyUI 邮箱", "auth_failed")
        result.update(configured=True, authenticated=True, username=user["username"], display_name=user["email"], email=user["email"])
    except Exception as error:
        result.update(ok=False, error=str(error), error_code=getattr(error, "code", "session_failed"))
    return result, client


def _storage(root):
    root = Path(root).resolve()
    path = root / ".comfytv-space"
    if path.is_symlink() or (path.exists() and path.resolve() != path.absolute()):
        raise SpaceError("Workflow cache cannot use links")
    path.mkdir(parents=True, exist_ok=True)
    return path


def _state(root):
    value = read_json(_storage(root) / "state.json", {"server": _server(), "workflows": {}})
    if value.get("server") != _server():
        return {"server": _server(), "workflows": {}}
    if not isinstance(value.get("workflows"), dict):
        raise SpaceError("Workflow cache state is damaged")
    return value


def _catalog(root, fetch):
    file = _storage(root) / "catalog.json"
    if fetch:
        value = WorkflowSpaceClient(_server()).catalog()
        write_json(file, {"server": _server(), "catalog": value})
        return value
    cache = read_json(file, {})
    return cache.get("catalog", {"workflows": []}) if cache.get("server") == _server() else {"workflows": []}


def _paths(root):
    if not root or not root.is_dir():
        return []
    return sorted(p.relative_to(root).as_posix() for p in root.rglob("*.json")
        if not any(part.startswith(".") or part in ("_assets", "assets") for part in p.relative_to(root).parts)
        and not p.name.endswith((".api.json", "_preset.json")))


def _remote_rows(root, catalog, state):
    rows, used = {}, set()
    known = {value["id"]: relative for relative, value in state["workflows"].items()}
    for item in catalog["workflows"]:
        if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,95}", str(item.get("id", ""))) or not item.get("releases"):
            raise SpaceError("Invalid remote workflow identity")
        label = re.sub(r'[\x00-\x1f<>:"/\\|?*]', "_", str(item["name"])).strip(". ")[:120] or item["id"]
        if re.match(r"^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)", label, re.I):
            label = item["id"]
        relative = known.get(item["id"], label + ".json")
        if relative.casefold() in used:
            relative = f"{label}-{item['id'][-8:]}.json"
        safe_path(root, relative)
        used.add(relative.casefold())
        rows[relative] = {"id": item["id"], "name": item["name"], "release": item["releases"][0]}
    return rows


def _payload(root, **extra):
    value = dict(ok=True, source="registry", registry_available=True, is_repo=False, has_git=False,
        root=str(root), remote=_server(), branch="", ahead=0, behind=0, dirty=False, changes=[], files=[],
        remote_workflows=[], token_configured=False, error="", error_code="", fetch_error="")
    value.update(extra)
    return value


def collect_status(root=None, *, fetch_remote=True, user_id=None):
    root = Path(root or _template_root())
    result = _payload(root)
    try:
        result["token_configured"] = bool(_session(user_id))
        state = _state(root)
        remote = _remote_rows(root, _catalog(root, fetch_remote), state)
        result["remote_workflows"] = sorted(remote)
        local_paths = set(_paths(root))
        try:
            user_root = _user_root(user_id)
            user_paths = set(_paths(user_root))
        except SpaceError:
            user_paths, user_root = set(), root
        for relative in sorted(local_paths | user_paths | set(remote)):
            record = state["workflows"].get(relative)
            local = safe_path(root if relative in local_paths else user_root, relative)
            dirty = local.is_file() and (not record or digest(local) != record.get("local_sha256"))
            newer = relative in remote and (not record or record.get("version") != remote[relative]["release"]["version"])
            result["files"].append(dict(path=relative, dirty=dirty, remote_diff=newer, can_update=newer,
                can_commit=local.is_file(), untracked=not record, state="diverged" if dirty and newer else "modified" if dirty and record else "new" if dirty else "outdated" if newer else "synced",
                kind="template" if relative in remote else "local"))
            if dirty:
                result["changes"].append(relative)
            result["behind"] += int(newer)
        result["dirty"] = bool(result["changes"])
    except Exception as error:
        result.update(ok=False, error=str(error), error_code=getattr(error, "code", "space_failed"), fetch_error=str(error) if fetch_remote else "")
    return result


def _replace(source, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    scratch = target.with_name(".space-" + uuid.uuid4().hex)
    try:
        shutil.copy2(source, scratch)
        os.replace(scratch, target)
    finally:
        scratch.unlink(missing_ok=True)


def _prepare(document):
    from ..runners.workflow_db.link import prepare_native_workflow_template
    return prepare_native_workflow_template(document)


def _restore_media(root):
    from .native_workflow_assets import restore_assets
    return restore_assets(root)


def pull_repo(root=None, user_id=None):
    root = Path(root or _template_root())
    if not _LOCK.acquire(blocking=False):
        return _payload(root, ok=False, error="Another workflow sync is running", error_code="update_in_progress")
    completed, backups = [], []
    try:
        state = _state(root)
        remote = _remote_rows(root, _catalog(root, True), state)
        client = WorkflowSpaceClient(_server())
        for relative, item in remote.items():
            record = state["workflows"].get(relative, {})
            target = safe_path(root, relative)
            if record.get("version") == item["release"]["version"] and target.is_file() and digest(target) == record.get("local_sha256"):
                continue
            with tempfile.TemporaryDirectory(prefix="download-", dir=_storage(root)) as work:
                stage = Path(work)
                client.download(item["release"]["artifact"], stage / "package.zip")
                document, assets = unpack_bundle(stage / "package.zip", stage / "files", item["id"], item["release"]["version"])
                assets = sorted(set(assets) | set(resolve_external_assets(client, document, stage / "files")))
                changes = [(stage / "files/workflow.json", target, relative)] + [(stage / "files" / rel, safe_path(root, rel), rel) for rel in assets]
                backup = _storage(root) / "backups" / uuid.uuid4().hex
                written = []
                try:
                    for source, destination, rel in changes:
                        old = None
                        if destination.exists():
                            if not destination.is_file():
                                raise SpaceError("Workflow path is occupied by a directory")
                            if digest(source) == digest(destination):
                                continue
                            old = safe_path(backup, rel)
                            old.parent.mkdir(parents=True, exist_ok=True)
                            shutil.copy2(destination, old)
                            backups.append(rel)
                        written.append((destination, old))
                        _replace(source, destination)
                    state["workflows"][relative] = dict(id=item["id"], version=item["release"]["version"], local_sha256=digest(target), assets=assets)
                    write_json(_storage(root) / "state.json", state)
                except Exception:
                    for destination, old in reversed(written):
                        if old:
                            _replace(old, destination)
                        else:
                            destination.unlink(missing_ok=True)
                    raise
            completed.append(relative)
        restored = _restore_media(root)
        return {**collect_status(root, fetch_remote=False, user_id=user_id), "pulled": True, "paths": completed,
            "local_backups": sorted(set(backups)), "assets_restored": restored.restored, "assets_skipped": restored.skipped, "assets_warnings": restored.warnings}
    except Exception as error:
        return _payload(root, ok=False, error=str(error), error_code=getattr(error, "code", "pull_failed"), paths=completed)
    finally:
        _LOCK.release()


def push_paths(paths, message="", root=None, user_id=None, comfy_token=None):
    root = Path(root or _template_root())
    if not _LOCK.acquire(blocking=False):
        return _payload(root, ok=False, error="Another workflow sync is running", error_code="update_in_progress")
    published, warnings = [], []
    try:
        if comfy_token is not None:
            identity, client = comfy_session(comfy_token)
            if not identity["authenticated"]:
                raise SpaceError(identity["error"], identity["error_code"])
            client.timeout = 180
        else:
            # Retained for maintenance callers; browser publishing always supplies comfy_token.
            session = _session(user_id)
            if not session:
                raise SpaceError("Please sign in to the workflow space", "auth_failed")
            client = WorkflowSpaceClient(_server(), session["token"], timeout=180)
        state = _state(root)
        catalog = _catalog(root, True)
        remote = _remote_rows(root, catalog, state)
        sources = []
        for relative in dict.fromkeys(paths):
            source = safe_path(root, relative)
            if not source.is_file():
                source = safe_path(_user_root(user_id), relative)
            if not source.is_file() or source.suffix.lower() != ".json":
                raise SpaceError("Workflow source not found")
            sources.append((source, source.name))
        if len({rel.casefold() for _, rel in sources}) != len(sources):
            raise SpaceError("Selection has duplicate workflow names", "duplicate_names")
        from . import native_workflow_assets
        for source, relative in sources:
            item = remote.get(relative)
            previous = state["workflows"].get(relative)
            if item and (not previous or previous["version"] != item["release"]["version"]):
                raise SpaceError("Update this template before publishing changes", "need_update")
            with tempfile.TemporaryDirectory(prefix="publish-", dir=_storage(root)) as work:
                stage = Path(work)
                document = _prepare(read_json(source))
                write_json(stage / relative, document)
                existing = safe_path(root, "_assets/" + Path(relative).stem)
                if existing.is_dir():
                    for asset in existing.rglob("*"):
                        if asset.is_file():
                            rel = asset.relative_to(root).as_posix()
                            safe_path(root, rel)
                            destination = safe_path(stage, rel)
                            destination.parent.mkdir(parents=True, exist_ok=True)
                            shutil.copy2(asset, destination)
                packed = native_workflow_assets.pack_for_workflows(stage, [relative])
                warnings.extend(packed.warnings)
                assets = {p.relative_to(stage).as_posix(): p for p in (stage / "_assets").rglob("*") if p.is_file()}
                assets_to_publish = reuse_external_assets(document, assets)
                for rel in resolve_external_assets(client, document, stage):
                    assets[rel] = stage / rel
                create_bundle(document, assets_to_publish, stage / "bundle.zip")
                write_json(stage / relative, document)
                result = client.publish(stage / "bundle.zip", Path(relative).stem, message,
                    package_id=item["id"] if item else "", base_version=previous["version"] if previous else "")
                target = safe_path(root, relative)
                _replace(stage / relative, target)
                for rel, asset in assets.items():
                    _replace(asset, safe_path(root, rel))
                state["workflows"][relative] = dict(id=result["id"], version=result["version"], local_sha256=digest(target), assets=sorted(assets))
                write_json(_storage(root) / "state.json", state)
                published.append(relative)
        _catalog(root, True)
        return {**collect_status(root, fetch_remote=False, user_id=user_id), "pushed": True, "paths": published, "assets_warnings": warnings}
    except Exception as error:
        if getattr(error, "code", "") == "auth_failed":
            _session_path(user_id).unlink(missing_ok=True)
        return _payload(root, ok=False, error=str(error), error_code=getattr(error, "code", "push_failed"), paths=published, assets_warnings=warnings)
    finally:
        _LOCK.release()


@routes.get("/comfytv/workflows/native/space")
async def get_status(request):
    return web.json_response(await asyncio.to_thread(collect_status, fetch_remote=request.rel_url.query.get("fetch", "1") != "0", user_id=_user_id(request)))


@routes.get("/comfytv/workflows/native/space/session")
async def get_session(request):
    return web.json_response(comfy_session("")[0])


@routes.post("/comfytv/workflows/native/space/session")
async def post_session(request):
    data = await request.json()
    result, _ = await asyncio.to_thread(comfy_session, data.get("comfy_token", ""))
    return web.json_response(result)


@routes.delete("/comfytv/workflows/native/space/session")
async def delete_session(request):
    try:
        return web.json_response(await asyncio.to_thread(logout, _user_id(request)))
    except Exception as error:
        return web.json_response({"ok": False, "error": str(error)})


@routes.post("/comfytv/workflows/native/space/pull")
async def post_pull(request):
    return web.json_response(await asyncio.to_thread(pull_repo, user_id=_user_id(request)))


@routes.post("/comfytv/workflows/native/space/push")
async def post_push(request):
    data = await request.json()
    return web.json_response(await asyncio.to_thread(push_paths, data.get("paths", []), data.get("message", ""), user_id=_user_id(request), comfy_token=data.get("comfy_token", "")))
