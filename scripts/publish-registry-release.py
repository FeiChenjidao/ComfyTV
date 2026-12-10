"""Publish a built ComfyTV ZIP using the registry's existing v1 API."""
from __future__ import annotations

import argparse
import http.client
import json
import os
import sys
import zipfile
from pathlib import Path
from urllib.parse import urlencode, urlsplit

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from plugin_release import MANIFEST, PACKAGE, PRODUCT, validate_manifest


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--file", required=True)
    parser.add_argument("--server", default="http://funplus-2026TXR:8787")
    parser.add_argument("--channel", default="stable")
    parser.add_argument("--notes-file", type=Path)
    args = parser.parse_args()
    token = os.environ.get("TEAM_REGISTRY_ADMIN_TOKEN", "")
    if not token:
        parser.error("Set TEAM_REGISTRY_ADMIN_TOKEN in your publishing environment")
    package = (ROOT / args.file).resolve()
    if not package.is_relative_to(ROOT):
        parser.error("Release ZIP must be inside the ComfyTV repository")
    with zipfile.ZipFile(package) as archive:
        manifest = validate_manifest(json.loads(archive.read(MANIFEST)))
    server = urlsplit(args.server)
    if server.scheme not in ("http", "https") or not server.hostname or server.username or server.password or server.path not in ("", "/") or server.query or server.fragment:
        parser.error("Server must be an HTTP(S) origin")
    notes = args.notes_file.read_text(encoding="utf-8") if args.notes_file else ""
    if len(notes) > 2000:
        parser.error("Release notes exceed the server's 2000-character limit")
    query = urlencode(dict(product=PRODUCT, package=PACKAGE, version=manifest["version"], platform="any",
        channel=args.channel, kind="plugin", name="ComfyTV", filename=package.name, notes=notes))
    connection_type = http.client.HTTPSConnection if server.scheme == "https" else http.client.HTTPConnection
    connection = connection_type(server.hostname, server.port, timeout=300)
    try:
        with package.open("rb") as stream:
            connection.request("POST", "/api/v1/publish?" + query, body=stream, headers={
                "Authorization": "Bearer " + token, "Content-Type": "application/zip",
                "Content-Length": str(package.stat().st_size),
            })
        response = connection.getresponse()
        body = response.read(1024 * 1024).decode("utf-8")
        if response.status >= 300:
            raise RuntimeError(f"Publish failed (HTTP {response.status}): {body}")
        print(body)
    finally:
        connection.close()


if __name__ == "__main__":
    main()
