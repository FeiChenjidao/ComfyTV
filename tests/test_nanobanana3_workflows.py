import json
from copy import deepcopy
from pathlib import Path

import pytest

from ComfyTV.runners.vendor.workflow_to_api import convert_ui_to_api
from ComfyTV.runners.workflow_templates import prepare_template_graph


ROOT = Path(__file__).resolve().parents[1]
ASPECTS = ["auto", "1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9", "1:4", "4:1", "1:8", "8:1"]


def nano_schema():
    # GeminiNanoBanana3.define_schema from current ComfyUI. Its image output is
    # a native list, so SaveImage executes once per size group automatically.
    required = {
        "images": ["COMFY_AUTOGROW_V3", {"template": {"image": ["IMAGE", {}]}, "names": [f"image_{i}" for i in range(1, 15)], "min": 0}],
        "prompt": ["STRING", {"default": "", "multiline": True}],
        "resolution": ["COMFY_DYNAMICCOMBO_V3", {"options": [
            *[{"key": size, "inputs": {"required": {"aspect_ratio": [ASPECTS, {"default": "auto"}]}}} for size in ["1K", "2K", "4K", "8K"]],
            {"key": "custom", "inputs": {"required": {
                "width": ["INT", {"default": 1536, "min": 512, "max": 5632, "step": 32}],
                "height": ["INT", {"default": 1024, "min": 512, "max": 5632, "step": 32}],
            }}},
        ]}],
        "background": [["auto", "opaque", "transparent"], {"default": "auto"}],
        "thinking_level": [["MINIMAL", "MEDIUM", "HIGH"], {"default": "MEDIUM"}],
        "seed": ["INT", {"default": 42, "control_after_generate": True}],
        "response_modalities": [["IMAGE", "IMAGE+TEXT"], {}],
    }
    return {"input": {"required": required, "optional": {"system_prompt": ["STRING", {"default": ""}]}},
            "input_order": {"required": list(required), "optional": ["system_prompt"]},
            "output": ["IMAGE", "STRING"], "output_is_list": [True, False], "output_node": False}


@pytest.mark.parametrize("path,node_id", [
    ("workflows/image/NanoBanana 2.1.json", 17),
    ("workflows/inpaint/Nanobanana 局部重绘.json", 101),
    ("workflows/image/PS_NanoBanana_GPTImage.json", 3),
    ("dist/PS_NanoBanana_GPTImage.json", 3),
])
def test_native_nano3_workflow_converts_with_root_images_and_resolution_branch(path, node_id):
    graph = json.loads((ROOT / path).read_text(encoding="utf-8"))
    # The PS bridge enables the selected model group at execution time.
    next(node for node in graph["nodes"] if node["id"] == node_id)["mode"] = 0
    api = convert_ui_to_api(graph, {"GeminiNanoBanana3": nano_schema()})
    inputs = api[str(node_id)]["inputs"]
    assert api[str(node_id)]["class_type"] == "GeminiNanoBanana3"
    assert "resolution" in inputs
    assert "resolution.aspect_ratio" in inputs
    assert inputs["background"] == "auto"
    assert "thinking_level" in inputs
    assert isinstance(inputs["seed"], (int, list))
    assert inputs["response_modalities"] == "IMAGE"
    assert "system_prompt" in inputs
    assert all(not name.startswith("model") for name in inputs)
    assert not {"files", "temperature", "top_p"} & inputs.keys()
    image_links = [value for name, value in inputs.items() if name.startswith("images.image_")]
    assert image_links
    assert all(isinstance(value, list) and len(value) == 2 for value in image_links)
    original_links = [link for link in graph["links"] if link[3] == node_id]
    for link in original_links:
        name = next(node for node in graph["nodes"] if node["id"] == node_id)["inputs"][link[4]]["name"]
        assert inputs[name] == [str(link[1]), link[2]]


def test_custom_resolution_converts_without_an_aspect_ratio_or_shifted_seed():
    graph = json.loads((ROOT / "workflows/image/NanoBanana 2.1.json").read_text(encoding="utf-8"))
    node = next(node for node in graph["nodes"] if node["id"] == 17)
    node["widgets_values_named"].pop("resolution.aspect_ratio")
    node["widgets_values_named"].update({"resolution": "custom", "resolution.width": 1536, "resolution.height": 1024})
    values = node["widgets_values_named"]
    node["widgets_values"] = [values[key] for key in ["prompt", "resolution", "resolution.width", "resolution.height",
        "background", "thinking_level", "seed", "control_after_generate", "response_modalities", "system_prompt"]]
    slot = next(index for index, item in enumerate(node["inputs"]) if item["name"] == "resolution.aspect_ratio")
    node["inputs"][slot:slot + 1] = [
        {"name": f"resolution.{name}", "type": "INT", "widget": {"name": f"resolution.{name}"}, "link": None}
        for name in ("width", "height")
    ]
    api = convert_ui_to_api(graph, {"GeminiNanoBanana3": nano_schema()})
    inputs = api["17"]["inputs"]
    assert inputs["resolution"] == "custom"
    assert inputs["resolution.width"] == 1536
    assert inputs["resolution.height"] == 1024
    assert inputs["seed"] == 42
    assert inputs["response_modalities"] == "IMAGE"


def test_presets_keep_native_list_outputs_and_bind_full_nano3_controls():
    for relative, generator, save in [("image/NanoBanana 2.1", "17", "15"), ("inpaint/Nanobanana 局部重绘", "101", "9")]:
        preset = json.loads((ROOT / "workflows" / f"{relative}_preset.json").read_text(encoding="utf-8"))
        assert preset["result"] == {"type": "ui_save_batch", "node": save}
        assert preset["meta"]["image_panel"] == "nanobanana3"
        assert preset["meta"]["option_enums"]["resolution"] == ["1K", "2K", "4K", "8K", "custom"]
        bindings = preset["inputs"][generator]
        for field, option in [("resolution", "resolution"), ("resolution.aspect_ratio", "aspect_ratio"),
                              ("resolution.width", "width"), ("resolution.height", "height"),
                              ("background", "background"), ("thinking_level", "thinking_level")]:
            assert bindings[field]["from"] == f"option:{option}"
        assert all(not key.startswith("model") for key in bindings)


@pytest.mark.parametrize("stage,old,new", [
    ("ComfyTV.ImageStage", "NanoBanana2", "NanoBanana 3"),
    ("ComfyTV.ImageStage", "NanoBanana 2.1", "NanoBanana 3"),
    ("ComfyTV.InpaintStage", "Nanobanana 局部重绘", "NanoBanana 3 局部重绘"),
])
def test_restored_templates_migrate_labels_without_losing_prompt_and_parameters(stage, old, new):
    graph = {"nodes": [{"type": stage, "widgets_values": [0, "", 0, old, "keep prompt", '{"items":[{"key":"background","value":"transparent"}]}'],
                        "widgets_values_named": {"workflow": old, "main_prompt": "keep prompt"}}]}
    before = deepcopy(graph)
    updated = prepare_template_graph(graph, {})
    assert graph == before
    assert updated["nodes"][0]["widgets_values"][3] == new
    assert updated["nodes"][0]["widgets_values_named"]["workflow"] == new
    assert updated["nodes"][0]["widgets_values"][4:] == before["nodes"][0]["widgets_values"][4:]

    named_only = deepcopy(before)
    named_only["nodes"][0].pop("widgets_values")
    assert prepare_template_graph(named_only, {})["nodes"][0]["widgets_values_named"] == {
        "workflow": new, "main_prompt": "keep prompt",
    }


@pytest.mark.parametrize("kind,stem,old_label,new_label,node_id", [
    ("image", "NanoBanana 2.1", "NanoBanana2", "NanoBanana 3", "17"),
    ("image", "NanoBanana 2.1", "NanoBanana 2.1", "NanoBanana 3", "17"),
    ("image", "NanoBanana 2.1", "NanoBanana 3", "NanoBanana 3", "17"),
    ("inpaint", "Nanobanana 局部重绘", "Nanobanana 局部重绘", "NanoBanana 3 局部重绘", "101"),
])
def test_packaged_upgrade_rebuilds_legacy_prompt_with_same_timestamp(
    reset_db, tmp_path, monkeypatch, kind, stem, old_label, new_label, node_id,
):
    from ComfyTV import db
    from ComfyTV.runners import workflow_db as wdb
    from ComfyTV.runners.base import RunnerContext, RunnerRegistry
    from ComfyTV.runners.local_comfy import LocalComfyUIRunner, prepare_workflow

    source = tmp_path / "shipped"
    mirror = tmp_path / "mirror"
    monkeypatch.setattr(wdb.seed, "_LEGACY_WORKFLOWS_DIR", source)
    monkeypatch.setattr(wdb.seed, "_WORKFLOWS_DIR", mirror)
    monkeypatch.setattr(wdb.convert, "build_object_info", lambda: {"GeminiNanoBanana3": nano_schema()})
    rel_path = Path(kind, f"{stem}.json")
    workflow_path = ROOT / "workflows" / rel_path
    (source / kind).mkdir(parents=True)
    (source / rel_path).write_bytes(workflow_path.read_bytes())
    source_preset = source / kind / f"{stem}_preset.json"
    source_preset.write_text(json.dumps({"label": new_label}), encoding="utf-8")

    wdb.seed_workflows_from_disk((kind,))
    workflow_id = wdb.get_workflow_config(kind, new_label)["id"]
    with db.get_session() as session:
        row = session.get(db.Workflow, workflow_id)
        row.label = old_label
        row.is_favorite = True
        row.api_json = json.dumps({node_id: {"class_type": "GeminiNanoBanana2V2", "inputs": {}}})
        session.commit()

    source_preset.write_bytes(workflow_path.with_name(f"{stem}_preset.json").read_bytes())
    wdb.seed_workflows_from_disk((kind,))
    config = wdb.get_workflow_config(kind, new_label)
    assert config["id"] == workflow_id
    assert config["meta"]["image_panel"] == "nanobanana3"
    with db.get_session() as session:
        assert session.get(db.Workflow, workflow_id).is_favorite
    assert [(row["kind"], row["label"]) for row in wdb.list_workflows()] == [(kind, new_label)]

    registry = RunnerRegistry()
    registry.register(LocalComfyUIRunner(f"{kind}/{new_label}", new_label, {kind}))
    runner = registry.by_label(old_label, kind)
    assert runner is not None
    upstream = {"images": ["/view?filename=reference.png&type=input"]}
    ctx = RunnerContext(kind, main_prompt="restored prompt", upstream=upstream,
                        options={"resolution": "2K", "aspect_ratio": "16:9", "seed": 32})
    prompt, result, _ = prepare_workflow(runner.id, runner.kinds, ctx)
    assert prompt[node_id]["class_type"] == "GeminiNanoBanana3"
    inputs = prompt[node_id]["inputs"]
    assert inputs["resolution"] == "2K"
    assert inputs["resolution.aspect_ratio"] == "16:9"
    assert "resolution.width" not in inputs and "resolution.height" not in inputs
    assert inputs["seed"] == 32
    assert result == {"type": "ui_save_batch", "node": "15" if kind == "image" else "9"}

    ctx.options.update(resolution="custom", width=1920, height=1024)
    prompt, _, _ = prepare_workflow(runner.id, runner.kinds, ctx)
    inputs = prompt[node_id]["inputs"]
    assert inputs["resolution"] == "custom"
    assert inputs["resolution.width"] == 1920 and inputs["resolution.height"] == 1024
    assert "resolution.aspect_ratio" not in inputs


def test_image_stage_schemas_accept_nano3_sizes_without_removing_legacy_sizes():
    from ComfyTV.nodes.stages.common.constants import RESOLUTIONS
    from ComfyTV.nodes.stages.generators import BatchImageStage, ImageStage

    for stage in (ImageStage, BatchImageStage):
        combo = next(item for item in stage.define_schema().kw["inputs"] if item.args == ("resolution",))
        assert set(combo.kw["options"]) == {*RESOLUTIONS, "8K", "custom"}
