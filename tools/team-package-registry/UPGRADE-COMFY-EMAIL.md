# 升级到 1.3.2：ComfyUI 桌面/SSO 邮箱发布

适用于已经运行 1.3.0 或 1.3.1 工作流空间的服务器。本包只包含程序文件，不包含或修改 `config.json`、`data`、`runtime`、日志和启动任务。

1. 在服务器电脑停止正在运行的 Team Package Registry。
2. 备份旧程序文件和数据。将 ZIP 中的文件解压覆盖到原 `team-package-registry` 程序目录（`server.mjs` 所在目录），保留原 `config.json`、`data`、`runtime` 和启动脚本。
3. 使用原启动方式重启服务。检查 `/healthz` 显示 `serverVersion: "1.3.2"`；`/api/v1/workflow-space/config` 包含 `comfyUiIdentity: true` 和 `comfyUiSessionIdentity: true`。
4. 同事将 ComfyTV 更新到 1.16.5 后重启 ComfyUI，并刷新浏览器。工作流发布自动使用 ComfyUI 当前登录邮箱，不再注册独立账号。

Firebase 登录需通过 HTTPS 访问 `www.googleapis.com` 获取公共证书；桌面/SSO 会话需通过 HTTPS 访问 `api.comfy.org/customers/me` 验证身份。验证失败时会拒绝发布。现有 14 个工作流、素材包、普通网页账号和插件更新接口继续保留，无需重新迁移。

ComfyTV 的 `Restart ComfyUI before updating again` 提示表示 ComfyUI 自身完成上次插件更新后尚未重启。它与本服务器是否已重启是两件事。
