# 透明视频图层合成

在 ComfyUI 搜索 **透明视频图层合成**。导入 VP8 或 VP9 WebM，也可以连接 ComfyTV 视频输出，例如「快速去黑」。

1. 点击「添加 PNG」加入底图或装饰。拖动图层列表可以调整叠放顺序，顶部是最上层。勾选控制显隐，选中 PNG 后按 Delete 移除图层。
2. 在画布里拖动图层或输入精确位置与大小。画布尺寸可以单独调整。点击左下角的还原键，将图层恢复为原始宽高和坐标 `(0, 0)`，画布恢复为源视频尺寸。
3. 点击右下角运行键导出高质量透明 VP8 WebM，默认输出到 `output/transparent_layers/`。右上角的背景设置仅用于预览。

FFmpeg 与 FFprobe 使用 ComfyTV 现有配置。将两者加入 PATH，或设置 `COMFYTV_FFMPEG` 和 `COMFYTV_FFPROBE`。FFmpeg 需要带有 libvpx 和透明 VP8 编码支持。

已有独立插件工作流可在切换到 ComfyTV 内置节点后继续使用，节点 ID 为 `TransparentVideoLayers`。请从 ComfyUI 的输入、输出或临时目录加载已有素材，目录外的素材可通过节点的导入按钮重新选择。
