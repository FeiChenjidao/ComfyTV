[English](README.md) | **简体中文**

# `model/` 工作流

本目录中的工作流会出现在 **3D Model Stage** 的下拉框里。这里按用户目标归类为“模型生成”，Tripo、Meshy、Rodin、Hunyuan3D 只是不同的 provider 实现。输入一张或多张上游图片（可选文本 / 模型输入），产出一个 3D 资产。Stage 的预览视口能渲染工作流保存的任何格式——网格（`.glb`、`.gltf`、`.obj` 等）、高斯泼溅（`.spz`、`.splat`、`.ksplat`、splat 型 `.ply`）和点云（`.ply`）都支持，所以 mesh、splat、点云工作流共用这一个目录。

## Stage 输入

- **提示词** — **Hunyuan3D 3.6 Text** 必填（最多 1024 字符）；内置图生 3D 工作流不消费提示词。
- **上游图片** — 统一使用 `images.image0`…`images.image4`。每个 preset 的 `meta.input_profile` 声明最大图片数和槽位角色，面板据此隐藏无效槽位；Tripo / Meshy 会按侧面图是否存在自动切单图或多图节点，Rodin 使用 1–5 张参考图。
- **上游文本 / 模型**（可选）— 供需要参考输入的工作流使用。
- **自定义参数** — 每个 preset 暴露的质量旋钮（见下）；未暴露的参数一律保持官方模板默认值。

## 你的工作流需要什么

- 末端一个 `SaveGLB`（或任何输出 `ui["3d"]` 结果的保存节点）——splat 管线经 `SplatToFile3D` 到达。
- 图生工作流用 `LoadImage` 承接上游图片；文生工作流无需参考图。

自定义工作流见 [docs/custom-workflows.md](../../docs/custom-workflows.md)；逐节点绑定配置：在画布选中 stage 后打开左侧 **ComfyTV** 侧边栏，见 [docs/sidebar-config-editor.md](../../docs/sidebar-config-editor.md)。

## 当前内置

内置生成式工作流在适用处保留官方参数默认值。公共自定义参数：`seed`（未设置时每次 Run 随机）。

- **Tripo**（`tripo.json` + `_preset.json`）— 默认使用 **3.5**（`v3.5-20261108`）。1 张图 → `TripoImageToModelNodeV2`；2–4 张（正 + 侧）→ `TripoMultiviewToModelNode`，自动切换。Stage `images.image0`…`image3` = 正 / 左 / 后 / 右。`File3DFirst` 取 GLB/FBX，Stage `quad` 开/关都可。参数面板在 3.5 下显示“输入图像超分”，面数上限为 500 万（`-1` 为自适应）；切回旧版本会关闭超分。
- **Tripo P2**（`tripo-p2.json` + `_preset.json`）— 同样自动切换（`TripoPSeriesImageToModelNode` / `TripoPSeriesMultiviewToModelNode` / P2）。参数在 `model` DynamicCombo 下；`File3DFirst` 配合 Stage `quad` 取 GLB/FBX。
- **Rodin Gen25**（`rodin-gen25.json` + `_preset.json`）— 1–5 张图 → **网格**（`Rodin3D_Gen25_Image` / Rodin Gen-2.5 图生 3D）。Stage 槽位 `images.image0`…`image4` 与 Rodin 节点入口同名一一对应；缺的参考图会 prune。绑定 `material` / `mode` / `polygon_count` / `geometry_file_format` / `texture_mode` / `seed` / `tapose` / `hd_texture` / `texture_delight` / `addon_highpack`。
- **Meshy**（`meshy-multi.json` + `_preset.json`）— 1 张图 → `MeshyImageToModelNode`；2–4 张 → `MeshyMultiImageToModelNode`（同样按数量自动切换）。`File3DFirst` 取 GLB/FBX。绑定 `seed` / `pbr` 等 Meshy 旋钮。

- **Hunyuan3D 3.6**（`hunyuan3d-3.6.json` + `.api.json` + `_preset.json`）— 腾讯混元 / Comfy.org API。输入正视图，可选左 / 背 / 右视图；槽位 0–3 保持正 / 左 / 背 / 右语义，缺少的侧视图自动移除。默认 Normal 模式、50 万面、8K 纹理、开启 PBR、关闭光照烘焙；Geometry 纯几何模式隐藏纹理参数。面数可调范围为 1000–200 万。每张图至少 128×128。
- **Hunyuan3D 3.6 Text**（`hunyuan3d-3.6-text.json` + `.api.json` + `_preset.json`）— 文本生成 GLB，使用相同质量参数，另支持六种风格，无需参考图。

Hunyuan 需要 ComfyUI 包含官方 `TencentHunyuan3D36ImageToModelNode` / `TencentHunyuan3D36TextToModelNode`，并配置 Comfy.org API。接口依据见[官方节点定义](https://github.com/Comfy-Org/ComfyUI/blob/master/comfy_api_nodes/nodes_hunyuan3d.py)。种子用于控制是否重新执行；服务端生成具有随机性，相同种子不保证结果相同。Normal 模式将带材质的模型保存为 GLB。默认工作流仍为 Tripo 3.5。

## 能力归类

- **模型生成**：`ComfyTV.Model3DStage`，当前 provider 是 Tripo、Meshy、Rodin、Hunyuan3D。
- **模型细化**：`ComfyTV.ModelRefineStage`，从 `model-refine/` 选择工作流，当前内置 Tripo 重拓扑。旧 `ModelRetopologyStage` 保留兼容。
- **UV 处理**：`ComfyTV.ModelSmartUVStage`。
- **材质与网格处理**：`MeshBakeMapsStage`、`MeshOpStage`、`MeshBooleanStage` 等保持独立，因为它们改变的是纹理、拓扑或网格结构。
- **Stage 图像槽位**内部名称保持为 `images.image0`…`image4`，界面标签按所选工作流的 `meta.model_image_slots` 动态显示。Rodin 显示 5 个编号参考图；Tripo / Meshy 的 0–3 显示正 / 左 / 背 / 右。

Meshy 参数按服务端文档补充核对：`symmetry_mode` 在[单图 API](https://docs.meshy.ai/en/api/image-to-3d)和[多图 API](https://docs.meshy.ai/en/api/multi-image-to-3d)均已弃用，不影响输出，因此不提供“对称”控件。ComfyUI 原生节点仍要求这个输入，preset 固定为 `auto` 以兼容节点。`pose_mode` 仍是公开 API 参数，用于角色的 A/T 姿态；面板将空值标为“不指定姿态”。节点 schema 和参数传递测试不代表服务端能力或实际生成效果已验证。

## 引用的模型

内置工作流都是 **API**（Tripo / Rodin / Meshy / Hunyuan3D）——不用下本地 3D 扩散模型。Run 前在 ComfyUI 里配好 Comfy Org API。另见 [docs/models.md](../../docs/models.md)。


