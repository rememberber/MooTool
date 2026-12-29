# MooTool Next Tauri

[English](README_en.md) · **简体中文** · [日本語](README_ja.md) · [MooTool](../README_zh_CN.md)

MooTool Next Tauri 是一款面向开发者的桌面工具箱，内置 **27 个工具**，支持简体中文、英语和日语。它基于 Tauri 2、Rust、React 和 TypeScript 构建，可与 MooTool Java、MooTool Next Electron 并行安装，各自保存数据和接收更新。

[安装与更新](#安装与更新) · [工具与工作区](#工具与工作区) · [数据迁移与备份](#数据迁移与备份) · [AI 接入](#ai-接入) · [本地开发](#本地开发)

## 1.2.1 稳定版

**1.2.1 修复了从侧栏切换工具时的短暂闪烁。** 快速连续点击多个工具时，工作区会保留当前画面，直到下一个工具显示。

**1.2.0 新功能**：PDF 本地压缩支持轻度、标准、高强度，自定义 DPI / JPEG 质量与目标大小，多轮寻找参数、批量体积对比及另存，不上传或覆盖文件；不保证所有 PDF 达到目标。保留 1.1.1 的随手记全文选择修复。

- **更轻量的工作区**：JSON 和随手记常驻；其他干净、未使用的闲置工具最多缓存三个，两分钟后回收。编辑中、任务运行中、分离窗口和恢复中的视图不自动回收。详见 [原生视图缓存](doc/idle-tool-webview-cache.md)。
- **私密模式**：在设置 → 数据与备份启用，暂停自动历史和工具草稿，显式文件/文档保存不受影响。环境变量默认遮蔽，逐行显示和确认导出；真实 Tauri 运行属性替代旧 Electron 标签。旧敏感历史不自动删除，可明确清理。
- **HTTP 工作区**：文件夹、环境变量、HTTPS 源站绑定凭据，显式保存的请求和响应加密；默认历史只保存源站等元数据，安全 cURL 和禁用自动重定向。详见 [HTTP 隐私与凭据](doc/http-workspace.md)。
- **页面与文件助手**：PDF 实际页面缩略图、重排、旋转、删除和另存，原文件不覆盖；空任务提交禁用。图片 JPEG 保存和 PDF 预览稳定性修复。
- **复用处理**：批量重命名支持预设、安全正则替换、预览、冲突检查和撤销；命令面板支持保存有界的处理步骤，不保存执行时的输入和结果。
- 900×600 紧凑布局、三语深浅主题、折叠侧栏选中态与设置入口。保留首页、独立更新通道、系统安全边界和已保存的用户选项。

1.1.0 使用数据库结构版本 18。旧版完整备份仍可验证恢复；加密 HTTP 数据依赖本机系统凭据库，跨机器恢复时可显示锁定条目，不能降级为明文。重命名预设保留在当前应用配置目录，暂未包含在通用数据备份中。

## 安装与更新

[1.2.1 发布页](https://github.com/rememberber/MooTool/releases/tag/next-tauri-v1.2.1) · [中英日版本说明](release-notes/1.2.1.md)

| 平台 | 1.2.1 安装包 | 安装方式 |
| --- | --- | --- |
| Windows x64 | [EXE](https://github.com/rememberber/MooTool/releases/download/next-tauri-v1.2.1/MooTool-Next-Tauri-1.2.1-win-x64-setup.exe) | 运行安装程序 |
| macOS Apple Silicon | [ARM64 DMG](https://github.com/rememberber/MooTool/releases/download/next-tauri-v1.2.1/MooTool-Next-Tauri-1.2.1-mac-arm64.dmg) | 打开磁盘映像，将应用拖入「应用程序」 |
| macOS Intel | [x64 DMG](https://github.com/rememberber/MooTool/releases/download/next-tauri-v1.2.1/MooTool-Next-Tauri-1.2.1-mac-x64.dmg) | 打开磁盘映像，将应用拖入「应用程序」 |
| Linux x64 | [DEB](https://github.com/rememberber/MooTool/releases/download/next-tauri-v1.2.1/MooTool-Next-Tauri-1.2.1-linux-x64.deb) · [AppImage](https://github.com/rememberber/MooTool/releases/download/next-tauri-v1.2.1/MooTool-Next-Tauri-1.2.1-linux-x64.AppImage) | Debian / Ubuntu 可用软件安装器打开 DEB。使用 AppImage 时先赋予文件执行权限 |

正式发布面向 Windows x64、Linux x64 和 Apple Silicon / Intel macOS。普通工具无需另装 Node.js 或 Rust；外部运行时、AI 接入及其他可选功能见下文。Windows 安装包未使用 Authenticode 签名。macOS 使用 ad-hoc 签名，未经 Apple 公证。首次打开时系统可能提示无法验证开发者，请确认文件来自本仓库的 Tauri 发布页。

已安装的用户可在 **设置 → 关于与更新** 查看版本说明、下载更新并重启安装。自动检查与静默下载默认开启，保留用户已明确关闭的设置；新版安装仍需明确确认。正式版只提示升级到更高的正式版本，应用会检查 Tauri 专用签名、文件大小和 SHA-512 摘要。macOS 专用重启更新具有安全回滚条件；Windows/Linux 遵循原生安装器或包管理规则，不能承诺同等回滚能力。详见[重启更新安全边界](#重启更新安全边界)。

## 工具与工作区

从侧栏打开工具，或用命令面板搜索工具和常用操作。可以把常用工具加入收藏、按项目分组，也可以将工具分离到独立窗口。例如，把 HTTP 请求放到另一个窗口，在主窗口用 JSONPath 检查响应。重新停靠时会保留当前内容。

| 分组 | 工具 |
| --- | --- |
| 文本与配置 | 随手记、文本对比、格式化 |
| 开发工具 | JSON、代码运行、配置文件转换、Protobuf、环境变量 |
| 网络工具 | HTTP、Host、网络 / IP、UA 分析 |
| 编码工具 | 编码解码、加解密 / 随机、Regex、Cron、二维码 |
| 实用工具 | 时间转换、留言板、翻译、计算器、调色板、图片工具、PDF、文件预览、批量重命名 |
| 系统工具 | 硬件与系统 |

以下为仓库已有的合成测试界面截图（部分为较早验收）。

![JSON 工作区中的文档树、编辑器、格式化选项与 JSONPath 查询](tests/e2e/__screenshots__/json-file-inspector-zh-light.png)

- **JSON 与随手记**直接读写本地文件。在 **设置 → Vault** 分别选择目录，按需开启自动提交与定时拉取。在各自的 Git 面板中查看提交历史和文件差异。随手记支持 Markdown 预览、图片附件和正文搜索。
- **HTTP 与代码运行**：HTTP 支持导入 cURL、请求文件夹和环境配置；自动 HTTP 历史仅记录脱敏元数据（不会恢复或自动重放原请求及响应），代码运行可调用本机 Java、Groovy、Python 或 Node.js。可在 **设置 → 运行环境** 指定路径。正则工具的 Java 模式需要 JDK 11 或更高版本。
- **图片与文件**支持截图、OCR、压缩、水印和批量导出。可在本地拆分、合并、整理或压缩 PDF。压缩支持轻度/标准/高强度、自定义图片 DPI 与 JPEG 质量、每文件目标体积（最多 10 轮寻优）、批量体积对比与新副本保存；不上传文件、不覆盖原文档。仅重压缩安全兼容的 RGB 图片，文字、矢量及特殊图片保留；加密或签名 PDF 不支持，未达到目标会明确提示。批量重命名前可预览结果并检查冲突。

## 数据迁移与备份

1. 打开 **设置 → 数据与备份**，选择 Java 或 Electron 的数据来源，先预览可导入的内容。
2. 确认后，应用会先备份当前 Tauri 数据，再导入所选内容。来源文件保持不变。Electron 用户可以迁移 HTTP 请求、随手记、编辑器草稿、布局和应用内快捷键等。
3. 查看迁移报告，检查常用工具和文档库。凭据、Git 远程地址和全局快捷键沿用本机配置，需要时请单独设置。

**升级前请保留旧版备份。** 已发布的 1.2.1 使用数据库结构版本 18。完整备份采用 v4 格式，包含数据库、设置、图库、JSON 文档和随手记，恢复前会校验文件内容。也可恢复 v2 和 v3 备份。恢复随手记时会切换到新目录，原目录保留。

## AI 接入

Codex 和 Claude Code 支持 MCP、Skill 或两者一起安装，Cursor 支持 MCP。此功能需要本机 Node.js 20 或更高版本。若未检测到 Node.js，请在 **设置 → 运行环境** 指定路径，再刷新预览。

在 **设置 → AI 接入** 选择客户端，预览待修改的文件并测试连接。连接测试会启动本地 MCP 服务、列出工具并调用 JSON 格式化。安装前会备份已有配置。安装后请重新加载客户端。移动应用或更换 Node.js 路径后，可在同一页面修复配置或卸载接入。

随手记与 JSON 文档库的只读授权默认关闭，可分别开启。授权适用于所有已接入的客户端，文档内容会返回给发起调用的客户端。撤销后下一次调用即失效，更换文档库位置后需重新授权。

## 本地开发

准备 Node.js 24+、Rust 1.88+ 和当前平台的 Tauri 2 构建依赖。Linux 源码构建以 Ubuntu 24.04 / PipeWire 1.0 依赖为基准，详见 [平台验收](doc/platform-acceptance.md)。以下命令从仓库根目录开始执行。

```bash
cd next-tauri
npm ci
npm run dev
```

| 命令 | 用途 |
| --- | --- |
| `npm run check:quick` | 检查产品边界、三语文案、发布配置、工具清单、类型和前端单测 |
| `npm run check` | 在快速检查基础上构建前端，运行 Rustfmt、Clippy 和 Rust 测试 |
| `npm run test:e2e` | 运行浏览器交互与视觉回归，首次运行前执行 `npx playwright install chromium` |
| `npm run test:native-acceptance` | 在隔离数据目录验收 27 个工具、窗口分离与回停、会话隔离和渲染恢复 |
| `npm run build:desktop` | 构建桌面可执行文件 |
| `npm run release:rehearse` | 在本机演练打包与启动，无需正式更新私钥 |

日常推送和 PR 运行 Ubuntu 快速检查与严格 Rust lint。需要完整平台验收时，在 GitHub Actions 的 **MooTool Next Tauri CI** 中选择 **Run workflow**。性能基准按需执行，命令为 `npm run performance:baseline`。发布前推荐在 **MooTool Next Tauri Release** 选择 `mode=prepare`（tag 留空），提前构建并验证四平台签名候选；推送指向同一精确提交的 `next-tauri-v*` 标签时复用该候选，不提前公开更新。如候选缺失或不可验证，则完整重建。

[功能清单](doc/feature-baseline.md) · [Electron 体验对照](doc/electron-parity.md) · [平台验收](doc/platform-acceptance.md) · [性能基线](doc/performance-baseline.md) · [发布手册](doc/release-runbook.md)

### 重启更新安全边界

- 沿用本产品现有 Tauri minisign 更新信任密钥，独立筛选稳定版和候选版。新发行签署每个 tag 的完整版 `latest.json`（包含产品、tag、版本、平台包哈希及发行注册表摘要）；使用新协议的客户端发现旧发行没有清单签名时，仅提供手动安装。兼容更新通道仍与 Classic、Electron 独立。发布使用现有 `TAURI_SIGNING_PRIVATE_KEY` 和 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`，不需要 Apple Developer ID，也不复用其他产品密钥。
- macOS：下载并验证应用归档大小、摘要、更新签名及 Bundle 标识、版本、架构与 ad-hoc 代码签名。明确确认后，独立助手先握手，再等待旧程序退出，快照已关闭的设置与 SQLite 数据库及日志，原位替换并通过 LaunchServices 正常启动。不会移除系统隔离属性、提升权限或绕过 Gatekeeper。工作台确认就绪后，旧 App 和私有数据快照保留七天；启动及每日仅有界清理可确认成功的本产品阶段目录。
- 新应用未就绪且已退出、配置和数据库未变化时，恢复并重启原应用。如果新版本已经修改数据，或者仍在运行但未就绪，则保留新版、旧版备份及数据快照，不强制降级或覆盖用户文件。在 **设置 → 关于** 查看恢复提示。安装位置不可写、从 DMG 或 App Translocation 运行、自动安装无法安全完成时，请从官网选择对应安装包，退出应用后手动更新。
- Windows NSIS 和 Linux AppImage/DEB 经过相同签名清单和下载验证后继续调用原生 Tauri 更新器，遵循系统安装权限和包管理规则；不具备 macOS 专属的启动确认与回滚保证。
