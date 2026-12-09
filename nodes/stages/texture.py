from ._common import *  # noqa: F401, F403
from ...runners.custom_io import autogrow_by_index


class ModelTextureStage(io.ComfyNode):
    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="ComfyTV.ModelTextureStage",
            display_name="Texture Model",
            category="ComfyTV/3D/Texture",
            search_aliases=["纹理化模型", "模型纹理化", "Meshy Texture", "Tripo Texture", "Hunyuan3D Texture"],
            description="Texture an existing model using Meshy, Tripo or Hunyuan3D. "
                        "Meshy requires its original Meshy task ID; Tripo imports a saved model "
                        "and requires a texture prompt; Hunyuan3D requires an FBX model.",
            inputs=[
                *_standard_stage_inputs(),
                io.Combo.Input("workflow", options=labels_for('model-texture') or [""],
                               default=default_for('model-texture')),
                COMFYTV_MODEL.Input("model", optional=True),
                io.String.Input("meshy_task_id", default="", optional=True,
                                tooltip="Original Meshy task ID. Required by Meshy workflows instead of a model file."),
                _main_prompt_input(tooltip="Describe the desired texture. Meshy accepts text OR a style image."),
                io.Autogrow.Input("images", template=_image_template(4)),
                _custom_params_input(),
            ],
            outputs=[COMFYTV_MODEL.Output("model")],
            is_output_node=True,
            hidden=[io.Hidden.unique_id],
        )

    @classmethod
    async def execute(cls, force_run_token=0, project_id="", parent_output_id=0,
                      workflow="", model="", meshy_task_id="", main_prompt="", images=None,
                      custom_params="{}"):
        image_values = [
            str(value) if value not in (None, "") else None
            for value in autogrow_by_index(images, "image", 4)
        ]
        # Required inputs are checked by the selected workflow's bindings, before
        # execution: Meshy uses a task ID while Tripo/Tencent use a saved model.
        return await run_stage_workflow(
            cls, kind='model-texture', label=workflow, project_id=project_id,
            parent_output_id=parent_output_id, main_prompt=main_prompt,
            upstream={'models': [model], 'images': image_values},
            options={'meshy_task_id': meshy_task_id.strip()} if meshy_task_id.strip() else None,
            custom_params=custom_params,
        )
