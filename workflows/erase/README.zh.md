[English](README.md) | **简体中文**

# `erase/` 工作流

双击节点预览打开 ComfyUI 自带的遮罩编辑器。保存后，节点预览可对比标记图与生成结果。

这个目录下的工作流出现在 **Erase** 下拉框。用户在想**去除**的物体上涂抹,点运行,物体消失,涂抹区域由周围环境填充,没有提示词输入。和 **Inpaint** 区分:Inpaint 是"用户描述这片区域应该变成什么",Erase 是"让这片区域消失"。

内置工作流使用在线 GPT Image,不再依赖 LaMa 或第三方 inpaint 插件。

## stage 提供的输入

- **源图**(必需) , 来自上游。
- **mask**(必需) , 用户用 painter widget 涂出的区域。
- 没有提示词。

## 工作流需要包含

- 一个 `SaveImage` 输出节点(自动检测)。
- 一个 `LoadImage` 接源图;mask 走以下**两种方式之一**:
  - 单独的 `LoadImageMask` 节点(`channel = "alpha"`),绑定到 **Stage mask (painter output)**;
  - 直接用 `LoadImage` 自己的 **MASK 输出**,把 `LoadImage` 的 `image` 输入绑定到 **Upstream image + painted mask (alpha)**,运行时 ComfyTV 会把涂抹的 mask 烘进图片的 alpha 通道。
- 一个支持图片 + mask 的在线编辑节点,或等价的本地 inpaint 链。

加自己的工作流见 [docs/custom-workflows.zh.md](../../docs/custom-workflows.zh.md);具体绑定在画布上选中 stage 后通过左侧 **ComfyTV** 侧边栏配,详见 [docs/sidebar-config-editor.zh.md](../../docs/sidebar-config-editor.zh.md)。

## 当前内置

- **Online GPT Erase**（默认）保留干净原图作为第一张参考图，用同尺寸的红色标记叠加图作为 `markup`，用画笔覆盖度作为 `markup_alpha`。无需本地模型和第三方插件，会消耗 Comfy API credits。
- **Ignis GPT Guided Erase** 在配置 Ignis 后可选。它将原图和叠加了红色标记的参考图依次发送给 GPT Image，引导模型擦除标记覆盖的物体。每次返回一张图，消耗 Ignis credits。

这两个方案都会把生成区域合成回原图。成片沿用原图尺寸，并保留未涂抹区域的像素。

画笔覆盖到透明背景时，擦除直接降低原图被涂抹位置的 Alpha，保留透明底。笔画完全落在可见内容上时，仍由所选模型补全画面。

## 插件 + 模型

当前不需要。文件名为兼容已有配置保留,实际工作流已经不是 LaMa。
