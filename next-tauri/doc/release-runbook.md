# MooTool Next Tauri 独立发布手册

## 产品边界

- 应用名：`MooTool Next Tauri`
- Bundle ID：`com.rememberber.mootool.next.tauri`
- Git 标签：`next-tauri-v{version}`
- 版本 Release：按语义版本自动标记 Pre-release，显式使用 `--latest=false`
- 旧客户端兼容通道：`next-tauri-updater`，同样不竞争仓库级 `Latest`
- 根清单：只允许发布脚本修改 `update-manifest.json` 的 `products.next-tauri`
- Java/Electron 的版本、标签、资产、数据和清单节点不在本流程范围内

架构决策见 [ADR-008](adr/008-updater-manifest.md) 与 [ADR-009](adr/009-code-signing.md)。

## 本地门禁

在 `next-tauri` 目录执行：

```bash
npm ci
npm run check
npm audit --audit-level=high
```

`npm run check` 覆盖发布边界、TypeScript、全部前端和 Rust 测试、生产 Web 构建、Rustfmt 与 Clippy。版本必须在以下位置一致：

- `package.json` 和 `package-lock.json`
- `src-tauri/Cargo.toml` 和 `src-tauri/Cargo.lock`
- `src-tauri/tauri.conf.json`
- `release-notes/{version}.md`

演练支持设置 `CARGO_TARGET_DIR`。使用单独的输出目录时，打包、首次启动检查和体积报告都会读取该目录里的候选版。演练使用独立的应用标识，不创建发布标签。

本地没有签名密钥时可运行 `npm run release:rehearse`，真实签名在 GitHub Actions 中完成。有独立签名环境时可按以下方式构建 macOS 更新包。

```bash
TAURI_SIGNING_PRIVATE_KEY="$HOME/.tauri/mootool-next-tauri.key" \
TAURI_SIGNING_PRIVATE_KEY_PASSWORD="$(<"$HOME/.tauri/mootool-next-tauri.key.password")" \
APPLE_SIGNING_IDENTITY=- \
npx tauri build --bundles app,dmg
```

私钥和密码不得进入仓库、终端日志、构建 Artifact 或诊断包。`APPLE_SIGNING_IDENTITY=-` 仅为 ad-hoc 开发预览；受信任的 macOS 发行必须配置 Developer ID 和公证。

## CI、Secrets 与产物

- `next-tauri-ci.yml` 在推送和 PR 时只执行 Ubuntu 快速检查。需要四平台原生验收时，从 GitHub Actions 手动运行该工作流。版本发布独立触发，保留完整构建与安装检查。
- `next-tauri-release.yml` 对现有 `next-tauri-v*` 标签构建 macOS x64/arm64、Windows x64、Linux x64。
- 每个平台在上传前检查包完整性和首次启动。Windows 的 NSIS 和 Linux 的 Debian 安装包还要通过原生 OCR 验收，从首次确认下载、校验和重启，到识别样图、接收截图选区和卸载。

在带图形会话的开发机上运行 `npm run test:native-ocr` 可单独验收 OCR。传入 `-- --executable=/absolute/path/to/app` 可直接验收已安装的应用。Windows/Linux 验收的安装阶段需要访问模型下载源，测试数据和模型存放在独立临时目录。
- 四个平台完成后统一命名安装包，生成 `latest.json` 和 `next-tauri-release.json`。校验所有安装包摘要和五个更新包的签名后，先上传草稿，确认文件齐备再自动发布。
- `next-tauri-promote-update.yml` 由发布任务直接调用，也支持已发布事件和手动重试。它重新下载并验证公开文件，确认不会降级后更新兼容通道，最后提交根清单的 Tauri 节点。

必需 Secrets：

- `TAURI_SIGNING_PRIVATE_KEY`
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`

可选于 0.x 预览、受信任正式发行必需的 Secrets：

- Apple：`APPLE_CERTIFICATE`、`APPLE_CERTIFICATE_PASSWORD`、`APPLE_SIGNING_IDENTITY`、`APPLE_ID`、`APPLE_PASSWORD`、`APPLE_TEAM_ID`
- Windows：`WINDOWS_CERTIFICATE`、`WINDOWS_CERTIFICATE_PASSWORD`、`WINDOWS_TIMESTAMP_URL`

将本地 updater 密钥配置到 GitHub 时使用标准输入，避免把内容放入命令参数或输出：

```bash
gh secret set TAURI_SIGNING_PRIVATE_KEY < "$HOME/.tauri/mootool-next-tauri.key"
gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD < "$HOME/.tauri/mootool-next-tauri.key.password"
```

仓库中的 `src-tauri/tauri.conf.json` 只保存公钥。修改公钥必须走密钥轮换方案，不能直接替换后发布。

## 发布步骤

1. 同步 package.json、Cargo.toml、tauri.conf.json、两个锁文件和三语版本说明。正文首行为 `# MooTool Next Tauri {version}`，说明产品独立性与平台签名状态。
2. 运行本地检查并确认 GitHub Actions 已配置独立更新签名密钥。正式受信任发行还需平台证书与公证材料。
3. 将发布提交合入 master，创建并推送 `next-tauri-v{version}` 标签。手动运行 Release 工作流时也必须提供已有标签。
4. 查看四个平台的构建、安装和首次启动检查，以及自动发布和提升任务。未发布前不要手动改写清单。预发布不会占用全局 Latest。
5. 核对公开下载链接、README、兼容通道和 `master` 的 `products.next-tauri`。由上一版本验证检查、下载、取消、重试、安装和重启。相同或更低版本不应提示升级。

## 回滚与故障处理

- 构建或上传失败时，可为同一提交重跑。若修改了源码，使用新版本和新标签。已公开的安装包禁止覆盖。
- 已公开但更新通道未完成时运行 `gh workflow run next-tauri-promote-update.yml --ref master -f tag=next-tauri-v{version}`，无需重新打包。
- 已提升的版本出现问题时发布更高版本修复，不回退通道。
- updater 私钥丢失：停止发布，执行经过评审的密钥轮换和人工安装方案；不得无提示更换公钥。
- 数据恢复：在工作区设置页选择完整备份目录。恢复前生成的 `restore-rollbacks` 可用于人工回滚；JSON Vault 恢复到 Tauri 自有 `imported-vaults`，不会覆盖原外部 Vault。
