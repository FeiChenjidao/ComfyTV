"""3.5 generation rejects quad/smart_low_poly=true despite shared native inputs.

Confirmed by the generation API responses on 2026-12-03; false is accepted.
"""
from copy import deepcopy

import pytest

from ComfyTV.runners import local_comfy, workflow_db
from ComfyTV.runners._workflow_mutate import _apply_model_compatibility
from ComfyTV.runners.base import RunnerContext


@pytest.mark.parametrize("class_type", [
    "TripoImageToModelNode", "TripoImageToModelNodeV2",
    "TripoTextToModelNode", "TripoTextToModelNodeV2",
    "TripoMultiviewToModelNode",
])
@pytest.mark.parametrize("bound", [False, True])
def test_prepare_normalizes_saved_and_bound_topology_before_execution(monkeypatch, class_type, bound):
    original = {"1": {"class_type": class_type, "inputs": {
        "model_version": "v3.1-20260211" if bound else "v3.5-20261108",
        "quad": True, "smart_low_poly": True,
        "pbr": True, "texture": True, "upscale": True,
        "texture_quality": "extreme", "geometry_quality": "detailed", "face_limit": 4_700_000,
    }}}
    bindings = {"1": {name: {"from": f"option:{name}"}
                      for name in ("model_version", "quad", "smart_low_poly")}} if bound else {}
    config = {"api_json": original, "inputs": bindings, "result": {"node": "1"}}
    monkeypatch.setattr(workflow_db, "get_workflow_for_invoke", lambda *_: config)
    workflow, _, _ = local_comfy.prepare_workflow("model/Tripo", {"model"}, RunnerContext(
        kind="model", options={"model_version": "v3.5-20261108", "quad": True, "smart_low_poly": True},
    ))
    expected = {**original["1"]["inputs"], "model_version": "v3.5-20261108",
                "quad": False, "smart_low_poly": False}
    assert workflow["1"]["inputs"] == expected
    assert original["1"]["inputs"]["quad"] is True  # No mutation of stored config.


@pytest.mark.parametrize("class_type,version", [
    ("TripoImageToModelNodeV2", "v3.1-20260211"),
    ("TripoMultiviewToModelNode", "v3.0-20250812"),
    ("TripoPSeriesImageToModelNode", "v3.5-20261108"),
    ("TripoPSeriesMultiviewToModelNode", "v3.5-20261108"),
    ("TripoRetopologyNode", "v3.5-20261108"),
    ("SomeOtherProvider", "v3.5-20261108"),
])
def test_other_versions_operations_and_providers_keep_their_topology(class_type, version):
    workflow = {"1": {"class_type": class_type, "inputs": {
        "model_version": version, "quad": True, "smart_low_poly": True, "model.quad": True,
    }}}
    original = deepcopy(workflow)
    _apply_model_compatibility(workflow)
    assert workflow == original


def test_supported_false_and_missing_inputs_need_no_warning(monkeypatch):
    notifications = []
    monkeypatch.setattr("ComfyTV.runners.notify.notify_toast", lambda *args: notifications.append(args))
    workflow = {
        "1": {"class_type": "TripoImageToModelNodeV2", "inputs": {
            "model_version": "v3.5-20261108", "quad": False, "smart_low_poly": False,
        }},
        "2": {"class_type": "TripoMultiviewToModelNode", "inputs": {"model_version": "v3.5-20261108"}},
    }
    original = deepcopy(workflow)
    _apply_model_compatibility(workflow)
    assert workflow == original
    assert not notifications
