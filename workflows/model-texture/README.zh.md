# 纹理化模型工作流

这些工作流在 **纹理化模型**（`ComfyTV.ModelTextureStage`）节点中选择，独立于模型生成、模型细化和 UV 处理。

内置 Tripo Texture、Meshy Texture、Meshy Texture（多视图）、Meshy Texture（N1）和 Hunyuan3D Texture Edit。接口依据为 ComfyUI 官方 `nodes_tripo.py`、`nodes_meshy.py` 和 `nodes_hunyuan3d.py`，核对日期为 2026-12-09。

- Tripo：`upstream_model:value[0]` → `ModelFile3D` → `TripoImportModelNode` → `TripoTextureNodeV2`。`main_prompt` 必填；导入模型使用文字纹理指导。`File3DFirst` 保留 GLB / FBX 两种服务输出。
- Meshy：`option:meshy_task_id` 必填，使用原 Meshy 模型任务 ID。标准模式接受 `main_prompt` 或 `upstream_image:annotated[0]`，两者互斥。多视图和 N1 使用参考图槽 0–3，槽 0 必填。缺失的可选图像载入节点和连接会裁剪。
- 混元：`upstream_model:value[0]` → `ModelFile3D` → `Tencent3DTextureEditNode`，仅支持 FBX，`main_prompt` 必填。输出 GLB。

每个工作流包含可编辑 GUI JSON、执行用 `.api.json` 和 `_preset.json`。参数用 `option:<key>` 绑定；元数据为 `operation=texture`，并声明提供商、输入和输出要求。不要把 Meshy 任务 ID 伪装成模型文件地址。

官方接口参考：[Meshy](https://github.com/Comfy-Org/ComfyUI/blob/master/comfy_api_nodes/nodes_meshy.py)、[Tripo](https://github.com/Comfy-Org/ComfyUI/blob/master/comfy_api_nodes/nodes_tripo.py)、[Hunyuan3D](https://github.com/Comfy-Org/ComfyUI/blob/master/comfy_api_nodes/nodes_hunyuan3d.py)。
