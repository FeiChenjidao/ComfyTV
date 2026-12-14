from __future__ import annotations

import asyncio
import json
import math
from pathlib import Path
from tempfile import TemporaryDirectory

import folder_paths

from ._media_paths import path_to_view_url, view_url_to_path
from ._painter_edit import painter_mask_path
from ._painter_guides import NUMBERED_MARKS_HINT, make_painter_guide, read_painter_labels
from .base import Runner, RunnerContext
from .ignis_image import IgnisImageRunner


_ERASE_PROMPT = (
    "Edit image 1 only. Image 2 is a location guide made from the same image. "
    "Remove the object covered by the red marking in image 2, and fill the erased area "
    "with the surrounding background. Preserve everything outside the marked area, "
    "including other objects, the framing, lighting and colors. Do not reproduce the "
    "red marking. Return one edited image, with the composition of image 1."
)
_INPAINT_PROMPT = (
    "Edit image 1 only. Image 2 shows image 1 with a red location guide. "
    "Apply the requested change to the area marked in red. Preserve the camera framing "
    "and surrounding objects. Do not reproduce the marking. Return one edited image."
)


def _make_guide(source: Path, mask: Path, guide: Path) -> tuple[int, int, bool]:
    marks = read_painter_labels(mask)
    marked = make_painter_guide(source, mask, marks)
    marked.save(guide)
    return marked.width, marked.height, bool(marks.labels)


class IgnisGuidedEditRunner(Runner):
    def __init__(self, kind="erase"):
        super().__init__(f"ignis-{kind}/gpt-image", f"Ignis GPT Guided {kind.title()}", {kind})
        self.kind = kind
        self.editor = IgnisImageRunner("gpt-image")

    def workflow_config(self) -> dict:
        config = self.editor.workflow_config()
        config.update(
            id=-190 if self.kind == "erase" else -191,
            kind=self.kind,
            label=self.label,
            exposed_widgets=[],
            bindings=[],
            description="Edit a painted area using the source and a red-marked reference with Ignis GPT Image.",
        )
        config["meta"].pop("background_control", None)
        config["meta"]["prompt_required"] = self.kind == "inpaint"
        return config

    def workflow_usage(self) -> dict:
        usage = self.editor.workflow_usage()
        requires_prompt = self.kind == "inpaint"
        usage["uses"]["text"] = requires_prompt
        usage["requires"]["image"] = True
        usage["required_slots"]["image"] = [0]
        usage["max_inputs"].update(image=1, text=int(requires_prompt))
        usage.update(uses_mask=True, prompt_required=requires_prompt, uses_options={})
        return usage

    async def invoke(self, ctx: RunnerContext) -> str:
        images = ctx.upstream.get("images") or []
        source_url = images[0] if images else ""
        source = view_url_to_path(source_url)
        mask = painter_mask_path(ctx.options.get("mask_data"))
        if source is None or mask is None:
            raise RuntimeError("Guided editing requires a loaded source image and a saved painter mask.")
        prompt = _ERASE_PROMPT
        background = "auto"
        if self.kind == "inpaint":
            instruction = str(ctx.main_prompt or "").strip()
            if not instruction:
                raise RuntimeError("Describe the change you want in the painted area before running.")
            prompt = f"{_INPAINT_PROMPT}\n\n{instruction}"
            background = ctx.options.get("background", "auto")

        base = Path(folder_paths.get_temp_directory()).resolve() / "comfytv" / "painter"
        base.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(prefix="guide-", dir=base) as directory:
            guide = Path(directory) / "marked-reference.png"
            width, height, numbered = await asyncio.to_thread(_make_guide, source, mask, guide)
            if numbered:
                prompt = f"{prompt}\n\n{NUMBERED_MARKS_HINT}"
            ratios = self.editor.spec["aspect_ratios"]
            aspect_ratio = min(ratios, key=lambda ratio: abs(math.log(_ratio_value(ratio) * height / width)))
            result = await self.editor.invoke(RunnerContext(
                "image", main_prompt=prompt, progress=ctx.progress,
                upstream={"images": [source_url, path_to_view_url(guide, "temp")]},
                options={"aspect_ratio": aspect_ratio, "batch_size": 1, "background": background},
            ))
        return json.loads(result)["images"][0]["image_url"]


def _ratio_value(ratio: str) -> float:
    width, height = ratio.split(":", 1)
    return int(width) / int(height)
