from ._common import *  # noqa: F401, F403
from ...runners.tripo_retopology import retopologize_model
from ...runners.custom_io import autogrow_by_index


class ModelRefineStage(io.ComfyNode):
    """Provider-independent model processing; controls come from workflow bindings."""

    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="ComfyTV.ModelRefineStage",
            display_name="3D Model Refine",
            category="ComfyTV/3D/Refine",
            description="Refine an existing model using the selected workflow. "
                        "Parameters and provider are defined by the workflow.",
            inputs=[
                *_standard_stage_inputs(),
                io.Combo.Input("workflow", options=labels_for('model-refine') or [""],
                               default=default_for('model-refine')),
                COMFYTV_MODEL.Input("model"),
                _main_prompt_input(tooltip="Optional instructions for workflows that consume a prompt."),
                io.Autogrow.Input("images", template=_image_template(5)),
                _custom_params_input(),
            ],
            outputs=[COMFYTV_MODEL.Output("model")],
            is_output_node=True,
            hidden=[io.Hidden.unique_id],
        )

    @classmethod
    async def execute(cls, force_run_token=0, project_id="", parent_output_id=0,
                      workflow="", model="", main_prompt="", images=None, custom_params="{}"):
        if not (model or '').strip():
            raise ValueError("Connect a saved 3D model to the model input.")
        image_values = [
            str(value) if value not in (None, "") else None
            for value in autogrow_by_index(images, "image", len(FACE_IMAGE_NAMES))
        ]
        return await run_stage_workflow(
            cls, kind='model-refine', label=workflow, project_id=project_id,
            parent_output_id=parent_output_id, main_prompt=main_prompt,
            upstream={'models': [model], 'images': image_values},
            custom_params=custom_params,
        )


class ModelRetopologyStage(io.ComfyNode):
    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="ComfyTV.ModelRetopologyStage",
            display_name="3D Retopology (Tripo)",
            category="ComfyTV/3D/Refine",
            description="Import a generated model and rebuild its topology. "
                        "The current provider is Tripo through your Comfy.org account. "
                        "Triangles produce GLB; quads produce FBX.",
            inputs=[
                *_standard_stage_inputs(),
                COMFYTV_MODEL.Input("model"),
                io.Int.Input("face_limit", default=-1, min=-1, max=20000, step=1,
                             tooltip="-1: automatic. 500–20,000 triangles or 500–10,000 quads."),
                io.Boolean.Input("quad", default=False, tooltip="Output a quad mesh as FBX."),
                io.Boolean.Input("bake", default=True, tooltip="Bake source textures onto the new mesh."),
            ],
            outputs=[COMFYTV_MODEL.Output("model")],
            is_api_node=True,
            is_output_node=True,
            hidden=[io.Hidden.unique_id, io.Hidden.auth_token_comfy_org, io.Hidden.api_key_comfy_org],
        )

    @classmethod
    async def execute(cls, force_run_token=0, project_id="", parent_output_id=0,
                      model="", face_limit=-1, quad=False, bake=True):
        _emit_progress(cls, 0, 2, text="Tripo: import and retopology")
        payload = await retopologize_model(
            model, face_limit=face_limit, quad=quad, bake=bake, hidden=cls.hidden,
        )
        _emit_progress(cls, 2, 2, text="done")
        return _stage_emit_auto(cls, project_id=project_id, payload_str=payload,
                                parent_output_id=parent_output_id)
