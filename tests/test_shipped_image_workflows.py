import json
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[1]


def _workflow(relative_path: str) -> dict:
    return json.loads((ROOT / relative_path).read_text(encoding="utf-8"))


def _node(workflow: dict, node_id: int) -> dict:
    return next(node for node in workflow["nodes"] if node["id"] == node_id)


def _assert_link_slots_match_inputs(workflow: dict, node: dict) -> None:
    links = {link[0]: link for link in workflow["links"]}
    for slot, node_input in enumerate(node.get("inputs", [])):
        link_id = node_input.get("link")
        if link_id is None:
            continue
        link = links[link_id]
        assert link[3] == node["id"]
        assert link[4] == slot


def test_gpt_image_workflow_uses_v3_and_batch_loop() -> None:
    workflow = _workflow("workflows/image/GPT_Image_2.6.json")
    node = _node(workflow, 280)

    assert node["type"] == "OpenAIGPTImageNodeV3"
    assert node["widgets_values_named"]["model"] == "gpt-image-2.6-flare"
    assert node["widgets_values_named"]["model.complexity"] == "high"
    assert any(item["type"] == "ComfyTV.BatchLoop" for item in workflow["nodes"])
    _assert_link_slots_match_inputs(workflow, node)


def test_photoshop_workflows_use_current_image_models() -> None:
    for relative_path in (
        "workflows/image/PS_NanoBanana_GPTImage.json",
        "dist/PS_NanoBanana_GPTImage.json",
    ):
        workflow = _workflow(relative_path)
        nano = _node(workflow, 3)
        gpt = _node(workflow, 24)

        assert nano["type"] == "GeminiNanoBanana3"
        assert nano["widgets_values_named"]["resolution"] == "2K"
        assert nano["widgets_values_named"]["thinking_level"] == "MEDIUM"
        assert gpt["type"] == "OpenAIGPTImageNodeV3"
        assert gpt["widgets_values_named"]["model"] == "gpt-image-2.6-flare"
        _assert_link_slots_match_inputs(workflow, gpt)


def test_photoshop_workflow_is_hidden_from_image_stage() -> None:
    preset = _workflow("workflows/image/PS_NanoBanana_GPTImage_preset.json")
    assert preset["label"] == "PS_NanoBanana_GPTImage"
    assert preset["is_hidden"] is True


def test_seedream_5_5_workflow_uses_official_options_and_batch_loop() -> None:
    workflow = _workflow("workflows/image/Seedream_5.5.json")
    preset = _workflow("workflows/image/Seedream_5.5_preset.json")
    node = _node(workflow, 280)

    assert node["type"] == "ByteDanceSeedreamNodeV3"
    assert node["widgets_values_named"]["model"] == "seedream 5.5"
    assert node["widgets_values_named"]["model.size_preset"] == "Custom"
    assert preset["meta"]["image_panel"] == "seedream"
    assert preset["inputs"]["280"]["model"]["from"] == "option:model"
    assert preset["inputs"]["280"]["model.size_preset"]["from"] == "option:size_preset"
    assert preset["inputs"]["280"]["model.width"]["from"] == "option:width"
    assert preset["inputs"]["280"]["model.height"]["from"] == "option:height"
    assert preset["inputs"]["280"]["model.background"]["from"] == "option:background"
    assert len(preset["prune_when_missing"]) == 3
    assert any(item["type"] == "ComfyTV.BatchLoop" for item in workflow["nodes"])
    _assert_link_slots_match_inputs(workflow, node)


def test_gpt_inpaint_uses_v3_with_aligned_annotation_and_alpha() -> None:
    workflow = _workflow("workflows/inpaint/GPT局部重绘.json")
    node = _node(workflow, 10)

    assert node["type"] == "OpenAIGPTImageNodeV3"
    assert node["widgets_values_named"]["model"] == "gpt-image-2.6-flare"
    assert node["widgets_values_named"]["model.complexity"] == "high"
    linked = _linked_inputs(workflow, node)
    assert linked["model.images.image_1"] == (1, 0)
    assert linked["model.markup"] == (201, 0)
    assert linked["model.markup_alpha"] == (202, 0)
    assert linked["model.prompt"] == (13, 0)
    _assert_painted_reference(workflow, 1, 4)
    _assert_link_slots_match_inputs(workflow, node)


def _linked_inputs(workflow, node):
    links = {link[0]: link for link in workflow["links"]}
    return {field["name"]: tuple(links[field["link"]][1:3]) for field in node["inputs"] if field["link"] is not None}


def _assert_painted_reference(workflow, source, mask):
    assert _node(workflow, 201)["type"] == "ImageCompositeMasked"
    assert _linked_inputs(workflow, _node(workflow, 201)) == {
        "destination": (source, 0), "source": (203, 0), "mask": (202, 0),
    }
    assert _node(workflow, 203)["widgets_values_named"]["color"] == 0xFF0000
    assert _node(workflow, 202)["type"] == "ResizeImageMaskNode"
    assert _linked_inputs(workflow, _node(workflow, 202)) == {
        "input": (mask, 0), "resize_type.match": (source, 0),
    }


def test_nano3_inpaint_uses_original_and_marked_reference():
    workflow = _workflow("workflows/inpaint/Nanobanana 局部重绘.json")
    linked = _linked_inputs(workflow, _node(workflow, 101))
    assert linked == {"images.image_1": (17, 0), "images.image_2": (201, 0), "prompt": (105, 0)}
    _assert_painted_reference(workflow, 17, 100)


@pytest.mark.parametrize("previous,expected,complexity", [
    ("gpt-image-2", "gpt-image-2.6-flare", "high"),
    ("gpt-image-2.5-flare", "gpt-image-2.5-flare", None),
])
def test_gpt_inpaint_model_options_survive_v3_upgrade(previous, expected, complexity):
    from ComfyTV.runners._workflow_mutate import _apply_model_compatibility

    inputs = {"model": previous, "model.complexity": "high"}
    _apply_model_compatibility({"10": {"class_type": "OpenAIGPTImageNodeV3", "inputs": inputs}})
    assert inputs.get("model") == expected
    assert inputs.get("model.complexity") == complexity


def test_online_erase_sends_annotated_source_and_separate_alpha_in_gui_and_api() -> None:
    workflow = _workflow("workflows/erase/lama-erase.json")
    links = {link[0]: link for link in workflow["links"]}
    gui_prompt = {}
    for node in workflow["nodes"]:
        _assert_link_slots_match_inputs(workflow, node)
        inputs = dict(node.get("widgets_values_named", {}))
        for field in node["inputs"]:
            if field.get("link") is not None:
                link = links[field["link"]]
                inputs[field["name"]] = [str(link[1]), link[2]]
        gui_prompt[str(node["id"])] = {"class_type": node["type"], "inputs": inputs}

    for prompt in (gui_prompt, _workflow("workflows/erase/lama-erase.api.json")):
        assert prompt["2"]["inputs"]["channel"] == "alpha"
        gpt_inputs = prompt["9"]["inputs"]
        assert gpt_inputs["model.images.image_1"] == ["1", 0]
        assert gpt_inputs["model.markup"] == ["10", 0]
        assert gpt_inputs["model.markup_alpha"] == ["11", 0]
        assert prompt["10"] == {"class_type": "ImageCompositeMasked", "inputs": {
            "destination": ["1", 0], "source": ["12", 0], "mask": ["11", 0],
            "x": 0, "y": 0, "resize_source": True,
        }}
        assert prompt["11"]["class_type"] == "ResizeImageMaskNode"
        assert prompt["11"]["inputs"]["input"] == ["2", 0]
        assert prompt["11"]["inputs"]["resize_type.match"] == ["1", 0]
        assert prompt["12"]["inputs"]["color"] == 0xFF0000


def test_nanobanana_workflows_use_native_3_schema() -> None:
    for relative_path, node_id in (
        ("workflows/image/NanoBanana 2.1.json", 17),
        ("workflows/inpaint/Nanobanana 局部重绘.json", 101),
    ):
        node = _node(_workflow(relative_path), node_id)
        assert node["type"] == "GeminiNanoBanana3"
        assert "model" not in node["widgets_values_named"]
        assert "temperature" not in node["widgets_values_named"]
        assert "top_p" not in node["widgets_values_named"]
        assert node["outputs"][0]["shape"] == 6
        _assert_link_slots_match_inputs(_workflow(relative_path), node)
        assert node["widgets_values_named"]["thinking_level"] == "MEDIUM"
