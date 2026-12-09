"""Contracts captured from ComfyUI's /object_info on 2026-12-01.

The fixture contains editable inputs only, including every DynamicCombo branch.
No running ComfyUI or paid provider calls are required.
These fixtures verify adapter schemas, not provider support. Provider policy
checks below intentionally keep deprecated fields pinned rather than exposed.
"""

import json
import runpy
from pathlib import Path
from types import SimpleNamespace

import pytest

from ComfyTV.runners.workflow_db.config import _node_widget_meta

ROOT = Path(__file__).resolve().parent.parent
SCHEMAS = json.loads((ROOT / "tests/fixtures/model_partner_inputs.json").read_text(encoding="utf-8"))


def schema_input(name, spec):
    io_type, props = spec
    attrs = dict(props)
    if io_type == "COMFY_DYNAMICCOMBO_V3":
        attrs["options"] = [
            SimpleNamespace(key=option["key"], inputs=[
                schema_input(key, value) for key, value in option["inputs"].items()
            ])
            for option in props["options"]
        ]
    return SimpleNamespace(id=name, get_io_type=lambda: io_type, **attrs)


@pytest.mark.parametrize("node_type", SCHEMAS)
def test_model_metadata_preserves_actual_schema(node_type, comfy_nodes):
    inputs = [schema_input(name, spec) for name, spec in SCHEMAS[node_type].items()]
    comfy_nodes.NODE_CLASS_MAPPINGS[node_type] = SimpleNamespace(
        define_schema=lambda: SimpleNamespace(inputs=inputs),
    )
    meta = {row["name"]: row for row in _node_widget_meta(node_type)}
    for name, (io_type, props) in SCHEMAS[node_type].items():
        if io_type != "COMFY_DYNAMICCOMBO_V3":
            continue
        assert meta[name]["options"]["values"] == [option["key"] for option in props["options"]]
        for option in props["options"]:
            for child, (child_type, child_props) in option["inputs"].items():
                got = meta[f"{name}.{child}"]["options"]["dynamic_options"][option["key"]]
                assert got["type"] == child_type
                for key in ("default", "min", "max", "step", "advanced"):
                    if key in child_props:
                        assert got[key] == child_props[key]
                if child_type == "COMBO":
                    assert got["values"] == child_props["options"]


@pytest.mark.parametrize("stem", ["tripo", "tripo-p2", "meshy-multi", "rodin-gen25"])
def test_every_shipped_model_control_has_an_executable_binding(stem):
    workflow = json.loads((ROOT / f"workflows/model/{stem}.json").read_text(encoding="utf-8"))
    preset = json.loads((ROOT / f"workflows/model/{stem}_preset.json").read_text(encoding="utf-8"))
    constants = runpy.run_path(str(ROOT / "nodes/stages/common/constants.py"))
    for node in workflow["nodes"]:
        if node["type"] not in SCHEMAS:
            continue
        bindings = preset["inputs"][str(node["id"])]

        def check(fields, prefix=""):
            for name, (kind, props) in fields.items():
                full = prefix + name
                assert full in bindings, f"{node['type']}.{full} is absent from the parameter contract"
                binding = bindings[full]
                assert binding["from"].startswith(("option:", "literal:"))
                if kind == "COMFY_DYNAMICCOMBO_V3":
                    for option in props["options"]:
                        check(option["inputs"], full + ".")
                if binding["from"] == "option:texture_quality":
                    assert set(props["options"]) <= set(constants["MODEL3D_TEXTURE_QUALITIES"])
                if full.rsplit(".", 1)[-1] == "texture_seed":
                    assert binding["from"] == "option:texture_seed"
                if full.rsplit(".", 1)[-1] == "model_seed":
                    assert binding["from"] == "option:seed"
        check(SCHEMAS[node["type"]])


@pytest.mark.parametrize("version", ["meshy-7.5", "meshy-7.1", None])
def test_meshy_model_version_passes_stage_validation_and_reaches_both_branches(version):
    from ComfyTV.nodes.stages.generators import Model3DStage
    from ComfyTV.runners._workflow_mutate import _apply_overrides
    from ComfyTV.runners._workflow_resolve import _Resolver
    from ComfyTV.runners.base import RunnerContext

    schema = Model3DStage.define_schema()
    model_version = next(item for item in schema.kw["inputs"]
                         if item.args and item.args[0] == "model_version")
    assert (version or "meshy-7.5") in model_version.kw["options"]

    preset = json.loads((ROOT / "workflows/model/meshy-multi_preset.json").read_text(encoding="utf-8"))
    ctx = RunnerContext(kind="model", upstream={"images": ["/view?filename=source.png&type=input"]},
                        options={"model_version": version} if version else {})
    workflow = {key: {"inputs": {}} for key in preset["inputs"]}
    _apply_overrides(workflow, preset, _Resolver(preset, ctx))
    for node_id in ("1", "2"):
        assert workflow[node_id]["inputs"]["model"] == (version or "meshy-7.5")


def test_meshy_saved_workflow_defaults_to_75_in_both_branches():
    workflow = json.loads((ROOT / "workflows/model/meshy-multi.json").read_text(encoding="utf-8"))
    mesh_nodes = [node for node in workflow["nodes"]
                  if node["type"] in ("MeshyImageToModelNode", "MeshyMultiImageToModelNode")]
    assert len(mesh_nodes) == 2
    for node in mesh_nodes:
        assert node["widgets_values"][0] == "meshy-7.5"
        assert node["widgets_values_named"]["model"] == "meshy-7.5"


def test_meshy_deprecated_symmetry_is_not_an_editable_option():
    # Meshy's image and multi-image API docs mark symmetry_mode deprecated:
    # https://docs.meshy.ai/en/api/image-to-3d
    # https://docs.meshy.ai/en/api/multi-image-to-3d
    # The native ComfyUI schema still requires it, so pin its neutral value.
    from ComfyTV.runners._workflow_mutate import _apply_overrides
    from ComfyTV.runners._workflow_resolve import _Resolver
    from ComfyTV.runners.base import RunnerContext

    preset = json.loads((ROOT / 'workflows/model/meshy-multi_preset.json').read_text(encoding='utf-8'))
    ctx = RunnerContext(kind='model', upstream={'images': ['/view?filename=source.png&type=input']},
                        options={'symmetry_mode': 'on', 'pose_mode': 'T-pose'})
    workflow = {key: {'inputs': {}} for key in preset['inputs']}
    _apply_overrides(workflow, preset, _Resolver(preset, ctx))
    for node in ('1', '2'):
        assert preset['inputs'][node]['symmetry_mode'] == {'from': 'literal:auto'}
        assert workflow[node]['inputs']['symmetry_mode'] == 'auto'
        # pose_mode is still a public API option (character A/T poses).
        assert preset['inputs'][node]['pose_mode']['from'] == 'option:pose_mode'
        assert workflow[node]['inputs']['pose_mode'] == 'T-pose'


def test_model_and_texture_seeds_reach_separate_backend_inputs():
    from ComfyTV.runners._workflow_mutate import _apply_overrides
    from ComfyTV.runners._workflow_resolve import _Resolver
    from ComfyTV.runners.base import RunnerContext

    for stem, prefix in [("tripo", ""), ("tripo-p2", "model.")]:
        preset = json.loads((ROOT / f"workflows/model/{stem}_preset.json").read_text(encoding="utf-8"))
        ctx = RunnerContext(kind="model", main_prompt="", upstream={}, options={
            "seed": 123, "texture_seed": 456, "texture_quality": "none",
        })
        ctx.upstream["images"] = ["/view?filename=model.png&type=input"]
        workflow = {key: {"inputs": {}} for key in preset["inputs"]}
        _apply_overrides(workflow, preset, _Resolver(preset, ctx))
        for node_id in ("47", "48"):
            assert workflow[node_id]["inputs"][prefix + "model_seed"] == 123
            assert workflow[node_id]["inputs"][prefix + "texture_seed"] == 456
            if stem == "tripo-p2":
                assert workflow[node_id]["inputs"]["model.texture"] == "none"
