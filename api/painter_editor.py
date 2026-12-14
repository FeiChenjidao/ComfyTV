import asyncio
import re
import uuid
from pathlib import Path

import folder_paths
from aiohttp import web
from PIL import Image, ImageChops, ImageOps
from PIL.PngImagePlugin import PngInfo

from ._common import routes
from ..runners._media_paths import path_to_view_url, view_url_to_path
from ..runners._painter_edit import PAINTED_REFERENCE_KEY, painter_coverage, painter_mask_path


_EDITOR_IMAGE = re.compile(r"(?:clipspace/)?clipspace-painted-masked-(\d+)\.png(?: \[input\])?")


def _source(url):
    if not isinstance(url, str) or not url.startswith(("/view?", "/api/view?")):
        raise ValueError("Connect a locally stored ComfyUI image first.")
    path = view_url_to_path(url)
    if path is None:
        raise ValueError("The source image could not be found.")
    with Image.open(path) as image:
        return ImageOps.exif_transpose(image).convert("RGBA")


def _save(image, storage, suffix, *, pnginfo=None):
    root = Path(folder_paths.get_directory_by_type(storage)).resolve()
    directory = root / "comfytv" / "painter"
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / f"{uuid.uuid4().hex}-{suffix}.png"
    image.save(path, pnginfo=pnginfo)
    return path_to_view_url(path, storage), f"comfytv/painter/{path.name} [{storage}]"


def prepare_editor(source_url, mask_data):
    image = _source(source_url)
    coverage = Image.new("L", image.size)
    if mask_data:
        path = painter_mask_path(mask_data)
        if path is None:
            raise ValueError("The saved mask could not be found.")
        coverage = painter_coverage(path, image.size)
    # The host reads the RGB and inverted mask alpha as independent layers.
    # The actual source alpha is kept on the stage's original image.
    image.putalpha(ImageOps.invert(coverage))
    url, _ = _save(image, "temp", "editor")
    return {"url": url}


def _paint_coverage(alpha):
    import numpy as np
    from scipy.ndimage import binary_fill_holes

    # Fill closed outlines while retaining the opacity of the strokes themselves.
    stroke = np.asarray(alpha) > 0
    interior = binary_fill_holes(stroke) & ~stroke
    return ImageChops.lighter(alpha, Image.fromarray(interior.astype(np.uint8) * 255))


def finish_editor(source_url, saved, mode="inpaint"):
    if mode not in ("erase", "inpaint"):
        raise ValueError("Unknown painter mode.")
    match = _EDITOR_IMAGE.fullmatch(saved) if isinstance(saved, str) else None
    if match is None:
        raise ValueError("The official editor did not return a saved mask image.")
    image = _source(source_url)
    path = painter_mask_path(saved)
    if path is None:
        raise ValueError("The official editor's saved image could not be found.")
    coverage = painter_coverage(path, image.size)
    overlay = Image.new("RGBA", image.size, (255, 31, 50, 0))
    overlay.putalpha(coverage.point(lambda value: round(value * .65)))
    preview = Image.alpha_composite(image, overlay)
    metadata = None
    if mode == "inpaint":
        paint = path.with_name(f"clipspace-paint-{match[1]}.png")
        if paint.is_file():
            with Image.open(paint) as layer:
                painted = layer.convert("RGBA").resize(image.size, Image.Resampling.BILINEAR)
            alpha = painted.getchannel("A")
            if alpha.getbbox():
                if not coverage.getbbox():
                    coverage = _paint_coverage(alpha)
                preview = Image.alpha_composite(preview, painted)
                # Store the guide in RGB and the independent edit coverage in alpha.
                reference = Image.alpha_composite(image.convert("RGB").convert("RGBA"), overlay)
                image = Image.alpha_composite(reference, painted)
                metadata = PngInfo()
                metadata.add_text(PAINTED_REFERENCE_KEY, "1")
    # Keep fully cleared editor sessions too, so reopening loads the saved layers.
    if not coverage.getbbox():
        return {"mask": "", "editor": saved, "preview": ""}
    preview_url, _ = _save(preview, "input", "marked")
    image.putalpha(ImageOps.invert(coverage))
    _, mask = _save(image, "input", "mask", pnginfo=metadata)
    return {"mask": mask, "editor": saved, "preview": preview_url}


@routes.post("/comfytv/painter/prepare")
async def prepare(request):
    try:
        data = await request.json()
        if not isinstance(data, dict):
            raise ValueError("Expected an object with the source and mask.")
        return web.json_response(await asyncio.to_thread(prepare_editor, data["source"], data.get("mask")))
    except (TypeError, KeyError, ValueError, OSError, RuntimeError) as error:
        return web.json_response({"error": str(error)}, status=400)


@routes.post("/comfytv/painter/finish")
async def finish(request):
    try:
        data = await request.json()
        if not isinstance(data, dict):
            raise ValueError("Expected an object with the source and saved editor image.")
        return web.json_response(await asyncio.to_thread(finish_editor, data["source"], data["image"], data.get("mode", "inpaint")))
    except (TypeError, KeyError, ValueError, OSError, RuntimeError) as error:
        return web.json_response({"error": str(error)}, status=400)
