"""FFmpeg scene renderer; deliberately independent of ComfyUI for regression tests."""
from __future__ import annotations

import json
import math
import os
from pathlib import Path
import subprocess
import tempfile
from fractions import Fraction
from functools import lru_cache

from .fast_black import find_ffmpeg as find_comfytv_ffmpeg, find_ffprobe

REVISION = "transparent-layers-1.2.1"
VP8_CODEC = ["-an", "-c:v", "libvpx", "-pix_fmt", "yuva420p", "-auto-alt-ref", "0"]
VP8_OPTIONS = ["-deadline", "good", "-cpu-used", "2", "-threads", "8",
               "-metadata:s:v:0", "alpha_mode=1"]
ENCODING = [*VP8_CODEC, "-crf", "0", "-b:v", "0", "-qmin", "0", "-qmax", "0", *VP8_OPTIONS]
CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def find_ffmpeg():
    return find_comfytv_ffmpeg("")


def capture(command):
    result = subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                            creationflags=CREATE_NO_WINDOW)
    if result.returncode:
        raise RuntimeError(result.stderr.decode("utf-8", "replace")[-5000:])
    return result.stdout


@lru_cache(maxsize=8)
def capabilities(ffmpeg):
    encoders = capture([ffmpeg, "-hide_banner", "-encoders"]).decode("utf-8", "replace")
    decoders = capture([ffmpeg, "-hide_banner", "-decoders"]).decode("utf-8", "replace")
    formats = capture([ffmpeg, "-hide_banner", "-h", "encoder=libvpx"]).decode("utf-8", "replace")
    if "libvpx " not in encoders or "libvpx " not in decoders or "yuva420p" not in formats:
        raise RuntimeError("FFmpeg 必须包含 libvpx VP8 解码器、编码器及 yuva420p 透明编码支持。")
    return capture([ffmpeg, "-version"]).decode("utf-8", "replace").splitlines()[0]


def probe(ffmpeg, path, count=False):
    demuxer = "png_pipe" if Path(path).suffix.lower() == ".png" else "matroska"
    cmd = [find_ffprobe(ffmpeg), "-v", "error", "-protocol_whitelist", "file", "-f", demuxer]
    if count:
        cmd += ["-count_frames"]
    cmd += ["-show_streams", "-show_format", "-of", "json", str(path)]
    data = json.loads(capture(cmd))
    streams = [s for s in data["streams"] if s.get("codec_type") == "video"]
    if not streams:
        raise ValueError("文件不包含视频或图片。")
    stream = streams[0]
    fps_string = stream.get("avg_frame_rate", "0/0")
    if fps_string == "0/0":
        fps_string = stream.get("r_frame_rate", "24/1")
    fps = Fraction(fps_string)
    if fps <= 0:
        raise ValueError("无法读取有效帧率。")
    duration = float(data.get("format", {}).get("duration", 0))
    frames = int(stream.get("nb_read_frames") or stream.get("nb_frames") or max(1, round(duration * fps)))
    return {"width": stream["width"], "height": stream["height"], "fps": float(fps),
            "fps_string": str(fps), "frames": frames, "duration": duration,
            "codec": stream["codec_name"], "raw": data}


def default_video():
    return {"id": "video", "kind": "video", "x": 0, "y": 0, "opacity": 1, "visible": True}


def integer(value, name, minimum=None):
    number = float(value)
    if not math.isfinite(number):
        raise ValueError(f"{name} 必须是有限数字。")
    result = math.floor(number + .5)
    if minimum is not None and result < minimum:
        raise ValueError(f"{name} 必须至少为 {minimum}。")
    return result


def scene(ffmpeg, video, layers_json, resolve=lambda x: Path(x), canvas=None):
    video = Path(video)
    info = probe(ffmpeg, video, count=True)
    if info["codec"] not in ("vp8", "vp9"):
        raise ValueError("第一版请使用 VP8 或 VP9 WebM 视频，确保正确读取透明通道。")
    if info["duration"] <= 0:
        raise ValueError("视频时长无效。")
    layers = json.loads(layers_json) if isinstance(layers_json, str) else layers_json
    if not isinstance(layers, list):
        raise ValueError("图层数据必须为数组。")
    if not layers:
        layers = [default_video()]
    if sum(l.get("kind") == "video" for l in layers) != 1:
        raise ValueError("场景必须恰好包含一个视频图层（可隐藏）。")
    normalized = []
    ids = set()
    for i, item in enumerate(layers):
        kind = item.get("kind")
        if kind not in ("video", "image"):
            raise ValueError("仅支持视频图层和 PNG 图片图层。")
        identifier = str(item.get("id", i))
        if identifier in ids:
            raise ValueError("图层 ID 不能重复。")
        ids.add(identifier)
        path = video if kind == "video" else Path(resolve(item.get("source", "")))
        if not path.is_file():
            raise FileNotFoundError(f"素材不存在：{path}")
        if kind == "image" and path.suffix.lower() != ".png":
            raise ValueError("图片图层只接受 PNG，以保留透明通道。")
        natural = info if kind == "video" else probe(ffmpeg, path)
        opacity = float(item.get("opacity", 1))
        if not math.isfinite(opacity) or not 0 <= opacity <= 1:
            raise ValueError("透明度必须在 0 到 1 之间。")
        normalized.append({"id": identifier, "kind": kind, "path": str(path),
                           "x": integer(item.get("x", 0), "X"), "y": integer(item.get("y", 0), "Y"),
                           "width": integer(item.get("width", natural["width"]), "宽度", 1),
                           "height": integer(item.get("height", natural["height"]), "高度", 1),
                           "natural_width": natural["width"], "natural_height": natural["height"],
                           "opacity": opacity, "visible": bool(item.get("visible", True))})
    canvas = json.loads(canvas) if isinstance(canvas, str) else canvas
    if canvas is None:
        canvas = {}
    if not isinstance(canvas, dict):
        raise ValueError("画布设置必须为对象。")
    dimensions = {}
    for axis in ("width", "height"):
        value = integer(canvas.get(axis, 0), "画布" + axis, 0)
        if value > 16383:
            raise ValueError("画布宽高不能超过 VP8 上限 16383 像素。")
        dimensions[axis] = value or info[axis]
        if dimensions[axis] > 16382:
            raise ValueError("画布宽高补齐偶数后不能超过 VP8 上限，请使用 16382 或更小尺寸。")
    return {"video": str(video), "info": info, "layers": normalized, "canvas": dimensions}


def inputs_and_graph(ffmpeg, state):
    """Return same two-layer filter graph as the reference when no transforms apply."""
    info = state["info"]
    canvas = state.get("canvas", info)
    width, height = canvas["width"], canvas["height"]
    fps = info["fps_string"]
    decoder = "libvpx" if info["codec"] == "vp8" else "libvpx-vp9"
    cmd = [ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-n",
           "-protocol_whitelist", "file", "-f", "matroska", "-c:v", decoder, "-i", state["video"]]
    visible = [l for l in state["layers"] if l["visible"] and l["opacity"] > 0]
    index = 1
    for layer in visible:
        if layer["kind"] == "image":
            cmd += ["-protocol_whitelist", "file", "-f", "image2", "-pattern_type", "none",
                    "-c:v", "png", "-loop", "1", "-framerate", fps, "-i", layer["path"]]
            index += 1
    image_index = iter(range(1, index))
    visible = [dict(l, input=0 if l["kind"] == "video" else next(image_index)) for l in visible]
    def identity(layer):
        return (layer["x"] == layer["y"] == 0 and layer["width"] == info["width"]
                and layer["height"] == info["height"] and layer["opacity"] == 1)
    pad = ""
    if width % 2 or height % 2:
        pad = ",pad=ceil(iw/2)*2:ceil(ih/2)*2:0:0:color=black@0"
    if (len(visible) == 2 and visible[0]["kind"] == "image" and visible[1]["kind"] == "video"
            and all(identity(l) for l in visible)
            and (width, height) == (info["width"], info["height"])):
        bg = visible[0]
        scale = (f"scale={bg['width']}:{bg['height']}:flags=lanczos," if
                 (bg["width"], bg["height"]) != (bg["natural_width"], bg["natural_height"]) else "")
        graph = (f"[1:v]{scale}format=rgba,setsar=1[bg];"
                 f"[bg][0:v]overlay=0:0:shortest=1:format=auto{pad},format=yuva420p[out]")
        return cmd, graph
    # Transparent master canvas; video still defines frame count even when hidden or reordered.
    cmd += ["-f", "lavfi", "-i", f"color=c=black@0.0:s={width}x{height}:r={fps},format=rgba"]
    graph = [f"[{index}:v]setsar=1[base]"]
    previous = "base"
    for i, layer in enumerate(visible):
        filters = ["format=rgba", "setsar=1"]
        if (layer["width"], layer["height"]) != (layer["natural_width"], layer["natural_height"]):
            filters += [f"scale={layer['width']}:{layer['height']}:flags=lanczos"]
        if layer["opacity"] != 1:
            filters += [f"colorchannelmixer=aa={layer['opacity']:.12g}"]
        graph += [f"[{layer['input']}:v]{','.join(filters)}[layer{i}]"]
        graph += [f"[{previous}][layer{i}]overlay={layer['x']}:{layer['y']}:shortest=0:format=auto[stack{i}]"]
        previous = f"stack{i}"
    graph += [f"[{previous}]null{pad},format=yuva420p[out]"]
    return cmd, ";".join(graph)


def run_cancelable(command, interrupt=lambda: None):
    process = None
    with tempfile.TemporaryFile() as errors:
        try:
            process = subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=errors,
                                       creationflags=CREATE_NO_WINDOW)
            while True:
                interrupt()
                try:
                    code = process.wait(timeout=.15)
                    break
                except subprocess.TimeoutExpired:
                    pass
            if code:
                errors.seek(0)
                raise RuntimeError("FFmpeg 执行失败：" + errors.read().decode("utf-8", "replace")[-5000:])
        finally:
            if process is not None and process.poll() is None:
                process.kill()
                process.wait()


def render(ffmpeg, state, output, interrupt=lambda: None):
    capabilities(ffmpeg)
    output = Path(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    if output.exists():
        raise FileExistsError(f"输出已存在：{output}")
    fd, temporary = tempfile.mkstemp(prefix=".layers-", suffix=".webm", dir=output.parent)
    os.close(fd)
    Path(temporary).unlink()
    try:
        cmd, graph = inputs_and_graph(ffmpeg, state)
        command = cmd + ["-filter_complex", graph, "-map", "[out]", *ENCODING,
                "-frames:v", str(state["info"]["frames"]), temporary]
        run_cancelable(command, interrupt)
        actual_frames = probe(ffmpeg, temporary, count=True)["frames"]
        if actual_frames != state["info"]["frames"] and "shortest=1" in graph:
            # Millisecond WebM timestamps can end just before the PNG clock's last tick.
            # Keep the historical graph when it works; otherwise hold the last video frame
            # and let the explicit source-frame limit stop the render.
            Path(temporary).unlink()
            command[command.index("-filter_complex") + 1] = graph.replace("shortest=1", "shortest=0")
            run_cancelable(command, interrupt)
            actual_frames = probe(ffmpeg, temporary, count=True)["frames"]
        if actual_frames != state["info"]["frames"]:
            raise RuntimeError(f"导出帧数不匹配：期望 {state['info']['frames']}，实际 {actual_frames}。")
        # Windows rename refuses replacement; elsewhere ensure callers allocate unique names.
        if output.exists():
            raise FileExistsError(f"输出已存在：{output}")
        os.rename(temporary, output)
    finally:
        Path(temporary).unlink(missing_ok=True)
    return output


def frame_png(ffmpeg, video, index, codec="vp8"):
    decoder = "libvpx" if codec == "vp8" else "libvpx-vp9"
    return capture([ffmpeg, "-nostdin", "-v", "error", "-protocol_whitelist", "file",
                    "-f", "matroska", "-c:v", decoder, "-i", str(video),
                    "-vf", f"select=eq(n\\,{int(index)})", "-frames:v", "1", "-fps_mode", "vfr",
                    "-f", "image2pipe", "-c:v", "png", "-pix_fmt", "rgba", "pipe:1"])
