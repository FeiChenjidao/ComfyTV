import json
import uuid
from pathlib import Path
from typing import NamedTuple

import folder_paths
from PIL import Image, ImageChops, ImageDraw, ImageFont, ImageOps

from ._media_paths import path_to_view_url, view_url_to_path
from ._painter_edit import PAINTED_REFERENCE_KEY, painter_coverage, painter_mask_path
from ._workflow_resolve import _view_url_to_annotated


NUMBERED_MARKS_HINT = (
    "Numbers on the red marks identify individual edit locations. "
    "Follow instructions referring to those numbers and leave no marks or numbers in the result."
)
PAINTED_REFERENCE_HINT = (
    "Edit the clean source image. Use the annotated copy to locate the edit. "
    "A drawn outline refers to the area it encloses. Follow the user's request and "
    "remove all guide strokes from the result. Preserve the original framing and surrounding content."
)

_GUIDE_INPUTS = {
    "erase/Online GPT Erase": ("9", "model.markup", "model.prompt"),
    "inpaint/GPT局部重绘": ("10", "model.markup", "model.prompt"),
    "inpaint/NanoBanana 3 局部重绘": ("101", "images.image_2", "prompt"),
}


class PainterMarks(NamedTuple):
    labels: list[tuple[int, int, int, int]]
    size: tuple[int, int]
    reference_only: bool = False


def read_painter_labels(mask) -> PainterMarks:
    with Image.open(mask) as image:
        payload = image.info.get("comfytv-painter-labels")
        width, height = image.size
    if not isinstance(payload, str) or len(payload) > 32768:
        return PainterMarks([], (width, height))
    try:
        data = json.loads(payload)
    except ValueError:
        return PainterMarks([], (width, height))
    reference_only = isinstance(data, dict) and data.get("referenceOnly") is True
    if isinstance(data, dict):
        data = data.get("labels")
    if not isinstance(data, list):
        return PainterMarks([], (width, height))
    labels = []
    for entry in data:
        if not isinstance(entry, dict):
            continue
        mark = tuple(entry.get(key) for key in ("number", "x", "y", "radius"))
        if any(type(value) is not int for value in mark):
            continue
        number, x, y, radius = mark
        if 0 < number <= 99999 and 0 <= x < width and 0 <= y < height and 1 <= radius <= 200:
            labels.append(mark)
    return PainterMarks(labels, (width, height), reference_only)


def _marker_coverage(marks, size, *, margin=0):
    width, height = marks.size
    spots = Image.new("L", size, 0)
    draw = ImageDraw.Draw(spots)
    sx, sy = size[0] / width, size[1] / height
    for _, x, y, radius in marks.labels:
        radius += margin
        draw.ellipse(((x - radius) * sx, (y - radius) * sy, (x + radius) * sx, (y + radius) * sy), fill=255)
    return spots


def make_painter_guide(source, mask, marks, *, pack_alpha=False):
    with Image.open(source) as original:
        image = ImageOps.exif_transpose(original).convert("RGB")
    coverage = painter_coverage(mask, image.size)
    if marks.reference_only:
        coverage = ImageChops.lighter(coverage, _marker_coverage(marks, image.size))
    if coverage.getbbox() is None:
        raise RuntimeError("Paint over the area you want to edit before running.")
    labels, (width, height), _ = marks
    red = Image.new("RGB", image.size, (255, 0, 0))
    if labels:
        draw = ImageDraw.Draw(red)
        sx, sy = image.width / width, image.height / height
        for number, x, y, radius in labels:
            size = max(8, round(radius * min(sx, sy) * 1.2))
            draw.text((x * sx, y * sy), str(number), fill="white", anchor="mm",
                      font=ImageFont.load_default(size), stroke_width=max(1, size // 14), stroke_fill="#770013")
    marked = Image.composite(red, image, coverage)
    if pack_alpha:
        marked.putalpha(ImageOps.invert(coverage))
    return marked


def apply_numbered_painter_guide(workflow, runner_id, ctx):
    target = _GUIDE_INPUTS.get(runner_id)
    if target is None:
        return
    node_id, guide_input, prompt_input = target
    model_inputs = workflow.get(node_id, {}).get("inputs", {})
    if guide_input not in model_inputs:
        return
    mask = painter_mask_path(ctx.options.get("mask_data"))
    if mask is None:
        return
    reference = None
    if ctx.kind == "inpaint":
        with Image.open(mask) as saved:
            if saved.info.get(PAINTED_REFERENCE_KEY) == "1":
                reference = saved.convert("RGB")
    guide_alpha = False
    if reference is None:
        marks = read_painter_labels(mask)
        if not marks.labels:
            return
        images = ctx.upstream.get("images") or []
        source = view_url_to_path(images[0] if images else "")
        if source is None:
            raise RuntimeError("Numbered painter marks require a readable source image.")
        guide_alpha = marks.reference_only and "model.markup_alpha" in model_inputs
        guide_image = make_painter_guide(source, mask, marks, pack_alpha=guide_alpha)
    else:
        guide_image = reference

    directory = Path(folder_paths.get_temp_directory()) / "comfytv" / "painter"
    directory.mkdir(parents=True, exist_ok=True)
    guide = directory / f"guide-{uuid.uuid4().hex}.png"
    guide_image.save(guide)
    guide_id = str(1 + max((int(key) for key in workflow if key.isdecimal()), default=0))
    annotated = _view_url_to_annotated(path_to_view_url(guide, "temp"))
    workflow[guide_id] = {"class_type": "LoadImage", "inputs": {"image": annotated}}
    model_inputs[guide_input] = [guide_id, 0]
    if guide_alpha:
        model_inputs["model.markup_alpha"] = [guide_id, 1]
    hint = PAINTED_REFERENCE_HINT if reference is not None else NUMBERED_MARKS_HINT
    prompt = model_inputs.get(prompt_input)
    if isinstance(prompt, str):
        model_inputs[prompt_input] += f"\n\n{hint}"
    elif isinstance(prompt, list) and prompt:
        prompt_node = workflow.get(str(prompt[0]), {})
        if prompt_node.get("class_type") == "StringConcatenate":
            parts = prompt_node["inputs"]
            if reference is not None:
                parts["string_b"] = hint
            else:
                parts["string_b"] = f"{parts.get('string_b') or ''}\n\n{hint}"
