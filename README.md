![MooTool logo](assets/logo/logo-128.png)

**English** · [简体中文](README_zh_CN.md) · [日本語](README_ja.md)

# MooTool

A local desktop toolbox for developers. Format and query JSON, manage notes, test HTTP APIs, compare text, process files and more.

## Choose your edition and download

MooTool has independent products with separate installation identities, data, versions and update channels. Install them side by side. Version numbers are not comparable across products.

| Edition | Best for | Stable release | Guide |
| --- | --- | --- | --- |
| **Next Electron** | Recommended full-featured desktop toolbox, built with Electron / React / TypeScript. | [Download 1.6.1](https://github.com/rememberber/MooTool/releases/tag/next-electron-v1.6.1) | [Installation, tools and updates](next/README.md) |
| **Classic (Java)** | The original Java/Swing desktop UI and familiar Classic workflow. | [Download 2.0.2](https://github.com/rememberber/MooTool/releases/tag/v2.0.2) | [Installation, tools and updates](README_CLASSIC.md) |
| **Next Tauri** | Lightweight Tauri 2 / Rust edition: 27 tools, native windows, JSON and Quick Notes Git workflows. | Stable release: [Download 1.2.0](https://github.com/rememberber/MooTool/releases/tag/next-tauri-v1.2.0) | [Installation, tools and updates](next-tauri/README_en.md) |
| **Next CPUI** | Native Rust/CPUI toolbox, compact workspace without WebView. | [Download 1.0.0](https://github.com/rememberber/MooTool/releases/tag/next-cpui-v1.0.0) | [Guide](next-cpui/README.md) |
| **Next Flutter** | Flutter / Dart desktop workspace with 26 local tools and resident JSON/notes. | [Download 0.6.0](https://github.com/rememberber/MooTool/releases/tag/next-flutter-v0.6.0) | [Guide](next-flutter/README.md) |
| **Next macOS Native** | Native SwiftUI / AppKit, Apple Silicon and Intel, macOS only. | [Download 1.0.0](https://github.com/rememberber/MooTool/releases/tag/next-macos-native-v1.0.0) | [Guide](next-macos-native/README.md) |
| **Next FX** | OpenJDK / JavaFX Precision Workspace with 26 local tools and independent signed updates. | [Download 1.0.0](https://github.com/rememberber/MooTool/releases/tag/next-fx-v1.0.0) | [Guide](next-fx/README.md) |

For a quick comparison (Electron 1.6.1 / Classic 2.0.2 / Tauri 1.2.0), the Apple Silicon DMG download sizes are approximately **128 MiB (Electron), 122 MiB (Classic), and 19 MiB (Tauri)**. These are compressed installer sizes, not installed size or memory measurements. Linux/Windows offerings differ. Electron remains the recommended main edition; choose Tauri for a smaller desktop package.

[All GitHub releases](https://github.com/rememberber/MooTool/releases) · [Classic Gitee releases](https://gitee.com/zhoubochina/MooTool/releases)

## First use

1. Choose the guide above and download the installer for your OS and CPU architecture. macOS users: choose Apple Silicon (ARM64) or Intel (x64), open the DMG and drag the app into Applications. Windows and Linux use their x64 installers/packages; AppImage requires execute permission.
2. Start the installed app and choose a tool from the sidebar (Next) or the Classic Tabs. For JSON and Quick Notes, select local data/vault directories if desired. Installed editions do not require a separate Java/Node runtime for ordinary tools. Some optional features (external code runners, OCR or Tauri AI integration) have their own requirements.
3. Check the edition-specific migration and backup guide before importing old data. Downloads and updates are edition-specific and do not replace another MooTool product.
4. Automatic update checking and silent download are enabled by default in current stable releases; existing explicit opt-outs remain respected. Installation/restart requires confirmation and supported packages. See each guide for signed update and manual fallback details. OS signing/notarization limitations and normal security prompts still apply.

## Example interfaces

Representative existing screenshots; these show earlier tool captures, not a new runtime acceptance claim.

| Next Electron · JSON | Next Tauri · JSON |
| --- | --- |
| ![Electron JSON workspace](next/doc/screenshots/p7-json-1440-light.png) | ![Tauri JSON workspace](next-tauri/tests/e2e/__screenshots__/json-file-inspector-zh-light.png) |

[Classic](README_CLASSIC.md) · [Electron](next/README.md) · [Tauri](next-tauri/README_en.md)

## Experimental products

The following products are independent experiments, not substitutes for the stable editions above. Target platforms do not imply public installation or full acceptance.

- **MooTool Next Compose** — Kotlin / Compose · Windows / Linux / macOS. [Development 0.1.0 – source only](next-compose/README.md).

## Development and release

Read the guide of the product you want to work on. The root Maven project is Classic (JDK 25); Electron development is in `next/` and Tauri development in `next-tauri/` (Node.js 24+, Rust 1.88+ for Tauri). Each has its own build and verification commands. See [release conventions](RELEASE_CONVENTIONS.md) for independent tags and update channels. GitHub’s repository-wide Latest currently points to Electron, not all editions. All package links above are product-specific.

For README maintenance: the three root landing pages and product guides are edited together. The legacy `scripts/build_readme_i18n.py` generator targets the old Classic-centric layout; do not run it on these landing pages until it has been adapted.

## About the project

Hi! Thanks for using MooTool. "Moo" is named after my daughter.

I keep building and improving MooTool to support my own day-to-day development work.

Fewer Java developers build with Swing nowadays, but I still enjoy it. So in every bit of free time, I kept working on this project. I finally shipped something, though many similar tools exist on the web.

Hope you enjoy using it as much as I enjoyed building it.

[![码云Gitee](https://gitee.com/zhoubochina/MooTool/badge/star.svg?theme=blue)](https://gitee.com/zhoubochina/MooTool)
[![GitHub stars](https://img.shields.io/github/stars/rememberber/MooTool.svg)](https://github.com/rememberber/MooTool)
[![GitHub release](https://img.shields.io/github/v/release/rememberber/MooTool)](https://github.com/rememberber/MooTool/releases)
[![GitHub license](https://img.shields.io/github/license/rememberber/MooTool)](https://github.com/rememberber/MooTool/blob/master/LICENSE.txt)

<a href="https://hellogithub.com/repository/4e5f287079734f98890a69d56000b361" target="_blank"><img src="https://api.hellogithub.com/v1/widgets/recommend.svg?rid=4e5f287079734f98890a69d56000b361&claim_uid=0UhXFJvP9ndHtiB" alt="Featured｜HelloGitHub" style="width: 250px; height: 54px;" width="250" height="54" /></a>

## Acknowledgements

[Hutool](http://hutool.cn/)  
[FlatLaf](https://github.com/JFormDesigner/FlatLaf)  
[vscode-icons](https://github.com/microsoft/vscode-icons)  
[iconfont](https://www.iconfont.cn/)

## Support the author

**If MooTool helps you, consider supporting the evenings and weekends spent building it — your appreciation keeps me motivated.**

![zanshang](assets/material/wx-zanshang.jpg)
