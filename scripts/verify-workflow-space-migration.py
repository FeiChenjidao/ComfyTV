"""Download migrated templates and verify every original asset inside this repo."""
from __future__ import annotations

import argparse
import copy
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from runtime.workflow_space import ASSET_METADATA, WorkflowSpaceClient, digest, read_json, resolve_external_assets, safe_path, unpack_bundle, write_json


def verify(source: Path, output: Path, server: str) -> dict:
    state = read_json(output / "migration-state.json")
    if state["server"] != server:
        raise ValueError("Migration state belongs to another server")
    client = WorkflowSpaceClient(server, timeout=180)
    catalog = {item["id"]: item for item in client.catalog()["workflows"]}
    verified = []
    destination = output / "verified-downloads"
    destination.mkdir(exist_ok=True)
    for relative, record in state["workflows"].items():
        original = safe_path(source, relative)
        if digest(original) != record["source_sha256"]:
            raise ValueError(f"Original workflow changed: {relative}")
        item = catalog[record["id"]]
        release = next(row for row in item["releases"] if row["version"] == record["version"])
        stage = safe_path(destination, item["id"])
        stage.mkdir(exist_ok=True)
        client.download(release["artifact"], stage / "package.zip")
        document, assets = unpack_bundle(stage / "package.zip", stage / "files", item["id"], release["version"])
        assets = sorted(set(assets) | set(resolve_external_assets(client, document, stage / "files")))
        expected = {path.relative_to(source).as_posix(): path for path in (source / "_assets" / original.stem).rglob("*") if path.is_file()}
        if set(expected) != set(assets):
            raise ValueError(f"Asset file list differs: {relative}")
        for name, path in expected.items():
            if digest(path) != digest(safe_path(stage / "files", name)):
                raise ValueError(f"Restored asset checksum differs: {name}")
        original_document = read_json(original)
        comparable = copy.deepcopy(document)
        if ASSET_METADATA in comparable.get("extra", {}):
            comparable["extra"].pop(ASSET_METADATA)
            if "extra" not in original_document and not comparable["extra"]:
                comparable.pop("extra")
        if comparable != original_document:
            raise ValueError(f"Workflow graph differs: {relative}")
        verified.append({"path": relative, "id": item["id"], "version": release["version"], "asset_files": len(assets),
            "asset_bytes": sum(path.stat().st_size for path in expected.values())})
        print(json.dumps({"verified": relative, "asset_files": len(assets)}, ensure_ascii=True), flush=True)
    result = {"ok": True, "server": server, "workflows": len(verified), "catalog_workflows": len(catalog),
        "asset_files": sum(row["asset_files"] for row in verified), "asset_bytes": sum(row["asset_bytes"] for row in verified), "items": verified}
    write_json(output / "verification.json", result)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--server", default="http://10.9.55.167:8787")
    parser.add_argument("--source", type=Path, default=ROOT / "example_workflows")
    parser.add_argument("--output", type=Path, default=ROOT / ".tmp_registry_workflow_migration")
    args = parser.parse_args()
    source, output = args.source.resolve(), args.output.resolve()
    if not source.is_relative_to(ROOT) or not output.is_relative_to(ROOT):
        parser.error("Source and verification output must stay inside the ComfyTV repository")
    result = verify(source, output, args.server.rstrip("/"))
    print(json.dumps({key: value for key, value in result.items() if key != "items"}))


if __name__ == "__main__":
    main()
