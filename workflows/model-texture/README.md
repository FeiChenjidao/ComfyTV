# Texture Model workflows

Select these workflows in **Texture Model** (`ComfyTV.ModelTextureStage`), independently of model generation, refinement and UV processing.

Includes Tripo Texture, Meshy Texture, Meshy Texture (Multi-View), Meshy Texture (N1) and Hunyuan3D Texture Edit. Contracts were checked against ComfyUI's official `nodes_tripo.py`, `nodes_meshy.py` and `nodes_hunyuan3d.py` on 2026-12-09.

- Tripo: `upstream_model:value[0]` → `ModelFile3D` → `TripoImportModelNode` → `TripoTextureNodeV2`. A `main_prompt` is required for imported models. `File3DFirst` preserves native GLB / FBX outputs.
- Meshy: requires `option:meshy_task_id` from the original Meshy model task. Standard texturing accepts `main_prompt` OR `upstream_image:annotated[0]`. Multi-View and N1 use reference slots 0–3, with slot 0 required. Missing optional image loaders and connections are pruned.
- Hunyuan3D: `upstream_model:value[0]` → `ModelFile3D` → `Tencent3DTextureEditNode`. Requires FBX and `main_prompt`. Returns GLB.

Each workflow includes editable GUI JSON, an execution `.api.json` and a `_preset.json`. Parameters bind through `option:<key>`. Metadata declares `operation=texture`, provider, input and output requirements. Meshy task IDs must never be treated as model file URLs.

Official contracts: [Meshy](https://github.com/Comfy-Org/ComfyUI/blob/master/comfy_api_nodes/nodes_meshy.py), [Tripo](https://github.com/Comfy-Org/ComfyUI/blob/master/comfy_api_nodes/nodes_tripo.py), [Hunyuan3D](https://github.com/Comfy-Org/ComfyUI/blob/master/comfy_api_nodes/nodes_hunyuan3d.py).
