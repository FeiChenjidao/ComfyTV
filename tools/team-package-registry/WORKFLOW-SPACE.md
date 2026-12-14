# ComfyUI 邮箱身份（1.3.2）

ComfyTV 1.16.5 自动读取当前 ComfyUI 登录邮箱，无需独立注册或密码。客户端将当前登录凭证通过 ComfyUI 后端传给 `POST /api/v1/workflow-space/comfy-login`，JSON 字段 `idToken`。Firebase 登录使用 Google 公共证书验证 RS256 签名，校验固定项目 `dreamboothy`、issuer、有效期、UID 和 `email_verified`；桌面/SSO JWT 通过固定官方 `GET https://api.comfy.org/customers/me` 验证，采用官方返回的 Firebase UID 和邮箱。任何方式都不接受客户端自报邮箱。返回的工作流空间会话最多保留到凭证到期，只能发布工作流。

`GET /api/v1/workflow-space/config` 返回 `comfyUiIdentity: true` 和 `comfyUiSessionIdentity: true` 代表支持当前客户端。非生产 Firebase 项目仅可由维护者在 `config.json` 的 `workflowSpace.comfyFirebaseProject` 中指定，不从客户端凭证动态决定。服务器需允许 HTTPS 访问 `www.googleapis.com` 和 `api.comfy.org`；公共证书在有效期内缓存，验证失败时拒绝发布。账号与邮箱保存在原 `workflow-users.json`，登录凭证不写入账号文件，管理员可按自动生成的用户名停用身份。原网页账号继续兼容。

# ComfyTV 工作流发布空间（1.3.0）

网页地址：`http://10.9.55.167:8787/workflows`。顶部“软件包 / 工作流”分页可以切换两个独立页面；工作流不堆叠在软件包页里，也不出现在软件包页的产品下拉框中。

这是独立的内网工作流发布空间；ComfyTV 插件现有的 Git 模板同步尚未接入这个空间。现阶段可以在网页发布、下载，并将下载的 GUI JSON 导入 ComfyUI。

## 同事如何使用

1. 打开工作流空间。浏览和下载不需要登录。
2. 点击“注册账号”，填写唯一账号、显示名称和至少 12 个字符的独立密码。账号不区分大小写，只支持字母、数字、点、横线或下划线。
3. 登录后，选择“创建新工作流”，填写名称、说明，上传 JSON 或 ZIP，再点击“发布到团队”。首次版本为 `1.0.0`。
4. 要更新已有工作流，点击卡片的“发布新版本”，检查所基于的版本，选择修改后的文件发布。版本由服务器递增，历史包保留。
5. 下载 JSON 后用 ComfyUI 导入；JSON 不带素材。带素材时下载完整 ZIP，按其目录安排素材。模型和自定义节点另行安装。

所有已注册同事都能创建工作流，也能为已有工作流追加新版本。不能覆盖已发布版本或删除记录。发布记录保留实际登录账号，不采信上传文件填写的作者；同一模板并发提交时，只有首个成功，另一方必须刷新、检查差异后重新提交。任何人发布的模板都不会在其他电脑自动执行。

## 文件格式与限制

- JSON 必须是 ComfyUI 的 GUI 工作流，根对象包含 `nodes` 数组；不接受 API Format。JSON 最大 16 MB。
- ZIP 根目录包含且只包含一个工作流 JSON。文件名可以是中文，编码必须为 UTF-8。
- 素材仅允许位于 `assets/` 或 `_assets/` 下，支持常见图片、音频、视频。禁止脚本、可执行文件、链接、越界路径、重复文件名和嵌套压缩包。
- ZIP 默认最大 128 MB，解压内容最大 256 MB，最多 4096 个条目。服务器只检查、保存文件，不运行工作流。
- 发布包标准化为 `workflow.json`、`workflow-space.json` 和素材。清单记录工作流 ID、版本、发布人、时间、文件大小和 SHA-256。
- 发布前由发布者检查个人信息、密钥和本机路径；格式校验不能保证工作流不含敏感内容。

软件包所在产品固定为 `comfytv-workflows`，沿用 v1 的资源包类型 `asset`，通道为 `stable`，平台为 `any`。工作流与 `comfyui/comfytv` 插件包隔离。客户端可复用原有 `/api/v1/update-check` 和 artifact 下载接口获取工作流版本。

## 账号与管理员

客户端不需要也不应获取 `config.json` 中的 `adminToken`。账号密码使用随机盐和 scrypt 派生后保存在 `data/workflow-users.json`。会话最长 12 小时，重启服务器后需要重新登录；网页使用 HttpOnly、SameSite=Strict Cookie，不把会话存入浏览器本地存储。API 客户端可以使用登录返回的临时 Bearer token。

普通账号只拥有工作流发布权限。原有发布、说明编辑、撤回、删除等管理接口仍只接受管理员密钥。管理员可以撤回有问题的工作流版本、停用账号；停用立即撤销该账号的现有会话。历史版本的发布身份保存在清单和目录中。

账号是**内网自助注册身份**，没有与公司员工目录或 SSO 校验关联。空间只面向受信任的内网；不要使用公司统一登录密码。普通同事应通过网页访问，不应获得服务器程序、`config.json`、账号文件或数据目录的共享盘写入权限。需要跨越不可信网络使用时，在服务前配置 HTTPS；本版不自动更改证书、共享权限或防火墙。

管理员配置可选项（合并到现有 `config.json`，保留其他字段）：

```json
{
  "workflowSpace": {
    "enabled": true,
    "registrationOpen": true,
    "maxUploadMB": 128
  }
}
```

不填时使用上述默认值。关闭注册不影响已有账号登录。最多 1000 个账号；每个账号最多 10 个同时在线会话。登录和注册有频率限制，同一账号每分钟最多提交 30 次发布，服务器最多同时处理两个工作流上传。

## 工作流 API

所有写请求发送 `X-Workflow-Space: 1`。浏览器只允许同源发布；服务不开放 CORS。账号接口使用 `Content-Type: application/json`，发布接口使用原始 JSON 或 ZIP 请求体。

- `GET /api/v1/workflow-space/config`：空间能力、注册状态、上传限制。
- `POST /api/v1/workflow-space/register`：`{ "username": "chen.wei", "displayName": "陈同学", "password": "独立的长密码" }`。
- `POST /api/v1/workflow-space/login`：`{ "username": "chen.wei", "password": "独立的长密码" }`。返回用户、临时 token 和到期时间；同时设置网页 Cookie。
- `GET /api/v1/workflow-space/me`：当前账号。
- `POST /api/v1/workflow-space/logout`：撤销当前会话。
- `GET /api/v1/workflow-space/workflows`：工作流列表、版本、作者、说明及下载地址。
- `POST /api/v1/workflow-space/publish?name=名称&notes=说明`：创建工作流；发送登录 Bearer token 或 Cookie。
- `POST /api/v1/workflow-space/publish?id=工作流ID&baseVersion=1.0.0&name=名称&notes=说明`：追加版本。基线已过期返回 HTTP 409，不自动重试覆盖。
- `GET /api/v1/workflow-space/workflows/{id}/{version}/json`：下载指定版本的 GUI JSON。
- `GET /api/v1/workflow-space/admin/users`：管理员列出账号，不返回密码摘要。
- `PATCH /api/v1/workflow-space/admin/users/{username}`：管理员发送 `{ "disabled": true }` 停用账号；`false` 恢复。恢复后用户重新登录。

管理员接口使用原有管理员 Bearer 密钥。个人账号不能调用这些接口。

## 升级与恢复

升级包只包含程序文件，不包含 `config.json`、`data`、Node 运行时或任何密钥。安装前请将旧程序备份到服务器的 `maintenance-backups/workflow-space-1.3.0-<时间>/`。工作流沿用原有资源包目录格式；账号另外保存，不改变已有软件包数据。

**请在服务器电脑上停止现有发布服务，备份旧程序，再把升级 ZIP 解压覆盖到原服务器目录，最后启动服务。** 保留原来的 `config.json`、`data` 和 `runtime`。使用 `start.cmd` 手动运行时，先在原窗口 Ctrl+C 停止，完成解压后再运行 `start.cmd`。使用开机计划任务时，在服务器管理员 PowerShell 执行：

```powershell
Stop-ScheduledTask -TaskName 'Team Package Registry'
# 此时备份旧程序并解压升级包，然后启动：
Start-ScheduledTask -TaskName 'Team Package Registry'
```

不要同时启动两个实例使用同一数据目录。重启后 `/healthz` 应显示 `serverVersion: "1.3.1"` 和 `workflow-space` 能力，`/workflows` 页面可用。

如需临时关闭空间，设置 `workflowSpace.enabled` 为 `false` 并重启，保留账号、目录和全部历史包。如需回退到旧版程序，应先停服务，再恢复成套程序备份并重启；保留当前 `data`，旧版目录仍能读取这些资源包，但没有工作流空间和个人账号接口。不要用旧的目录备份覆盖新发布数据。

开发验证：`node --test test/*.test.mjs`。接口测试不需要 npm；浏览器测试可选依赖 Playwright 和已安装的 Chrome/Chromium。所有测试使用仓库内临时目录，不修改正式服务器数据。
