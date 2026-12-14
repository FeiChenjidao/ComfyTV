"""Dependency-free client and bounded bundles for the intranet workflow space."""
from __future__ import annotations

import hashlib
import json
import os
import re
import stat
import tempfile
import zipfile
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

PRODUCT = "comfytv-workflows"
MAX_DOWNLOAD = 512 * 1024 * 1024
MAX_EXPANDED = 256 * 1024 * 1024
MEDIA = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tif", ".tiff", ".exr", ".hdr", ".psd", ".psb", ".mp4", ".webm", ".mov", ".mkv", ".avi", ".mp3", ".wav", ".flac", ".ogg", ".m4a"}
RESOURCE_TYPES = MEDIA | {".glb", ".gltf", ".obj", ".mtl", ".fbx", ".stl", ".ply", ".splat", ".spz"}


class SpaceError(RuntimeError):
    def __init__(self, message: str, code: str = "space_error"):
        super().__init__(message)
        self.code = code


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def digest(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def write_json(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor, name = tempfile.mkstemp(prefix=".space-", dir=path.parent)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as stream:
            json.dump(value, stream, ensure_ascii=False, indent=2)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def read_json(path: Path, default=None):
    return json.loads(path.read_text(encoding="utf-8-sig")) if path.is_file() else default


def safe_path(root: Path, relative: str) -> Path:
    if not isinstance(relative, str) or not relative or "\\" in relative:
        raise SpaceError("Invalid workflow file path", "unsafe_path")
    for part in relative.split("/"):
        if (not part or part.startswith(".") or part.endswith((".", " "))
                or any(ord(char) < 32 or char in ':<>"|?*' for char in part)
                or re.match(r"^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)", part, re.I)):
            raise SpaceError("Unsafe workflow file path", "unsafe_path")
    root = root.resolve()
    target = root / relative
    current = target
    while current != root:
        try:
            if current.is_symlink() or getattr(current.lstat(), "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
                raise SpaceError("Workflow path cannot use links", "unsafe_path")
        except FileNotFoundError:
            pass
        current = current.parent
    if not target.resolve().is_relative_to(root):
        raise SpaceError("Workflow path escapes its directory", "unsafe_path")
    return target


def validate_document(document):
    if not isinstance(document, dict) or not isinstance(document.get("nodes"), list):
        raise SpaceError("Please use a ComfyUI GUI workflow JSON", "invalid_workflow")
    if len(document["nodes"]) > 50000 or any(not isinstance(node, dict) or not isinstance(node.get("type"), str) for node in document["nodes"]):
        raise SpaceError("Invalid workflow nodes", "invalid_workflow")
    return document


def create_bundle(document: dict, assets: dict[str, Path], output: Path) -> None:
    validate_document(document)
    raw = json.dumps(document, ensure_ascii=False, separators=(",", ":")).encode()
    if len(raw) > 16 * 1024 * 1024:
        raise SpaceError("Workflow JSON exceeds 16 MB", "package_too_large")
    total = len(raw)
    seen = {"workflow.json", "workflow-space.json"}
    for relative, source in assets.items():
        safe_path(output.parent, relative)
        if not relative.startswith(("_assets/", "assets/")) or Path(relative).suffix.lower() not in MEDIA or relative.casefold() in seen:
            raise SpaceError("Unsupported or duplicate workflow asset", "unsafe_path")
        seen.add(relative.casefold())
        total += source.stat().st_size
    if total > MAX_EXPANDED:
        raise SpaceError(f"Workflow and assets expand to {total // (1024 * 1024)} MB; the space limit is 256 MB. No files were omitted.", "package_too_large")
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        archive.writestr("workflow.json", raw)
        for relative, source in sorted(assets.items()):
            archive.write(source, relative)


def unpack_bundle(archive: Path, destination: Path, package_id: str, version: str) -> tuple[dict, list[str]]:
    with zipfile.ZipFile(archive) as package:
        entries = package.infolist()
        names = [entry.filename for entry in entries]
        if len(entries) > 4096 or len(set(name.casefold() for name in names)) != len(names) or sum(entry.file_size for entry in entries) > MAX_EXPANDED:
            raise SpaceError("Invalid workflow ZIP size or file list", "invalid_package")
        if not {"workflow.json", "workflow-space.json"} <= set(names):
            raise SpaceError("Workflow package lacks its manifest", "invalid_package")
        if package.getinfo("workflow-space.json").file_size > 4 * 1024 * 1024 or package.getinfo("workflow.json").file_size > 16 * 1024 * 1024:
            raise SpaceError("Workflow metadata is too large", "invalid_package")
        manifest = json.loads(package.read("workflow-space.json"))
        if manifest.get("schemaVersion") != 1 or manifest.get("id") != package_id or manifest.get("version") != version:
            raise SpaceError("Workflow identity/version does not match the server", "invalid_package")
        metadata = manifest.get("files")
        if not isinstance(metadata, list):
            raise SpaceError("Invalid workflow manifest", "invalid_package")
        records = {item["path"]: item for item in metadata}
        if len(records) != len(metadata) or set(records) != set(names) - {"workflow-space.json"}:
            raise SpaceError("Workflow manifest file list mismatch", "invalid_package")
        assets = []
        for entry in entries:
            if stat.S_IFMT(entry.external_attr >> 16) not in (0, stat.S_IFREG) or entry.is_dir():
                raise SpaceError("Workflow ZIP contains a link or directory", "invalid_package")
            relative = entry.filename
            target = safe_path(destination, relative)
            if relative == "workflow-space.json":
                continue
            if relative != "workflow.json":
                if not relative.startswith(("assets/", "_assets/")) or Path(relative).suffix.lower() not in MEDIA:
                    raise SpaceError("Workflow ZIP contains unsupported files", "invalid_package")
                assets.append(relative)
            info = records[relative]
            if type(info.get("size")) is not int or info["size"] != entry.file_size or not re.fullmatch(r"[a-f0-9]{64}", str(info.get("sha256", ""))):
                raise SpaceError("Invalid workflow file metadata", "invalid_package")
            target.parent.mkdir(parents=True, exist_ok=True)
            with package.open(entry) as source, target.open("wb") as stream:
                import shutil
                shutil.copyfileobj(source, stream)
            if digest(target) != info["sha256"]:
                raise SpaceError("Workflow file checksum mismatch", "invalid_package")
        return validate_document(read_json(destination / "workflow.json")), assets


ASSET_METADATA = "comfytv_workflow_assets"


def reuse_external_assets(document: dict, assets: dict[str, Path]) -> dict[str, Path]:
    """Unchanged migration resources stay in their immutable resource packages."""
    metadata = document.get("extra", {}).get(ASSET_METADATA)
    if not metadata:
        return assets
    if not isinstance(metadata, dict) or metadata.get("schemaVersion") != 1 or not isinstance(metadata.get("files"), list):
        raise SpaceError("Invalid workflow resource metadata", "invalid_package")
    records, bundled = [], dict(assets)
    for record in metadata["files"]:
        source = assets.get(record["path"])
        if source is None or (source.stat().st_size == record["size"] and digest(source) == record["sha256"]):
            records.append(record)
            bundled.pop(record["path"], None)
        # Changed media is uploaded in the new workflow ZIP; the old immutable resource stays intact.
    metadata["files"] = records
    return bundled


def resolve_external_assets(client, document: dict, stage: Path) -> list[str]:
    metadata = document.get("extra", {}).get(ASSET_METADATA)
    if not metadata:
        return []
    if (not isinstance(metadata, dict) or metadata.get("schemaVersion") != 1
            or not isinstance(metadata.get("files"), list) or len(metadata["files"]) > 4096
            or not isinstance(metadata.get("artifacts"), list) or len(metadata["artifacts"]) > 16):
        raise SpaceError("Invalid external workflow resources", "invalid_package")
    wanted = {}
    total = 0
    for record in metadata["files"]:
        relative = record.get("path", "")
        safe_path(stage, relative)
        if (not relative.startswith(("assets/", "_assets/")) or Path(relative).suffix.lower() not in RESOURCE_TYPES
                or relative.casefold() in wanted or type(record.get("size")) is not int or record["size"] < 0
                or not re.fullmatch(r"[a-f0-9]{64}", str(record.get("sha256", "")))):
            raise SpaceError("Invalid external resource path or digest", "invalid_package")
        wanted[relative.casefold()] = record
        total += record["size"]
    if total > 1024 * 1024 * 1024:
        raise SpaceError("External workflow resources exceed 1 GB", "package_too_large")
    restored = set()
    for record in wanted.values():
        target = safe_path(stage, record["path"])
        if target.is_file() and target.stat().st_size == record["size"] and digest(target) == record["sha256"]:
            restored.add(record["path"])
    for artifact in metadata["artifacts"]:
        selected = {key: value for key, value in wanted.items() if value.get("artifact") == artifact.get("sha256") and value["path"] not in restored}
        if not selected:
            continue
        archive = stage / ("resource-" + str(artifact.get("sha256")) + ".zip")
        client.download(artifact, archive)
        try:
            with zipfile.ZipFile(archive) as package:
                entries = package.infolist()
                if len(entries) > 4097 or sum(item.file_size for item in entries) > MAX_EXPANDED:
                    raise SpaceError("External resource ZIP exceeds limits", "invalid_package")
                if package.getinfo("assets-manifest.json").file_size > 4 * 1024 * 1024:
                    raise SpaceError("Resource manifest is too large", "invalid_package")
                manifest = json.loads(package.read("assets-manifest.json"))
                records = {item["path"]: item for item in manifest.get("files", [])}
                names = [item.filename for item in entries]
                if (manifest.get("schemaVersion") != 1 or len(set(name.casefold() for name in names)) != len(names)
                        or set(names) != {"assets-manifest.json", *records}):
                    raise SpaceError("Invalid external resource file list", "invalid_package")
                for entry in entries:
                    target = safe_path(stage, entry.filename)
                    if entry.is_dir() or stat.S_IFMT(entry.external_attr >> 16) not in (0, stat.S_IFREG):
                        raise SpaceError("Invalid external resource ZIP entry", "invalid_package")
                    if entry.filename == "assets-manifest.json":
                        continue
                    info = selected.get(entry.filename.casefold())
                    if info is None:
                        continue
                    recorded = records[entry.filename]
                    if any(recorded.get(key) != info.get(key) for key in ("path", "size", "sha256")) or entry.file_size != info["size"]:
                        raise SpaceError("External resource metadata mismatch", "invalid_package")
                    if target.exists():
                        if not target.is_file() or digest(target) != info["sha256"]:
                            raise SpaceError("External resource conflicts with workflow content", "invalid_package")
                    else:
                        target.parent.mkdir(parents=True, exist_ok=True)
                        with package.open(entry) as source, target.open("wb") as stream:
                            import shutil
                            shutil.copyfileobj(source, stream)
                        if digest(target) != info["sha256"]:
                            raise SpaceError("External resource checksum mismatch", "invalid_package")
                    restored.add(entry.filename)
        finally:
            archive.unlink(missing_ok=True)
    if {name.casefold() for name in restored} != set(wanted):
        raise SpaceError("Workflow references unavailable resource files", "invalid_package")
    return sorted(restored)


class WorkflowSpaceClient:
    def __init__(self, server: str, token: str = "", timeout: int = 20):
        parts = urlsplit(server.rstrip("/"))
        if parts.scheme not in ("http", "https") or not parts.hostname or parts.username or parts.password or parts.path or parts.query or parts.fragment:
            raise SpaceError("Workflow server must be an HTTP(S) origin", "invalid_server")
        self.server, self.token, self.timeout = server.rstrip("/"), token, timeout
        self.opener = build_opener(ProxyHandler({}), NoRedirect())

    def request(self, path: str, *, method="GET", data=None, body=None, content_type="application/json"):
        headers = {"X-Workflow-Space": "1", "Accept": "application/json"}
        if self.token:
            headers["Authorization"] = "Bearer " + self.token
        if data is not None:
            body = json.dumps(data).encode()
        if body is not None:
            headers["Content-Type"] = content_type
            if hasattr(body, "fileno"):
                headers["Content-Length"] = str(os.fstat(body.fileno()).st_size)
        try:
            with self.opener.open(Request(self.server + "/api/v1/workflow-space/" + path, data=body, headers=headers, method=method), timeout=self.timeout) as response:
                raw = response.read(16 * 1024 * 1024 + 1)
            if len(raw) > 16 * 1024 * 1024:
                raise SpaceError("Workflow server response exceeds the limit")
            result = json.loads(raw)
            if not isinstance(result, dict) or result.get("ok") is not True:
                raise SpaceError("Unexpected workflow server response")
            return result
        except HTTPError as error:
            try:
                message = json.loads(error.read(65536)).get("message", str(error))
            except (ValueError, AttributeError):
                message = str(error)
            code = {401: "auth_failed", 409: "need_update", 413: "package_too_large", 429: "rate_limited"}.get(error.code, "server_error")
            raise SpaceError(message, code) from None

    def login(self, username: str, password: str, *, register=False, display_name=""):
        result = self.request("register" if register else "login", method="POST", data={"username": username, "password": password, "displayName": display_name or username})
        if not re.fullmatch(r"[A-Za-z0-9_-]{43}", str(result.get("token", ""))):
            raise SpaceError("Invalid workflow session")
        self.token = result["token"]
        return result

    def catalog(self):
        result = self.request("workflows")
        if result.get("product") != PRODUCT or not isinstance(result.get("workflows"), list):
            raise SpaceError("Unexpected workflow catalog")
        return result

    def login_comfy(self, token: str):
        config = self.request('config')
        if config.get('comfyUiIdentity') is not True or config.get('comfyUiSessionIdentity') is not True:
            raise SpaceError('已读取 ComfyUI 登录凭证；工作流服务器需升级到 1.3.2，才能兼容当前登录身份', 'server_upgrade_required')
        result = self.request('comfy-login', method='POST', data={'idToken': token})
        if not re.fullmatch(r'[A-Za-z0-9_-]{43}', str(result.get('token', ''))):
            raise SpaceError('Invalid workflow session')
        self.token = result['token']
        return result

    def publish(self, bundle: Path, name: str, notes: str = "", *, package_id="", base_version=""):
        config = self.request("config")
        if bundle.stat().st_size > config["maxUploadBytes"]:
            raise SpaceError("Workflow ZIP exceeds the server's upload limit; no files were omitted", "package_too_large")
        query = {"name": name, "notes": notes}
        if package_id:
            query.update(id=package_id, baseVersion=base_version)
        with bundle.open("rb") as stream:
            return self.request("publish?" + urlencode(query), method="POST", body=stream, content_type="application/zip")

    def download(self, artifact: dict, output: Path):
        sha = str(artifact.get("sha256", ""))
        size = artifact.get("size")
        filename = str(artifact.get("fileName", ""))
        if (not re.fullmatch(r"[a-f0-9]{64}", sha) or type(size) is not int or not 0 < size <= MAX_DOWNLOAD
                or not re.fullmatch(r"[a-zA-Z0-9._-]+\.zip", filename)
                or artifact.get("url") != f"/api/v1/artifacts/{sha}/{filename}" or artifact.get("platform") != "any"):
            raise SpaceError("Invalid workflow download address", "invalid_package")
        count = 0
        with self.opener.open(self.server + artifact["url"], timeout=self.timeout) as response, output.open("wb") as stream:
            while chunk := response.read(1024 * 1024):
                count += len(chunk)
                if count > size:
                    raise SpaceError("Workflow download exceeds expected size", "invalid_package")
                stream.write(chunk)
        if count != size or digest(output) != sha:
            raise SpaceError("Workflow ZIP checksum mismatch", "invalid_package")
