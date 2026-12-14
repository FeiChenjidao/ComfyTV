# ComfyTV 内网更新

插件更新使用现有 Team Package Registry v1，不使用 Git 拉取或重置文件。1.16.3 起团队工作流也使用内网发布空间，详见 [内网团队工作流空间](workflow-space.zh.md)。

- 默认服务器：`http://10.9.55.167:8787`
- 产品 ID：`comfyui`
- 软件包 ID：`comfytv`
- 类型：`plugin`；平台：`any`；默认通道：`stable`

服务器需要从运行 ComfyUI 的电脑访问。`\\funplus-2026TXR\team-package-registry` 是服务器程序的共享目录；插件实际使用 HTTP API。

在插件目录的本地 `comfytv.properties` 中可覆盖地址和通道（不随包分发）：

```properties
plugin-update-server=http://10.9.55.167:8787
plugin-update-channel=stable
```

环境变量 `COMFYTV_UPDATE_SERVER`、`COMFYTV_UPDATE_CHANNEL` 优先于上述配置。客户端不需要管理员密钥。服务器不可用时显示检查失败，不会回退 Git，也不会把失败当成已是最新版。

## 构建与发布

需要 Node、npm、Python 3.11+ 和 Git（Git 仅供开发机筛选发布文件，安装机器无需 Git）。先安装开发依赖 `npm ci`。每次发布同步提高 `pyproject.toml`、`package.json` 和 `package-lock.json` 的根版本号；服务器禁止用不同内容覆盖同版本。

```powershell
npm run release:build
```

先类型检查，在仓库的 `.tmp_registry_build` 中构建前端，再产生 `dist/comfytv-<版本>-any.zip` 和摘要文件。构建不覆盖当前 `js` 安装产物。打包工具选取 Git 已跟踪的运行文件、必要根文件和刚构建的前端；新运行模块需先纳入 Git 跟踪。源码、测试、node_modules、密钥、缓存、本地配置和用户数据不打包。

团队发布仓为 [Team Package Registry](http://10.9.55.167:8787/)。可在网页上传 ZIP，填写上述产品和包 ID。也可在发布终端设置 `TEAM_REGISTRY_ADMIN_TOKEN` 后执行以下命令。

```powershell
python scripts/publish-registry-release.py --file dist/comfytv-1.16.1-any.zip --notes-file dist/release-notes.txt
```

说明文件使用 UTF-8，最多 2000 字符。`--server`、`--channel` 可覆盖默认值。密钥由发布者在环境变量中提供，不写入配置、ZIP 或命令参数。

## 安装、迁移与恢复

已有 Git 版用户先通过原来的 Git 更新方式更新到 1.16.1，再重启 ComfyUI。本次 Git 交付已包含编译好的前端和与内网发布包一致的文件清单，不需要自行构建。此后在设置里检查、安装和回退，均通过内网源。

也可以关闭 ComfyUI，将完整 ZIP 内容放入 ComfyTV 根目录，保留本地配置，再启动。新安装可以直接使用完整 ZIP；服务器必须已发布比当前安装更高的版本，才会提示升级。

ZIP 根目录的 `comfytv-release.json` 是文件清单。更新器校验包身份、版本、大小、SHA-256、所有文件摘要和路径，将文件解压到插件内部暂存区，备份后逐文件替换；不执行安装脚本或自动安装依赖。只有上一版清单管理的文件可以因新版移除而被删除。首次迁移无清单时不会猜测并删除旧文件。

用户自建工作流、本地属性、密钥、数据库等不属于发布清单。新增内置工作流与本地同路径文件冲突时，原文件另外保存为 `.local-backup`；所有被替换或删除的原文件也有恢复备份。被修改过的内置工作流仍属于发布文件，更新时备份后替换。

更新状态和备份位于 `.comfytv-update/`，与 `.git` 无关。替换失败会自动恢复；断电或进程中断留下未完成记录时，先使用“回退版本”恢复，离线也可操作。回退恢复更新前实际文件（包括本地修改），并移除本次新增文件。保留最近三次成功操作的备份；界面提供最近一次回退。不要在恢复完成前手动删除此目录。

更新和回退后都需要重启 ComfyUI；同一进程中不能连续更新。Python 依赖变化会提示重新安装依赖；前端已编译，使用者无需 npm。服务重启、发布服务器、批量部署和安装副本同步由维护者执行。
