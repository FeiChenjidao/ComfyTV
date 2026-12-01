from ._common import *  # noqa: F401, F403
from ...runners.tripo_smart_uv import unwrap_model_uv


class ModelSmartUVStage(io.ComfyNode):
    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="ComfyTV.ModelSmartUVStage",
            display_name="3D UV Processing",
            category="ComfyTV/3D/UV",
            search_aliases=["智能 UV", "智能UV", "Tripo Smart UV", "UV Unwrap", "UV 展开"],
            description="Re-unwrap a model with Tripo Smart UV and output its UV atlas. "
                        "Accepts up to 80,000 equivalent triangles (a quad counts as two). "
                        "Uses the paid Tripo API through your Comfy.org account.",
            inputs=[
                *_standard_stage_inputs(),
                COMFYTV_MODEL.Input("model"),
                io.Boolean.Input("bake", default=True,
                                 tooltip="Bake existing textures onto the new UV layout. "
                                         "Off returns geometry and UVs without colour textures."),
            ],
            outputs=[
                COMFYTV_MODEL.Output("model"),
                COMFYTV_IMAGE.Output("uv_atlas"),
            ],
            is_api_node=True,
            is_output_node=True,
            hidden=[io.Hidden.unique_id, io.Hidden.auth_token_comfy_org, io.Hidden.api_key_comfy_org],
        )

    @classmethod
    async def execute(cls, force_run_token=0, project_id="", parent_output_id=0,
                      model="", bake=True):
        _emit_progress(cls, 0, 2, text="Tripo: import and Smart UV")
        payload, atlas = await unwrap_model_uv(model, bake=bake, hidden=cls.hidden)
        return _stage_emit_auto(
            cls, project_id=project_id, payload_str=payload,
            parent_output_id=parent_output_id, picked_payload=atlas,
            params={"bake": bake, "uv_atlas": atlas},
        )
