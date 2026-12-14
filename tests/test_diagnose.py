from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from threading import Thread

import pytest

from ComfyTV.scripts import diagnose


@contextmanager
def live_server(routes):
    requests = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            requests.append(self.path)
            response = routes.get(self.path, (404, {}, b""))
            status, headers, body = response() if callable(response) else response
            self.send_response(status)
            for key, value in headers.items():
                self.send_header(key, value)
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_args):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            yield diagnose.LiveInstance(f"http://127.0.0.1:{server.server_port}", 2), requests
        finally:
            server.shutdown()
            worker.join()


def json_response(payload):
    return 200, {"Content-Type": "application/json"}, json.dumps(payload).encode()


def test_repeated_samples_keep_failures_and_skip_response_contents(tmp_path, monkeypatch):
    monkeypatch.setattr(diagnose, "ROOT", tmp_path)
    history = iter([
        json_response({"task-id": {
            "status": {"status_str": "error", "messages": [["execution_error", {
                "node_type": "ComfyTV.TextStage", "exception_message": "private-prompt-value",
            }]]},
        }}),
        json_response({"task-id": {"status": {"status_str": "success", "completed": True}, "outputs": {}}}),
    ])
    routes = {
        "/prompt": json_response({"exec_info": {"queue_remaining": 2}}),
        "/history/task-id": lambda: next(history),
    }
    with live_server(routes) as (instance, requests):
        report = diagnose.Report()
        diagnose.run_live(report, instance, {"execution"}, "task-id", 2, 0)
        assert requests == ["/prompt", "/history/task-id"] * 2
    assert report.finish() == 1
    raw = (report.directory / "report.json").read_text(encoding="utf-8")
    assert "private-prompt-value" not in raw
    assert "task-id" not in raw
    checks = json.loads(raw)["checks"]
    assert [(entry["sample"], entry["status"]) for entry in checks] == [
        (1, "PASS"), (1, "FAIL"), (2, "PASS"), (2, "PASS"),
    ]
    assert "ComfyTV.TextStage" in checks[1]["detail"]


def test_extension_asset_failure_and_redirect_are_visible():
    prefix = "/extensions/ComfyTV/"
    headers = {"Content-Type": "text/javascript"}
    routes = {prefix + name: (200, headers, b"export {}") for name in diagnose.EXTENSIONS}
    routes["/extensions"] = json_response([prefix + name for name in diagnose.EXTENSIONS])
    routes[prefix + "main.js"] = (200, headers, b'import "./photoshop-runtime-bridge.js";\nimport "./assets/main-123.mjs";')
    chunk = prefix + "assets/main-123.mjs"
    with live_server(routes) as (instance, requests):
        with pytest.raises(diagnose.CheckFailed, match="HTTP 404"):
            diagnose.live_frontend(instance)
        routes[chunk] = (302, {"Location": "/fallback"}, b"")
        with pytest.raises(diagnose.CheckFailed, match="HTTP 302"):
            diagnose.live_frontend(instance)
        assert "/fallback" not in requests
        routes[chunk] = (200, {"Content-Type": "text/html"}, b"<html>Not an extension</html>")
        with pytest.raises(diagnose.CheckFailed, match="JavaScript"):
            diagnose.live_frontend(instance)
        routes[chunk] = (200, headers, b"export {}")
        assert "入口分块" in diagnose.live_frontend(instance)
        preview = prefix + "fast_black_preview.js"
        routes[preview] = (200, headers, b'import { createRenderer } from "./comfytv/fast_black_matte.js";')
        with pytest.raises(diagnose.CheckFailed, match="comfytv/fast_black_matte.js.*404"):
            diagnose.live_frontend(instance)
        routes[preview] = (200, headers, b'import { createRenderer } from "./fast_black_matte.js";')
        assert "本地依赖" in diagnose.live_frontend(instance)


def test_local_package_missing_entry_chunk(tmp_path):
    for name in diagnose.EXTENSIONS:
        (tmp_path / name).write_text("export {}", encoding="utf-8")
    (tmp_path / "main.js").write_text(
        'import "./photoshop-runtime-bridge.js";\nimport "./assets/main-123.mjs";', encoding="utf-8",
    )
    with pytest.raises(diagnose.CheckFailed, match="assets/main-123.mjs"):
        diagnose.check_bundle(tmp_path)
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets/main-123.mjs").write_text("export {}", encoding="utf-8")
    preview = tmp_path / "fast_black_preview.js"
    preview.write_text('import { createRenderer } from "./comfytv/fast_black_matte.js";', encoding="utf-8")
    with pytest.raises(diagnose.CheckFailed, match="comfytv/fast_black_matte.js"):
        diagnose.check_bundle(tmp_path)
    preview.write_text('import { createRenderer } from "./fast_black_matte.js";', encoding="utf-8")
    assert "本地依赖" in diagnose.check_bundle(tmp_path)


def test_live_checks_continue_after_version_mismatch(tmp_path, monkeypatch):
    monkeypatch.setattr(diagnose, "ROOT", tmp_path)
    monkeypatch.setattr(diagnose, "repository_version", lambda: "9.0.0")
    node = "ComfyTV.TextLoaderStage"
    routes = {
        "/system_stats": json_response({"system": {}, "devices": []}),
        "/comfytv/stages": json_response({"stages": [{"node_id": node}]}),
        f"/object_info/{node}": json_response({node: {"name": node}}),
        "/comfytv/capabilities": json_response({"version": "8.0.0"}),
        "/comfytv/workflows": json_response({"workflows": []}),
        "/prompt": json_response({"exec_info": {"queue_remaining": 0}}),
        "/comfytv/projects/default/outputs?limit=1": json_response({"outputs": []}),
    }
    with live_server(routes) as (instance, _):
        report = diagnose.Report()
        diagnose.run_live(report, instance, {"startup", "workflow", "execution", "output"}, None, 1, 0)
    assert report.finish() == 0
    assert [(entry["check"], entry["status"]) for entry in report.results] == [
        ("live-host", "PASS"), ("live-nodes", "PASS"), ("live-version", "WARN"),
        ("live-catalog", "PASS"), ("live-queue", "PASS"), ("live-output-index", "PASS"),
    ]
