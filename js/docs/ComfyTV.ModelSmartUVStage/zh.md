# 智能 UV（Tripo）

将加载模型、3D 模型阶段或重拓扑节点的 `model` 输出连接到本节点，点击运行即可重新展开 UV。节点会自动导入模型并调用 Tripo 智能 UV。

- `model` 输入支持 GLB、FBX、OBJ 和 STL。GLB 可携带内嵌贴图。
- `model` 输出为处理后的模型。GLB 和 FBX 结果按服务返回的格式保存。
- `uv_atlas` 输出为 PNG 图集，可连接到 ComfyTV 图像节点。
- 开启“烘焙原模型贴图”会把原有贴图映射到新 UV。关闭后返回带 UV 的模型，不保留颜色贴图。

预览区可切换“模型”和“UV 图集”。模型沿用 ComfyTV 的旋转、材质查看及导出操作，UV 图集支持放大查看和下载。

输入最多 80,000 等效三角面，四边面按两个三角面计。超过时先通过重拓扑或网格处理减面。原生 Tripo 导入模型支持最大 150 MB 文件。

使用 Comfy 登录账户的 Tripo 付费服务。运行环境需要提供 `TripoImportModelNode` 和 `TripoSmartUVNode`。缺少时更新 ComfyUI。无需填写任务 ID 或绑定工作流。
