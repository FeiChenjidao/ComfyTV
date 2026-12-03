import json
import runpy
from pathlib import Path


WORKFLOWS_DIR = Path(__file__).resolve().parent.parent / "workflows"


def _shipped_json_paths() -> list[Path]:
    entries = []
    for raw in (WORKFLOWS_DIR / ".gitignore").read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if line.startswith("!") and line.endswith(".json"):
            entries.append(WORKFLOWS_DIR / line[1:])
    return entries


def _node_ids(workflow: dict) -> set[str]:
    nodes = workflow.get("nodes")
    if isinstance(nodes, list):
        return {
            str(node["id"])
            for node in nodes
            if isinstance(node, dict) and node.get("id") is not None
        }
    return {
        str(node_id)
        for node_id, node in workflow.items()
        if isinstance(node, dict) and "class_type" in node
    }


def _top_node_id(node_id) -> str:
    return str(node_id).split(":", 1)[0]


def _bound_defaults(value, binding: str):
    if isinstance(value, dict):
        if value.get("from") == binding and "default" in value:
            yield value["default"]
        for child in value.values():
            yield from _bound_defaults(child, binding)
    elif isinstance(value, list):
        for child in value:
            yield from _bound_defaults(child, binding)


def test_shipped_workflows_and_presets_are_paired_and_valid():
    shipped = _shipped_json_paths()
    shipped_set = set(shipped)
    workflows = [
        path for path in shipped
        if not path.name.endswith("_preset.json")
        and not path.name.endswith(".api.json")
    ]
    presets = [path for path in shipped if path.name.endswith("_preset.json")]

    assert shipped
    for path in shipped:
        assert path.is_file(), f"shipped workflow entry is missing: {path}"
        json.loads(path.read_text(encoding="utf-8"))

    for workflow in workflows:
        preset = workflow.with_name(f"{workflow.stem}_preset.json")
        assert preset in shipped_set, f"shipped workflow has no preset entry: {workflow}"

    for preset in presets:
        workflow = preset.with_name(f"{preset.stem.removesuffix('_preset')}.json")
        assert workflow in shipped_set, f"shipped preset has no matching workflow: {preset}"


def test_shipped_preset_node_references_exist():
    for preset_path in _shipped_json_paths():
        if not preset_path.name.endswith("_preset.json"):
            continue
        workflow_path = preset_path.with_name(
            f"{preset_path.stem.removesuffix('_preset')}.json"
        )
        preset = json.loads(preset_path.read_text(encoding="utf-8"))
        workflow = json.loads(workflow_path.read_text(encoding="utf-8"))
        node_ids = _node_ids(workflow)

        referenced: list[tuple[str, object]] = [
            ("input", node_id) for node_id in (preset.get("inputs") or {})
        ]
        result_node = (preset.get("result") or {}).get("node")
        if result_node is not None:
            referenced.append(("result", result_node))
        for rule in preset.get("prune_when_missing") or []:
            referenced.extend(("drop_node", node_id) for node_id in rule.get("drop_nodes") or [])
            for target in (rule.get("drop_inputs") or []) + (rule.get("drop_upstream_of") or []):
                referenced.append(("drop_target", target.get("node")))

        for source, node_id in referenced:
            assert _top_node_id(node_id) in node_ids, (
                f"{preset_path}: {source} references missing node {node_id}"
            )


def test_shipped_api_sidecars_match_gui_workflow_nodes():
    shipped = set(_shipped_json_paths())
    for api_path in shipped:
        if not api_path.name.endswith(".api.json"):
            continue
        workflow_path = api_path.with_name(api_path.name.removesuffix(".api.json") + ".json")
        assert workflow_path in shipped
        api = json.loads(api_path.read_text(encoding="utf-8"))
        workflow = json.loads(workflow_path.read_text(encoding="utf-8"))
        assert set(api) <= _node_ids(workflow)
        gui_types = {str(node["id"]): node["type"] for node in workflow["nodes"]}
        for node_id, node in api.items():
            assert node["class_type"] == gui_types[node_id]


def test_online_phase_one_and_two_workflows_use_partner_nodes():
    expected = {
        "text/online-gpt-text.json": "OpenAIChatNode",
        "storyboard/online-gpt-storyboard.json": "OpenAIChatNode",
        "material-estimate/online-gpt-material.json": "OpenAIChatNode",
        "shot-images/online-qwen-image-3.json": "QwenImageTextToImageApi",
        "audio/online-sonilo-music.json": "SoniloMusic15",
        "image-edit/online-qwen-image-3-edit.json": "QwenImageEditApi",
        "cutout/birefnet-cutout.json": "BriaRemoveImageBackground",
        "erase/lama-erase.json": "OpenAIGPTImageNodeV3",
    }
    local_loaders = {
        "CheckpointLoaderSimple", "UNETLoader", "CLIPLoader", "VAELoader",
        "UpscaleModelLoader", "LoadBackgroundRemovalModel", "INPAINT_LoadInpaintModel",
    }

    for relative, partner_node in expected.items():
        workflow = json.loads((WORKFLOWS_DIR / relative).read_text(encoding="utf-8"))
        node_types = {node["type"] for node in workflow["nodes"]}
        assert partner_node in node_types
        assert not node_types & local_loaders


def test_online_replacements_are_defaults_and_removed_workflows_stay_removed():
    defaults = [
        "text/online-gpt-text_preset.json",
        "storyboard/online-gpt-storyboard_preset.json",
        "material-estimate/online-gpt-material_preset.json",
        "shot-images/online-qwen-image-3_preset.json",
        "audio/online-sonilo-music_preset.json",
        "image-edit/online-qwen-image-3-edit_preset.json",
        "cutout/birefnet-cutout_preset.json",
        "erase/lama-erase_preset.json",
        "upscale/WaveSpeed（省钱超分）_preset.json",
    ]
    for relative in defaults:
        preset = json.loads((WORKFLOWS_DIR / relative).read_text(encoding="utf-8"))
        assert preset.get("is_default") is True

    wavespeed = json.loads(
        (WORKFLOWS_DIR / "upscale/WaveSpeed（省钱超分）_preset.json").read_text(
            encoding="utf-8"
        )
    )
    assert wavespeed["inputs"]["9"]["image"]["from"] == "upstream_image:annotated[0]"

    removed = [
        "cutout/qwen-image-2.1-cutout.json",
        "cutout/qwen-image-2.1-cutout_preset.json",
        "upscale/ultrasharp-4x.json",
        "upscale/ultrasharp-4x_preset.json",
    ]
    shipped = set(_shipped_json_paths())
    for relative in removed:
        path = WORKFLOWS_DIR / relative
        assert not path.exists()
        assert path not in shipped


def test_online_phase_two_dynamic_input_contracts():
    audio = json.loads(
        (WORKFLOWS_DIR / "audio/online-sonilo-music.api.json").read_text(
            encoding="utf-8"
        )
    )
    assert audio["2"]["inputs"]["duration"] == "custom"
    assert audio["2"]["inputs"]["duration.seconds"] == 120
    assert audio["3"]["inputs"]["format.quality"] == "V0"

    erase = json.loads(
        (WORKFLOWS_DIR / "erase/lama-erase.api.json").read_text(encoding="utf-8")
    )
    assert erase["9"]["inputs"]["model.markup"] == ["10", 0]
    assert erase["9"]["inputs"]["model.markup_alpha"] == ["11", 0]

    qwen_edit = json.loads(
        (WORKFLOWS_DIR / "image-edit/online-qwen-image-3-edit_preset.json").read_text(
            encoding="utf-8"
        )
    )
    assert qwen_edit["meta"]["mention_style"] == "qwen_api_tags"


def test_shipped_model_image_slot_roles_match_bindings():
    expected = {
        "meshy-multi_preset.json": ["front", "left", "back", "right"],
        "tripo_preset.json": ["front", "left", "back", "right"],
        "tripo-p2_preset.json": ["front", "left", "back", "right"],
        "rodin-gen25_preset.json": ["reference"] * 5,
        "hunyuan3d-3.6_preset.json": ["front", "left", "back", "right"],
        "hunyuan3d-3.6-text_preset.json": [],
    }
    for name, roles in expected.items():
        preset_path = WORKFLOWS_DIR / "model" / name
        preset = json.loads(preset_path.read_text(encoding="utf-8"))
        assert preset.get("meta", {}).get("model_image_slots") == roles

        bound_slots = set()
        for fields in (preset.get("inputs") or {}).values():
            for spec in fields.values():
                source = spec.get("from", "") if isinstance(spec, dict) else ""
                if source.startswith("upstream_image:annotated["):
                    bound_slots.add(int(source.rsplit("[", 1)[1].rstrip("]")))
        assert bound_slots == set(range(len(roles))), (
            f"{preset_path}: model_image_slots must match upstream image bindings"
        )


def test_shipped_model_workflows_declare_capability_and_input_profiles():
    expected = {
        "tripo_preset.json": ("tripo", 1, 4),
        "tripo-p2_preset.json": ("tripo", 1, 4),
        "meshy-multi_preset.json": ("meshy", 1, 4),
        "rodin-gen25_preset.json": ("rodin", 1, 5),
        "hunyuan3d-3.6_preset.json": ("hunyuan", 1, 4),
    }
    for name, (provider, minimum, maximum) in expected.items():
        preset = json.loads((WORKFLOWS_DIR / "model" / name).read_text(encoding="utf-8"))
        meta = preset.get("meta") or {}
        profile = meta.get("input_profile") or {}
        assert meta.get("operation") == "generate"
        assert meta.get("provider") == provider
        assert profile.get("kind") == "image_reference"
        assert profile.get("min_images") == minimum
        assert profile.get("max_images") == maximum
        assert profile.get("supports_single") is True
        assert profile.get("supports_multiview") is True


def test_model_stage_families_group_by_user_intent():
    meta_module = runpy.run_path(
        str(Path(__file__).resolve().parent.parent / "nodes/stages/common/meta.py")
    )
    STAGE_META = meta_module["STAGE_META"]

    assert STAGE_META["Model3DStage"]["family"] == "model-generate"
    assert STAGE_META["ModelRetopologyStage"]["family"] == "model-refine"
    assert STAGE_META["ModelRefineStage"]["workflow_kind"] == "model-refine"
    assert STAGE_META["ModelSmartUVStage"]["family"] == "model-uv"
    assert STAGE_META["MeshBakeMapsStage"]["family"] == "model-material"


def test_shipped_model_versions_are_valid_stage_values():
    constants_path = (
        Path(__file__).resolve().parent.parent
        / "nodes" / "stages" / "common" / "constants.py"
    )
    allowed = set(runpy.run_path(str(constants_path))["MODEL3D_MODEL_VERSIONS"])
    current_meshy_versions = {"meshy-7.1", "meshy-7", "meshy-6", "latest"}

    assert current_meshy_versions <= allowed
    for preset_path in (WORKFLOWS_DIR / "model").glob("*_preset.json"):
        preset = json.loads(preset_path.read_text(encoding="utf-8"))
        for default in _bound_defaults(preset, "option:model_version"):
            assert default in allowed, (
                f"{preset_path}: model_version default {default!r} is rejected "
                "by ComfyTV.Model3DStage"
            )


def test_tripo_35_version_and_upscale_match_both_generation_branches():
    workflow = json.loads((WORKFLOWS_DIR / "model/tripo.json").read_text(encoding="utf-8"))
    preset = json.loads((WORKFLOWS_DIR / "model/tripo_preset.json").read_text(encoding="utf-8"))
    for node_id in (47, 48):
        node = next(n for n in workflow["nodes"] if n["id"] == node_id)
        named = node["widgets_values_named"]
        assert node["widgets_values"][0] == named["model_version"] == "v3.5-20261108"
        assert node["widgets_values"][-1] is named["upscale"] is False
        assert any(i["name"] == "upscale" for i in node["inputs"])
        bindings = preset["inputs"][str(node_id)]
        assert bindings["model_version"]["default"] == named["model_version"]
        assert bindings["upscale"] == {"from": "option:upscale", "default": "false", "cast": "bool"}


def test_online_provider_model_defaults_match_gui_api_and_panel_bindings():
    expected = {
        "text/online-gpt-text": ("1", "gpt-6.2-sol"),
        "storyboard/online-gpt-storyboard": ("1", "gpt-6.2-sol"),
        "material-estimate/online-gpt-material": ("2", "gpt-6.2-sol"),
        "cutout/birefnet-cutout": ("22", "RMBG3"),
    }
    for stem, (node_id, model) in expected.items():
        gui = json.loads((WORKFLOWS_DIR / f"{stem}.json").read_text(encoding="utf-8"))
        api = json.loads((WORKFLOWS_DIR / f"{stem}.api.json").read_text(encoding="utf-8"))
        preset = json.loads((WORKFLOWS_DIR / f"{stem}_preset.json").read_text(encoding="utf-8"))
        node = next(n for n in gui["nodes"] if str(n["id"]) == node_id)
        assert node["widgets_values_named"]["model"] == api[node_id]["inputs"]["model"] == model
        assert model in node["widgets_values"]
        assert preset["inputs"][node_id]["model"] == {"from": "option:model", "default": model}


def test_tripo_p2_branch_selector_is_pinned_and_not_bound_as_model_version():
    preset_path = WORKFLOWS_DIR / "model" / "tripo-p2_preset.json"
    preset = json.loads(preset_path.read_text(encoding="utf-8"))

    for node_id in ("47", "48"):
        assert preset["inputs"][node_id]["model"] == {"from": "literal:P2"}

    assert not list(_bound_defaults(preset, "option:model_version"))
    assert preset["meta"]["option_enums"]["model_version"][0] == "v3.5-20261108"
    assert "P2" not in preset["meta"]["option_enums"]["model_version"]


def test_shipped_model_workflows_default_to_high_quality():
    def workflow(name: str) -> dict:
        path = WORKFLOWS_DIR / "model" / name
        return json.loads(path.read_text(encoding="utf-8"))

    def preset(name: str) -> dict:
        path = WORKFLOWS_DIR / "model" / name
        return json.loads(path.read_text(encoding="utf-8"))

    tripo = workflow("tripo.json")
    for node_id in (47, 48):
        node = next(node for node in tripo["nodes"] if node["id"] == node_id)
        assert node["widgets_values_named"]["texture_quality"] == "extreme"
        assert node["widgets_values_named"]["geometry_quality"] == "detailed"

    tripo_p2 = workflow("tripo-p2.json")
    for node_id in (47, 48):
        node = next(node for node in tripo_p2["nodes"] if node["id"] == node_id)
        assert node["widgets_values_named"]["model.texture"] == "extreme"
        assert node["widgets_values_named"]["model.face_limit"] == 50_000

    meshy = workflow("meshy-multi.json")
    for node_id in (1, 2):
        node = next(node for node in meshy["nodes"] if node["id"] == node_id)
        named = node["widgets_values_named"]
        assert named["should_remesh.target_polycount"] == 300_000
        assert named["should_texture.enable_pbr"] is True
        assert named["should_texture.texture_resolution"] == "8k"
        assert named["ultra_mode"] is True
    assert next(node for node in meshy["nodes"] if node["id"] == 2)[
        "widgets_values_named"
    ]["ultra_resolution"] == "4k"

    rodin = next(node for node in workflow("rodin-gen25.json")["nodes"] if node["id"] == 1)
    rodin_named = rodin["widgets_values_named"]
    assert rodin_named["mode"] == "Extreme-High"
    assert rodin_named["mode.mesh_faces"] == 2_000_000
    assert rodin_named["mode.is_micro"] is True
    assert rodin_named["texture_mode"] == "high"
    assert rodin_named["hd_texture"] is True
    assert rodin_named["addon_highpack"] is True
    assert rodin["widgets_values"][10:15] == [False, True, False, False, True]

    assert next(_bound_defaults(preset("tripo_preset.json"), "option:texture_quality")) == "extreme"
    assert next(_bound_defaults(preset("tripo_preset.json"), "option:geometry_quality")) == "detailed"
    assert next(_bound_defaults(preset("meshy-multi_preset.json"), "option:texture_resolution")) == "8k"
    assert next(_bound_defaults(preset("rodin-gen25_preset.json"), "option:mode")) == "Extreme-High"


def test_seedance_official_video_workflow_contract():
    workflow = json.loads(
        (WORKFLOWS_DIR / "video" / "seedance-2.5-official.json").read_text(
            encoding="utf-8"
        )
    )
    preset = json.loads(
        (WORKFLOWS_DIR / "video" / "seedance-2.5-official_preset.json").read_text(
            encoding="utf-8"
        )
    )

    assert {node["type"] for node in workflow["nodes"]} == {
        "LoadImage",
        "ByteDance2TextToVideoNode",
        "ByteDance2FirstLastFrameNode",
        "ComfySwitchNode",
        "SaveVideo",
    }
    nodes = {node["id"]: node for node in workflow["nodes"]}
    assert sum(node["type"] == "LoadImage" for node in workflow["nodes"]) == 2
    assert sum(
        node["type"] == "ByteDance2FirstLastFrameNode"
        for node in workflow["nodes"]
    ) == 2
    assert sum(node["type"] == "ComfySwitchNode" for node in workflow["nodes"]) == 2
    assert nodes[3]["inputs"][1]["link"] is None
    assert nodes[8]["inputs"][1]["link"] == 5
    assert preset["inputs"]["4"]["switch"]["cast"] == "transition_mode"
    assert preset["inputs"]["7"]["switch"]["cast"] == "bool"
    assert preset["inputs"]["2"]["model.resolution"]["cast"] == "lower"
    assert preset["meta"]["option_enums"]["mode"] == [
        "\u6587\u751f\u89c6\u9891", "\u56fe\u751f\u89c6\u9891", "\u9996\u5c3e\u5e27",
    ]
    assert preset["meta"]["option_enums"]["resolution"] == [
        "480P", "720P", "1080P", "4K",
    ]
    assert preset["inputs"]["1"]["image"] == {
        "from": "upstream_image:annotated[0]",
    }
    assert preset["inputs"]["6"]["image"] == {
        "from": "upstream_image:annotated[1]",
    }


def test_layer_separation_5_5_bindings_and_random_seeds(monkeypatch):
    from ComfyTV.runners._workflow_mutate import _apply_overrides
    from ComfyTV.runners._workflow_resolve import _Resolver
    from ComfyTV.runners.base import RunnerContext

    path = WORKFLOWS_DIR / "layer-separation" / "Seedream5.0Pro 图层分离.json"
    workflow = json.loads(path.read_text(encoding="utf-8"))
    preset = json.loads(path.with_name(f"{path.stem}_preset.json").read_text(encoding="utf-8"))
    node = next(node for node in workflow["nodes"] if node["id"] == 14)
    assert node["type"] == "ByteDanceSeedreamLayerSeparationNodeV2"
    assert node["widgets_values_named"]["model"] == "seedream 5.5"
    assert node["widgets_values_named"]["control_after_generate"] == "randomize"
    link = next(link for link in workflow["links"] if link[0] == 13)
    assert node["inputs"][link[4]]["name"] == "model.image"
    assert node["outputs"][5]["links"] == [29]

    seeds = iter([0, 2**31 - 1])

    def random_seed(low, high):
        assert (low, high) == (0, 2**31 - 1)
        return next(seeds)

    monkeypatch.setattr("ComfyTV.runners._workflow_resolve.random.randint", random_seed)
    for options, seed in [({}, 0), ({'size': '2K', 'max_images': 12, 'crop_layers': False}, 2**31 - 1)]:
        ctx = RunnerContext(
            kind='layer-separation', main_prompt='分离主体与背景',
            upstream={'images': ['/view?filename=input.png&type=input']}, options=options,
        )
        api = {'14': {'inputs': {}}, '15': {'inputs': {}}}
        _apply_overrides(api, preset, _Resolver(preset, ctx))
        values = api['14']['inputs']
        assert values['model'] == 'seedream 5.5'
        assert values['model.prompt'] == ctx.main_prompt
        assert values['model.seed'] == seed
        assert values['model.size'] == options.get('size', 'auto')
        assert values['model.max_images'] == options.get('max_images', 5)
        assert values['model.crop_layers'] == options.get('crop_layers', True)
