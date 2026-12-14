# 团队软件包仓库 / Team Package Registry

1.3.2 补充 ComfyUI 桌面和 SSO 会话验证，使用固定官方只读账号接口取得可信邮箱，配合 ComfyTV 1.16.5 修复“已登录仍提示未登录”。原 Firebase 登录方式继续兼容。

1.3.1 支持 ComfyTV 自动使用 ComfyUI 登录邮箱发布。客户端无需另行注册，服务器验证 Google 签名、项目、有效期和已验证邮箱后记录发布者；原有网页账号、工作流数据和软件包接口保留。首次验证需联网获取 Google 公共证书，凭证不落盘。详见 [工作流空间](WORKFLOW-SPACE.md)。

1.3.0 新增独立的 **[ComfyTV 工作流发布空间](WORKFLOW-SPACE.md)**：访问 `/workflows`，同事各自注册账号后即可发布 GUI 工作流 JSON 或包含素材的 ZIP。普通账号只能发布工作流，不能管理插件包或删除历史版本。原有软件包、管理员密钥和 v1 更新接口继续使用。

这是独立的内网软件包分发服务，不依赖 J Space、数据库服务或 npm 安装。支持 Windows Node 24+，便携包已包含 Node。其他系统可以用 Node 24+ 运行 `node server.mjs`。

1.2.0 增加撤回状态的即时反馈、默认隐藏已撤回记录、归档后删除版本记录及一次性清理清单。保留现有更新检测、累计日志和全部 v1 接口。JavaScript、Python 接入文件放在 `clients` 目录，均无需第三方库。

## 在存储电脑上使用

1. 解压整个 `team-package-registry` 文件夹到本机固定目录，例如 `D:\TeamRegistry`。建议数据放本机硬盘，用共享盘或备份系统备份，而不是同时由多台服务器写同一个数据目录。
2. 双击 `start.cmd`。第一次运行会创建 `config.json` 和 `data`，窗口显示本机和内网访问地址，默认端口为 `8787`。保持窗口运行即可服务团队。
3. 本机浏览器打开 `http://localhost:8787`。其他电脑打开启动窗口列出的内网地址，例如 `http://192.168.1.10:8787`。
4. 如远程电脑无法连接，在 Windows 防火墙中仅对需要的**专用/域网络及本地子网**开放 TCP 8787；不要映射到公网。服务不会自动改防火墙。
5. 用文本编辑器打开 `config.json`，复制 `adminToken` 到发布表单。它是发布权限密钥，不要放到插件包或客户端设置中。普通用户浏览、下载无需密钥。

配置示例（第一次运行自动生成随机密钥）：

```json
{
  "host": "0.0.0.0",
  "port": 8787,
  "dataDirectory": "./data",
  "maxUploadMB": 512,
  "adminToken": "首次启动生成的随机密钥"
}
```

改配置后重启服务。服务器默认允许 512 MB 的上传包，需要更大包时可增加 `maxUploadMB`；J Space 插件安装器目前限制 ZIP 包不超过 256 MB，其他接入软件可以采用各自的安装限制。地址使用固定 IP 或内网 DNS，避免 DHCP 改地址。HTTP 适用于可信内网；跨网段或非可信网络请在前面配置 HTTPS 反向代理，避免明文传送发布密钥。

## 开机常驻

先退出手动运行的 `start.cmd`，再以管理员 PowerShell 执行：

```powershell
Set-Location 'D:\TeamRegistry'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install-startup.ps1
Start-ScheduledTask -TaskName 'Team Package Registry'
```

注册的任务在开机时运行，无需用户登录。后台运行脚本将日志写入 `logs`；程序异常退出后 10 秒重启。维护时用 `Stop-ScheduledTask -TaskName 'Team Package Registry'` 停止整个任务，更新文件后再启动任务。卸载常驻任务运行 `uninstall-startup.ps1`，不会删除软件包数据。

任务以 SYSTEM 运行，因此便携目录必须位于本机硬盘，且普通用户不能修改其中的代码或 `config.json`。日志按每次启动分文件，请定期归档旧日志。不要同时启动两个实例使用同一份数据。

## 发布与扩展

浏览器上传表单填写：

- **产品 ID**：如 `jspace`、`maya-tools`、`photoshop-tools`、`studio-launcher`。每种软件独立命名空间。
- **软件包 ID**：如 `com.team.batch-export`，不同产品可以重用同一个 ID。
- **类型**：`plugin`、`application`、`tool`、`asset`。服务器只保存 ZIP；具体怎么安装由客户端决定。
- **版本**：SemVer，如 `1.0.0`。正式通道 `stable` 不接受预发布版本；测试版可用 `1.1.0-beta.1` + `beta`。
- **平台**：纯脚本用 `any`；包含原生工具时分别发布 `win32-x64`、`darwin-arm64` 等。

首次发布会自动建立产品与软件包。一个“产品 + 软件包 + 版本 + 通道 + 平台”不可覆盖成不同内容，需要升级版本号。可以给同版本补其他平台包；已发布的平台不可替换。重复发布完全相同的文件是幂等操作。

**发布顺序是上传、计算 SHA-256、落盘、原子发布清单。** 下载不会读到半个上传文件。同一进程串行提交清单，并保存上一份清单 `data/catalog.json.backup`。未成功发布的文件可能成为未引用 blob，暂不自动清理以免破坏恢复。

命令行 / CI 发布，不把密钥写在命令参数里：

```powershell
$env:TEAM_REGISTRY_ADMIN_TOKEN = 'config.json 中的 adminToken'
.\runtime\node.exe publish.mjs --server http://192.168.1.10:8787 --product jspace --package com.team.batch-export --version 1.0.0 --platform any --file .\com.team.batch-export-1.0.0-any.zip
```

发布时可以用 `--notes-file .\release-notes.txt` 读取 UTF-8 多行更新日志；也可以传 `--notes "更新内容"`，两者同时指定时优先读取文件。每个版本的日志最多 2000 字符。网页可以用“编辑更新日志”修正已发布版本的说明；需要发布密钥，修改说明不会改变 ZIP、SHA-256 或版本号。

## 其他工具检测更新与读取日志

工具启动时、用户点击“检查更新”时或定期调用更新检测接口。每个客户端传入自己的产品、软件包、当前版本、通道和平台，服务器负责版本比较与平台筛选；客户端负责展示日志、校验下载并在适当时机安装。

```text
GET /api/v1/update-check?product=maya-tools&package=com.team.exporter&currentVersion=1.0.0&channel=stable&platform=win32-x64
```

公开读取，无需发布密钥。响应示例（摘要）：

```json
{
  "schemaVersion": 1,
  "product": "maya-tools",
  "package": "com.team.exporter",
  "currentVersion": "1.0.0",
  "channel": "stable",
  "platform": "win32-x64",
  "updateAvailable": true,
  "reason": "update-available",
  "latestVersion": "1.2.0",
  "release": {
    "version": "1.2.0",
    "channel": "stable",
    "notes": "新增批量导出",
    "publishedAt": "2026-12-09T00:00:00.000Z",
    "artifact": {
      "platform": "any",
      "fileName": "exporter.zip",
      "size": 1024,
      "sha256": "64位小写摘要",
      "url": "/api/v1/artifacts/摘要/exporter.zip"
    }
  },
  "changelog": {
    "releases": [
      { "version": "1.2.0", "channel": "stable", "notes": "新增批量导出", "publishedAt": "2026-12-09T00:00:00.000Z" },
      { "version": "1.1.0", "channel": "stable", "notes": "修复导出失败", "publishedAt": "2026-12-08T00:00:00.000Z" }
    ],
    "total": 2,
    "offset": 0,
    "limit": 50,
    "hasMore": false,
    "nextOffset": null
  }
}
```

检测行为：

- 版本按数值比较，例如 `1.10.0` 高于 `1.9.0`。仅返回所选通道的版本，`stable` 排除预发布；已撤回版本不作为更新。
- 每个版本先找精确平台包，再找 `any`，跳过只支持其他平台的版本。未传 `platform` 时只找 `any`，附带客户端默认检测当前平台。
- `reason` 为 `update-available`、`up-to-date`、`current-version-newer` 或 `no-compatible-release`。后面三种的 `updateAvailable` 均为 `false`，不会要求降级。没有适配包时 `release` 和 `latestVersion` 为 `null`。
- `changelog` 汇总“高于当前版本、截至推荐新版”的所有适配版本，按版本倒序，最多内联 50 条。跨多个版本升级时可一次显示这些改进；更多日志通过下面的接口分页获取。
- 未知产品或软件包返回 404，参数错误返回 400，服务不可用时客户端报告检测失败并继续使用已安装版本。不要把错误响应当成“已经是最新版”。

只读历史更新日志：

```text
GET /api/v1/products/maya-tools/packages/com.team.exporter/changelog?channel=stable&platform=win32-x64&since=1.0.0&until=1.2.0&limit=50&offset=0
```

`since` 为不含边界的起始版本，`until` 为包含边界的结束版本，均可省略。不传平台时返回该通道所有平台版本的日志，每个版本只出现一次。`limit` 默认 50、范围 1–200，`offset` 默认 0。响应顶层提供 `releases`、`total`、`hasMore` 和 `nextOffset`，并带产品、软件包、通道、平台、版本范围和 `generatedAt`。下一页沿用相同筛选条件，使用 `nextOffset`；获取一次升级日志时，建议固定 `until` 为检测返回的新版。分页期间若 `generatedAt` 改变，重新获取以避免目录变化造成漏项。

默认排除撤回版本，查看完整历史可加 `includeWithdrawn=true`，撤回的日志会带 `withdrawn: true`。日志作为纯文本返回，支持中文和换行；客户端展示时按文本处理。

JavaScript / Node 接入（将 `clients` 目录复制到工具中）：

```javascript
import { createRegistryClient } from './clients/registry-client.mjs';
const client = createRegistryClient({
  server: 'http://192.168.1.10:8787', product: 'maya-tools',
  packageId: 'com.team.exporter', platform: 'win32-x64',
});
const update = await client.checkForUpdate('1.0.0');
if (update.updateAvailable) {
  console.log('可更新到', update.latestVersion);
  console.log(update.changelog.releases.map(item => `${item.version}\n${item.notes}`).join('\n\n'));
  // update.release.artifact 提供下载 URL、大小和 SHA-256。
}
const history = await client.getChangelog({ since: '1.0.0', until: '1.2.0' });
console.log(history.releases);
```

Python 3.8+ 接入（将 `clients/registry_client.py` 复制到工具脚本目录）：

```python
from registry_client import RegistryClient
client = RegistryClient('http://192.168.1.10:8787', 'maya-tools', 'com.team.exporter', platform='win32-x64')
update = client.check_for_update('1.0.0')
if update['updateAvailable']:
    print('可更新到', update['latestVersion'])
    for release in update['changelog']['releases']:
        print(release['version'], release['notes'])
history = client.get_changelog(since='1.0.0', until='1.2.0')
print(history['releases'])
```

附带客户端默认 `stable`，未指定平台时检测当前系统与架构。网络请求有超时，HTTP 错误会抛异常；GUI 工具应在后台线程或异步任务中请求并显示失败状态。这些客户端提供检查与日志读取，安装路径、文件占用处理和重启时机由各工具决定。下载必须校验文件大小和 SHA-256，使用返回的同服务器相对地址。

## 接入 J Space

### J Space 软件自身更新

软件自身更新使用 `kind=application`，安装版的软件包 ID 为 `com.serpent.desktop`，便携版为 `com.serpent.desktop-portable`。这与资源库里安装的插件是两类发布对象。

将 `app-update-source.example.json` 按实际地址配置后命名为 `app-update-source.json`。团队客户端构建前放在项目 `resources` 目录，随程序发布；单台电脑也可放到 J Space 的用户数据目录覆盖随程序的配置。文件只包含公开服务器地址与包 ID，不含发布密钥。开发和测试可使用 `SERPENT_APP_UPDATE_REGISTRY_URL`，以及可选的 `SERPENT_APP_UPDATE_PRODUCT`、`SERPENT_APP_UPDATE_PACKAGE`、`SERPENT_APP_UPDATE_PORTABLE_PACKAGE`、`SERPENT_APP_UPDATE_CHANNEL` 环境变量。

包含此功能的客户端在启动后检查更新，后续每 15 分钟检查一次。发现高版本时显示当前版本、新版和更新日志，提供“立即更新”和“稍后提醒”。其他操作弹窗打开期间会等待；空白欢迎页无需先创建资源库也能提示更新。同一版本在本次运行中稍后提醒后不再打断，下次启动继续提示，新版本仍可提示。

「关于 → 查看更新日志」按当前安装版本、平台和更新渠道读取本服务的历史日志，最近四条在本机保存，断网后仍可查看。当前版本标签始终保留，缺少日志时明确提示，不会用旧版日志代替当前版本。切换历史标签不改变「当前安装版本」显示。发布时填写的 `notes` 和后续通过 `release-notes` 修正的说明，下次打开日志时会同步；不将尚未安装的新版混进当前版本日志。

目前源码和正式版本基线仍为 0.3.11；0.3.13、0.3.14、0.3.15 是 `update-test` 渠道用于验证安装与更新的构建号。它们不能作为新增正式功能版本的依据。正式发布时需要同时确定包版本、更新渠道与对应日志；软件显示的安装版本来自真实构建号，不通过修改界面文案伪装版本。

Windows 安装版的上传 ZIP 应包含 `JSpaceSetup.exe`，平台选择 `win32-x64`。用户确认后客户端才下载，核对大小与 SHA-256，再以更新模式启动安装器、退出当前程序并在安装结束后重新打开。安装在 Program Files 时 Windows 可能要求授权。便携版仍下载 ZIP 并打开目录，界面会说明这个区别。

从 0.3.15 起，Windows 更新器直接调用系统 `ShellExecuteExW` 请求正常的管理员授权，不再启动隐藏 PowerShell 或独立脚本清理进程。未完成的下载在后续启动时清理，已交给安装器的临时目录保留至少 24 小时后再由软件启动清理，避免删除正在使用的安装文件。旧版更新器本身仍包含旧行为，因此首次切换时可手动运行新版安装包覆盖安装。

正式发布建议给主程序和安装器做可信的 Authenticode 代码签名并加时间戳，以建立发布者身份。文件大小和 SHA-256 校验不能代替代码签名；签名也不能保证所有安全软件都不提示。正常的 Windows UAC 授权仍然保留。

从尚不支持内网源的旧客户端迁移，需要先安装一次含此功能的新版；服务器不能远程给旧程序添加它尚未实现的更新逻辑。后续版本由软件自己检测与下载。服务器中应发布真实、验证通过的软件安装包，不能用测试插件或空的安装器替代。

### J Space 内部插件分发

更新到支持团队源的客户端后，打开 **设置 → 插件 → 团队插件更新源**：服务器地址填 `http://内网地址:8787`，产品 ID 填 `jspace`，通道填 `stable`，保存后检查团队插件并安装。

团队自动更新默认关闭，明确打开后在启动后和每 15 分钟检查一次。仅自动更新从相同地址、产品和通道安装的插件，不把本地、社区或 GitHub 插件静默迁移到团队源。插件包必须是已有规范要求的成品 ZIP，包括 `serpent-plugin.json` 和已编译入口。服务器不构建、不执行上传包。

客户端检查平台、兼容版本、文件大小、SHA-256 和插件身份；替换失败保留旧包。权限增加或运行模式变化的版本不会自动替换，请手动更新并核对启用确认。团队源不会绕过库级信任、固定版本和隔离策略。

## HTTP API v1

公开只读接口：

- `GET /healthz` → `ok`、`apiVersion`、`serverVersion` 和 `capabilities`（如 `update-check`、`changelog`）。其他工具可先查询支持的能力再决定启用入口。
- `GET /api/v1/products` → 产品列表。
- `GET /api/v1/products/{product}/packages` → 本产品包列表，含全部版本。
- `GET /api/v1/products/{product}/packages/{package}` → 单包版本。
- `GET /api/v1/update-check?product=...&package=...&currentVersion=1.0.0&channel=stable&platform=win32-x64` → 是否有新版、推荐下载及累计更新日志。
- `GET /api/v1/products/{product}/packages/{package}/changelog` → 支持筛选与分页的历史更新日志。
- `GET|HEAD /api/v1/artifacts/{sha256}/{filename}` → 原文件，支持 ETag、单段 Range。

包目录响应示例：

```json
{
  "schemaVersion": 1,
  "product": "jspace",
  "generatedAt": "2026-12-09T00:00:00.000Z",
  "packages": [{
    "id": "com.team.batch-export",
    "name": "团队批量导出",
    "kind": "plugin",
    "product": "jspace",
    "releases": [{
      "version": "1.0.0",
      "channel": "stable",
      "notes": "首个版本",
      "publishedAt": "2026-12-09T00:00:00.000Z",
      "artifacts": [{ "platform": "any", "fileName": "plugin.zip", "sha256": "64位小写摘要", "size": 1024, "url": "/api/v1/artifacts/摘要/plugin.zip" }]
    }]
  }]
}
```

客户端按通道过滤，排除 `withdrawn: true`，按语义版本排序，先找精确平台再回退 `any`，在安装前校验 `size` 和 `sha256`。`url` 为同服务器相对地址，别拼接用户提供的磁盘路径。只升级高版本，不因为撤回新版而静默降级。正式 API 的破坏性变更将使用 `/api/v2`，不会直接改 v1。

写接口必须发送 `Authorization: Bearer 发布密钥`：

- `POST /api/v1/publish?product=...&package=...&version=1.0.0&platform=any&channel=stable&kind=plugin&filename=plugin.zip`，请求体为原始 ZIP。可选 `name`、`notes`。
- `POST /api/v1/withdraw`，JSON 请求体 `{ "product":"jspace", "package":"com.team.batch-export", "version":"1.0.0", "channel":"stable" }`。撤回只停止新自动安装，不删除旧文件，旧版本仍可审计。
- `POST /api/v1/delete-release`，同样的 JSON 请求体。仅允许删除已撤回的版本；按产品、软件包、版本、渠道精确匹配，从目录与日志中移除记录，并清理没有剩余版本的软件包/产品。记录归档到 `data/removed-releases`，安装文件保留，避免影响共享同一文件的其他版本或正在进行的下载。
- `POST /api/v1/release-notes`，JSON 请求体 `{ "product":"jspace", "package":"com.team.batch-export", "version":"1.0.0", "channel":"stable", "notes":"更新日志" }`。修正说明，允许空字符串清除日志；不改变二进制文件。

## 运维与迁移

升级到 1.2.0：先停止服务，备份 `data` 和 `config.json`，替换 `server.mjs`、`package.json`、`public` 和文档，保留原有 `data`、`config.json` 和 `logs`，再启动。现有配置和目录格式兼容，原 J Space 客户端继续使用已有目录接口。网页静态文件可在刷新后加载；后端代码必须重启服务才生效。

网页上方填写“发布 / 管理密钥”即可管理版本。撤回后从默认列表隐藏，勾选“显示已撤回版本”可查看并执行“删除版本记录”。成功、缺少密钥或密钥错误均在目录附近提示。删除记录不等于清理安装文件占用；本版不自动回收 blob。

管理员可在 `config.json` 同目录放置一次性的 `cleanup-plan.json`，下次启动时在持有存储锁、监听端口前执行：

```json
{"schemaVersion":1,"action":"delete-withdrawn-releases","releases":[{"product":"jspace","package":"com.team.old","version":"1.0.0","channel":"stable"}]}
```

仅支持删除已撤回版本，最多 100 条，绝不执行脚本或任意命令。删除前逐条归档，已不存在的记录按已完成处理；成功后清单改名为 `.completed-时间戳.json`，不重复执行。失败时保留清单供管理员核对，服务继续提供已提交的目录。不要直接修改运行中的 `data/catalog.json`，内存中的旧状态会覆盖手工修改。

备份完整 `data`、`config.json`，以及需要的日志。服务器停机后复制备份最直接；要迁移，只需复制这些文件到新便携目录，保留地址或更新客户端地址。清单损坏时程序拒绝启动，不会把已有仓库当成空库覆盖；先停止服务，再核对 blob，人工恢复 `catalog.json.backup`。

此版本面向单实例内网团队，不支持多节点同时写、用户账户/细粒度权限、发布签名或公网高可用。SHA-256 用于传输完整性，不能代替可信源和 HTTPS。未来可新增产品元数据、签名与认证接口，客户端保留 v1 兼容。

开发验证：`node --test test/*.test.mjs`。从 J Space 仓库构建便携包：`node tools/team-registry/build-portable.mjs`。
