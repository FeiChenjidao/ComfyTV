import os
import time
from pathlib import Path

import pytest


@pytest.fixture()
def cleanup_env(reset_db, tmp_path, monkeypatch):
    import folder_paths
    from ComfyTV import storage, storage_cleanup

    roots = {name: tmp_path / name for name in ("input", "output", "temp")}
    for root in roots.values():
        root.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(folder_paths, "get_input_directory", lambda: str(roots["input"]))
    monkeypatch.setattr(folder_paths, "get_output_directory", lambda: str(roots["output"]))
    monkeypatch.setattr(folder_paths, "get_temp_directory", lambda: str(roots["temp"]))
    monkeypatch.setattr(
        folder_paths, "get_directory_by_type", lambda kind: str(roots[kind]))
    storage.seed_settings()
    storage_cleanup.invalidate_scan()
    yield roots, storage_cleanup
    storage_cleanup.invalidate_scan()


def _old(path: Path, data=b"x", days=40):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    stamp = time.time() - days * 86400
    os.utime(path, (stamp, stamp))
    return path


def _category(scan, category):
    return next(row for row in scan["categories"] if row["id"] == category)


def test_scan_separates_referenced_and_orphan_editor_files(cleanup_env):
    roots, cleanup = cleanup_env
    from ComfyTV import storage
    from ComfyTV.runners._media_paths import path_to_view_url

    protected = _old(roots["input"] / "comfytv/cropper/keep.png")
    orphan = _old(roots["input"] / "comfytv/cropper/orphan.png", b"orphan")
    storage.create_asset(
        name="keep", payload_url=path_to_view_url(protected, "input"),
        media_type="image")

    scan = cleanup.scan_storage(refresh=True)
    category = _category(scan, "orphan_editor")
    assert category["files"] == 1
    page = cleanup.list_items(scan["scan_id"], "orphan_editor")
    assert page["items"][0]["path"].endswith("orphan.png")
    assert orphan.exists()


def test_orphan_moves_to_trash_and_can_be_restored(cleanup_env):
    roots, cleanup = cleanup_env
    orphan = _old(roots["output"] / "comfytv/video/old.mp4", b"video")

    scan = cleanup.scan_storage(refresh=True)
    result = cleanup.cleanup_items(scan["scan_id"], "orphan_outputs", all_items=True)
    assert result["removed"] == 1
    assert not orphan.exists()

    after = cleanup.scan_storage(refresh=True)
    trash = cleanup.list_items(after["scan_id"], "trash")
    assert trash["total"] == 1
    restored = cleanup.restore_items(after["scan_id"], [trash["items"][0]["id"]])
    assert restored["restored"] == 1
    assert orphan.read_bytes() == b"video"


def test_cache_cleanup_is_permanent(cleanup_env):
    roots, cleanup = cleanup_env
    cache = _old(roots["output"] / "comfytv/midi_render/render.wav", b"wave")

    scan = cleanup.scan_storage(refresh=True)
    assert _category(scan, "midi_cache")["files"] == 1
    result = cleanup.cleanup_items(scan["scan_id"], "midi_cache", all_items=True)
    assert result["freed_bytes"] == 4
    assert not cache.exists()
    assert _category(cleanup.scan_storage(refresh=True), "trash")["files"] == 0


def test_global_temp_is_listed_separately_and_trashed_manually(cleanup_env):
    roots, cleanup = cleanup_env
    foreign = _old(roots["temp"] / "another-node/work.bin", b"temp", days=2)
    own = _old(roots["temp"] / "comfytv/dl/local.bin", b"own", days=2)

    scan = cleanup.scan_storage(refresh=True)
    assert _category(scan, "global_temp")["files"] == 1
    assert _category(scan, "temp_comfytv")["files"] == 1
    cleanup.cleanup_items(scan["scan_id"], "global_temp", all_items=True)
    assert not foreign.exists()
    assert own.exists()
    assert _category(cleanup.scan_storage(refresh=True), "trash")["files"] == 1


def test_restore_never_overwrites_existing_target(cleanup_env):
    roots, cleanup = cleanup_env
    original = _old(roots["output"] / "comfytv/video/conflict.mp4", b"old")
    scan = cleanup.scan_storage(refresh=True)
    cleanup.cleanup_items(scan["scan_id"], "orphan_outputs", all_items=True)
    original.parent.mkdir(parents=True, exist_ok=True)
    original.write_bytes(b"new")

    after = cleanup.scan_storage(refresh=True)
    trash = cleanup.list_items(after["scan_id"], "trash")
    result = cleanup.restore_items(after["scan_id"], [trash["items"][0]["id"]])
    assert result["ok"] is False
    assert original.read_bytes() == b"new"


def test_incomplete_output_is_counted_in_only_one_category(cleanup_env):
    roots, cleanup = cleanup_env
    incomplete = _old(
        roots["output"] / "comfytv/video/.encoding-old.tmp", b"partial")

    scan = cleanup.scan_storage(refresh=True)
    assert _category(scan, "temp_comfytv")["files"] == 1
    assert _category(scan, "orphan_outputs")["files"] == 0
    assert scan["reclaimable_bytes"] == incomplete.stat().st_size
