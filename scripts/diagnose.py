"""Run staged ComfyTV regression checks and inspect a running instance."""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
from functools import partial
from http.client import HTTPException
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from tempfile import mkdtemp
from threading import Thread
import time
import tomllib
from urllib.error import HTTPError, URLError
from urllib.parse import quote, unquote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


ROOT = Path(__file__).resolve().parents[1]
STAGES = ("package", "startup", "frontend", "workflow", "execution", "output", "build", "browser")
EXTENSIONS = {"main.js", "photoshop-runtime-bridge.js", "fast_black_matte.js", "fast_black_preview.js", "transparent_layers.js"}
# The extension entries import local JS files and Vite's hashed entry chunk.
EXTENSION_IMPORT = re.compile(
    rb'''^import(?:[ \t]+[^\r\n]+?[ \t]+from)?[ \t]*['"]\./((?:[\w-][\w.-]*/)*[\w.-]+\.m?js)['"]''',
    re.M,
)
MAX_RESPONSE_BYTES = 32 * 1024 * 1024
JS_TYPES = {"application/javascript", "text/javascript", "application/ecmascript", "text/ecmascript"}


class CheckFailed(Exception):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class HarnessHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


class LiveInstance:
    def __init__(self, url, timeout):
        self.url = url
        self.timeout = timeout
        self.opener = build_opener(NoRedirect())

    def get(self, route, *, script=False):
        request = Request(self.url + route, headers={"Cache-Control": "no-cache"})
        label = "/history/{prompt_id}" if route.startswith("/history/") else route.split("?")[0]
        try:
            with self.opener.open(request, timeout=self.timeout) as response:
                if response.status != 200:
                    raise CheckFailed(f"{label} 返回 HTTP {response.status}")
                content_type = response.headers.get_content_type()
                body = response.read(MAX_RESPONSE_BYTES + 1)
        except HTTPError as error:
            error.close()
            raise CheckFailed(f"{label} 返回 HTTP {error.code}") from None
        except (URLError, OSError, HTTPException):
            raise CheckFailed(f"{label} 连接、超时或读取失败") from None
        if len(body) > MAX_RESPONSE_BYTES:
            raise CheckFailed(f"{label} 响应超过 32 MiB")
        if script:
            if not body.strip() or content_type not in JS_TYPES:
                raise CheckFailed(f"{route} 未返回可加载的 JavaScript")
            return body
        try:
            return json.loads(body)
        except ValueError:
            raise CheckFailed(f"{label} 未返回有效 JSON") from None


def extension_imports(scripts):
    by_script = {
        name: {match.decode("ascii") for match in EXTENSION_IMPORT.findall(source)}
        for name, source in scripts.items()
    }
    main = by_script["main.js"]
    if "photoshop-runtime-bridge.js" not in main or not any(name.endswith(".mjs") for name in main):
        raise CheckFailed("main.js 缺少运行时桥接或入口分块引用")
    return set().union(*by_script.values()) - scripts.keys()


def check_bundle(directory):
    files = {path.relative_to(directory).as_posix() for path in directory.rglob("*.js") if path.is_file()}
    if files != EXTENSIONS:
        difference = ", ".join(sorted(files ^ EXTENSIONS))
        raise CheckFailed(f"ComfyUI 自动加载的 .js 文件清单不匹配（{difference}）")
    scripts = {name: (directory / name).read_bytes() for name in files}
    if empty := sorted(name for name, source in scripts.items() if not source.strip()):
        raise CheckFailed(f"前端文件为空（{', '.join(empty)}）")
    for relative in sorted(extension_imports(scripts)):
        path = directory / relative
        if not path.is_file() or not path.stat().st_size:
            raise CheckFailed(f"前端文件缺失或为空（{relative}）")
    return f"{len(files)} 个扩展脚本及其入口分块和本地依赖齐全"


def repository_version():
    version = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))["project"]["version"]
    frontend = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    if version != frontend:
        raise CheckFailed(f"版本不一致（Python {version}，前端 {frontend}）")
    return version


def live_frontend(instance):
    payload = instance.get("/extensions")
    if not isinstance(payload, list):
        raise CheckFailed("扩展列表结构异常")
    directories = {}
    for entry in payload:
        if not isinstance(entry, str):
            continue
        prefix, _, name = entry.rpartition("/")
        if re.fullmatch(r"/extensions/[\w.%+-]+", prefix) and unquote(prefix.rsplit("/", 1)[1]).lower().startswith("comfytv"):
            directories.setdefault(prefix, set()).add(name)
    if len(directories) != 1:
        raise CheckFailed("扩展列表没有 ComfyTV" if not directories else "检测到多个 ComfyTV 扩展目录")
    prefix, files = next(iter(directories.items()))
    if files != EXTENSIONS:
        raise CheckFailed("运行中的 ComfyTV 扩展脚本清单不匹配")
    scripts = {name: instance.get(f"{prefix}/{name}", script=True) for name in sorted(files)}
    for name in sorted(extension_imports(scripts)):
        instance.get(f"{prefix}/{name}", script=True)
    return "ComfyUI 已公布扩展，入口脚本、入口分块和本地依赖均可获取"


def collection(instance, route, field):
    payload = instance.get(route)
    if not isinstance(payload, dict) or not isinstance(payload.get(field), list):
        raise CheckFailed(f"{route.split('?')[0]} 的 {field} 响应结构异常")
    return payload[field]


def live_nodes(instance):
    stages = collection(instance, "/comfytv/stages", "stages")
    node = "ComfyTV.TextLoaderStage"
    info = instance.get(f"/object_info/{node}")
    if not isinstance(info, dict) or not info.get(node):
        raise CheckFailed(f"ComfyUI 未注册节点 {node}")
    if not any(isinstance(stage, dict) and stage.get("node_id") == node for stage in stages):
        raise CheckFailed(f"ComfyTV 节点目录缺少 {node}")
    return f"ComfyTV 节点目录返回 {len(stages)} 项，基础节点可在宿主中发现"


def live_host(instance):
    payload = instance.get("/system_stats")
    system = payload.get("system") if isinstance(payload, dict) else None
    if not isinstance(system, dict) or not isinstance(payload.get("devices"), list):
        raise CheckFailed("ComfyUI 系统状态响应结构异常")
    return "ComfyUI 系统状态可读"


def live_version(instance):
    payload = instance.get("/comfytv/capabilities")
    version = payload.get("version") if isinstance(payload, dict) else None
    if not isinstance(version, str) or not re.fullmatch(r"[0-9][\w.+-]{0,59}", version):
        raise CheckFailed("ComfyTV capabilities 缺少有效版本")
    expected = repository_version()
    if version != expected:
        return "WARN", f"运行版本 {version}，当前仓库版本 {expected}"
    return f"运行版本 {version}"


def live_queue(instance):
    payload = instance.get("/prompt")
    info = payload.get("exec_info") if isinstance(payload, dict) else None
    remaining = info.get("queue_remaining") if isinstance(info, dict) else None
    if type(remaining) is not int or remaining < 0:
        raise CheckFailed("队列状态响应结构异常")
    return f"队列可读，剩余 {remaining} 项"


def live_history(instance, prompt_id):
    payload = instance.get(f"/history/{quote(prompt_id, safe='')}")
    if not isinstance(payload, dict):
        raise CheckFailed("任务历史响应结构异常")
    if prompt_id not in payload:
        return "WARN", "历史未找到指定任务，可能仍在排队、运行或已被清理"
    record = payload[prompt_id]
    status = record.get("status") if isinstance(record, dict) else None
    if not isinstance(status, dict):
        raise CheckFailed("指定任务缺少执行状态")
    if status.get("status_str") == "error":
        messages = status.get("messages")
        for message in messages if isinstance(messages, list) else []:
            if isinstance(message, list) and len(message) == 2 and message[0] == "execution_error" and isinstance(message[1], dict):
                node = str(message[1].get("node_type", ""))
                if re.fullmatch(r"[\w.-]{1,100}", node):
                    raise CheckFailed(f"指定任务执行失败（节点类型 {node}）")
        raise CheckFailed("指定任务执行失败")
    if status.get("status_str") != "success" or status.get("completed") is not True:
        return "WARN", "指定任务尚无成功完成记录"
    outputs = record.get("outputs")
    if not isinstance(outputs, dict):
        raise CheckFailed("指定任务缺少有效产物结构")
    return f"指定任务已完成，历史包含 {len(outputs)} 个节点的产物"


class Report:
    def __init__(self):
        directory = ROOT / "temp" / "diagnostics"
        if not directory.resolve().is_relative_to(ROOT):
            raise CheckFailed("诊断目录必须位于仓库内")
        directory.mkdir(parents=True, exist_ok=True)
        self.started = datetime.now(timezone.utc)
        self.directory = Path(mkdtemp(prefix=self.started.strftime("%Y%m%dT%H%M%SZ-"), dir=directory))
        self.results = []

    def check(self, stage, name, action, *, sample=None):
        start = time.monotonic()
        entry = {"stage": stage, "check": name, "started_at": datetime.now(timezone.utc).isoformat()}
        if sample is not None:
            entry["sample"] = sample
        try:
            result = action()
            status, detail = result if isinstance(result, tuple) else ("PASS", result)
        except (CheckFailed, OSError, ValueError, KeyError) as error:
            status, detail = "FAIL", str(error)
        entry.update(status=status, detail=detail, elapsed_ms=round((time.monotonic() - start) * 1000))
        self.results.append(entry)
        marker = f" #{sample}" if sample is not None else ""
        print(f"[{status}] {stage}/{name}{marker} ({entry['elapsed_ms']} ms) {detail}", flush=True)
        return status == "PASS"

    def command(self, stage, name, command, seconds, *, env=None):
        log = self.directory / f"{stage}-{name}.log"
        scratch = self.directory / "scratch"
        scratch.mkdir(exist_ok=True)
        child_env = {**os.environ, **(env or {}), "TMPDIR": str(scratch), "TEMP": str(scratch), "TMP": str(scratch),
                     "PYTHONIOENCODING": "utf-8"}

        def run():
            print(f"[RUN ] {stage}/{name}", flush=True)
            with log.open("wb") as output:
                try:
                    result = subprocess.run(command, cwd=ROOT, stdout=output, stderr=subprocess.STDOUT,
                                            timeout=seconds, env=child_env)
                except subprocess.TimeoutExpired:
                    raise CheckFailed(f"超过 {seconds} 秒，日志 {log.name}") from None
                except FileNotFoundError:
                    raise CheckFailed(f"找不到 {Path(command[0]).name}，请检查依赖与 PATH") from None
            if result.returncode:
                raise CheckFailed(f"退出码 {result.returncode}，日志 {log.name}")
            return f"日志 {log.name}"

        passed = self.check(stage, name, run)
        self.results[-1]["log"] = log.name
        return passed

    def finish(self):
        counts = {status: sum(entry["status"] == status for entry in self.results)
                  for status in ("PASS", "FAIL", "WARN", "SKIP")}
        path = self.directory / "report.json"
        path.write_text(json.dumps({"started_at": self.started.isoformat(), "counts": counts,
                                    "checks": self.results}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(" ".join(f"{status}={count}" for status, count in counts.items()))
        print(f"报告 {path.relative_to(ROOT)}")
        return int(counts["FAIL"] > 0)


def node_cli(package_file):
    return ["node", str(ROOT / "node_modules" / package_file)]


def browser_checks(report, channel):
    directory = report.directory / "harness"
    vite = node_cli("vite/bin/vite.js")
    built = report.command("browser", "build-harness", vite + ["build", "--configLoader", "runner",
                           "--config", "vite.harness.config.mts", "--outDir", str(directory)], 300)
    if not built:
        report.check("browser", "canvas", lambda: ("SKIP", "浏览器测试页构建失败"))
        return
    handler = partial(HarnessHandler, directory=directory)
    # Serve the isolated build on a free loopback port without using a running ComfyUI instance.
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            env = {**os.environ, "COMFYTV_DIAGNOSTIC_BROWSER_URL": f"http://127.0.0.1:{server.server_port}",
                   "COMFYTV_DIAGNOSTIC_BROWSER_CHANNEL": channel or ""}
            command = node_cli("playwright/cli.js") + ["test", "node-layout.spec.ts", "mask.spec.ts", "--workers=1", "--retries=0",
                                                       "--global-timeout=210000",
                                                       "--output", str(report.directory / "playwright")]
            report.command("browser", "canvas", command, 240, env=env)
        finally:
            server.shutdown()
            worker.join()


def run_repository(report, stages, channel, pytest_path):
    test_cli = [sys.executable, "-B", "-m", "pytest"]
    if pytest_path:
        # Portable ComfyUI's embedded Python ignores PYTHONPATH via its ._pth file.
        launcher = "import runpy, sys; sys.path.append(sys.argv.pop(1)); runpy.run_module('pytest', run_name='__main__')"
        test_cli = [sys.executable, "-B", "-c", launcher, str(pytest_path.resolve())]

    def pytest(stage, name, *files):
        sandbox = report.directory / f"pytest-{stage}-{name}"
        report.command(stage, name, test_cli + ["-q", "--tb=short", "-ra", "--basetemp",
                                     str(sandbox), *[f"tests/test_{file}.py" for file in files]], 240)

    def vitest(stage, name, *files):
        # Diagnostic runs must surface the first failure even when CI auto-retries.
        command = node_cli("vitest/vitest.mjs") + ["run", "--configLoader", "runner", "--retry=0", *files]
        report.command(stage, name, command, 180)

    if "package" in stages:
        report.check("package", "version", repository_version)
        report.check("package", "bundle", lambda: check_bundle(ROOT / "js"))
        pytest("package", "update", "plugin_update")
    if "startup" in stages:
        pytest("startup", "database", "db", "settings_backup")
        pytest("startup", "registration", "stage_registry", "capabilities_api")
    if "frontend" in stages:
        report.command("frontend", "typecheck", node_cli("vue-tsc/bin/vue-tsc.js") + ["--noEmit"], 180)
        vitest("frontend", "api-and-ui", "src/api/index.test.ts", "src/bottomBar/BottomBar.test.ts",
               "src/composables/stages/stageMeta.test.ts", "src/utils/comfyOrgAuth.test.ts")
    if "workflow" in stages:
        pytest("workflow", "conversion-and-catalog", "workflow_to_api", "workflow_db_seed",
               "native_workflow_assets", "nanobanana3_workflows", "shipped_image_workflows")
        vitest("workflow", "sync", "src/composables/stages/workflowRegistrySync.test.ts",
               "src/composables/stages/workflowLabelAliases.test.ts", "src/composables/workflowAutoSave.test.ts")
    if "execution" in stages:
        pytest("execution", "runner-and-events", "stage_runs", "stage_events", "remote_servers",
               "local_comfy_results", "nested_concurrency", "ignis_image_runner", "painter_edit")
        vitest("execution", "run-state", "src/composables/stages/externalStageRun.test.ts", "src/stores/executionStore.test.ts")
    if "output" in stages:
        pytest("output", "persistence", "output_identity", "assets_api", "view_patch")
    if "build" in stages:
        directory = report.directory / "bundle"
        vite = node_cli("vite/bin/vite.js")
        if report.command("build", "vite", vite + ["build", "--configLoader", "runner", "--outDir", str(directory)], 300):
            report.check("build", "bundle", lambda: check_bundle(directory))
        else:
            report.check("build", "bundle", lambda: ("SKIP", "构建失败"))
    if "browser" in stages:
        browser_checks(report, channel)


def run_live(report, instance, stages, prompt_id, repeat, interval):
    for sample in range(1, repeat + 1):
        def check(stage, name, action):
            report.check(stage, name, action, sample=sample)

        if "startup" in stages:
            check("startup", "live-host", lambda: live_host(instance))
            check("startup", "live-nodes", lambda: live_nodes(instance))
            check("startup", "live-version", lambda: live_version(instance))
        if "frontend" in stages:
            check("frontend", "live-assets", lambda: live_frontend(instance))
        if "workflow" in stages:
            check("workflow", "live-catalog", lambda: f"可读取 {len(collection(instance, '/comfytv/workflows', 'workflows'))} 个工作流")
        if "execution" in stages:
            check("execution", "live-queue", lambda: live_queue(instance))
            if prompt_id:
                check("execution", "live-history", lambda: live_history(instance, prompt_id))
        if "output" in stages:
            check("output", "live-output-index", lambda: f"产物索引可读，返回 {len(collection(instance, '/comfytv/projects/default/outputs?limit=1', 'outputs'))} 项（上限 1）")
        if sample != repeat:
            time.sleep(interval)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stage", choices=STAGES, action="append", help="repeat to select multiple stages")
    parser.add_argument("--deep", action="store_true", help="include isolated production build and browser tests")
    parser.add_argument("--url", help="running ComfyUI base URL, e.g. http://127.0.0.1:8188")
    parser.add_argument("--live-only", action="store_true", help="only probe the running instance, using GET")
    parser.add_argument("--repeat", type=int, default=1, help="number of live samples")
    parser.add_argument("--interval", type=int, default=5, help="seconds between live samples")
    parser.add_argument("--timeout", type=int, default=8, help="HTTP connect and read timeout in seconds")
    parser.add_argument("--prompt-id", help="look up an existing ComfyUI task in history")
    parser.add_argument("--browser-channel", choices=("msedge", "chrome"), help="use an installed browser for the harness")
    parser.add_argument("--pytest-path", type=Path, help="additional pytest dependency directory for embedded Python")
    args = parser.parse_args()
    if args.live_only and (not args.url or args.deep):
        parser.error("--live-only requires --url and cannot be paired with --deep")
    if (args.repeat != 1 or args.prompt_id) and not args.url:
        parser.error("--repeat and --prompt-id require --url")
    if args.repeat < 1 or args.interval < 0 or args.timeout < 1:
        parser.error("--repeat and --timeout must be positive, --interval must be nonnegative")
    if args.prompt_id and not re.fullmatch(r"[\w-]{1,128}", args.prompt_id):
        parser.error("--prompt-id must contain letters, numbers, dashes or underscores")
    if args.pytest_path and not args.pytest_path.is_dir():
        parser.error("--pytest-path must be a directory")
    live_stages = set(STAGES[1:6])
    stages = set(args.stage or (live_stages if args.live_only else STAGES[:6]))
    if args.live_only and (stages - live_stages):
        parser.error("live stages are startup, frontend, workflow, execution and output")
    if args.prompt_id and "execution" not in stages:
        parser.error("--prompt-id requires the execution stage")
    if args.deep:
        stages.update(STAGES[6:])
    try:
        url = urlsplit(args.url) if args.url else None
        if url and (url.scheme not in {"http", "https"} or not url.hostname or url.username is not None
                    or url.query or url.fragment or url.port == 0):
            parser.error("--url must be an http(s) base URL without credentials, query or fragment")
    except ValueError:
        parser.error("invalid --url")
    report = Report()
    print(f"诊断目录 {report.directory.relative_to(ROOT)}", flush=True)
    try:
        if url and stages & live_stages:
            run_live(report, LiveInstance(args.url.rstrip("/"), args.timeout), stages, args.prompt_id, args.repeat, args.interval)
        elif stages & live_stages:
            report.check("live", "instance", lambda: ("SKIP", "提供 --url 可检查运行中的实例"))
        if not args.live_only:
            run_repository(report, stages, args.browser_channel, args.pytest_path)
    except KeyboardInterrupt:
        report.check("diagnostic", "interrupted", lambda: ("WARN", "用户中断，保留已完成的检查"))
        report.finish()
        return 130
    return report.finish()


if __name__ == "__main__":
    raise SystemExit(main())
