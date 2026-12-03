"""Storage accounting and conservative cleanup for ComfyTV-managed media."""

from __future__ import annotations

import hashlib
import json
import logging
import os
import shutil
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Iterable

import folder_paths
from sqlalchemy import select

from . import db, storage

_log = logging.getLogger(__name__)

SCAN_CACHE_SECONDS = 60
SNAPSHOT_TTL_SECONDS = 10 * 60
PAGE_LIMIT_MAX = 500

EDITOR_SUBFOLDERS = {
    "layer-editor", "customsplit", "cropper", "transformer", "gridsplit",
    "model3d-view", "psdlayer", "material", "lightball",
}
CACHE_OUTPUT_SUBFOLDERS = {"thumbs", "proxies", "previews", "midi_render", ".trash"}
SAFE_CATEGORIES = {"thumbs", "proxies", "previews", "midi_cache", "temp_comfytv"}
TRASHED_CATEGORIES = {"global_temp", "orphan_editor", "orphan_outputs"}

_scan_lock = threading.RLock()
_operation_lock = threading.Lock()
_snapshots: dict[str, dict[str, Any]] = {}
_latest_scan_id: str | None = None
_latest_scan_at = 0.0
_scheduler_thread: threading.Thread | None = None
_scheduler_wake = threading.Event()


def _roots() -> dict[str, Path]:
    return {
        "input": Path(folder_paths.get_input_directory()).resolve(),
        "output": Path(folder_paths.get_output_directory()).resolve(),
        "temp": Path(folder_paths.get_temp_directory()).resolve(),
    }


def _setting(key: str, default: int | bool) -> int | bool:
    try:
        return storage.get_setting(key)
    except Exception:
        return default


def _walk(root: Path) -> Iterable[Path]:
    if not root.is_dir():
        return
    for base, dirs, files in os.walk(root, followlinks=False):
        dirs[:] = [d for d in dirs if not (Path(base) / d).is_symlink()]
        for name in files:
            path = Path(base) / name
            if not path.is_symlink():
                yield path


def _stat(path: Path):
    try:
        return path.stat()
    except OSError:
        return None


def _item_id(category: str, path: Path) -> str:
    return hashlib.sha256(f"{category}|{path}".encode("utf-8")).hexdigest()[:24]


def _display_path(path: Path, roots: dict[str, Path]) -> tuple[str, str]:
    resolved = path.resolve()
    for kind, root in roots.items():
        try:
            return kind, resolved.relative_to(root).as_posix()
        except ValueError:
            pass
    return "other", path.name


def _make_item(category: str, path: Path, roots: dict[str, Path], reason: str) -> dict[str, Any] | None:
    st = _stat(path)
    if st is None or not path.is_file():
        return None
    root_kind, rel = _display_path(path, roots)
    return {
        "id": _item_id(category, path.resolve()),
        "category": category,
        "root": root_kind,
        "path": rel,
        "bytes": int(st.st_size),
        "modified_at": float(st.st_mtime),
        "reason": reason,
        "_path": str(path.resolve()),
    }


def _strings(value: Any) -> Iterable[str]:
    if isinstance(value, str):
        yield value
        text = value.lstrip()
        if text.startswith(("{", "[")):
            try:
                yield from _strings(json.loads(value))
            except (ValueError, TypeError):
                pass
    elif isinstance(value, dict):
        for key, item in value.items():
            if isinstance(key, str):
                yield key
            yield from _strings(item)
    elif isinstance(value, (list, tuple, set)):
        for item in value:
            yield from _strings(item)


def _path_from_ref(value: str) -> Path | None:
    text = (value or "").strip()
    if not text:
        return None
    try:
        if text.startswith("/view?"):
            from .runners._media_paths import view_url_to_path
            return view_url_to_path(text)
        if text.endswith((" [input]", " [output]", " [temp]")):
            return Path(folder_paths.get_annotated_filepath(text)).resolve()
    except Exception:
        return None
    return None


def _collect_reference_paths() -> set[str]:
    values: list[Any] = []
    try:
        with db.get_session() as session:
            for model, attrs in (
                (db.Asset, ("payload_url", "metadata_json")),
                (db.Output, ("payload_url", "payload_json", "params_json")),
                (db.Project, ("blueprint",)),
                (db.Entry, ("content", "metadata_json")),
                (db.CollabDoc, ("state",)),
                (db.Workflow, ("api_json", "meta_json")),
            ):
                for row in session.execute(select(model)).scalars().all():
                    values.extend(getattr(row, attr, None) for attr in attrs)
    except Exception:
        _log.exception("[ComfyTV/storage] DB reference scan failed")

    try:
        from .api.canvas_state import get_canvas_state
        values.append(get_canvas_state(None))
    except Exception:
        pass
    try:
        from server import PromptServer
        queue = getattr(PromptServer.instance, "prompt_queue", None)
        if queue is not None:
            values.extend((getattr(queue, "history", {}), getattr(queue, "queue", [])))
    except Exception:
        pass

    # Workflows are per-user and can reference editor captures that no longer
    # have an Output row. Scan every user workflow library conservatively.
    try:
        user_root = Path(folder_paths.base_path) / "user"
        if user_root.is_dir():
            for wf in user_root.glob("*/workflows/**/*.json"):
                try:
                    values.append(json.loads(wf.read_text(encoding="utf-8")))
                except (OSError, ValueError):
                    continue
    except Exception:
        _log.exception("[ComfyTV/storage] workflow reference scan failed")

    protected: set[str] = set()
    for value in values:
        for text in _strings(value):
            path = _path_from_ref(text)
            if path is not None:
                try:
                    protected.add(str(path.resolve()))
                except OSError:
                    pass
    return protected


def _proxy_sources() -> tuple[dict[str, dict[str, Any]], set[str]]:
    rows: dict[str, dict[str, Any]] = {}
    paths: set[str] = set()
    try:
        with db.get_session() as session:
            for row in session.execute(select(db.ProxyMedia)).scalars().all():
                if row.proxy_path:
                    key = str(Path(row.proxy_path).resolve())
                    rows[key] = {"src": row.src_path, "updated": row.updated_at}
                    paths.add(key)
    except Exception:
        _log.exception("[ComfyTV/storage] proxy scan failed")
    return rows, paths


def _trash_items(roots: dict[str, Path]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for root_kind, root in roots.items():
        trash = root / "comfytv" / ".trash"
        if not trash.is_dir():
            continue
        for entry in trash.iterdir():
            manifest = entry / "manifest.json"
            payload = entry / "payload"
            if not manifest.is_file() or not payload.is_file():
                continue
            try:
                meta = json.loads(manifest.read_text(encoding="utf-8"))
                st = payload.stat()
            except (OSError, ValueError):
                continue
            out.append({
                "id": entry.name,
                "category": "trash",
                "root": str(meta.get("root") or root_kind),
                "path": str(meta.get("path") or payload.name),
                "bytes": int(st.st_size),
                "modified_at": float(meta.get("trashed_at") or st.st_mtime),
                "reason": str(meta.get("source_category") or "trash"),
                "_path": str(payload.resolve()),
                "_entry": str(entry.resolve()),
            })
    return out


def _scan_uncached() -> dict[str, Any]:
    roots = _roots()
    now = time.time()
    temp_cutoff = now - int(_setting("storage-temp-retention-hours", 24)) * 3600
    cache_cutoff = now - int(_setting("storage-cache-retention-days", 30)) * 86400
    orphan_cutoff = now - int(_setting("storage-orphan-grace-days", 7)) * 86400
    protected = _collect_reference_paths()
    proxy_rows, _proxy_paths = _proxy_sources()
    items: dict[str, list[dict[str, Any]]] = {
        key: [] for key in (*SAFE_CATEGORIES, *TRASHED_CATEGORIES, "trash")
    }
    claimed_paths: set[str] = set()

    def add(category: str, path: Path, reason: str) -> None:
        resolved = str(path.resolve())
        if resolved in claimed_paths:
            return
        item = _make_item(category, path, roots, reason)
        if item is not None:
            items[category].append(item)
            claimed_paths.add(resolved)

    output_ctv = roots["output"] / "comfytv"
    input_ctv = roots["input"] / "comfytv"
    temp_ctv = roots["temp"] / "comfytv"

    for path in _walk(output_ctv / "thumbs"):
        add("thumbs", path, "regenerable thumbnail")
    for path in _walk(output_ctv / "proxies"):
        st = _stat(path)
        row = proxy_rows.get(str(path.resolve()))
        source_missing = bool(row and not Path(row["src"]).is_file())
        last_used = None
        if row and row.get("updated") is not None:
            try:
                last_used = row["updated"].timestamp()
            except (AttributeError, OSError, ValueError):
                last_used = None
        if st and (row is None or source_missing
                   or (last_used if last_used is not None else st.st_mtime) < cache_cutoff):
            add("proxies", path, "stale or untracked proxy")
    for path in _walk(output_ctv / "previews"):
        st = _stat(path)
        if st and st.st_mtime < temp_cutoff:
            add("previews", path, "expired preview")
    for path in _walk(output_ctv / "midi_render"):
        st = _stat(path)
        if st and st.st_mtime < cache_cutoff:
            add("midi_cache", path, "expired MIDI render cache")
    for path in _walk(temp_ctv):
        if ".trash" in path.parts:
            continue
        st = _stat(path)
        if st and st.st_mtime < temp_cutoff:
            add("temp_comfytv", path, "expired ComfyTV temporary file")
    for managed in (input_ctv, output_ctv):
        for path in _walk(managed):
            st = _stat(path)
            if st and st.st_mtime < temp_cutoff \
                    and (path.suffix.lower() == ".tmp" or path.name.startswith(".encoding-")):
                add("temp_comfytv", path, "stale incomplete file")

    # Other custom nodes own these files, so they are visible and manually
    # cleanable only. The scheduler never includes this category.
    for path in _walk(roots["temp"]):
        try:
            path.relative_to(temp_ctv)
            continue
        except ValueError:
            pass
        st = _stat(path)
        if st and st.st_mtime < temp_cutoff:
            add("global_temp", path, "expired ComfyUI temporary file")

    for sub in EDITOR_SUBFOLDERS:
        for path in _walk(input_ctv / sub):
            st = _stat(path)
            if st and st.st_mtime < orphan_cutoff and str(path.resolve()) not in protected:
                add("orphan_editor", path, "unreferenced editor snapshot")

    if output_ctv.is_dir():
        for child in output_ctv.iterdir():
            if child.name in CACHE_OUTPUT_SUBFOLDERS:
                continue
            for path in _walk(child) if child.is_dir() else (child,):
                st = _stat(path)
                if st and st.st_mtime < orphan_cutoff and str(path.resolve()) not in protected:
                    add("orphan_outputs", path, "unreferenced ComfyTV output")

    items["trash"] = _trash_items(roots)

    # De-duplicate files found by both the temp directory and incomplete-file pass.
    for category in items:
        unique: dict[str, dict[str, Any]] = {}
        for item in items[category]:
            unique[item["id"]] = item
        items[category] = sorted(unique.values(), key=lambda x: x["modified_at"])

    managed_files = 0
    managed_bytes = 0
    for root in roots.values():
        ctv = root / "comfytv"
        for path in _walk(ctv):
            if ".trash" in path.parts:
                continue
            st = _stat(path)
            if st:
                managed_files += 1
                managed_bytes += int(st.st_size)

    reclaimable_ids = {
        item["id"] for category, rows in items.items()
        if category != "trash" for item in rows
    }
    reclaimable_bytes = sum(
        item["bytes"] for category, rows in items.items()
        if category != "trash" for item in rows
    )
    managed_reclaimable_bytes = sum(
        item["bytes"] for category, rows in items.items()
        if category not in ("trash", "global_temp") for item in rows
    )
    trash_bytes = sum(item["bytes"] for item in items["trash"])
    scan_id = uuid.uuid4().hex
    categories = []
    for category, rows in items.items():
        categories.append({
            "id": category,
            "kind": "trash" if category == "trash" else (
                "orphan" if category.startswith("orphan_") else (
                    "external" if category == "global_temp" else "cache"
                )
            ),
            "files": len(rows),
            "bytes": sum(row["bytes"] for row in rows),
            "auto_eligible": category in SAFE_CATEGORIES,
        })
    return {
        "scan_id": scan_id,
        "scanned_at": now,
        "expires_at": now + SNAPSHOT_TTL_SECONDS,
        "managed_files": managed_files,
        "managed_bytes": managed_bytes,
        "reclaimable_files": len(reclaimable_ids),
        "reclaimable_bytes": reclaimable_bytes,
        "protected_bytes": max(0, managed_bytes - managed_reclaimable_bytes),
        "trash_bytes": trash_bytes,
        "categories": categories,
        "_items": items,
    }


def _public_scan(scan: dict[str, Any]) -> dict[str, Any]:
    return {key: value for key, value in scan.items() if not key.startswith("_")}


def scan_storage(*, refresh: bool = False) -> dict[str, Any]:
    global _latest_scan_id, _latest_scan_at
    with _scan_lock:
        now = time.time()
        if not refresh and _latest_scan_id in _snapshots \
                and now - _latest_scan_at <= SCAN_CACHE_SECONDS:
            return _public_scan(_snapshots[_latest_scan_id])
        scan = _scan_uncached()
        _snapshots[scan["scan_id"]] = scan
        _latest_scan_id = scan["scan_id"]
        _latest_scan_at = now
        for key, old in list(_snapshots.items()):
            if old["expires_at"] < now:
                _snapshots.pop(key, None)
        return _public_scan(scan)


def _snapshot(scan_id: str) -> dict[str, Any]:
    with _scan_lock:
        snap = _snapshots.get(scan_id)
        if snap is None or snap["expires_at"] < time.time():
            raise ValueError("scan expired; refresh and try again")
        return snap


def list_items(scan_id: str, category: str, offset: int = 0, limit: int = 100) -> dict[str, Any]:
    snap = _snapshot(scan_id)
    rows = snap["_items"].get(category)
    if rows is None:
        raise ValueError("unknown category")
    offset = max(0, int(offset))
    limit = max(1, min(PAGE_LIMIT_MAX, int(limit)))
    public = [{k: v for k, v in row.items() if not k.startswith("_")}
              for row in rows[offset:offset + limit]]
    return {"scan_id": scan_id, "category": category, "total": len(rows),
            "offset": offset, "items": public}


def _select_items(snap: dict[str, Any], category: str,
                  item_ids: list[str] | None, all_items: bool) -> list[dict[str, Any]]:
    rows = snap["_items"].get(category)
    if rows is None:
        raise ValueError("unknown category")
    if all_items:
        return list(rows)
    wanted = {str(x) for x in (item_ids or [])}
    if not wanted:
        raise ValueError("item_ids or all=true is required")
    selected = [row for row in rows if row["id"] in wanted]
    if len(selected) != len(wanted):
        raise ValueError("one or more items are not in this scan")
    return selected


def _remove_empty_parents(path: Path, stop: Path) -> None:
    parent = path.parent
    while parent != stop:
        try:
            parent.rmdir()
        except OSError:
            break
        parent = parent.parent


def _move_to_trash(item: dict[str, Any], category: str) -> None:
    roots = _roots()
    src = Path(item["_path"]).resolve()
    root_kind = item["root"]
    root = roots.get(root_kind)
    if root is None:
        raise ValueError("unsupported storage root")
    rel = src.relative_to(root).as_posix()
    entry = root / "comfytv" / ".trash" / uuid.uuid4().hex
    entry.mkdir(parents=True, exist_ok=False)
    payload = entry / "payload"
    try:
        os.replace(src, payload)
        manifest = {
            "root": root_kind,
            "path": rel,
            "source_category": category,
            "trashed_at": time.time(),
        }
        (entry / "manifest.json").write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        if payload.exists() and not src.exists():
            src.parent.mkdir(parents=True, exist_ok=True)
            os.replace(payload, src)
        shutil.rmtree(entry, ignore_errors=True)
        raise


def _delete_proxy_rows(paths: list[str]) -> None:
    if not paths:
        return
    with db.get_session() as session:
        session.query(db.ProxyMedia).filter(db.ProxyMedia.proxy_path.in_(paths)) \
            .delete(synchronize_session=False)
        session.commit()


def cleanup_items(scan_id: str, category: str, *, item_ids: list[str] | None = None,
                  all_items: bool = False) -> dict[str, Any]:
    if category == "trash":
        raise ValueError("use the trash purge endpoint")
    snap = _snapshot(scan_id)
    selected = _select_items(snap, category, item_ids, all_items)
    removed = 0
    freed = 0
    failures: list[dict[str, str]] = []
    proxy_paths: list[str] = []
    if not _operation_lock.acquire(blocking=False):
        raise RuntimeError("another storage operation is running")
    try:
        # Rebuild references immediately before touching user-visible outputs.
        protected = _collect_reference_paths() if category in TRASHED_CATEGORIES else set()
        for item in selected:
            path = Path(item["_path"])
            try:
                if not path.is_file():
                    continue
                if category in TRASHED_CATEGORIES:
                    if category.startswith("orphan_") and str(path.resolve()) in protected:
                        raise RuntimeError("file became referenced after the scan")
                    _move_to_trash(item, category)
                else:
                    proxy_path = str(path.resolve()) if category == "proxies" else None
                    path.unlink()
                    if proxy_path is not None:
                        proxy_paths.append(proxy_path)
                removed += 1
                freed += int(item["bytes"])
            except Exception as error:
                failures.append({"id": item["id"], "error": str(error)})
        _delete_proxy_rows(proxy_paths)
    finally:
        _operation_lock.release()
        invalidate_scan()
    return {"ok": not failures, "removed": removed, "freed_bytes": freed,
            "failures": failures}


def restore_items(scan_id: str, item_ids: list[str]) -> dict[str, Any]:
    snap = _snapshot(scan_id)
    selected = _select_items(snap, "trash", item_ids, False)
    roots = _roots()
    restored = 0
    failures: list[dict[str, str]] = []
    if not _operation_lock.acquire(blocking=False):
        raise RuntimeError("another storage operation is running")
    try:
        for item in selected:
            try:
                entry = Path(item["_entry"])
                root = roots[item["root"]]
                dest = (root / item["path"]).resolve()
                dest.relative_to(root)
                if dest.exists():
                    raise FileExistsError("restore target already exists")
                dest.parent.mkdir(parents=True, exist_ok=True)
                os.replace(Path(item["_path"]), dest)
                shutil.rmtree(entry, ignore_errors=True)
                restored += 1
            except Exception as error:
                failures.append({"id": item["id"], "error": str(error)})
    finally:
        _operation_lock.release()
        invalidate_scan()
    return {"ok": not failures, "restored": restored, "failures": failures}


def purge_trash(scan_id: str, *, item_ids: list[str] | None = None,
                all_items: bool = False) -> dict[str, Any]:
    snap = _snapshot(scan_id)
    selected = _select_items(snap, "trash", item_ids, all_items)
    removed = 0
    freed = 0
    failures: list[dict[str, str]] = []
    if not _operation_lock.acquire(blocking=False):
        raise RuntimeError("another storage operation is running")
    try:
        for item in selected:
            try:
                shutil.rmtree(Path(item["_entry"]))
                removed += 1
                freed += int(item["bytes"])
            except Exception as error:
                failures.append({"id": item["id"], "error": str(error)})
    finally:
        _operation_lock.release()
        invalidate_scan()
    return {"ok": not failures, "removed": removed, "freed_bytes": freed,
            "failures": failures}


def invalidate_scan() -> None:
    global _latest_scan_id, _latest_scan_at
    with _scan_lock:
        _latest_scan_id = None
        _latest_scan_at = 0.0


def purge_expired_trash() -> int:
    if not _operation_lock.acquire(blocking=False):
        return 0
    roots = _roots()
    cutoff = time.time() - int(_setting("storage-trash-retention-days", 7)) * 86400
    removed = 0
    try:
        for item in _trash_items(roots):
            if item["modified_at"] >= cutoff:
                continue
            try:
                shutil.rmtree(Path(item["_entry"]))
                removed += 1
            except OSError as error:
                _log.warning("[ComfyTV/storage] trash purge failed: %s", error)
    finally:
        _operation_lock.release()
    if removed:
        invalidate_scan()
    return removed


def _prune_thumbnails() -> int:
    from .runners.thumbs import THUMB_MAX_BYTES, THUMB_MAX_FILES
    folder = _roots()["output"] / "comfytv" / "thumbs"
    rows = []
    for path in _walk(folder):
        st = _stat(path)
        if st:
            rows.append((path, st.st_mtime, st.st_size))
    rows.sort(key=lambda x: x[1], reverse=True)
    kept_bytes = 0
    removed = 0
    for index, (path, _mtime, size) in enumerate(rows):
        if index < THUMB_MAX_FILES and kept_bytes + size <= THUMB_MAX_BYTES:
            kept_bytes += size
            continue
        try:
            path.unlink()
            removed += 1
        except OSError:
            pass
    return removed


def run_automatic_cleanup() -> dict[str, Any]:
    result = {"removed": _prune_thumbnails(), "freed_bytes": 0, "failures": []}
    scan = scan_storage(refresh=True)
    for category in ("proxies", "previews", "midi_cache", "temp_comfytv"):
        summary = next((x for x in scan["categories"] if x["id"] == category), None)
        if not summary or not summary["files"]:
            continue
        part = cleanup_items(scan["scan_id"], category, all_items=True)
        result["removed"] += part["removed"]
        result["freed_bytes"] += part["freed_bytes"]
        result["failures"].extend(part["failures"])
        scan = scan_storage(refresh=True)
    result["trash_purged"] = purge_expired_trash()
    result["ok"] = not result["failures"]
    return result


def _state_path() -> Path:
    from .backup import data_dir
    return Path(data_dir()) / "cleanup-state.json"


def _last_run() -> float:
    try:
        return float(json.loads(_state_path().read_text(encoding="utf-8")).get("last_success", 0))
    except (OSError, ValueError, TypeError):
        return 0.0


def _save_last_run(value: float) -> None:
    path = _state_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps({"last_success": value}), encoding="utf-8")
    os.replace(tmp, path)


def _scheduler_loop() -> None:
    # Let ComfyUI finish startup before any disk traversal.
    _scheduler_wake.wait(30)
    while True:
        _scheduler_wake.clear()
        try:
            purge_expired_trash()
            interval = int(_setting("storage-cleanup-interval-hours", 24)) * 3600
            if bool(_setting("enable-storage-cleanup", False)) \
                    and time.time() - _last_run() >= interval:
                outcome = run_automatic_cleanup()
                if outcome.get("ok"):
                    _save_last_run(time.time())
                _log.info("[ComfyTV/storage] scheduled cleanup: %s", outcome)
        except Exception:
            _log.exception("[ComfyTV/storage] scheduled cleanup failed")
        _scheduler_wake.wait(3600)


def start_scheduler() -> None:
    global _scheduler_thread
    if _scheduler_thread is not None and _scheduler_thread.is_alive():
        return
    _scheduler_thread = threading.Thread(
        target=_scheduler_loop, name="ComfyTVStorageCleanup", daemon=True)
    _scheduler_thread.start()


def wake_scheduler() -> None:
    _scheduler_wake.set()


__all__ = [
    "scan_storage", "list_items", "cleanup_items", "restore_items",
    "purge_trash", "purge_expired_trash", "run_automatic_cleanup",
    "start_scheduler", "wake_scheduler", "invalidate_scan",
]
