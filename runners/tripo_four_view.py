"""Adapt native Tripo Image to Multiview to four saved, labelled images."""
import json

import numpy as np
import torch
from PIL import Image, ImageOps

from ._media_paths import fresh_output_path, path_to_view_url, view_url_to_path
from .tripo_retopology import _tripo_node


# Native output order, also the order expected by Model3D's image0…image3.
FOUR_VIEW_ROLES = ("front", "left", "back", "right")


async def generate_four_views(image: str, *, hidden) -> tuple[str, list[str]]:
    source = view_url_to_path(image)
    if source is None or not source.is_file():
        raise ValueError("Connect a saved reference image to Four Views.")
    native = _tripo_node("TripoImageToMultiviewNode", hidden)
    with Image.open(source) as original:
        pixels = np.array(ImageOps.exif_transpose(original).convert("RGB"), dtype=np.float32) / 255.0
    tensor = torch.from_numpy(pixels).unsqueeze(0)
    result = await native.execute(image=tensor)
    # Native contract: task_id, front, left, back, right. Validate everything
    # before writing or publishing any result; missing sides must never shift.
    views = []
    for slot, role in enumerate(FOUR_VIEW_ROLES, 1):
        try:
            view = result[slot]
        except (IndexError, TypeError):
            raise RuntimeError(f"Tripo returned no {role} view.") from None
        if view is None or len(view) != 1:
            raise RuntimeError(f"Tripo returned no {role} view.")
        array = view[0].cpu().numpy()
        if array.ndim != 3 or array.shape[2] not in (3, 4) or not array.shape[0] or not array.shape[1]:
            raise RuntimeError(f"Tripo returned an invalid {role} view.")
        views.append(Image.fromarray((array * 255.0).clip(0, 255).astype(np.uint8)))

    stem = fresh_output_path(".png", "comfytv/four_view")
    paths = [stem.with_name(f"{stem.stem}_{role}.png") for role in FOUR_VIEW_ROLES]
    try:
        for path, view in zip(paths, views):
            view.save(path, "PNG")
    except Exception:
        for path in paths:
            path.unlink(missing_ok=True)
        raise
    urls = [path_to_view_url(path) for path in paths]
    payload = json.dumps({
        "images": [
            {"index": str(i), "label": role.title(), "role": role, "image_url": url}
            for i, (role, url) in enumerate(zip(FOUR_VIEW_ROLES, urls), 1)
        ],
        "meta": {"type": "four-view", "provider": "tripo", "task_id": str(result[0])},
    })
    return payload, urls
