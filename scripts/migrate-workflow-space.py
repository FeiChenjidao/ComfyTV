"""Audit or migrate the legacy team template library, preserving all bundled media."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import secrets
import shutil
import sys
import zipfile
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from runtime.workflow_space import WorkflowSpaceClient, MEDIA, RESOURCE_TYPES, ASSET_METADATA, create_bundle, digest, read_json, safe_path, write_json


def plan(source):
    rows = []
    for workflow in sorted(source.glob("*.json")):
        document = read_json(workflow)
        if not isinstance(document.get("nodes"), list):
            raise ValueError(f"Not a GUI workflow: {workflow.name}")
        # Never migrate credentials, repository metadata, scripts or arbitrary local files.
        raw = workflow.read_text(encoding="utf-8-sig")
        import re
        if re.search(r"(?:github_pat_[A-Za-z0-9_]{20,}|ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{30,})", raw):
            raise ValueError(f"Potential credential found in {workflow.name}; migration stopped")
        folder = source / "_assets" / workflow.stem
        assets = {}
        for path in sorted(folder.rglob("*")):
            if not path.is_file():
                continue
            relative = path.relative_to(source).as_posix()
            safe_path(source, relative)
            if path.suffix.lower() not in RESOURCE_TYPES:
                raise ValueError(f"Unsupported bundled file: {relative}")
            assets[relative] = path
        rows.append({"source": workflow, "document": document, "assets": assets, "bytes": sum(path.stat().st_size for path in assets.values()), "sha256": digest(workflow)})
    return rows


def zip_files(output, files):
    records = [{"path": relative, "size": source.stat().st_size, "sha256": digest(source)} for relative, source in sorted(files.items())]
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        for relative, source in sorted(files.items()):
            entry = zipfile.ZipInfo(relative, (2026, 1, 1, 0, 0, 0)); entry.compress_type = zipfile.ZIP_DEFLATED
            with source.open("rb") as stream, archive.open(entry, "w") as destination:
                shutil.copyfileobj(stream, destination)
        entry = zipfile.ZipInfo("assets-manifest.json", (2026, 1, 1, 0, 0, 0)); entry.compress_type = zipfile.ZIP_DEFLATED
        archive.writestr(entry, json.dumps({"schemaVersion": 1, "files": records}, ensure_ascii=False))
    return records


def publish_resource(client, token, workflow_name, number, files, output):
    name_hash = hashlib.sha256(workflow_name.encode()).hexdigest()[:20]
    package_id = f"assets-{name_hash}-{number:02d}"
    archive = output / f"{package_id}-1.0.0-any.zip"
    records = zip_files(archive, files)
    query = urlencode(dict(product="comfytv-workflow-assets", package=package_id, version="1.0.0", channel="stable", platform="any", kind="asset", filename=archive.name,
        name=f"工作流素材：{workflow_name} · 分卷 {number}", notes="历史模板迁移的不可变素材分卷，由 ComfyTV 自动下载和校验；不是独立工作流。"))
    with archive.open("rb") as stream:
        request = Request(client.server + "/api/v1/publish?" + query, data=stream, method="POST", headers={"Authorization": "Bearer " + token,
            "Content-Type": "application/zip", "Content-Length": str(archive.stat().st_size)})
        with client.opener.open(request, timeout=180) as response:
            published = json.loads(response.read(65536))
    sha = digest(archive)
    if published.get("sha256") != sha or published.get("size") != archive.stat().st_size:
        raise ValueError("Published resource checksum does not match")
    artifact = dict(platform="any", fileName=archive.name, size=archive.stat().st_size, sha256=sha, url=f"/api/v1/artifacts/{sha}/{archive.name}")
    return artifact, [{**record, "artifact": sha} for record in records]


def migrate(client, admin_token, rows, output):
    state_path = output / "migration-state.json"
    state = read_json(state_path, {"server": client.server, "workflows": {}})
    if state["server"] != client.server:
        raise ValueError("Migration state belongs to another server")
    catalog = client.catalog()["workflows"]
    reports = []
    for row in rows:
        workflow, assets = row["source"], row["assets"]
        previous = state["workflows"].get(workflow.name)
        if previous:
            remote = next((item for item in catalog if item["id"] == previous["id"]), None)
            if remote and remote["releases"][0]["version"] == previous["version"] and previous["source_sha256"] == row["sha256"]:
                reports.append(previous); continue
            raise ValueError(f"Previously migrated workflow changed: {workflow.name}")
        if any(item["name"].casefold() == workflow.stem.casefold() for item in catalog):
            raise ValueError(f"Unclaimed workflow name already exists: {workflow.stem}")
        document = row["document"]
        resource_artifacts, resource_files = [], []
        external = row["bytes"] > 96 * 1024 * 1024 or any(path.suffix.lower() not in MEDIA for path in assets.values())
        if external:
            if not admin_token:
                raise ValueError("Large-media migration requires a one-time administrator publishing credential")
            chunks, chunk, used = [], {}, 0
            for relative, path in assets.items():
                size = path.stat().st_size
                if size > 96 * 1024 * 1024:
                    raise ValueError(f"Individual migration resource exceeds 96 MB: {relative}")
                if chunk and used + size > 96 * 1024 * 1024:
                    chunks.append(chunk); chunk, used = {}, 0
                chunk[relative] = path; used += size
            if chunk: chunks.append(chunk)
            for number, files in enumerate(chunks, 1):
                artifact, records = publish_resource(client, admin_token, workflow.stem, number, files, output)
                resource_artifacts.append(artifact); resource_files.extend(records)
            document = json.loads(json.dumps(document))
            document.setdefault("extra", {})[ASSET_METADATA] = {"schemaVersion": 1, "artifacts": resource_artifacts, "files": resource_files}
        bundle = output / (hashlib.sha256(workflow.name.encode()).hexdigest()[:20] + ".zip")
        create_bundle(document, {} if external else assets, bundle)
        if digest(workflow) != row["sha256"]:
            raise ValueError("Workflow changed during migration; source was not overwritten")
        result = client.publish(bundle, workflow.stem, f"从原团队模板库迁移。保留 {len(assets)} 个素材文件。" + (f"大素材使用 {len(resource_artifacts)} 个不可变资源分卷，ComfyTV 自动下载。" if external else ""))
        report = dict(path=workflow.name, id=result["id"], version=result["version"], source_sha256=row["sha256"], asset_files=len(assets), asset_bytes=row["bytes"], resource_parts=len(resource_artifacts))
        state["workflows"][workflow.name] = report
        write_json(state_path, state)
        reports.append(report)
        print(json.dumps({"published": workflow.name, "version": result["version"], "asset_files": len(assets), "resource_parts": len(resource_artifacts)}, ensure_ascii=True), flush=True)
    return reports


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--server", default="http://10.9.55.167:8787")
    parser.add_argument("--source", type=Path, default=ROOT / "example_workflows")
    parser.add_argument("--output", type=Path, default=ROOT / ".tmp_registry_workflow_migration")
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    source, output = args.source.resolve(), args.output.resolve()
    if not source.is_relative_to(ROOT) or not output.is_relative_to(ROOT):
        parser.error("Source and output must stay inside the ComfyTV repository")
    output.mkdir(parents=True, exist_ok=True)
    rows = plan(source)
    report = {"workflows": len(rows), "asset_files": sum(len(row["assets"]) for row in rows), "asset_bytes": sum(row["bytes"] for row in rows)}
    write_json(output / "inventory.json", {**report, "items": [{"path": row["source"].name, "assets": len(row["assets"]), "bytes": row["bytes"], "external_resources": row["bytes"] > 96 * 1024 * 1024 or any(path.suffix.lower() not in MEDIA for path in row["assets"].values())} for row in rows]})
    if not args.apply:
        print(json.dumps(report)); return
    admin_token = os.environ.get("TEAM_REGISTRY_ADMIN_TOKEN", "")
    if not admin_token:
        parser.error("One-time migration requires TEAM_REGISTRY_ADMIN_TOKEN; it is never saved or sent to ComfyTV clients")
    client = WorkflowSpaceClient(args.server, timeout=180)
    username = "migration-" + secrets.token_hex(6)
    client.login(username, secrets.token_urlsafe(32), register=True, display_name="历史团队模板迁移")
    try:
        reports = migrate(client, admin_token, rows, output)
        report.update(published=len(reports), publisher=username, resource_parts=sum(row["resource_parts"] for row in reports))
        write_json(output / "result.json", report)
        print(json.dumps(report, ensure_ascii=False), flush=True)
    finally:
        # Retain attribution while disabling the one-time account and all its sessions.
        request = Request(client.server + "/api/v1/workflow-space/admin/users/" + username, data=b'{"disabled":true}', method="PATCH",
            headers={"Authorization": "Bearer " + admin_token, "X-Workflow-Space": "1", "Content-Type": "application/json"})
        with client.opener.open(request, timeout=30) as response:
            if response.status != 200: raise ValueError("Could not disable the migration account")


if __name__ == "__main__":
    main()
