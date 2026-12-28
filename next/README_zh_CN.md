# MooTool Next Electron

[English](README.md) · **简体中文** · [日本語](README_ja.md) · [MooTool](../README_zh_CN.md)

当前推荐的主力桌面版，基于 Electron、Vite、React 和 TypeScript。与 Classic、Tauri 独立安装、保存数据及接收更新。

## 当前稳定版：1.6.0

[1.6.0 发布页](https://github.com/rememberber/MooTool/releases/tag/next-electron-v1.6.0) · [三语更新说明](release-notes/1.6.0.md)

| 平台 | 安装包 / 下载 | 安装方式 |
| --- | --- | --- |
| macOS Apple Silicon | [ARM64 DMG](https://github.com/rememberber/MooTool/releases/download/next-electron-v1.6.0/MooTool-Next-Electron-1.6.0-mac-arm64.dmg) | 打开 DMG，将应用拖入「应用程序」 |
| macOS Intel | [x64 DMG](https://github.com/rememberber/MooTool/releases/download/next-electron-v1.6.0/MooTool-Next-Electron-1.6.0-mac-x64.dmg) | 打开 DMG，将应用拖入「应用程序」 |
| Windows x64 | [EXE setup](https://github.com/rememberber/MooTool/releases/download/next-electron-v1.6.0/MooTool-Next-Electron-1.6.0-win-x64-setup.exe) · [Portable EXE](https://github.com/rememberber/MooTool/releases/download/next-electron-v1.6.0/MooTool-Next-Electron-1.6.0-win-x64-portable.exe) | 运行安装程序；也可选择便携包 |
| Linux x64 | [DEB](https://github.com/rememberber/MooTool/releases/download/next-electron-v1.6.0/MooTool-Next-Electron-1.6.0-linux-x64.deb) · [AppImage](https://github.com/rememberber/MooTool/releases/download/next-electron-v1.6.0/MooTool-Next-Electron-1.6.0-linux-x64.AppImage) | 使用软件包管理器安装；也可选择便携包 |

发布支持 Apple Silicon / Intel macOS、Windows x64 和 Linux x64。macOS 初次安装选 DMG（OTA ZIP、blockmap、签名是更新用资产）；Linux AppImage 需要先添加执行权限，DEB 由系统安装器处理。普通工具使用内置运行时，无需另外安装 Node.js。macOS 使用 ad-hoc 签名、未获 Apple 公证；Windows 无 Authenticode 签名。确认官方来源，遵循操作系统安全提示，不必关闭系统保护。

## 开始使用

- 通过侧栏或 Cmd+K（macOS）/ Ctrl+K（Windows/Linux）打开工具与命令面板。处理步骤支持保存为组合工作流，仅保存规则，实际输入/输出不持久化，先预览再复制。
- 随手记与 JSON 工作台首次打开后常驻内存；其他干净闲置视图有界缓存和超时回收。正在编辑、分离窗口和运行中的视图不自动回收。
- 需要迁移 Classic 时，从设置中的「旧版数据迁移」扫描并预览可导入的数据，先备份现有内容。随手记和 JSON 文档可分别设置 Vault/Git 文件目录。
- HTTP 支持文件夹、环境变量和按源站绑定的凭据引用。显式保存的请求/响应使用系统安全存储加密；不支持或锁定的安全存储不降级为明文。自动 HTTP 历史仅保存脱敏元数据，不恢复旧请求/响应或自动重放；旧记录保留至明确清理。环境变量默认遮蔽。自 1.5.1 起，**设置 → 数据与备份 → 隐私与自动记录 → 私密模式**默认关闭；开启后暂停受控的自动历史和临时草稿，既有记录、明确保存的文件及 Git 同步不受影响，不提供网络匿名或加密能力。详见[私密模式用途与范围](doc/privacy-mode.md#简体中文)。
- 批量重命名可保存预设、有界正则、预览冲突与撤销；PDF 支持页缩略图、重排、旋转、删除后另存；源文件不覆盖。1.6.0 稳定版新增[本地 PDF 压缩](doc/pdf-compression.md#简体中文)：目标大小自动寻优、预设与自定义 DPI/JPEG 质量、批量及逐页前后对比。
- 图片助手 OCR：macOS 13+ 使用本地系统 Vision；公开 Windows/Linux x64 安装包使用按需下载的 PP-OCR 组件，首次下载需确认并校验组件摘要，重启后离线识别。其他工具不依赖该组件。

![Electron JSON 工作台示例（仓库现有截图）](doc/screenshots/p7-json-1440-light.png)

[更多界面示例](doc/screenshots/) · [HTTP 隐私](doc/http-workspace.md) · [工具视图缓存](doc/tool-view-cache.md) · [OCR 组件](doc/optional-components.md)

## AI 接入

在「设置 → AI 接入」选择 Codex、Claude Code 或 Cursor。Codex 和 Claude Code 支持 MCP、独立 Skill 或两者；Cursor 支持 MCP。Electron 复用内置运行时，不另装 Node.js，应用窗口关闭仍可调用。将应用放至固定安装位置（macOS 应用程序、Windows 安装版或 Linux DEB），预览配置、测试连接后再一键安装。AppImage/Windows 便携包不能注册一键接入。随手记和 JSON 文档只读授权默认关闭；授权后内容可能返回 AI 客户端，可随时撤销。详见[AI 接入指南](doc/mootool-ai-integration.md)。

## 自动更新

自动检查更新及静默下载默认开启，保留用户明确关闭的设置。新版安装须明确确认、验签和摘要校验。受支持的可写 macOS App、Windows Portable EXE 和 Linux AppImage 可安全原位重启替换，满足条件时可回滚；Windows NSIS 安装版、Linux DEB 或无法安全原位替换时使用手动或系统包管理更新。旧版和专属临时更新文件有界清理，保留恢复所需数据。与 Classic/Tauri 更新通道隔离。详见[更新和恢复机制](doc/update-products-and-assets.md)。

## 本地开发

Node.js 24（发行 CI 使用 Node 24）、npm；macOS 源码 OCR 开发需要 Xcode Command Line Tools，Windows/Linux 参考[OCR 组件准备](doc/optional-components.md)。这些要求针对源码开发，不是普通用户安装条件。

```bash
cd next
npm ci
npm run dev
npm run check
```

`npm run test:product` 验证视图缓存、隐私、HTTP、PDF、重命名、UI 和工作流；`npm run package:mac` / `package:win` / `package:linux` 构建目标平台安装包。完整命令、工具细节与边界见[English detailed README](README.md)。
