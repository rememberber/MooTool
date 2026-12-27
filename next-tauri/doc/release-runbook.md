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

本地无需私钥即可运行 `npm run release:rehearse`，演练会跳过更新包生成，在 macOS 上检查应用和 DMG 中的 ad-hoc 签名、OCR 助手及首次启动。GitHub Actions 使用已有的免费 Tauri 更新密钥。需要在本机验证更新包时，使用同一套更新密钥构建。

```bash
TAURI_SIGNING_PRIVATE_KEY="$HOME/.tauri/mootool-next-tauri.key" \
TAURI_SIGNING_PRIVATE_KEY_PASSWORD="$(<"$HOME/.tauri/mootool-next-tauri.key.password")" \
npx tauri build --bundles app,dmg
```

私钥和密码不得进入仓库、终端日志、构建 Artifact 或诊断包。

## 正式版与候选版的安装包

两者都无需购买证书。macOS 构建读取 `src-tauri/tauri.macos.conf.json` 的 `signingIdentity: "-"`，使用免费的 ad-hoc 签名，不使用 Developer ID 或 Apple 公证。Windows 发布未签 Authenticode 的 NSIS 安装包。工作流不导入证书，也无需配置 Apple 或 Windows 凭据。首次打开时系统可能提示开发者身份无法验证，每个版本的中、英、日发布说明均须告知用户。

发布构建保留 Tauri 更新包签名，避免使用会跳过签名的 `--no-sign`。正式版本号只影响预发布标记和版本选择，无需变更证书或密钥。

## CI、Secrets 与产物

- `next-tauri-ci.yml` 在推送和 PR 时执行 Ubuntu 快速检查及 Rust 1.88 严格 Clippy 预检，提前阻止语法、编译、lint 问题。需要完整四平台原生验收时，从 GitHub Actions 手动运行该工作流。
- `next-tauri-release.yml` 的手动 `mode=prepare` 模式提前验证并构建四平台签名安装包及更新包，不要求 tag，**不会发布 Release、修改兼容通道或根清单**。仅允许本仓库受信维护分支（master/main/develop/develop-*、codex/*）显式手动运行，PR 不接触发布密钥。
- 生产前端只构建两次：Mac 原生 OCR 版、Windows/Linux PP-OCR 版。通过编译时标记和文件收据绑定提交、版本、平台后，四个原生任务下载正确前端，不再重复 Vite 构建。仍在每个平台运行 JS 测试、严格 Rustfmt/Clippy/Rust 测试、Mac 重启回滚、原生包签名和安装启动检查。实测最慢的 Intel Mac 将 debug 检查/回滚和 release 签名打包拆成两个并行任务、使用独立缓存键；两者均通过才可发布，实际提速取决于 Intel runner 排队及缓存情况。
- 正式 `next-tauri-v*` 标签优先复用同一 **精确提交 SHA**、同一版本、同仓库、该工作流成功的完整候选 run。校验所有必需 job 成功、两个前端及四个平台 artifact 完整未过期、GitHub 归档 SHA-256/大小、每个平台收据及文件摘要，再重新验签发行元数据和包签名。若找不到可信候选（包括过期、无完整摘要或 GitHub API 不可用），自动执行完整重建；若复用过程中内容损坏则停止发布。绝不使用其它提交或失败 run 的缓存作为发布证据。候选 artifact 保留 14 天；每平台共享 Rust 依赖缓存键，正式完整重建只恢复不保存缓存，缓存保存移到候选或常规 CI。
- 每个平台在上传前检查包完整性和首次启动。Windows 的 NSIS 和 Linux 的 Debian 安装包还要通过原生 OCR 验收，从首次确认下载、校验和重启，到识别样图、接收截图选区和卸载。

在带图形会话的开发机上运行 `npm run test:native-ocr` 可单独验收 OCR。传入 `-- --executable=/absolute/path/to/app` 可直接验收已安装的应用。Windows/Linux 验收的安装阶段需要访问模型下载源，测试数据和模型存放在独立临时目录。
- 四个平台完成后统一命名安装包，生成 `latest.json` 和 `next-tauri-release.json`，用同一 Tauri 更新密钥生成 `latest.json.sig`。清单签名同时绑定注册表摘要。校验所有安装包摘要、更新包及清单签名后，先上传草稿，确认文件齐备再自动发布。
- `next-tauri-promote-update.yml` 由发布任务直接调用，也支持已发布事件和手动重试。它重新下载并验签公开文件，以 tag 时代验证脚本和现有固定公钥核对完整清单及注册表摘要，确认不会降级后更新兼容通道的清单与签名，最后提交根清单的 Tauri 节点。

必需 Secrets：

- `TAURI_SIGNING_PRIVATE_KEY`
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`

将本地 updater 密钥配置到 GitHub 时使用标准输入，避免把内容放入命令参数或输出：

```bash
gh secret set TAURI_SIGNING_PRIVATE_KEY < "$HOME/.tauri/mootool-next-tauri.key"
gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD < "$HOME/.tauri/mootool-next-tauri.key.password"
```

仓库中的 `src-tauri/tauri.conf.json` 只保存公钥。修改公钥必须走密钥轮换方案，不能直接替换后发布。

## 发布步骤

1. 同步 package.json、Cargo.toml、tauri.conf.json、两个锁文件和三语版本说明。正文首行为 `# MooTool Next Tauri {version}`，说明产品独立性与平台签名状态。三语正文合计建议控制在 5000 个 UTF-16 码元内，保证应用内可完整阅读。
2. 运行本地检查并确认 GitHub Actions 已配置独立更新签名密钥。无需准备平台证书或公证材料。
3. **推荐提前准备：**先提交并推送已对齐版本的最终源码到维护分支；在 GitHub Actions 手动运行 `MooTool Next Tauri Release`，选择 `mode=prepare`，tag 留空（命令示例见下）。确认 `Release candidate ready` 和所有平台为成功；不要先打 tag。候选完成后若源码/版本发生变化，必须为新提交重新准备。
4. 将源码按正常维护流程同步到主分支，将 `next-tauri-v{version}` 标签指向候选对应的**精确提交**并推送；若提交发生合并变化，先准备那个实际 tag 提交。正式发布自动复用符合门禁的 artifact 并验签、提升更新通道；没有可信候选自动完整构建。手动重试 Release 工作流选择 `mode=release` 并提供已有标签。未公开前不手动改写清单，预发布不占用全局 Latest。
5. 核对公开下载链接、README、兼容通道和 `master` 的 `products.next-tauri`。由上一版本验证检查、下载、取消、重试、安装和重启。相同或更低版本不应提示升级。

提前准备示例（先推送最终版本提交，再运行）：

```bash
gh workflow run next-tauri-release.yml --ref master -f mode=prepare
# 完整候选成功之后，确认标签指向候选的精确 commit，再推送版本标签。
# 若需要重试正式发布：
gh workflow run next-tauri-release.yml --ref master -f mode=release -f tag=next-tauri-v{version}
```

正式标签阶段命中候选后只执行提交识别、下载与收据验证、发行清单签名、Release 和自动提升，不会重新编译四平台。没有候选时仍需等待完整 Rust 原生构建。候选构建耗时应单独记录；不能把提前的 CI 时间说成全部消失。

## 回滚与故障处理

- 构建或上传失败时，可为同一提交重跑。若修改了源码，使用新版本和新标签。已公开的安装包禁止覆盖。
- 已公开但更新通道未完成时运行 `gh workflow run next-tauri-promote-update.yml --ref master -f tag=next-tauri-v{version}`，无需重新打包。
- 已提升的版本出现问题时发布更高版本修复，不回退通道。
- updater 私钥丢失：停止发布，执行经过评审的密钥轮换和人工安装方案；不得无提示更换公钥。
- 数据恢复：在工作区设置页选择完整备份目录。核对目标数据目录和备份来源。v4 会校验暂存内容，校验只能检测内容变化，请使用可信来源。仍支持 v2 和 v3。升级前保留旧版备份，旧程序无法读取 v4。恢复时在当前数据目录下生成 `restore-rollbacks`，保留原数据库、设置和图库供人工回滚。JSON 库和随手记分别恢复到应用目录下的 `imported-vaults` 和 `imported-quick-notes`，原目录保留。
