"""Build a runtime-only ZIP for the existing Team Package Registry."""
from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
import sys
import tomllib
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from plugin_release import MANIFEST, PACKAGE, PRODUCT, ROOT_FILES, destination, digest_file, is_link, release_path, validate_manifest


def build_release(root: Path, frontend: Path, output: Path) -> dict:
    root, frontend, output = root.resolve(), frontend.resolve(), output.resolve()
    if not frontend.is_relative_to(root) or not output.is_relative_to(root):
        raise ValueError("Frontend and output must be inside the ComfyTV repository")
    version = tomllib.loads((root / "pyproject.toml").read_text(encoding="utf-8"))["project"]["version"]
    if json.loads((root / "package.json").read_text(encoding="utf-8"))["version"] != version:
        raise ValueError("Python and frontend versions must match")
    tracked = subprocess.run(["git", "ls-files", "-z"], cwd=root, check=True, capture_output=True).stdout.decode("utf-8").split("\0")
    sources = {}
    for rel in sorted(set(tracked) | ROOT_FILES):
        if not rel or rel.startswith("js/"):
            continue
        try:
            release_path(rel)
        except ValueError:
            continue
        path = destination(root, rel)
        if path.is_file():
            sources[rel] = path
        elif rel in tracked:
            raise ValueError(f"Tracked runtime file is missing: {rel}")
    if not (frontend / "main.js").is_file():
        raise ValueError("Build the frontend before packaging")
    for path in sorted(frontend.rglob("*")):
        if not path.is_file() or path.suffix == ".map":
            continue
        rel = "js/" + path.relative_to(frontend).as_posix()
        release_path(rel)
        # Check each ancestor before following any links in a build output.
        _check_build_path(root, path)
        sources[rel] = path
    manifest = validate_manifest(dict(schemaVersion=1, product=PRODUCT, package=PACKAGE, version=version,
        files={rel: {"sha256": digest_file(path), "size": path.stat().st_size} for rel, path in sorted(sources.items())}))
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_suffix(".zip.tmp")
    try:
        with zipfile.ZipFile(temporary, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
            entry = zipfile.ZipInfo(MANIFEST, (2026, 1, 1, 0, 0, 0))
            entry.compress_type = zipfile.ZIP_DEFLATED
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, json.dumps(manifest, ensure_ascii=False, sort_keys=True, indent=2))
            for rel, path in sorted(sources.items()):
                # Recheck bytes used by the ZIP so a concurrent build cannot publish a mixed package.
                data = path.read_bytes()
                if hashlib.sha256(data).hexdigest() != manifest["files"][rel]["sha256"]:
                    raise ValueError(f"File changed during packaging: {rel}")
                entry = zipfile.ZipInfo(rel, (2026, 1, 1, 0, 0, 0))
                entry.compress_type = zipfile.ZIP_DEFLATED
                entry.external_attr = 0o100644 << 16
                archive.writestr(entry, data)
        temporary.replace(output)
    finally:
        temporary.unlink(missing_ok=True)
    checksum = digest_file(output)
    output.with_suffix(".sha256.txt").write_text(f"{checksum}  {output.name}\n", encoding="utf-8")
    return {"file": str(output), "version": version, "files": len(sources), "size": output.stat().st_size, "sha256": checksum}


def _check_build_path(root: Path, path: Path) -> None:
    while path != root:
        if is_link(path):
            raise ValueError("Build output contains a link")
        path = path.parent


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--frontend-dir", default="js")
    parser.add_argument("--output")
    args = parser.parse_args()
    version = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))["project"]["version"]
    output = ROOT / (args.output or f"dist/comfytv-{version}-any.zip")
    print(json.dumps(build_release(ROOT, ROOT / args.frontend_dir, output), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
