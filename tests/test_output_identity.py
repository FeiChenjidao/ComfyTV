from datetime import datetime, timedelta, timezone

import pytest


def _persist(stage_node_id, stage_class="ImageStage", uid=None, url="/x"):
    from ComfyTV import storage
    return storage.persist_output(
        project_id="default", stage_class=stage_class, stage_node_id=stage_node_id,
        output_type="images", payload_url=url, stage_uid=uid,
    )


class TestAdopt:
    def test_adopts_only_the_newest_orphan(self, reset_db):
        from ComfyTV import storage
        old = _persist("7", url="/old")
        new = _persist("7", url="/new")
        row = storage.adopt_outputs("default", "7", "ImageStage", "uid-a", since="2000-01-01")
        assert row["id"] == new["id"] and row["stage_uid"] == "uid-a"
        assert storage.latest_output("default", "7", orphans_only=True)["id"] == old["id"]

    def test_since_bounds_adoption_to_the_stage_lifetime(self, reset_db):
        from ComfyTV import storage
        _persist("255", url="/dead-stage")
        later = (datetime.now(timezone.utc) + timedelta(minutes=5)).isoformat()
        assert storage.adopt_outputs("default", "255", "ImageStage", "uid-b", since=later) is None
        earlier = (datetime.now(timezone.utc) - timedelta(minutes=5)).isoformat()
        assert storage.adopt_outputs("default", "255", "ImageStage", "uid-b", since=earlier) is not None
        assert storage.adopt_outputs("default", "255", "ImageStage", "uid-c", since="2000-01-01") is None

    def test_missing_since_falls_back_to_the_uid_s_earliest_output(self, reset_db):
        from ComfyTV import storage
        dead = _persist("256", url="/dead")            # orphan from a stage that no longer exists
        _persist("256", uid="uid-e", url="/mine-1")    # this stage's first (tagged) run
        fresh = _persist("256", url="/mine-2-untagged")
        row = storage.adopt_outputs("default", "256", "ImageStage", "uid-e")
        assert row["id"] == fresh["id"]
        assert storage.latest_output("default", "256", orphans_only=True)["id"] == dead["id"]

    def test_missing_since_with_no_history_still_adopts_the_newest(self, reset_db):
        from ComfyTV import storage
        legacy = _persist("257", url="/legacy")
        assert storage.adopt_outputs("default", "257", "ImageStage", "uid-legacy")["id"] == legacy["id"]

    def test_class_and_owned_rows_are_never_adopted(self, reset_db):
        from ComfyTV import storage
        _persist("3", stage_class="PanoramaStage")
        _persist("3", stage_class="ImageStage", uid="someone-else")
        assert storage.adopt_outputs("default", "3", "ImageStage", "uid-d", since="2000-01-01") is None


class TestPersistWithUid:
    def test_persist_stamps_uid_at_creation(self, reset_db):
        row = _persist("9", uid="uid-live")
        assert row["stage_uid"] == "uid-live"

    def test_emit_resolves_uid_from_the_canvas_mirror(self, reset_db):
        from ComfyTV.api.canvas_state import clear_canvas_state, store_canvas_state
        from ComfyTV.nodes.stages.common import emit
        clear_canvas_state()
        store_canvas_state("default", [
            {"uid": "mirror-uid", "graph_node_id": "12", "stage_class": "ImageStage"},
            {"uid": "other-uid", "graph_node_id": "12", "stage_class": "PanoramaStage"},
        ], client_id="tab-1")
        try:
            assert emit._mirror_uid("default", "12", "ImageStage") == "mirror-uid"
            assert emit._mirror_uid("default", "12", "VideoStage") is None
            assert emit._mirror_uid("default", "99", "ImageStage") is None
        finally:
            clear_canvas_state()
        assert emit._mirror_uid("default", "12", "ImageStage") is None


class TestReadFallback:
    def test_latest_output_can_require_class_and_orphans(self, reset_db):
        from ComfyTV import storage
        _persist("273", stage_class="PanoramaStage", uid="pano-uid", url="/pano")
        assert storage.latest_output("default", "273")["payload_url"] == "/pano"
        assert storage.latest_output("default", "273", stage_class="ImageStage") is None
        assert storage.latest_output("default", "273", stage_class="PanoramaStage",
                                     orphans_only=True) is None

    def test_mcp_summary_never_borrows_another_stage_output(self, reset_db):
        from ComfyTV.api.mcp_tools.stages import _latest_output_summary
        _persist("273", stage_class="PanoramaStage", uid="pano-uid", url="/pano")
        assert _latest_output_summary("default", "acd9f439", "273", "ComfyTV.ImageStage") is None
        assert _latest_output_summary("default", None, "273", None) is None
        orphan = _persist("273", stage_class="ImageStage", url="/orphan")
        out = _latest_output_summary("default", "acd9f439", "273", "ComfyTV.ImageStage")
        assert out["id"] == orphan["id"]
        own = _persist("273", stage_class="ImageStage", uid="acd9f439", url="/own")
        assert _latest_output_summary("default", "acd9f439", "273", "ComfyTV.ImageStage")["id"] == own["id"]


class TestPromptUid:
    def test_uid_is_read_from_the_prompt_workflow(self):
        from ComfyTV.runners.stage_events import stage_uid_from_hidden

        class Hidden:
            extra_pnginfo = {"workflow": {"nodes": [
                {"id": 5, "properties": {"comfytv_stage_uid": "uid-from-prompt"}},
                {"id": 6, "properties": {}},
            ]}}

        class Cls:
            hidden = Hidden()

        assert stage_uid_from_hidden(Cls, "5") == "uid-from-prompt"
        assert stage_uid_from_hidden(Cls, 5) == "uid-from-prompt"
        assert stage_uid_from_hidden(Cls, "6") is None
        assert stage_uid_from_hidden(Cls, "9") is None
        assert stage_uid_from_hidden(object(), "5") is None

    def test_runs_from_save_as_copies_persist_separate_outputs(self, reset_db, monkeypatch):
        from types import SimpleNamespace

        from ComfyTV import storage
        from ComfyTV.runners.stage_events import stage_uid_from_hidden

        class ImageStage:
            pass

        monkeypatch.setattr(storage.outputs, "OUTPUT_RETENTION_PER_STAGE", 1)
        for name in ("original", "copy", "copy"):
            ImageStage.hidden = SimpleNamespace(unique_id="5", extra_pnginfo={"workflow": {
                "id": "same-canvas",
                "extra": {"comfytv_workflow_path": f"workflows/{name}.json"},
                "nodes": [{"id": 5, "properties": {"comfytv_stage_uid": "shared"}}],
            }})
            _persist("5", uid=stage_uid_from_hidden(ImageStage, "5"), url=f"/{name}.png")

        for name in ("original", "copy"):
            row = storage.latest_output_by_uid("default", f"workflow-file:workflows/{name}.json::shared")
            assert row["payload_url"] == f"/{name}.png"
            assert storage.set_output_stage_uid(row["id"], "shared") is None
        assert len(storage.list_outputs("default", stage_node_id="5")) == 2

        original_uid = "workflow-file:workflows/original.json::shared"
        copy_uid = "workflow-file:workflows/copy.json::shared"
        original = storage.latest_output_by_uid("default", original_uid)
        copy = storage.latest_output_by_uid("default", copy_uid)
        assert storage.update_output_picked_index(original["id"], 2, stage_uid=original_uid)
        assert storage.update_output_picked_index(copy["id"], 3, stage_uid=copy_uid)
        assert storage.update_output_picked_index(original["id"], 3, stage_uid=copy_uid) is None
        assert storage.latest_output_by_uid("default", original_uid)["picked_index"] == 2
        assert storage.latest_output_by_uid("default", copy_uid)["picked_index"] == 3

    def test_every_registered_stage_declares_extra_pnginfo(self):
        pytest.importorskip("torch")
        import asyncio
        from comfy_api.latest import io
        from ComfyTV.nodes.stages import ComfyTVExtension
        from ComfyTV.nodes.bridges import ALL_BRIDGES
        from ComfyTV.nodes.stages.common.meta import NON_STAGE_NODES
        bridges = {c.__name__ for c in ALL_BRIDGES}
        missing = []
        for cls in asyncio.run(ComfyTVExtension().get_node_list()):
            if cls.__name__ in bridges or cls.__name__ in NON_STAGE_NODES:
                continue
            from ComfyTV.api.presets import _schema_field
            hidden = _schema_field(cls.define_schema(), "hidden")
            if not isinstance(hidden, list) or io.Hidden.extra_pnginfo not in hidden:
                missing.append(cls.__name__)
        assert missing == []

    def test_every_registered_stage_declares_comfy_org_auth(self):
        import asyncio
        from comfy_api.latest import io
        from ComfyTV.nodes.stages import ComfyTVExtension
        from ComfyTV.nodes.bridges import ALL_BRIDGES
        from ComfyTV.nodes.stages.common.meta import NON_STAGE_NODES
        bridges = {c.__name__ for c in ALL_BRIDGES}
        missing = []
        needed = (
            io.Hidden.auth_token_comfy_org,
            io.Hidden.api_key_comfy_org,
        )
        for cls in asyncio.run(ComfyTVExtension().get_node_list()):
            if cls.__name__ in bridges or cls.__name__ in NON_STAGE_NODES:
                continue
            from ComfyTV.api.presets import _schema_field
            hidden = _schema_field(cls.define_schema(), "hidden")
            if not isinstance(hidden, list) or any(h not in hidden for h in needed):
                missing.append(cls.__name__)
        assert missing == []
