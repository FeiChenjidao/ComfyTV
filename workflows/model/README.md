**English** | [简体中文](README.zh.md)

# `model/` workflows

Workflows in this folder appear in the **3D Model Stage** dropdown. This is the **model generation** capability; Tripo, Meshy, Rodin and Hunyuan3D are provider implementations behind the same stage. Take one or more upstream images (plus optional text / model inputs); produce a 3D asset. The stage's preview viewport renders whatever the workflow saves — meshes (`.glb`, `.gltf`, `.obj`, …), Gaussian splats (`.spz`, `.splat`, `.ksplat`, splat-`.ply`) and point clouds (`.ply`) are all supported, so mesh, splat and point-map workflows share this one folder.

## Stage inputs

- **Prompt** — required for **Hunyuan3D 3.6 Text** (up to 1024 characters); optional and unused by the shipped image-to-3D workflows.
- **Upstream images** — all workflows use stable `images.image0`…`images.image4` sockets. Each preset declares its maximum image count and slot roles in `meta.input_profile`; the panel hides unused sockets. Tripo / Meshy auto-switch between single-image and multiview nodes, while Rodin accepts 1–5 references.
- **Upstream text / models** (optional) — for workflows that take references.
- **Custom params** — quality knobs each preset exposes (see below); anything not exposed stays at the official template's default.

## What your workflow needs

- A `SaveGLB` (or compatible save node emitting a `ui["3d"]` result) at the end — splat pipelines get there via `SplatToFile3D`.
- A `LoadImage` for each upstream image when the workflow uses reference images.

To add your own workflow see [docs/custom-workflows.md](../../docs/custom-workflows.md); to configure per-node bindings, select the stage on the canvas and open the left **ComfyTV** sidebar — see [docs/sidebar-config-editor.md](../../docs/sidebar-config-editor.md).

## What's here today

Shipped generative workflows keep official parameter defaults where applicable. Common custom param across generative workflows: `seed` (randomized per Run when unset).

- **Tripo** (`tripo.json` + `_preset.json`) — defaults to **3.5** (`v3.5-20261108`). 1 image → `TripoImageToModelNodeV2`; 2–4 images (front + sides) → `TripoMultiviewToModelNode`. Stage `images.image0`…`image3` = front / left / back / right. `File3DFirst` picks GLB/FBX so Stage `quad` on/off both work. The parameter panel exposes input-image upscaling on 3.5 and supports face limits up to 5,000,000 (`-1` = adaptive). Switching to an older version clears the upscale toggle.
- **Tripo P2** (`tripo-p2.json` + `_preset.json`) — same auto-switch for `TripoPSeriesImageToModelNode` / `TripoPSeriesMultiviewToModelNode` (P2). Knobs under the `model` DynamicCombo. Workflow preparation routes `File3DFirst` inputs to GLB when `quad` is off and FBX when on. P2 validates output links before generating, so its empty format must remain unlinked even when a fallback adapter is used. This also applies to previously saved ComfyTV workflows.
- **Rodin Gen25** (`rodin-gen25.json` + `_preset.json`) — 1–5 images → **mesh** via `Rodin3D_Gen25_Image` (Rodin Gen-2.5 Image-to-3D). Stage sockets `images.image0`…`image4` match the Rodin node inputs 1:1; missing refs are pruned. Binds `material` / `mode` / `polygon_count` / `geometry_file_format` / `texture_mode` / `seed` / `tapose` / `hd_texture` / `texture_delight` / `addon_highpack`.
- **Meshy** (`meshy-multi.json` + `_preset.json`) — 1 image → `MeshyImageToModelNode`; 2–4 images → `MeshyMultiImageToModelNode` (same count auto-switch). `File3DFirst` picks GLB/FBX. Binds `seed` / `pbr` and related Meshy knobs.
- **Hunyuan3D 3.6** (`hunyuan3d-3.6.json` + `.api.json` + `_preset.json`) — Tencent/Comfy.org API, one front image plus optional left/back/right views. Slots 0–3 keep front/left/back/right semantics, and missing side views are pruned. Defaults to Normal mode, 500,000 faces, 8K textures, PBR on and lighting bake off; Geometry mode returns an untextured GLB and hides texture controls. Face count is adjustable from 1,000 to 2,000,000. Each image must be at least 128×128.
- **Hunyuan3D 3.6 Text** (`hunyuan3d-3.6-text.json` + `.api.json` + `_preset.json`) — prompt to GLB using the same quality controls, plus six style presets. No reference images required.

Hunyuan requires the official `TencentHunyuan3D36ImageToModelNode` / `TencentHunyuan3D36TextToModelNode` definitions and Comfy.org API access. See the [official node schemas](https://github.com/Comfy-Org/ComfyUI/blob/master/comfy_api_nodes/nodes_hunyuan3d.py). Seed controls re-running the node; the upstream API is non-deterministic even with the same seed. The saved GLB contains the textured model in Normal mode. Tripo 3.5 remains the default workflow.

- **Stage image sockets** keep stable internal names `images.image0`…`image4`, while their visible labels follow the selected workflow's `meta.model_image_slots`. Rodin uses five numbered references; Tripo / Meshy use 0–3 as front / left / back / right.

Meshy's [single-image](https://docs.meshy.ai/en/api/image-to-3d) and [multi-image](https://docs.meshy.ai/en/api/multi-image-to-3d) API docs deprecate `symmetry_mode` and state it does not affect the output. It is therefore not editable; the preset pins `auto` because the native ComfyUI node still requires this input. `pose_mode` remains a public API option for character A/T poses; its empty value is labeled "No specified pose". Schema and binding tests verify the adapter contract, not server-side support or generation quality.

## Capability families

- **Model generation** — `ComfyTV.Model3DStage`; currently Tripo, Meshy, Rodin and Hunyuan3D.
- **Model refinement** — `ComfyTV.ModelRefineStage`, selecting workflows from `model-refine/`; currently Tripo retopology. The old `ModelRetopologyStage` is kept for compatibility.
- **UV processing** — `ComfyTV.ModelSmartUVStage`.
- **Material and mesh processing** — `MeshBakeMapsStage`, `MeshOpStage`, `MeshBooleanStage` and related nodes remain separate because they modify textures, topology or mesh structure.

## Models referenced

Shipped workflows are **API-backed** (Tripo / Rodin / Meshy / Hunyuan3D) — no local 3D diffusion checkpoint. Configure Comfy Org API access in ComfyUI before Run. See also [docs/models.md](../../docs/models.md).


