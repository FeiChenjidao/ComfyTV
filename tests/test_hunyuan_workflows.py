"""Hunyuan3D 3.6 workflow conversion, bindings and optional view routing.

Schema contract: Comfy-Org/ComfyUI comfy_api_nodes/nodes_hunyuan3d.py,
TencentHunyuan3D36{Image,Text}ToModelNode (checked 2026-12-03).
"""
import json
import shutil
from pathlib import Path

import pytest

from ComfyTV.runners._workflow_mutate import _apply_overrides, _apply_prunes
from ComfyTV.runners._workflow_resolve import _Resolver
from ComfyTV.runners.base import RunnerContext
from ComfyTV.runners.vendor.workflow_to_api import convert_ui_to_api


ROOT = Path(__file__).resolve().parents[1] / "workflows/model"


def load(stem, suffix=".json"):
    return json.loads((ROOT / (stem + suffix)).read_text(encoding="utf-8"))


def object_info(text=False):
    required = {"prompt": ["STRING", {"default": "", "multiline": True}],
                "style": [["none", "cartoon", "china_style", "cyberpunk", "qinghuaci", "sculpture"], {"default": "none"}]} if text else {"image": ["IMAGE"]}
    required.update({
        "face_count": ["INT", {"default": 500000, "min": 1000, "max": 2000000}],
        "generate_type": ["COMFY_DYNAMICCOMBO_V3", {"options": [
            {"key": "Normal", "inputs": {"required": {
                "texture_resolution": [["2k", "4k", "8k"], {"default": "4k"}],
                "pbr": ["BOOLEAN", {"default": False}],
                "bake_lighting": ["BOOLEAN", {"default": False}],
            }}},
            {"key": "Geometry", "inputs": {"required": {}}},
        ]}],
        "seed": ["INT", {"default": 42, "min": 0, "max": 2147483647, "control_after_generate": True}],
    })
    optional = {} if text else {f"image_{view}": ["IMAGE"] for view in ("left", "right", "back")}
    typ = "TencentHunyuan3D36" + ("Text" if text else "Image") + "ToModelNode"
    return {
        typ: {"input": {"required": required, "optional": optional},
              "input_order": {"required": list(required), "optional": list(optional)},
              "output": ["FILE_3D_GLB", "FILE_3D_OBJ", "IMAGE", "IMAGE", "IMAGE", "IMAGE"], "output_node": True},
        "LoadImage": {"input": {"required": {"image": [["front.png", "left.png", "back.png", "right.png"], {}]}},
                      "input_order": {"required": ["image"]}, "output": ["IMAGE", "MASK"], "output_node": False},
        "SaveGLB": {"input": {"required": {"mesh": ["FILE_3D_GLB"], "filename_prefix": ["STRING", {}]}},
                    "input_order": {"required": ["mesh", "filename_prefix"]}, "output_node": True},
    }


@pytest.mark.parametrize("text", [False, True])
@pytest.mark.parametrize("named", [False, True])
def test_official_node_conversion_preserves_params_and_glb_output(text, named):
    stem = "hunyuan3d-3.6" + ("-text" if text else "")
    gui = load(stem)
    if not named:
        for node in gui["nodes"]:
            node.pop("widgets_values_named", None)
    api = convert_ui_to_api(gui, object_info(text))
    expected = load(stem, ".api.json")
    assert api["5"]["class_type"] == expected["5"]["class_type"]
    assert api["5"]["inputs"] == expected["5"]["inputs"]
    assert api["6"]["inputs"]["mesh"] == ["5", 0]
    assert "control_after_generate" not in api["5"]["inputs"]
    links = {link[0]: link for link in gui["links"]}
    for node in gui["nodes"]:
        for slot, inp in enumerate(node["inputs"]):
            if inp.get("link") is not None:
                assert links[inp["link"]][3:5] == [node["id"], slot]


@pytest.mark.parametrize("images,expected", [
    (["front.png"], {"image": ["1", 0]}),
    (["front.png", None, "back.png"], {"image": ["1", 0], "image_back": ["3", 0]}),
    (["front.png", "left.png", "back.png", "right.png"],
     {"image": ["1", 0], "image_left": ["2", 0], "image_back": ["3", 0], "image_right": ["4", 0]}),
])
def test_optional_views_are_removed_without_remapping_semantic_slots(images, expected):
    api = load("hunyuan3d-3.6", ".api.json")
    preset = load("hunyuan3d-3.6", "_preset.json")
    urls = [f"/view?filename={name}&type=input" if name else None for name in images]
    ctx = RunnerContext(kind="model", upstream={"images": urls}, options={"seed": 123, "pbr": False})
    pruned = _apply_prunes(api, preset, ctx)
    _apply_overrides(api, preset, _Resolver(preset, ctx), pruned)
    assert {k: v for k, v in api["5"]["inputs"].items() if k.startswith("image")} == expected
    for value in expected.values():
        assert api[value[0]]["inputs"]["image"] == images[int(value[0]) - 1] + " [input]"
    assert api["5"]["inputs"]["seed"] == 123
    assert api["5"]["inputs"]["generate_type.pbr"] is False


def test_front_image_is_required_and_text_variant_needs_only_a_prompt():
    image = load("hunyuan3d-3.6", "_preset.json")
    resolver = _Resolver(image, RunnerContext(kind="model", upstream={"images": []}))
    with pytest.raises(RuntimeError, match="front image"):
        resolver.resolve("front", image["inputs"]["1"]["image"])
    text = load("hunyuan3d-3.6-text", "_preset.json")
    options = {"style": "cyberpunk", "face_count": 1200000, "generate_type": "Geometry", "seed": 5}
    ctx = RunnerContext(kind="model", main_prompt="A small robot", options=options)
    api = load("hunyuan3d-3.6-text", ".api.json")
    _apply_overrides(api, text, _Resolver(text, ctx))
    assert api["5"]["inputs"]["prompt"] == "A small robot"
    assert api["5"]["inputs"]["style"] == "cyberpunk"
    assert api["5"]["inputs"]["face_count"] == 1200000
    assert api["5"]["inputs"]["generate_type"] == "Geometry"
    assert text["meta"]["input_profile"]["max_images"] == 0
    with pytest.raises(RuntimeError, match="needs a prompt"):
        _Resolver(text, RunnerContext(kind="model")).resolve("prompt", text["inputs"]["5"]["prompt"])


def test_hunyuan_does_not_change_the_default_tripo_workflow():
    assert load("tripo", "_preset.json")["is_default"] is True
    for stem in ("hunyuan3d-3.6", "hunyuan3d-3.6-text"):
        preset = load(stem, "_preset.json")
        assert not preset.get("is_default")
        assert preset["meta"]["provider"] == "hunyuan"
        assert preset["meta"]["operation"] == "generate"
        assert preset["meta"]["output_profile"]["formats"] == ["glb"]
        assert "model_version" not in preset["inputs"]["5"]


def test_seed_registers_both_workflows_and_reports_the_right_stage_inputs(reset_db, tmp_path, monkeypatch):
    from ComfyTV.runners import workflow_db as wdb
    from ComfyTV.api.stages import workflow_info_payload

    target = tmp_path / "workflows" / "model"
    target.mkdir(parents=True)
    for stem in ("tripo", "hunyuan3d-3.6", "hunyuan3d-3.6-text"):
        for suffix in (".json", "_preset.json") + ((".api.json",) if stem != "tripo" else ()):
            shutil.copyfile(ROOT / (stem + suffix), target / (stem + suffix))
    monkeypatch.setattr(wdb.seed, "_WORKFLOWS_DIR", target.parent)
    wdb.seed_workflows_from_disk(("model",))
    labels = {row["label"] for row in wdb.list_workflows_overview("model")}
    assert labels == {"Tripo", "Hunyuan3D 3.6", "Hunyuan3D 3.6 Text"}
    assert wdb.get_default_label("model") == "Tripo"
    info = workflow_info_payload()["model"]
    assert info["Hunyuan3D 3.6"]["required_slots"]["image"] == [0]
    assert info["Hunyuan3D 3.6"]["max_inputs"]["image"] == 4
    assert info["Hunyuan3D 3.6 Text"]["uses"]["text"] is True
    assert info["Hunyuan3D 3.6 Text"]["uses"]["image"] is False
    for label in ("Hunyuan3D 3.6", "Hunyuan3D 3.6 Text"):
        assert wdb.get_workflow_state("model", label)["has_api"] is True
        assert info[label]["uses_options"]["generate_type"] is True
        assert info[label]["uses_options"]["face_count"] is True
