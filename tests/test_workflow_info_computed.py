from pathlib import Path

from ComfyTV.api.stages import _compute_input_usage, workflow_info_payload
from ComfyTV.runners import workflow_db as wdb

from workflow_db_helpers import make_workflow


def test_runner_fallback_has_complete_usage_shape(monkeypatch):
    from ComfyTV.api import stages
    from ComfyTV.runners.base import Runner
    from ComfyTV.runners import workflow_db

    monkeypatch.setattr(
        workflow_db,
        "list_workflow_bindings",
        lambda: [],
    )
    monkeypatch.setattr(
        stages.RUNNER_REGISTRY,
        "all",
        lambda: [Runner("image/test", "Test", {"image"})],
    )

    entry = stages.workflow_info_payload()["image"]["Test"]
    assert entry["uses_computed"] == {
        "width": False, "height": False, "length": False,
    }
    assert entry["uses_options"] == {}
    assert entry["uses_mask"] is False


def test_usage_reports_computed_bindings():
    out = _compute_input_usage([
        {"from": "computed:width"}, {"from": "computed:height"},
        {"from": "upstream_image:annotated[0]", "required": True},
    ])
    assert out["uses_computed"] == {"width": True, "height": True, "length": False}
    assert out["uses"]["image"] is True


def test_usage_without_computed_bindings():
    out = _compute_input_usage([{"from": "main_prompt"}, {"from": "option:seed"}])
    assert out["uses_computed"] == {"width": False, "height": False, "length": False}
    assert out["uses_options"] == {"seed": True}


def test_usage_tracks_all_option_bindings():
    out = _compute_input_usage([
        {"from": "option:material"},
        {"from": "option:mode"},
        {"from": "option:texture_quality"},
        {"from": "option:tapose"},
    ])
    assert out["uses_options"] == {
        "material": True,
        "mode": True,
        "texture_quality": True,
        "tapose": True,
    }
    assert "aspect_ratio" not in out["uses_options"]


def test_usage_marks_mask_bindings():
    assert _compute_input_usage([{"from": "option:mask_data"}])["uses_mask"] is True
    assert _compute_input_usage([{"from": "upstream_image:masked[0]"}])["uses_mask"] is True



def _custom_usage(tmp_path, monkeypatch, inputs):
    wdir = tmp_path / "workflows"
    make_workflow(wdir, "wf", "custom")
    monkeypatch.setattr(wdb.seed, "_WORKFLOWS_DIR", Path(wdir))
    wdb.seed_workflows_from_disk(("custom",))
    wid = wdb.get_workflow_config("custom", "wf")["id"]
    wdb.set_custom_io(wid, {"inputs": inputs, "outputs": [{"node": "2", "kind": "text"}]})
    return workflow_info_payload()["custom"]["wf"]


def test_custom_exposed_text_counts_as_text_input(reset_db, tmp_path, monkeypatch):
    usage = _custom_usage(tmp_path, monkeypatch, [
        {"node": "1", "input": "a", "kind": "text"},
        {"node": "1", "input": "b", "kind": "text"},
        {"node": "1", "input": "c", "kind": "param", "ptype": "INT"},
    ])
    assert usage["uses"]["text"] is True
    assert usage["max_inputs"]["text"] == 2


def test_custom_prompt_text_stays_unbounded(reset_db, tmp_path, monkeypatch):
    usage = _custom_usage(tmp_path, monkeypatch, [
        {"node": "1", "input": "a", "kind": "text", "prompt": True},
        {"node": "1", "input": "b", "kind": "text"},
    ])
    assert usage["max_inputs"]["text"] is None


def test_custom_without_text_consumes_none(reset_db, tmp_path, monkeypatch):
    usage = _custom_usage(tmp_path, monkeypatch, [
        {"node": "1", "input": "c", "kind": "param", "ptype": "INT"},
    ])
    assert usage["uses"]["text"] is False
    assert usage["max_inputs"]["text"] == 0
