[English](README.md) | **简体中文**

# Workflows

这个目录是 ComfyTV 对外的扩展入口。**添加新模型 = 把 JSON 文件放进对应子目录。无需修改 Python 代码。** 改完重启 ComfyUI 即可生效。

**2026-12-03** 已按 ComfyUI 官方节点定义核对：Tripo 3.5、Tripo P2、Meshy 7.1、Rodin Gen-2.5、GPT Image 2.6、Nano Banana 2.1、Seedream 5.5、Qwen Image 3.0、Seedance 2.5 和 Sonilo Music 1.5。在线 GPT 文本、分镜和材质分析默认升级到 GPT 6.2 Sol，Bria 抠图默认升级到 RMBG3；模型选择面板读取对应节点的枚举，并通过 Stage 参数保存。保留本地回退工作流原有的模型依赖。

接口依据：[Tripo](https://github.com/Comfy-Org/ComfyUI/blob/master/comfy_api_nodes/nodes_tripo.py)、[Meshy](https://github.com/Comfy-Org/ComfyUI/blob/master/comfy_api_nodes/nodes_meshy.py)、[Rodin](https://github.com/Comfy-Org/ComfyUI/blob/master/comfy_api_nodes/nodes_rodin.py)、[OpenAI](https://github.com/Comfy-Org/ComfyUI/blob/master/comfy_api_nodes/nodes_openai.py)、[Bria](https://github.com/Comfy-Org/ComfyUI/blob/master/comfy_api_nodes/nodes_bria.py)。使用这些工作流时，ComfyUI 安装环境需要包含对应的官方节点定义。

## 目录结构

```
workflows/
  <kind>/                              ← 每种 stage 一个目录
    <name>.json                        ← GUI 格式的 ComfyUI 工作流导出
    <name>_preset.json                 ← 可选 , 默认配置
```

文件夹名**就是** runner 的 kind ,每个 stage 只扫自己那个文件夹来填下拉框。

| 文件夹 | 对应 Stage | 已测试的内置 | per-kind 文档 |
|---|---|---|---|
| `audio/`       | Audio Stage             | Online Sonilo Music 1.5；ACE-Step / MiniMax 本地回退 | [README](audio/README.zh.md) |
| `image/`       | Image Stage              | NanoBanana 2.1、GPT Image 2.6、Seedream 5.5 | [README](image/README.zh.md) |
| `image-edit/`  | Image Edit              | Online Qwen Image 3 Edit；本地回退 | [README](image-edit/README.zh.md) |
| `inpaint/`     | Inpaint                 | Flux Fill Inpaint（子图）；Fooocus SDXL Inpaint *（需装插件）* | [README](inpaint/README.zh.md) |
| `outpaint/`    | Outpaint                | Flux Fill Outpaint；Fooocus SDXL Outpaint *（需装插件）* | [README](outpaint/README.zh.md) |
| `upscale/`     | Upscale                 | WaveSpeed、Magnific（在线） | [README](upscale/README.zh.md) |
| `cutout/`      | Cutout                  | Online Bria Cutout | [README](cutout/README.zh.md) |
| `erase/`       | Erase                   | Online GPT Erase | [README](erase/README.zh.md) |
| `multiangle/`  | Multiangle              | Qwen Edit 2511 Multiangle（fal Multiple-Angles LoRA） | [README](multiangle/README.zh.md) |
| `panorama/`    | Panorama                | Qwen-Image 2512 + 360 LoRA、Qwen-Image-Edit 2511 Image-to-Panorama | [README](panorama/README.zh.md) |
| `text/`        | Text Stage              | Online GPT Text；Local Qwen3 回退 | [README](text/README.zh.md) |
| `video/`       | Video Stage             | LTX 2.3 T2V / I2V / FLF2V / IA2V | [README](video/README.zh.md) |
| `storyboard/`  | Storyboard              | Online GPT Storyboard；Local Qwen3 回退 | [README](storyboard/README.zh.md) |
| `shot-images/` | Shot Images             | Online Qwen Image 3；Flux / Z-Image 回退 | [README](shot-images/README.zh.md) |
| `material-estimate/` | Material | Online GPT Material Estimate；Qwen3-VL 回退 | [README](material-estimate/README.zh.md) |
| `model/` | 3D 模型生成 | Tripo、Tripo P2、Meshy、Rodin Gen25、Hunyuan3D 3.6（图生／文生） | [README](model/README.zh.md) |
| `model-refine/` | 3D 模型细化 | Tripo Retopology，保留 GLB／FBX | [README](model-refine/README.zh.md) |
| `model-texture/` | 纹理化模型 | Meshy、Meshy 多视图／N1、Tripo、Hunyuan3D 纹理编辑 | [README](model-texture/README.zh.md) |
| `audio-vocal/` `audio-bg/` `timeline/` | 各种 | *暂无内置* | — |

## 加载一个新的工作流

1. ComfyUI 网页里，打开你想要的工作流，选 **Workflow → 保存**（GUI 格式 , **不要**用 "Save (API Format)"）。
2. 把导出的 JSON 存为 `workflows/<kind>/<name>.json`。
3. **重启 ComfyUI。** 工作流就会出现在对应 stage 的下拉框里，标签是把文件名人化后的样子。

工作流里如果有 `SaveImage` / `SaveVideo` / `PreviewImage` 节点，ComfyTV 会自动识别，用导出时的 widget 值跑。够用于**测试管线**,要把用户输入（提示词、上游图片、seed）接进去。

## 把用户输入接进去

两种方式把 stage 的输入（提示词、上游图片、seed、模型文件）绑到工作流节点：

1. **导出 `<name>_preset.json`** 同目录 ,DB 第一次 seed 时读一次。适合发布带默认值的工作流。
2. **侧边栏运行时编辑** ,直接写 DB。适合用户自己微调。

详见：
- [`docs/custom-workflows.zh.md`](../docs/custom-workflows.zh.md) , preset 完整 schema（`from:` 数据源、修饰符、子图 ID、剪枝规则）
- [`docs/sidebar-config-editor.zh.md`](../docs/sidebar-config-editor.zh.md) , 侧边栏 UI 详解

参考具体 kind 的 `README.md`，里面有运行时约定（stage 给工作流传什么、工作流通常需要哪些节点）。
