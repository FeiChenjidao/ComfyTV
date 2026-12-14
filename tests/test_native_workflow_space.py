from __future__ import annotations

import importlib.util
import json
import os
import shutil
import subprocess
import sys
import types
import zipfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from runtime.workflow_space import WorkflowSpaceClient, SpaceError, create_bundle, unpack_bundle, write_json, resolve_external_assets, reuse_external_assets, ASSET_METADATA


@pytest.fixture(scope="module")
def space_server(tmp_path_factory):
    directory = tmp_path_factory.mktemp("space-server")
    code = """
import {createRegistry} from './tools/team-package-registry/server.mjs';
const registry=await createRegistry({dataDirectory:process.env.SPACE_TEST_DATA,adminToken:'test-only-admin-token-123456789012345',logger:{info(){},error(error){console.error(error)}}});
await new Promise(resolve=>registry.server.listen(0,'127.0.0.1',resolve));
console.log('http://127.0.0.1:'+registry.server.address().port);
"""
    process = subprocess.Popen([shutil.which("node"), "--input-type=module", "-e", code], cwd=ROOT,
        env={**os.environ, "SPACE_TEST_DATA": str(directory)}, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        address = process.stdout.readline().strip()
        assert address.startswith("http://127.0.0.1:"), process.stderr.read()
        yield address
    finally:
        process.terminate()
        process.wait(timeout=10)


@pytest.fixture
def adapter(tmp_path, monkeypatch, space_server):
    names = ["ComfyTV", "ComfyTV.api", "ComfyTV.api._common", "ComfyTV.api.native_workflow_space", "ComfyTV.api.native_workflow_assets"]
    previous = {name: sys.modules.get(name) for name in names}
    attributes = {name: dict(module.__dict__) for name, module in previous.items() if module is not None}
    pkg = sys.modules.setdefault("ComfyTV", types.ModuleType("ComfyTV")); pkg.__path__ = [str(ROOT)]
    api = sys.modules.setdefault("ComfyTV.api", types.ModuleType("ComfyTV.api")); api.__path__ = [str(ROOT / "api")]
    common = types.ModuleType("ComfyTV.api._common")
    class Routes:
        def __getattr__(self, _): return lambda path: lambda function: function
    common.routes = Routes(); sys.modules[common.__name__] = common
    spec = importlib.util.spec_from_file_location("ComfyTV.api.native_workflow_space", ROOT / "api/native_workflow_space.py")
    module = importlib.util.module_from_spec(spec); sys.modules[spec.name] = module; spec.loader.exec_module(module)
    templates = tmp_path / "templates"; templates.mkdir()
    local = tmp_path / "user/workflows"; local.mkdir(parents=True)
    monkeypatch.setattr(module, "_template_root", lambda: templates)
    monkeypatch.setattr(module, "_user_root", lambda user_id=None: local)
    monkeypatch.setattr(module, "_prepare", lambda document: document)
    monkeypatch.setattr(module, "_restore_media", lambda root: types.SimpleNamespace(restored=0, skipped=0, warnings=[]))
    monkeypatch.setenv("COMFYTV_WORKFLOW_SERVER", space_server)
    assets = types.ModuleType("ComfyTV.api.native_workflow_assets")
    assets.pack_for_workflows = lambda *args: types.SimpleNamespace(warnings=[], packed_files=0)
    sys.modules[assets.__name__] = assets
    username = "u" + tmp_path.name.lower().replace("_", "-")[:20] + os.urandom(3).hex()
    yield module, templates, local, username
    for name, old in previous.items():
        if old is None: sys.modules.pop(name, None)
        else:
            sys.modules[name] = old; old.__dict__.clear(); old.__dict__.update(attributes[name])


DOC = {"nodes": [{"id": 1, "type": "LoadImage", "widgets_values": ["test.png"]}], "links": []}


def test_session_password_not_saved_or_returned(adapter):
    module, templates, local, username = adapter
    password = "test-workflow-password-123"
    result = module.login(username, password, register=True, display_name="Team member")
    assert result["ok"] and result["authenticated"] and result["username"] == username
    saved = module._session_path().read_text(encoding="utf-8")
    assert password not in saved and '"token"' in saved
    assert "token" not in result and "password" not in result
    assert module.session_status()["authenticated"]
    assert module.logout()["authenticated"] is False
    assert not module._session_path().exists()


def test_sessions_are_isolated_between_comfyui_users(adapter, monkeypatch, tmp_path):
    module, _, _, username = adapter
    monkeypatch.setattr(module, "_user_root", lambda user_id=None: tmp_path / str(user_id) / "workflows")
    assert module.login(username, "test-workflow-password-123", register=True, user_id="alice")["ok"]
    assert module.session_status("alice")["authenticated"]
    assert not module.session_status("bob")["authenticated"]
    module.logout("bob")
    assert module.session_status("alice")["authenticated"]
    assert not module._session_path("bob").exists()


def test_publish_pull_modify_and_conflict(adapter, tmp_path):
    module, templates, local, username = adapter
    assert module.login(username, "test-workflow-password-123", register=True)["ok"]
    relative = f"{username}.json"
    write_json(local / relative, DOC)
    result = module.push_paths([relative], "First release")
    assert result["ok"] and result["paths"] == [relative], result
    state = module._state(templates)
    assert state["workflows"][relative]["version"] == "1.0.0"
    assert (templates / relative).is_file() and (local / relative).is_file()
    # A second installation can download without signing in or running Git.
    other = tmp_path / "second-install"; other.mkdir()
    pulled = module.pull_repo(other)
    assert pulled["ok"] and (other / relative).is_file(), pulled
    assert json.loads((other / relative).read_text())["nodes"] == DOC["nodes"]
    doc = {**DOC, "extra": {"revision": 2}}
    write_json(templates / relative, doc)
    assert module.push_paths([relative], "Second release")["ok"]
    write_json(other / relative, {**DOC, "extra": {"revision": "local"}})
    stale = module.push_paths([relative], "Stale", root=other)
    assert not stale["ok"] and stale["error_code"] == "need_update"
    updated = module.pull_repo(other)
    assert updated["ok"] and relative in updated["local_backups"]
    assert json.loads((other / relative).read_text())["extra"]["revision"] == 2
    assert list((other / ".comfytv-space/backups").rglob(relative))


def test_publish_requires_personal_login_and_rejects_traversal(adapter):
    module, _, local, username = adapter
    write_json(local / "test.json", DOC)
    assert module.push_paths(["test.json"])["error_code"] == "auth_failed"
    module.login(username, "test-workflow-password-123", register=True)
    assert module.push_paths(["../private.json"])["error_code"] == "unsafe_path"


def test_partial_publish_records_completed_paths(adapter):
    module, templates, local, username = adapter
    assert module.login(username, "test-workflow-password-123", register=True)["ok"]
    first, second = username + "-good.json", username + "-invalid.json"
    write_json(local / first, DOC)
    write_json(local / second, {"nodes": "not a GUI workflow"})
    result = module.push_paths([first, second])
    assert not result["ok"] and result["paths"] == [first]
    assert first in module._state(templates)["workflows"]
    assert second not in module._state(templates)["workflows"]


def test_bundle_assets_and_wrong_identity(adapter, tmp_path):
    module, _, _, username = adapter
    client = WorkflowSpaceClient(module._server())
    client.login(username, "test-workflow-password-123", register=True)
    image = tmp_path / "image.png"; image.write_bytes(b"passive image test")
    bundle = tmp_path / "bundle.zip"
    create_bundle(DOC, {"_assets/demo/input/test.png": image}, bundle)
    published = client.publish(bundle, username)
    item = next(item for item in client.catalog()["workflows"] if item["id"] == published["id"])
    download = tmp_path / "download.zip"
    client.download(item["releases"][0]["artifact"], download)
    document, assets = unpack_bundle(download, tmp_path / "unpacked", published["id"], published["version"])
    assert document == DOC and assets == ["_assets/demo/input/test.png"]
    assert (tmp_path / "unpacked" / assets[0]).read_bytes() == image.read_bytes()
    with pytest.raises(SpaceError): unpack_bundle(download, tmp_path / "bad", "wrong-id", published["version"])


def test_large_workflow_fails_without_omitting_assets(tmp_path):
    image = tmp_path / "large.png"
    with image.open("wb") as stream: stream.truncate(257 * 1024 * 1024)
    with pytest.raises(SpaceError, match="No files were omitted"):
        create_bundle(DOC, {"_assets/demo/input/large.png": image}, tmp_path / "bundle.zip")
    assert not (tmp_path / "bundle.zip").exists()


def test_local_status_does_not_contact_server(adapter, monkeypatch):
    module, templates, _, _ = adapter
    monkeypatch.setattr(module.WorkflowSpaceClient, "catalog", lambda *_: pytest.fail("Unexpected network request"))
    result = module.collect_status(fetch_remote=False)
    assert result["ok"] and result["source"] == "registry" and not result["has_git"] and not result["is_repo"]


def test_download_refuses_cross_server_addresses(tmp_path):
    client = WorkflowSpaceClient("http://127.0.0.1:1")
    with pytest.raises(SpaceError): client.download({"sha256": "0" * 64, "size": 5, "fileName": "demo.zip", "platform": "any", "url": "http://elsewhere/secret"}, tmp_path / "bad.zip")


def test_migration_external_assets_round_trip_and_idempotency(adapter, tmp_path):
    module, _, _, username = adapter
    spec = importlib.util.spec_from_file_location("migration", ROOT / "scripts/migrate-workflow-space.py")
    migration = importlib.util.module_from_spec(spec); spec.loader.exec_module(migration)
    source = tmp_path / "legacy"; source.mkdir()
    title = "migration-" + username
    write_json(source / (title + ".json"), DOC)
    image = source / "_assets" / title / "input/test.png"
    model = source / "_assets" / title / "output/3d/model.glb"
    image.parent.mkdir(parents=True); model.parent.mkdir(parents=True)
    image.write_bytes(b"image bytes"); model.write_bytes(b"glTF-test-bytes")
    output = tmp_path / "migration-output"; output.mkdir()
    client = WorkflowSpaceClient(module._server())
    client.login(username, "test-workflow-password-123", register=True)
    rows = migration.plan(source)
    result = migration.migrate(client, "test-only-admin-token-123456789012345", rows, output)
    assert len(result) == 1 and result[0]["asset_files"] == 2 and result[0]["resource_parts"] == 1
    assert migration.migrate(client, "test-only-admin-token-123456789012345", rows, output) == result
    item = next(item for item in client.catalog()["workflows"] if item["id"] == result[0]["id"])
    package = tmp_path / "migrated.zip"
    client.download(item["releases"][0]["artifact"], package)
    stage = tmp_path / "restored"
    document, ordinary_assets = unpack_bundle(package, stage, item["id"], "1.0.0")
    assert ordinary_assets == []
    restored = resolve_external_assets(client, document, stage)
    assert len(restored) == 2
    for rel in restored: assert (stage / rel).read_bytes() == (source / rel).read_bytes()
    bundled = reuse_external_assets(document, {rel: stage / rel for rel in restored})
    assert bundled == {}
    client.download = lambda *args: pytest.fail("Unexpected repeated resource download")
    assert resolve_external_assets(client, document, stage) == restored
    image_rel = image.relative_to(source).as_posix()
    (stage / image_rel).write_bytes(b"edited image")
    bundled = reuse_external_assets(document, {rel: stage / rel for rel in restored})
    assert list(bundled) == [image_rel]
    assert all(record["path"] != image_rel for record in document["extra"][ASSET_METADATA]["files"])


def test_external_resources_cannot_escape_installation(tmp_path):
    document = {**DOC, "extra": {ASSET_METADATA: {"schemaVersion": 1, "artifacts": [], "files": [dict(path="../outside.png", size=1, sha256="0" * 64)]}}}
    with pytest.raises(SpaceError): resolve_external_assets(WorkflowSpaceClient("http://127.0.0.1:1"), document, tmp_path)


def test_comfy_email_identity_is_verified_and_never_saved(adapter, monkeypatch):
    module, _, _, _ = adapter
    calls = []
    def exchange(client, token):
        calls.append(token)
        client.token = 'temporary-workflow-session'
        return {"user": {"username": "comfy-alice", "email": "verified@example.com", "identityProvider": "comfyui"}}
    monkeypatch.setattr(module.WorkflowSpaceClient, 'login_comfy', exchange)
    result, client = module.comfy_session('current-comfy-token')
    assert result['authenticated'] and result['email'] == 'verified@example.com'
    assert client.token == 'temporary-workflow-session'
    assert calls == ['current-comfy-token']
    assert 'token' not in result
    assert not module._session_path().exists()


def test_browser_publication_cannot_fall_back_to_old_personal_session(adapter):
    module, _, local, username = adapter
    module.login(username, "test-workflow-password-123", register=True)
    write_json(local / 'demo.json', DOC)
    result = module.push_paths(['demo.json'], comfy_token='')
    assert not result['ok'] and result['error_code'] == 'comfy_login_required'


def test_invalid_comfy_identity_is_rejected(adapter):
    module, _, _, _ = adapter
    result, _ = module.comfy_session('current-comfy-token')
    assert not result['authenticated'] and result['error_code'] == 'auth_failed'


def test_old_server_has_a_clear_comfy_identity_upgrade_error(adapter, monkeypatch):
    module, _, _, _ = adapter
    monkeypatch.setattr(module.WorkflowSpaceClient, 'request', lambda *_: {"comfyUiIdentity": False})
    result, _ = module.comfy_session('current-comfy-token')
    assert not result['authenticated'] and result['error_code'] == 'server_upgrade_required'
    assert '1.3.2' in result['error']
