import time

from ._common import *  # noqa: F401, F403
from ...runners.tripo_four_view import generate_four_views


class FourViewStage(io.ComfyNode):
    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="ComfyTV.FourViewStage",
            display_name="Four Views (Tripo)",
            category="ComfyTV/3D/Generate",
            search_aliases=["四视图", "四宫格", "Multi-view", "Tripo Image to Multiview"],
            description="Generate front, left, back and right views from one reference image "
                        "using the native Tripo Image to Multiview API. Preview all four views "
                        "in a grid and connect individual views to 3D generation. "
                        "Uses your Comfy.org account's paid Tripo service.",
            inputs=[*_standard_stage_inputs(), COMFYTV_IMAGE.Input("image")],
            outputs=[
                COMFYTV_IMAGES.Output("images"),
                COMFYTV_IMAGE.Output("front"), COMFYTV_IMAGE.Output("left"),
                COMFYTV_IMAGE.Output("back"), COMFYTV_IMAGE.Output("right"),
            ],
            is_api_node=True,
            is_output_node=True,
            hidden=[io.Hidden.unique_id, io.Hidden.auth_token_comfy_org, io.Hidden.api_key_comfy_org],
        )

    @classmethod
    async def execute(cls, force_run_token=0, project_id="", parent_output_id=0, image=""):
        started = time.perf_counter()
        _emit_progress(cls, 0, 1, text="Tripo: generating four views")
        payload, views = await generate_four_views(image, hidden=cls.hidden)
        return _stage_emit_auto(
            cls, project_id=project_id, parent_output_id=parent_output_id,
            payload_str=payload, extra_outputs=views,
            duration_ms=int((time.perf_counter() - started) * 1000),
        )
