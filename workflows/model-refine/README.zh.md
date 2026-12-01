# 模型细化工作流

本目录的工作流出现在 **3D 模型细化**（`ComfyTV.ModelRefineStage`）中。按任务归类，厂商由工作流选择；生成仍使用 `Model3DStage`，UV 和材质烘焙继续使用各自节点。

当前内置 **Tripo Retopology**：任意来源的已保存模型 → Tripo 导入 → 重拓扑 → GLB 或 FBX。三角面输出 GLB，四边面输出 FBX；保存原始文件，不经过会三角化四边面的格式转换。

- 输入绑定：`upstream_model:value[0]`，输入格式 GLB / FBX / OBJ / STL。
- 参数：`option:face_limit`、`option:quad`、`option:bake`，从工作流真实节点定义生成面板。
- 元数据：`operation=refine`、`provider=tripo`、`input_profile`、`output_profile`。
- `ModelFile3D` 将 ComfyUI `/view` 模型地址转换为原生 File3D，保留原生 API 节点和费用展示。
- 旧 `ModelRetopologyStage` 保留原节点 ID、参数顺序和执行方式，已有画布可继续使用。

新增厂商时，在这个目录添加 GUI 工作流及同名 `_preset.json`，绑定相同的模型输入。自定义参数使用 `option:<key>`，避免扩充阶段节点的厂商专属字段。

Meshy 的 `Refine Draft Model` 要求 Meshy 自己的 `MESHY_TASK_ID`，不能直接细化任意 GLB。当前不将它伪装成通用模型输入；要接入需先支持草稿任务引用和来源追踪。
