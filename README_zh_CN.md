![MooTool logo](assets/logo/logo-128.png)

[English](README.md) · **简体中文** · [日本語](README_ja.md)

# MooTool

开发者常备的本地桌面工具箱：JSON、随手记、HTTP 调试、文本对比、文件处理等。

## 选择版本与下载

MooTool 各产品独立安装、独立存储、独立版本及更新通道，可并行使用。不同产品的版本号不作横向比较。

| 版本 | 适合场景 | 当前稳定版 | 使用指南 |
| --- | --- | --- | --- |
| **Next Electron** | 当前推荐的主力桌面版，Electron / React / TypeScript，适合综合开发者工具场景。 | [下载 1.6.1](https://github.com/rememberber/MooTool/releases/tag/next-electron-v1.6.1) | [安装、功能与更新](next/README_zh_CN.md) |
| **Classic (Java)** | 持续维护的原始 Java / Swing 版，保留熟悉的经典界面和 Tab 工作流。 | [下载 2.0.2](https://github.com/rememberber/MooTool/releases/tag/v2.0.2) | [安装、功能与更新](README_CLASSIC_zh_CN.md) |
| **Next Tauri** | 轻量 Tauri 2 / Rust 版，27 个工具、独立窗口、随手记与 JSON 文件 Git 工作流。 | 稳定版：[下载 1.2.1](https://github.com/rememberber/MooTool/releases/tag/next-tauri-v1.2.1) | [安装、功能与更新](next-tauri/README.md) |
| **Next CPUI** | 独立 Rust / CPUI 原生工具箱，紧凑工作区、无 WebView。 | [下载 1.0.0](https://github.com/rememberber/MooTool/releases/tag/next-cpui-v1.0.0) | [使用指南](next-cpui/README.md) |
| **Next Flutter** | Flutter / Dart 桌面工作台，26 个本地工具，JSON 与随手记常驻。 | [下载 0.6.0](https://github.com/rememberber/MooTool/releases/tag/next-flutter-v0.6.0) | [使用指南](next-flutter/README.md) |
| **Next macOS Native** | SwiftUI / AppKit 原生界面，macOS Apple Silicon 与 Intel。 | [下载 1.0.0](https://github.com/rememberber/MooTool/releases/tag/next-macos-native-v1.0.0) | [使用指南](next-macos-native/README.md) |
| **Next FX** | OpenJDK / JavaFX 精致独立工作台，26 个本地工具、独立签名更新。 | [下载 1.0.1](https://github.com/rememberber/MooTool/releases/tag/next-fx-v1.0.1) | [使用指南](next-fx/README.md) |

以 Electron 1.6.1 / Classic 2.0.2 / Tauri 1.2.0 的 Apple Silicon DMG 为例：**Electron 约 128 MiB，Classic 约 122 MiB，Tauri 约 19 MiB**。这是压缩安装包体积，并非安装后体积或内存测量；Windows/Linux 包型有所不同。Electron 仍是当前推荐的主力版本，注重轻量安装体验可选择 Tauri。

[全部 GitHub Releases](https://github.com/rememberber/MooTool/releases) · [Classic Gitee 发布页](https://gitee.com/zhoubochina/MooTool/releases)

## 第一次使用

1. 从上表打开对应指南，按操作系统及 CPU 架构下载。macOS 区分 Apple 芯片（ARM64）和 Intel（x64），打开 DMG 后拖入「应用程序」。Windows、Linux 使用 x64 安装包，AppImage 需先添加执行权限。
2. 启动应用，从侧栏（Next）或 Classic 的 Tab 打开工具。按需设置随手记、JSON 文档的数据目录。普通工具无需另装 Java/Node 运行时；外部代码运行、OCR、Tauri AI 接入等可选功能有独立要求。
3. 从旧版本迁移前，阅读各版迁移及备份说明。独立产品的安装包及更新通道不会覆盖其他 MooTool 版本。
4. 当前稳定版本默认开启自动检查更新及静默下载，尊重用户已明确关闭的选项；重启安装仍需要确认并满足包型、权限及验签要求。详情见对应指南中的重启更新和手动升级说明。遵循正常的操作系统签名与安全提示。

## 界面示例

以下为仓库已有工具界面截图，部分来自较早验收，不代表本次重新运行验证。

| Next Electron · JSON | Next Tauri · JSON |
| --- | --- |
| ![Electron JSON 工作台](next/doc/screenshots/p7-json-1440-light.png) | ![Tauri JSON 工作台](next-tauri/tests/e2e/__screenshots__/json-file-inspector-zh-light.png) |

[Classic](README_CLASSIC_zh_CN.md) · [Electron](next/README_zh_CN.md) · [Tauri](next-tauri/README.md)

## 实验性产品

以下均为独立探索，不替代上方正式稳定版本。目标平台不等同于已公开发行或完成全部平台验收。

- **MooTool Next Compose** — Kotlin / Compose · Windows / Linux / macOS. [开发版 0.1.0，仅源码](next-compose/README.md).

## 开发与发布

请先阅读各版本指南。仓库根目录 Maven 工程属于 Classic（JDK 25），Electron 在 `next/`，Tauri 在 `next-tauri/`（Node.js 24+，Tauri 另需 Rust 1.88+）。各自提供构建、测试命令。版本及更新隔离规则见[多产品发布约定](RELEASE_CONVENTIONS.md)。仓库级 Latest 当前指向 Electron，而非所有版本的统一更新入口。

维护 README 时，请同步更新三语首页和相应产品指南。旧 `scripts/build_readme_i18n.py` 生成器面向原 Classic 为主的结构；适配新版首页之前，请勿用它覆盖三语首页。

## 关于与致谢

你好！感谢使用 MooTool。「Moo」是我女儿的小名。

我持续构建和改进 MooTool，来支撑自己的日常开发工作。

现在用 Swing 做项目的 Java 开发者越来越少了，但我依然热爱它。所以每当有一点空闲时间，我都会投入到开发中。最终做出了一些成果，尽管网上已有很多类似工具。

希望你使用它的愉快程度，不亚于我开发它时的投入。

[![码云Gitee](https://gitee.com/zhoubochina/MooTool/badge/star.svg?theme=blue)](https://gitee.com/zhoubochina/MooTool)
[![GitHub stars](https://img.shields.io/github/stars/rememberber/MooTool.svg)](https://github.com/rememberber/MooTool)
[![GitHub release](https://img.shields.io/github/v/release/rememberber/MooTool)](https://github.com/rememberber/MooTool/releases)
[![GitHub license](https://img.shields.io/github/license/rememberber/MooTool)](https://github.com/rememberber/MooTool/blob/master/LICENSE.txt)

<a href="https://hellogithub.com/repository/4e5f287079734f98890a69d56000b361" target="_blank"><img src="https://api.hellogithub.com/v1/widgets/recommend.svg?rid=4e5f287079734f98890a69d56000b361&claim_uid=0UhXFJvP9ndHtiB" alt="Featured｜HelloGitHub" style="width: 250px; height: 54px;" width="250" height="54" /></a>

## 特别感谢

[Hutool](http://hutool.cn/)  
[FlatLaf](https://github.com/JFormDesigner/FlatLaf)  
[vscode-icons](https://github.com/microsoft/vscode-icons)  
[iconfont](https://www.iconfont.cn/)

## 鼓励/赞赏

**如果MooTool项目对您有所帮助或带来便利，<br>
欢迎对我每天下班和周末时光的努力进行肯定，<br>
您的赞赏将会给我带来更多动力**

![zanshang](assets/material/wx-zanshang.jpg)
