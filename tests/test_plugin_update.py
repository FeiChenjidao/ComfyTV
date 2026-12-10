from __future__ import annotations

import importlib.util
import subprocess
import sys
import types
import hashlib
import io
import json
import os
import threading
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit
from pathlib import Path

import pytest


@pytest.fixture(autouse=True)
def restore_import_stubs():
    names = [
        "ComfyTV", "ComfyTV.api", "ComfyTV.api._common",
        "ComfyTV.api.capabilities", "ComfyTV.api.plugin_update",
        "ComfyTV.plugin_release", "ComfyTV.settings",
    ]
    previous = {name: sys.modules.get(name) for name in names}
    attributes = {name: dict(module.__dict__) for name, module in previous.items() if module is not None}
    yield
    for name, module in previous.items():
        if module is None:
            sys.modules.pop(name, None)
        else:
            sys.modules[name] = module
            module.__dict__.clear()
            module.__dict__.update(attributes[name])


def _git(cwd: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", *args],
        cwd=str(cwd),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
    )


def _load_mod():
    root = Path(__file__).resolve().parents[1]
    pkg = "ComfyTV"
    if pkg not in sys.modules:
        m = types.ModuleType(pkg)
        m.__path__ = [str(root)]
        sys.modules[pkg] = m

    for name in ("ComfyTV.api",):
        if name not in sys.modules:
            sys.modules[name] = types.ModuleType(name)

    common = types.ModuleType("ComfyTV.api._common")

    class _Routes:
        def get(self, _path):
            return lambda fn: fn

        def post(self, _path):
            return lambda fn: fn

    common.routes = _Routes()
    sys.modules["ComfyTV.api._common"] = common

    caps = types.ModuleType("ComfyTV.api.capabilities")
    caps.VERSION = "9.9.9"
    sys.modules["ComfyTV.api.capabilities"] = caps

    path = root / "api" / "plugin_update.py"
    spec = importlib.util.spec_from_file_location("ComfyTV.api.plugin_update", path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    sys.modules["ComfyTV.api.plugin_update"] = mod
    spec.loader.exec_module(mod)
    return mod


def release_files(version="2.0.0", **extra):
    return {
        "__init__.py": b"# plugin\n", "plugin_release.py": b"# manifest support\n",
        "api/plugin_update.py": b"# registry updater\n", "js/main.js": b"export default 1;\n",
        "pyproject.toml": f'[project]\nname = "ComfyTV"\nversion = "{version}"\ndependencies = []\n'.encode(),
        **extra,
    }


def make_package(files, version="2.0.0", manifest_changes=None):
    manifest = dict(schemaVersion=1, product="comfyui", package="comfytv", version=version,
        files={rel: {"size": len(data), "sha256": hashlib.sha256(data).hexdigest()} for rel, data in files.items()})
    if manifest_changes:
        manifest_changes(manifest)
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w", zipfile.ZIP_DEFLATED) as archive:
        for rel, data in [("comfytv-release.json", json.dumps(manifest).encode()), *files.items()]:
            entry = zipfile.ZipInfo(rel, (2026, 1, 1, 0, 0, 0))
            entry.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(entry, data)
    return stream.getvalue(), manifest


@pytest.fixture
def installation(tmp_path):
    root = tmp_path / "plugin"
    root.mkdir()
    for rel, data in release_files("1.0.0", **{"js/main.js": b"old frontend"}).items():
        path = root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    return root


@pytest.fixture
def registry(monkeypatch):
    state = {"files": release_files(), "version": "2.0.0", "checks": 0, "downloads": 0}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            url = urlsplit(self.path)
            state["published_query"] = parse_qs(url.query)
            state["published_authorization"] = self.headers.get("Authorization")
            state["published_bytes"] = self.rfile.read(int(self.headers["Content-Length"]))
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b'{"ok":true}')

        def do_GET(self):
            url = urlsplit(self.path)
            if state.get("offline"):
                self.send_error(503)
                return
            raw = state.get("raw")
            if raw is None:
                raw, _ = make_package(state["files"], state["version"], state.get("manifest_changes"))
            sha = hashlib.sha256(raw).hexdigest()
            artifact = dict(platform="any", size=len(raw), sha256=sha, fileName="comfytv.zip",
                            url=f"/api/v1/artifacts/{sha}/comfytv.zip")
            if url.path == "/api/v1/update-check":
                state["checks"] += 1
                query = {key: value[0] for key, value in parse_qs(url.query).items()}
                assert query["product"] == "comfyui" and query["package"] == "comfytv"
                current = query["currentVersion"]
                release = dict(version=state["version"], channel=query["channel"], notes="修复\n新增功能", artifact=artifact)
                payload = dict(schemaVersion=1, **query, latestVersion=state["version"],
                    updateAvailable=current != state["version"], release=release,
                    changelog={"total": 2, "releases": [dict(version=state["version"], notes="修复\n新增功能"), dict(version="1.5.0", notes="上一版本")]})
                payload.update(state.get("response_changes", {}))
                body = json.dumps(payload).encode()
            elif url.path.startswith("/api/v1/artifacts/"):
                state["downloads"] += 1
                body = raw + b"corrupt" if state.get("corrupt_download") else raw
            else:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    worker = threading.Thread(target=server.serve_forever, daemon=True)
    worker.start()
    monkeypatch.setenv("COMFYTV_UPDATE_SERVER", f"http://127.0.0.1:{server.server_port}")
    monkeypatch.delenv("COMFYTV_UPDATE_CHANNEL", raising=False)
    try:
        yield state
    finally:
        server.shutdown()
        server.server_close()
        worker.join()


@pytest.fixture
def mod(monkeypatch):
    module = _load_mod()
    monkeypatch.setattr(module, "_rescan_workflows_after_update", lambda: {"ok": True})
    return module


def test_check_without_git_and_cache_is_local(mod, installation, registry, monkeypatch):
    monkeypatch.setattr(subprocess, "run", lambda *a, **k: pytest.fail("Updater must not invoke Git"))
    status = mod.check_plugin_update(root=installation)
    assert status["ok"] and status["source"] == "registry"
    assert not status["has_git"] and not status["is_repo"]
    assert status["update_available"] and status["remote_version"] == "2.0.0"
    assert status["behind"] == 2
    assert status["update_log"][0] == {"sha": "2.0.0", "subject": "修复\n新增功能"}
    registry["offline"] = True
    assert mod.check_plugin_update(fetch=False, root=installation)["update_available"]
    assert registry["checks"] == 1
    failed = mod.check_plugin_update(root=installation)
    assert not failed["ok"] and not failed["update_available"]


def test_apply_and_offline_rollback_preserve_exact_files(mod, installation, registry):
    local = installation / "comfytv.properties"
    local.write_text("local=yes\n")
    user = installation / "workflows/user.json"
    user.parent.mkdir()
    user.write_text('{"mine": true}')
    old_python = installation / "api/plugin_update.py"
    old_python.write_bytes(b"# locally modified updater")
    old_mtime = (installation / "__init__.py").stat().st_mtime_ns
    registry["files"]["api/new.py"] = b"new module"
    result = mod.apply_plugin_update(root=installation)
    assert result["ok"] and result["rollback_available"] and result["restart_required"]
    assert result["local_version"] == "2.0.0"
    assert result["dependency_files_changed"] == []
    assert (installation / "__init__.py").stat().st_mtime_ns == old_mtime
    assert local.read_text() == "local=yes\n" and user.read_text() == '{"mine": true}'
    assert mod.apply_plugin_update(root=installation)["error_code"] == "restart_required"
    registry["offline"] = True
    restored = mod.rollback_plugin_update(root=installation)
    assert restored["ok"] and restored["rolled_back"] and not restored["rollback_available"]
    assert restored["local_version"] == "1.0.0"
    assert old_python.read_bytes() == b"# locally modified updater"
    assert not (installation / "api/new.py").exists()
    assert user.is_file() and local.is_file()


def test_deletes_only_previously_managed_files_and_restores_them(mod, installation, registry):
    old = release_files("1.0.0", **{"api/obsolete.py": b"old module", "js/main.js": b"old frontend"})
    (installation / "api/obsolete.py").write_bytes(b"old module")
    _, manifest = make_package(old, "1.0.0")
    (installation / "comfytv-release.json").write_text(json.dumps(manifest))
    (installation / "api/local-only.py").write_bytes(b"mine")
    updated = mod.apply_plugin_update(root=installation)
    assert updated["ok"] and updated["files_removed"] == 1
    assert not (installation / "api/obsolete.py").exists()
    assert (installation / "api/local-only.py").is_file()
    assert mod.rollback_plugin_update(root=installation)["ok"]
    assert (installation / "api/obsolete.py").read_bytes() == b"old module"


def test_unknown_workflow_collision_is_saved(mod, installation, registry):
    path = installation / "workflows/model/builtin.json"
    path.parent.mkdir(parents=True)
    path.write_bytes(b"user version")
    registry["files"]["workflows/model/builtin.json"] = b"shipped version"
    result = mod.apply_plugin_update(root=installation)
    assert result["ok"]
    assert result["local_backups"] == ["workflows/model/builtin.json.local-backup"]
    assert Path(str(path) + ".local-backup").read_bytes() == b"user version"
    assert path.read_bytes() == b"shipped version"


def test_corrupt_download_never_changes_installation(mod, installation, registry):
    registry["corrupt_download"] = True
    result = mod.apply_plugin_update(root=installation)
    assert not result["ok"] and not result["rolled_back"]
    assert (installation / "js/main.js").read_bytes() == b"old frontend"
    assert not (installation / ".comfytv-update/state.json").exists()


@pytest.mark.parametrize("bad_path", ["../outside.py", "api/../../outside.py", "api\\bad.py", "api/C:bad.py", "api/NUL.py", "/absolute.py", "comfytv.properties", "secrets/ignis-token", "photoshop/data/cache", "runners/config.json", "api/test.py.local-backup"])
def test_rejects_unsafe_zip_paths(mod, installation, registry, bad_path):
    registry["files"][bad_path] = b"bad"
    result = mod.apply_plugin_update(root=installation)
    assert not result["ok"]
    assert (installation / "js/main.js").read_bytes() == b"old frontend"


@pytest.mark.parametrize("change", [
    lambda m: m.update(package="different-plugin"),
    lambda m: m.update(version="8.0.0"),
    lambda m: m["files"]["js/main.js"].update(sha256="0" * 64),
    lambda m: m["files"].pop("plugin_release.py"),
    lambda m: m["files"].update({"js/MAIN.js": m["files"]["js/main.js"]}),
])
def test_rejects_invalid_manifest_before_install(mod, installation, registry, change):
    registry["manifest_changes"] = change
    result = mod.apply_plugin_update(root=installation)
    assert not result["ok"]
    assert (installation / "js/main.js").read_bytes() == b"old frontend"


def test_failed_copy_automatically_restores_and_can_retry(mod, installation, registry, monkeypatch):
    original = mod._replace
    failed = False

    def replace(source, target):
        nonlocal failed
        if target.name == "main.js" and not failed:
            failed = True
            raise PermissionError("file is occupied")
        original(source, target)

    monkeypatch.setattr(mod, "_replace", replace)
    result = mod.apply_plugin_update(root=installation)
    assert not result["ok"] and result["rolled_back"]
    assert mod._local_version(installation) == "1.0.0"
    assert (installation / "js/main.js").read_bytes() == b"old frontend"
    monkeypatch.setattr(mod, "_PROCESS", "restarted")
    assert mod.apply_plugin_update(root=installation)["ok"]


def test_interrupted_update_requires_offline_recovery(mod, installation, registry, monkeypatch):
    original = mod._replace

    def interrupt(source, target):
        if target.name == "main.js":
            raise KeyboardInterrupt()
        original(source, target)

    monkeypatch.setattr(mod, "_replace", interrupt)
    with pytest.raises(KeyboardInterrupt):
        mod.apply_plugin_update(root=installation)
    status = mod.check_plugin_update(root=installation)
    assert status["error_code"] == "recovery_required" and status["rollback_available"]
    registry["offline"] = True
    monkeypatch.setattr(mod, "_replace", original)
    assert mod.rollback_plugin_update(root=installation)["ok"]
    assert mod._local_version(installation) == "1.0.0"


def test_updater_rejects_concurrent_mutations(mod, installation):
    mod._UPDATE_LOCK.acquire()
    try:
        assert mod.apply_plugin_update(root=installation)["error_code"] == "update_in_progress"
        assert mod.rollback_plugin_update(root=installation)["error_code"] == "update_in_progress"
    finally:
        mod._UPDATE_LOCK.release()


def test_registry_cannot_redirect_download_or_downgrade(mod, installation, registry):
    registry["version"] = "0.9.0"
    assert not mod.check_plugin_update(root=installation)["ok"]
    registry["version"] = "2.0.0"
    registry["response_changes"] = {"package": "another-package"}
    assert not mod.check_plugin_update(root=installation)["ok"]
    artifact = dict(size=4, sha256="0" * 64, platform="any", fileName="test.zip", url="http://elsewhere/test.zip")
    with pytest.raises(ValueError):
        mod._artifact({"artifact": artifact})


def test_missing_compatible_release_is_not_reported_as_current(mod, installation, registry):
    registry["response_changes"] = {"release": None, "latestVersion": None, "updateAvailable": False, "reason": "no-compatible-release"}
    status = mod.check_plugin_update(root=installation)
    assert not status["ok"] and status["error_code"] == "no_compatible_release"


def test_dependency_change_and_same_version_repair(mod, installation, registry, monkeypatch):
    registry["files"]["pyproject.toml"] = registry["files"]["pyproject.toml"].replace(b"dependencies = []", b'dependencies = ["scipy"]')
    assert mod.apply_plugin_update(root=installation)["dependency_files_changed"] == ["pyproject.toml"]
    monkeypatch.setattr(mod, "_PROCESS", "restarted")
    (installation / "js/main.js").write_bytes(b"broken")
    status = mod.check_plugin_update(root=installation)
    assert status["ok"] and not status["update_available"] and status["repair_available"]
    assert mod.apply_plugin_update(root=installation)["ok"]
    assert (installation / "js/main.js").read_bytes() == registry["files"]["js/main.js"]


def test_backup_pruning_keeps_three(mod, installation, registry, monkeypatch):
    for index in range(4):
        version = f"2.0.{index}"
        registry.update(version=version, files=release_files(version))
        monkeypatch.setattr(mod, "_PROCESS", f"process-{index}")
        assert mod.apply_plugin_update(root=installation)["ok"]
    assert len(list((installation / ".comfytv-update/backups").iterdir())) == 3


def test_corrupt_recovery_backup_does_not_overwrite_installation(mod, installation, registry):
    result = mod.apply_plugin_update(root=installation)
    assert result["ok"]
    (Path(result["backup_path"]) / "files/js/main.js").write_bytes(b"damaged backup")
    assert not mod.rollback_plugin_update(root=installation)["ok"]
    assert (installation / "js/main.js").read_bytes() == registry["files"]["js/main.js"]


def test_semver_numeric_order(mod):
    assert mod.version_key("1.10.0") > mod.version_key("1.9.0")
    assert mod.version_key("2.0.0") > mod.version_key("2.0.0-rc.1")
    assert mod.version_key("2.0.0-beta.10") > mod.version_key("2.0.0-beta.2")


def test_builder_emits_reproducible_runtime_only_zip(mod, installation):
    root = Path(__file__).resolve().parents[1]
    spec = importlib.util.spec_from_file_location("registry_builder", root / "scripts/build-registry-release.py")
    builder = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(builder)
    (installation / "package.json").write_text('{"version":"1.0.0"}')
    (installation / "comfytv.properties").write_text("local=secret")
    (installation / "secrets").mkdir()
    (installation / "secrets/ignis-token").write_text("private")
    (installation / "src").mkdir()
    (installation / "src/test.ts").write_text("development source")
    _git(installation, "init")
    _git(installation, "add", ".")
    (installation / "workflows").mkdir()
    (installation / "workflows/user.json").write_text("untracked user workflow")
    (installation / "js/main.js.map").write_text("debug source")
    result = builder.build_release(installation, installation / "js", installation / "dist/first.zip")
    second = builder.build_release(installation, installation / "js", installation / "dist/second.zip")
    assert result["sha256"] == second["sha256"]
    with zipfile.ZipFile(result["file"]) as archive:
        assert set(archive.namelist()) == {*release_files("1.0.0"), "package.json", "comfytv-release.json"}
    stage = installation / "verify"
    stage.mkdir()
    manifest = mod._extract(Path(result["file"]), stage, "1.0.0")
    assert manifest["version"] == "1.0.0"


@pytest.mark.parametrize("kind", ["symlink", "duplicate", "extra"])
def test_zip_rejects_links_duplicate_and_unlisted_entries(mod, installation, registry, kind):
    raw, _ = make_package(release_files())
    if kind == "symlink":
        stream = io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(raw)) as original, zipfile.ZipFile(stream, "w") as archive:
            for info in original.infolist():
                data = original.read(info)
                if info.filename == "js/main.js":
                    info.external_attr = 0o120777 << 16
                archive.writestr(info, data)
        registry["raw"] = stream.getvalue()
        assert not mod.apply_plugin_update(root=installation)["ok"]
        return
    stream = io.BytesIO(raw)
    with zipfile.ZipFile(stream, "a") as archive:
        if kind == "duplicate":
            with pytest.warns(UserWarning):
                archive.writestr("js/main.js", b"duplicate")
        else:
            archive.writestr("api/unlisted.py", b"unlisted")
    registry["raw"] = stream.getvalue()
    assert not mod.apply_plugin_update(root=installation)["ok"]
    assert (installation / "js/main.js").read_bytes() == b"old frontend"


def test_publisher_uses_existing_api_and_environment_token(installation, registry):
    root = Path(__file__).resolve().parents[1]
    raw, _ = make_package(release_files())
    package = installation / "publish.zip"
    package.write_bytes(raw)
    notes = installation / "notes.txt"
    notes.write_text("修复\n新增功能", encoding="utf-8")
    env = {**os.environ, "TEAM_REGISTRY_ADMIN_TOKEN": "test-publishing-token"}
    completed = subprocess.run([sys.executable, str(root / "scripts/publish-registry-release.py"),
        "--file", str(package), "--server", env["COMFYTV_UPDATE_SERVER"], "--notes-file", str(notes)],
        cwd=root, env=env, capture_output=True, text=True)
    assert completed.returncode == 0, completed.stderr
    assert registry["published_bytes"] == raw
    assert registry["published_query"]["product"] == ["comfyui"]
    assert registry["published_query"]["package"] == ["comfytv"]
    assert registry["published_query"]["notes"] == ["修复\n新增功能"]
    assert registry["published_authorization"] == "Bearer test-publishing-token"
    assert "test-publishing-token" not in completed.stdout + completed.stderr
