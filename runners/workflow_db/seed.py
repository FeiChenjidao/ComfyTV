import json
import logging
import shutil
from pathlib import Path
from typing import Optional

from sqlalchemy import select

from ... import db
from .auto_bind import add_size_node_bindings
from .labels import _claim_label_or_skip, _free_label, _is_gui_format, _label_from_stem
from .presets import (
    _apply_preset_to_new_row, _file_sha256, _preset_file_path, _preset_ledger_path,
    _read_preset, _read_preset_ledger, _record_applied_preset,
    _refresh_shipped_preset, _row_state_hash, _write_preset_ledger,
)


_log = logging.getLogger(__name__)
_LEGACY_WORKFLOWS_DIR: Optional[Path] = (
    Path(__file__).resolve().parent.parent.parent / "workflows"
)
_WORKFLOWS_DIR: Optional[Path] = None

_SHIPPED_LABEL_RENAMES = {
    ("erase", "lama-erase.json", "LaMa Erase"): "Online GPT Erase",
    ("image", "NanoBanana 2.1.json", "NanoBanana2"): "NanoBanana 3",
    ("image", "NanoBanana 2.1.json", "NanoBanana 2.1"): "NanoBanana 3",
    ("inpaint", "Nanobanana 局部重绘.json", "Nanobanana 局部重绘"): "NanoBanana 3 局部重绘",
    ("layer-separation", "Seedream5.0Pro 图层分离.json", "Seedream5.0Pro 图层分离"): "Seedream5.5 图层分离",
}
_SHIPPED_API_REQUIREMENTS = {
    "image/NanoBanana 2.1.json": ("17", "GeminiNanoBanana3", {}),
    "inpaint/Nanobanana 局部重绘.json": ("101", "GeminiNanoBanana3", {"images.image_2": ["201", 0]}),
    "inpaint/GPT局部重绘.json": ("10", "OpenAIGPTImageNodeV3", {
        "model.markup": ["201", 0], "model.markup_alpha": ["202", 0],
    }),
    "erase/lama-erase.json": ("9", "OpenAIGPTImageNodeV3", {
        "model.markup": ["10", 0], "model.markup_alpha": ["11", 0],
    }),
}


def _workflows_dir() -> Path:
    if _WORKFLOWS_DIR is not None:
        return Path(_WORKFLOWS_DIR)
    import folder_paths
    return Path(folder_paths.get_user_directory()) / "comfytv" / "workflows"


def _sync_manifest_path(root: Path) -> Path:
    return root / ".legacy-sync.json"


def _read_sync_manifest(root: Path) -> dict:
    try:
        data = json.loads(_sync_manifest_path(root).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _write_sync_manifest(root: Path, manifest: dict) -> None:
    try:
        _sync_manifest_path(root).write_text(
            json.dumps(manifest, indent=1, sort_keys=True), encoding="utf-8"
        )
    except OSError as e:
        _log.warning("[ComfyTV/workflow_db] could not write sync manifest: %s", e)


def _workflow_rel_key(rel_key: str) -> str:
    """Map a synced sidecar path back to its workflow JSON ledger key."""
    if rel_key.endswith("_preset.json"):
        return rel_key[: -len("_preset.json")] + ".json"
    if rel_key.endswith(".api.json"):
        return rel_key[: -len(".api.json")] + ".json"
    return rel_key


def _wipe_dir_contents(root: Path) -> None:
    """Delete everything under root (files + subdirs). Creates root if missing."""
    if not root.exists():
        root.mkdir(parents=True, exist_ok=True)
        return
    for child in root.iterdir():
        try:
            if child.is_dir():
                shutil.rmtree(child)
            else:
                child.unlink()
        except OSError as e:
            _log.warning("[ComfyTV/workflow_db] could not clear %s: %s", child, e)


def _shipped_json_allowlist(src_root: Path) -> Optional[set[str]]:
    """Parse ``workflows/.gitignore`` ``!path.json`` lines into relative paths.

    Shipped workflows are ignore-by-default + explicit un-ignore. Returning that
    allowlist stops deleted-but-still-on-disk orphans from re-entering the
    user mirror on every seed. ``None`` means no allowlist (tests / bare dirs)
    → fall back to copying every ``*.json``.
    """
    gi = src_root / ".gitignore"
    if not gi.is_file():
        return None
    allowed: set[str] = set()
    try:
        for line in gi.read_text(encoding="utf-8").splitlines():
            text = line.strip()
            if not text or text.startswith("#") or not text.startswith("!"):
                continue
            rel = text[1:].lstrip("/").replace("\\", "/")
            if rel.endswith(".json"):
                allowed.add(rel)
    except OSError:
        return None
    return allowed or None


def _iter_shipped_json(src_root: Path) -> list[tuple[str, Path]]:
    """JSON files that should be mirrored into user/comfytv/workflows."""
    allow = _shipped_json_allowlist(src_root)
    out: list[tuple[str, Path]] = []
    if allow is not None:
        for rel in sorted(allow):
            src = src_root / rel
            if src.is_file():
                out.append((rel, src))
        return out
    for src in sorted(src_root.rglob("*.json")):
        if not src.is_file():
            continue
        rel = src.relative_to(src_root)
        if any(part.startswith(".") for part in rel.parts):
            continue
        out.append((rel.as_posix(), src))
    return out


def _sync_legacy_workflows(root: Path) -> tuple[list[str], list[str], list[str]]:
    """Full-mirror plugin workflows/ into user/comfytv/workflows.

    Wipes the user workflows dir every seed/rescan, then copies the plugin
    tree fresh. No edit-preservation — stale or forked local copies go away.
    Only allowlisted shipped JSON are copied (see workflows/.gitignore);
    ignored leftovers in the plugin folder are not re-mirrored.
    Does not touch sibling data under user/comfytv (data.db, skills, …).
    """
    if _LEGACY_WORKFLOWS_DIR is None:
        return [], [], []
    src_root = Path(_LEGACY_WORKFLOWS_DIR)
    if not src_root.is_dir():
        return [], [], []

    old_manifest = _read_sync_manifest(root)
    old_keys = set(old_manifest.keys())

    src_files: list[tuple[str, Path, str]] = []
    for rel_key, src in _iter_shipped_json(src_root):
        src_hash = _file_sha256(src)
        if src_hash is None:
            continue
        src_files.append((rel_key, src, src_hash))
    src_keys = {rel for rel, _, _ in src_files}

    removed = sorted(old_keys - src_keys)
    # Also treat non-manifest leftovers as removed for logging once wiped.
    if root.exists():
        for path in root.rglob("*"):
            if not path.is_file():
                continue
            if path.name.startswith("."):
                continue
            try:
                rel_key = path.relative_to(root).as_posix()
            except ValueError:
                continue
            if rel_key not in src_keys and rel_key not in removed:
                removed.append(rel_key)
        removed = sorted(set(removed))

    _wipe_dir_contents(root)

    copied: list[str] = []
    updated: list[str] = []
    manifest: dict[str, str] = {}
    for rel_key, src, src_hash in src_files:
        dest = root / rel_key
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dest)
        manifest[rel_key] = src_hash
        if rel_key in old_keys:
            updated.append(rel_key)
        else:
            copied.append(rel_key)

    _write_sync_manifest(root, manifest)
    # Force preset re-apply on the next seed pass.
    try:
        ledger_path = _preset_ledger_path(root)
        if ledger_path.exists():
            ledger_path.unlink()
    except OSError:
        pass

    if copied or updated or removed:
        _log.warning(
            "[ComfyTV/workflow_db] mirrored shipped workflows into %s — "
            "copied %d new, refreshed %d, removed %d (full wipe+recopy from %s).",
            root, len(copied), len(updated), len(removed), src_root,
        )
    return copied, updated, removed

def _marker_rel(p: Path, parent_marker: str) -> Optional[Path]:
    parts = p.parts
    for i in range(len(parts) - 2, 0, -1):
        if parts[i].lower() == "workflows" and parts[i - 1].lower() == parent_marker:
            tail = parts[i + 1:]
            return Path(*tail) if tail else None
    return None


def _repoint_legacy_rows(s, root: Path) -> int:
    try:
        root_resolved = root.resolve()
    except OSError:
        return 0
    legacy_root = None
    if _LEGACY_WORKFLOWS_DIR is not None:
        try:
            legacy_root = Path(_LEGACY_WORKFLOWS_DIR).resolve()
        except OSError:
            legacy_root = None
    from .link import _native_workflows_dir
    native_root = _native_workflows_dir()
    native_resolved = None
    if native_root is not None:
        try:
            native_resolved = Path(native_root).resolve()
        except OSError:
            native_resolved = None

    rows = s.execute(select(db.Workflow)).scalars().all()
    taken = {r.file_path for r in rows}
    moved = 0
    for row in rows:
        try:
            rp = Path(row.file_path).resolve()
        except (OSError, ValueError):
            continue

        link_type = getattr(row, "link_type", db.LINK_TYPE_MANAGED) or db.LINK_TYPE_MANAGED
        if link_type == db.LINK_TYPE_NATIVE:
            if native_resolved is None:
                continue
            try:
                rp.relative_to(native_resolved)
                continue
            except ValueError:
                pass
            rel = _marker_rel(rp, "default")
            target_root = Path(native_root)
        else:
            try:
                rp.relative_to(root_resolved)
                continue
            except ValueError:
                pass
            rel = None
            if legacy_root is not None:
                try:
                    rel = rp.relative_to(legacy_root)
                except ValueError:
                    rel = None
            if rel is None:
                rel = _marker_rel(rp, "comfytv")
            target_root = root

        if rel is None:
            continue
        new_path = target_root / rel
        if not new_path.exists():
            continue
        np_str = str(new_path)
        if np_str in taken:
            continue
        taken.discard(row.file_path)
        row.file_path = np_str
        taken.add(np_str)
        moved += 1
    if moved:
        s.flush()
        _log.info("[ComfyTV/workflow_db] repointed %d workflow row(s) from a "
                  "previous workflows location to %s", moved, root)
    return moved


def _upsert_workflow_row(s, kind: str, file_path: Path) -> tuple[db.Workflow, bool]:
    mtime = file_path.stat().st_mtime if file_path.exists() else None

    row = s.execute(
        select(db.Workflow).where(db.Workflow.file_path == str(file_path))
    ).scalar_one_or_none()

    is_new_row = row is None
    if row is None:
        row = db.Workflow(
            kind=kind,
            label=_free_label(s, kind, _label_from_stem(file_path.stem)),
            file_path=str(file_path),
            order_=100,
        )
        s.add(row)

    if row.file_mtime is not None and mtime is not None and row.file_mtime != mtime:
        row.api_json = None

    row.kind       = kind
    row.file_path  = str(file_path)
    row.file_mtime = mtime

    content = None
    if file_path.exists():
        try:
            content = file_path.read_text(encoding="utf-8")
            if not _is_gui_format(content):
                _log.warning(
                    "[ComfyTV/workflow_db] %s is not a GUI-format workflow "
                    "(missing top-level `nodes` array). Open it in ComfyUI "
                    "and save normally (not 'Save (API Format)') to convert.",
                    file_path,
                )
        except OSError as e:
            _log.warning("[ComfyTV/workflow_db] couldn't read %s: %s", file_path, e)

    s.flush()

    if is_new_row:
        preset = _read_preset(file_path)
        if preset:
            _apply_preset_to_new_row(s, row, preset)
            _log.info("[ComfyTV/workflow_db] applied preset for new workflow %s/%s",
                      kind, row.label)
        elif content is not None and _is_gui_format(content):
            add_size_node_bindings(s, row, content)

    return row, is_new_row


def _migrate_shipped_label(s, row: db.Workflow, file_path: Path) -> bool:
    new_label = _SHIPPED_LABEL_RENAMES.get(
        (row.kind, file_path.name, row.label)
    )
    if not new_label:
        return False
    old_label = row.label
    changed = _claim_label_or_skip(s, row, new_label)
    if changed:
        _log.info(
            "[ComfyTV/workflow_db] migrated shipped workflow label %r -> %r",
            old_label,
            new_label,
        )
    return changed


def _invalidate_legacy_shipped_api(row: db.Workflow, relative_path: str) -> None:
    requirement = _SHIPPED_API_REQUIREMENTS.get(relative_path)
    if requirement is None or not row.api_json:
        return
    # The shipped graphs retain their paths and node IDs. An older prompt can
    # survive the upgrade when the mirrored file has the same timestamp.
    node_id, class_type, expected_inputs = requirement
    try:
        node = json.loads(row.api_json)[node_id]
        inputs = node.get("inputs") or {}
        valid = node.get("class_type") == class_type and all(
            inputs.get(name) == value for name, value in expected_inputs.items()
        )
    except (ValueError, KeyError, TypeError, AttributeError):
        valid = False
    if not valid:
        row.api_json = None


def reset_workflow_to_preset(workflow_id: int) -> Optional[dict]:
    with db.get_session() as s:
        row = s.get(db.Workflow, workflow_id)
        if row is None:
            return None
        file_path = Path(row.file_path)
        if not file_path.exists():
            _log.warning("[ComfyTV/workflow_db] reset: file missing %s", file_path)
            return None
        preset = _read_preset(file_path)
        if not preset:
            _log.warning("[ComfyTV/workflow_db] reset: no preset next to %s", file_path)
            return None

        s.execute(
            db.WorkflowInputBinding.__table__.delete()
                .where(db.WorkflowInputBinding.workflow_id == row.id)
        )
        row.label = _free_label(s, row.kind, _label_from_stem(file_path.stem), row.id)
        row.order_ = 100
        row.description = None
        row.result_type = None
        row.result_node = None
        row.sizing_json = None
        row.prune_when_missing_json = None
        row.meta_json = None
        s.flush()

        _apply_preset_to_new_row(s, row, preset)

        root = _workflows_dir()
        try:
            rel_key = file_path.relative_to(root).as_posix()
        except ValueError:
            rel_key = None
        if rel_key is not None:
            preset_hash = _file_sha256(_preset_file_path(file_path))
            if preset_hash is not None:
                ledger = _read_preset_ledger(root)
                _record_applied_preset(ledger, rel_key, preset_hash,
                                       _row_state_hash(s, row))
                _write_preset_ledger(root, ledger)

        s.commit()
        _log.info("[ComfyTV/workflow_db] reset workflow %s to shipped preset (kind=%s, label=%s)",
                  workflow_id, row.kind, row.label)
        return {"ok": True, "kind": row.kind, "label": row.label}


def seed_workflows_from_disk(kinds: tuple[str, ...]) -> dict:
    db.init()
    root = _workflows_dir()
    synced, updated, removed = _sync_legacy_workflows(root)
    if not root.exists():
        return {"added": [], "pruned": 0, "total": 0,
                "synced": synced, "updated": updated, "removed": removed}

    seen = 0
    added: list[dict] = []
    found_paths: set[str] = set()
    manifest = _read_sync_manifest(root)
    ledger = _read_preset_ledger(root)
    ledger_dirty = False
    for rel_key in removed:
        wf_key = _workflow_rel_key(rel_key)
        if ledger.pop(wf_key, None) is not None:
            ledger_dirty = True
    with db.get_session() as s:
        pre_populated = s.execute(
            select(db.Workflow.id).limit(1)
        ).first() is not None

        _repoint_legacy_rows(s, root)

        for kind in kinds:
            kind_dir = root / kind
            if not kind_dir.is_dir():
                continue
            for path in sorted(kind_dir.glob("*.json")):
                if path.stem.endswith("_preset"):
                    continue
                if path.name.endswith(".api.json"):
                    continue
                row, is_new = _upsert_workflow_row(s, kind, path)
                relative_path = path.relative_to(root).as_posix()
                _migrate_shipped_label(s, row, path)
                if relative_path in manifest:
                    _invalidate_legacy_shipped_api(row, relative_path)
                if is_new:
                    added.append({"kind": kind, "label": row.label})
                    preset_hash = _file_sha256(_preset_file_path(path))
                    if preset_hash is not None:
                        _record_applied_preset(
                            ledger, relative_path,
                            preset_hash, _row_state_hash(s, row))
                        ledger_dirty = True
                else:
                    ledger_dirty |= _refresh_shipped_preset(
                        s, manifest, ledger, root, row, path)
                found_paths.add(str(path.resolve()))
                seen += 1

        managed_roots = [str(root.resolve())]
        if _LEGACY_WORKFLOWS_DIR is not None:
            managed_roots.append(str(Path(_LEGACY_WORKFLOWS_DIR).resolve()))
        rows = s.execute(select(db.Workflow)).scalars().all()
        pruned = 0
        for row in rows:
            try:
                rp = str(Path(row.file_path).resolve())
            except Exception:
                continue
            if not any(rp.startswith(mr) for mr in managed_roots):
                continue
            if rp in found_paths:
                continue
            s.delete(row)
            pruned += 1
        s.commit()

    if ledger_dirty and root.exists():
        _write_preset_ledger(root, ledger)

    if not pre_populated:
        added = []
    _log.info("[ComfyTV/workflow_db] seeded %d workflows%s%s%s",
              seen,
              f", {len(added)} new" if added else "",
              f", pruned {pruned} orphan rows" if pruned else "",
              f", removed {len(removed)} retired shipped files" if removed else "")
    return {"added": added, "pruned": pruned, "total": seen,
            "synced": synced, "updated": updated, "removed": removed}
