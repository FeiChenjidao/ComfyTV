import asyncio
import hashlib
import json
from pathlib import Path
import uuid
from urllib.parse import urlencode

import folder_paths
import comfy.model_management
from comfy_api.latest import io
from aiohttp import web

from . import transparent_video_renderer as core
from .fast_black import media_path as resolve_view_url

COMFYTV_VIDEO = io.Custom("COMFYTV_VIDEO")


def media_path(value):
    if not isinstance(value, str) or not value.strip():
        raise ValueError("请选择视频或图片文件。")
    value = value.strip().strip('"')
    if Path(value).is_absolute():
        path = Path(value).resolve()
        roots = (Path(folder_paths.get_directory_by_type(kind)).resolve()
                 for kind in ("input", "output", "temp"))
        if not any(path.is_relative_to(root) for root in roots):
            raise ValueError("请上传素材或使用 ComfyUI 输入、输出或临时目录中的文件。")
    else:
        path = resolve_view_url(value)
    if path.suffix.lower() not in (".webm", ".png"):
        raise ValueError("仅支持 PNG 和 WebM。")
    if not path.is_file():
        raise FileNotFoundError(f"素材不存在：{path}")
    return path


def view_url(path, kind="output"):
    root = Path(folder_paths.get_directory_by_type(kind)).resolve()
    relative = Path(path).resolve().relative_to(root)
    return "/view?" + urlencode({"filename": relative.name, "subfolder": relative.parent.as_posix(), "type": kind})


def build_scene(source, layers_json, canvas_json="{}"):
    ffmpeg = core.find_ffmpeg()
    return ffmpeg, core.scene(ffmpeg, media_path(source), layers_json, media_path, canvas_json)


class TransparentVideoLayers(io.ComfyNode):
    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="TransparentVideoLayers", display_name="透明视频图层合成", category="ComfyTV/Video",
            description="可视化摆放 PNG 和透明视频，导出与参考流程一致的透明 VP8 WebM。",
            inputs=[
                COMFYTV_VIDEO.Input("video", display_name="ComfyTV 视频", optional=True),
                io.String.Input("video_source", default="", display_name="视频文件", dynamic_prompts=False),
                io.String.Input("layers_json", default="[]", multiline=True, dynamic_prompts=False),
                io.String.Input("filename_prefix", default="transparent_layers/composite", display_name="输出前缀", dynamic_prompts=False),
                io.String.Input("canvas_json", default="{}", optional=True, dynamic_prompts=False),
            ],
            outputs=[COMFYTV_VIDEO.Output("video", display_name="ComfyTV 视频"),
                     io.String.Output("webm_path", display_name="WEBM 文件路径")], is_output_node=True)

    @classmethod
    def fingerprint_inputs(cls, video=None, video_source="", layers_json="[]", canvas_json="{}", **kwargs):
        digest = hashlib.sha256(json.dumps([layers_json, canvas_json]).encode())
        sources = [video or video_source]
        if not sources[0]:
            # During graph change detection, a linked upstream output may not exist yet.
            return float("nan")
        sources += [l.get("source", "") for l in json.loads(layers_json) if l.get("kind") == "image"]
        for source in sources:
            path = media_path(source)
            stat = path.stat()
            digest.update(f"{path}:{stat.st_size}:{stat.st_mtime_ns}".encode())
        ffmpeg = core.find_ffmpeg()
        digest.update(f"{core.REVISION}:{ffmpeg}:{Path(ffmpeg).stat().st_mtime_ns}".encode())
        return digest.hexdigest()

    @classmethod
    def execute(cls, video=None, video_source="", layers_json="[]", filename_prefix="transparent_layers/composite",
                canvas_json="{}"):
        from comfy_api.latest import ui

        ffmpeg, state = build_scene(video or video_source, layers_json, canvas_json)
        root = Path(folder_paths.get_output_directory()).resolve()
        prefix = (root / filename_prefix).resolve()
        if not prefix.is_relative_to(root) or prefix == root:
            raise ValueError("输出前缀必须位于 ComfyUI output 目录内。")
        output = prefix.parent / f"{prefix.name}_{uuid.uuid4().hex[:12]}.webm"
        core.render(ffmpeg, state, output, comfy.model_management.throw_exception_if_processing_interrupted)
        relative = output.relative_to(root)
        return io.NodeOutput(view_url(output), str(output),
            ui=ui.PreviewVideo([ui.SavedResult(relative.name, relative.parent.as_posix(), io.FolderType.output)]))


def install_routes():
    from server import PromptServer
    server = getattr(PromptServer, "instance", None)
    if server is None:
        return

    def failure(error):
        return web.json_response({"error": str(error)}, status=400)

    @server.routes.get("/comfytv/transparent_layers/media")
    async def media(request):
        try:
            path = media_path(request.query.get("source", ""))
            return web.FileResponse(path)
        except Exception as error:
            return failure(error)

    @server.routes.post("/comfytv/transparent_layers/upload")
    async def upload(request):
        destination = None
        try:
            reader = await request.multipart()
            field = await reader.next()
            if not field or field.name != "file":
                raise ValueError("缺少上传文件。")
            suffix = Path(field.filename or "").suffix.lower()
            if suffix not in (".png", ".webm"):
                raise ValueError("仅支持 PNG 和 WebM。")
            destination = Path(folder_paths.get_input_directory()) / "transparent_layers" / f"{uuid.uuid4().hex}{suffix}"
            destination.parent.mkdir(parents=True, exist_ok=True)
            with destination.open("wb") as output:
                while chunk := await field.read_chunk(1024 * 1024):
                    output.write(chunk)
            info = await asyncio.to_thread(core.probe, core.find_ffmpeg(), destination)
            return web.json_response({"source": view_url(destination, "input"), "name": Path(field.filename).name,
                                      **{k: v for k, v in info.items() if k != "raw"}})
        except Exception as error:
            if destination:
                destination.unlink(missing_ok=True)
            return failure(error)

    @server.routes.post("/comfytv/transparent_layers/info")
    async def info(request):
        try:
            body = await request.json()
            path = media_path(body.get("source", ""))
            ffmpeg = core.find_ffmpeg()
            result = await asyncio.to_thread(core.probe, ffmpeg, path, path.suffix.lower() == ".webm")
            result.pop("raw", None)
            result["revision"] = core.REVISION
            return web.json_response(result)
        except Exception as error:
            return failure(error)

    @server.routes.post("/comfytv/transparent_layers/frame")
    async def frame(request):
        try:
            body = await request.json()
            source = media_path(body.get("source", ""))
            ffmpeg = core.find_ffmpeg()
            if source.suffix.lower() == ".png":
                return web.FileResponse(source)
            info = await asyncio.to_thread(core.probe, ffmpeg, source, True)
            index = max(0, min(int(body.get("frame", 0)), info["frames"] - 1))
            png = await asyncio.to_thread(core.frame_png, ffmpeg, source, index, info["codec"])
            return web.Response(body=png, content_type="image/png")
        except Exception as error:
            return failure(error)


install_routes()
