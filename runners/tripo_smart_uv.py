"""Run native Tripo Smart UV with ComfyTV model and image URLs."""
from comfy_api.latest import Types

from ._media_paths import fresh_output_path, path_to_view_url, view_url_to_path
from .tripo_retopology import _tripo_node


async def unwrap_model_uv(model: str, *, bake: bool, hidden) -> tuple[str, str]:
    source = view_url_to_path(model)
    if source is None or not source.is_file():
        raise ValueError("Connect a saved 3D model to the model input.")
    if source.suffix.lower() not in (".glb", ".fbx", ".obj", ".stl"):
        raise ValueError("Tripo Smart UV accepts GLB, FBX, OBJ or STL. Export other formats as GLB first.")
    importer = _tripo_node("TripoImportModelNode", hidden)
    smart_uv = _tripo_node("TripoSmartUVNode", hidden)

    imported = await importer.execute(model_3d=Types.File3D(str(source)))
    result = await smart_uv.execute(model_task_id=imported[0], bake=bake)
    glb, fbx, atlas = result[1], result[2], result[3]
    file = fbx if fbx is not None else glb
    if file is None:
        raise RuntimeError("Tripo Smart UV returned no model.")
    if atlas is None or len(atlas) == 0:
        raise RuntimeError("Tripo Smart UV returned no UV atlas.")

    from PIL import Image
    import numpy as np

    pixels = (255.0 * atlas[0].cpu().numpy()).clip(0, 255).astype(np.uint8)
    atlas_image = Image.fromarray(pixels)
    destination = fresh_output_path(".fbx" if fbx is not None else ".glb", "comfytv/smart_uv")
    atlas_path = destination.with_suffix(".png")
    try:
        file.save_to(str(destination))
        atlas_image.save(str(atlas_path), "PNG")
    except Exception:
        destination.unlink(missing_ok=True)
        atlas_path.unlink(missing_ok=True)
        raise
    return path_to_view_url(destination), path_to_view_url(atlas_path)
