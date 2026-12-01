"""Bridge a saved ComfyTV model URL to native ComfyUI 3D workflows."""

from comfy_api.latest import Types, io

from ..runners._media_paths import view_url_to_path


class ModelFile3D(io.ComfyNode):
    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="ModelFile3D",
            display_name="Model URL to 3D File",
            category="ComfyTV/Bridge",
            inputs=[io.String.Input("model", default="", tooltip="Saved ComfyUI /view URL.")],
            outputs=[io.File3DAny.Output(display_name="model_3d")],
        )

    @classmethod
    def execute(cls, model=""):
        source = view_url_to_path(model)
        if source is None or not source.is_file():
            raise ValueError("Connect a saved 3D model to the model input.")
        return io.NodeOutput(Types.File3D(str(source)))
