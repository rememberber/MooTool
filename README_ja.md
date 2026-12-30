![MooTool logo](assets/logo/logo-128.png)

[English](README.md) · [简体中文](README_zh_CN.md) · **日本語**

# MooTool

開発者向けのローカルデスクトップツールセット。JSON、クイックノート、HTTP、テキスト比較、ファイル処理など。

## エディションとダウンロード

各製品はインストール ID、データ、バージョン、更新チャネルが独立しています。並行インストール可能で、製品間のバージョン番号は比較できません。

| エディション | 用途 | 現在の安定版 | ガイド |
| --- | --- | --- | --- |
| **Next Electron** | 現在推奨する主力版。Electron / React / TypeScript による総合開発者ツール。 | [ダウンロード 1.6.1](https://github.com/rememberber/MooTool/releases/tag/next-electron-v1.6.1) | [インストール、機能、更新](next/README_ja.md) |
| **Classic (Java)** | 保守を継続する従来の Java / Swing 版。慣れ親しんだ Classic の UI とタブを維持。 | [ダウンロード 2.0.2](https://github.com/rememberber/MooTool/releases/tag/v2.0.2) | [インストール、機能、更新](README_CLASSIC_ja.md) |
| **Next Tauri** | 軽量な Tauri 2 / Rust 版。27 種類のツール、独立ウィンドウ、ノートと JSON の Git ワークフロー。 | 安定版：[ダウンロード 1.2.0](https://github.com/rememberber/MooTool/releases/tag/next-tauri-v1.2.0) | [インストール、機能、更新](next-tauri/README_ja.md) |
| **Next CPUI** | 独立した Rust / CPUI ネイティブツール。WebView なしのコンパクトな作業空間。 | [ダウンロード 1.0.0](https://github.com/rememberber/MooTool/releases/tag/next-cpui-v1.0.0) | [ガイド](next-cpui/README.md) |
| **Next Flutter** | Flutter / Dart デスクトップ版、26 のローカルツール、常駐 JSON・クイックノート。 | [ダウンロード 0.6.0](https://github.com/rememberber/MooTool/releases/tag/next-flutter-v0.6.0) | [ガイド](next-flutter/README.md) |
| **Next macOS Native** | SwiftUI / AppKit ネイティブ版、macOS Apple Silicon / Intel。 | [ダウンロード 1.0.0](https://github.com/rememberber/MooTool/releases/tag/next-macos-native-v1.0.0) | [ガイド](next-macos-native/README.md) |
| **Next FX** | OpenJDK / JavaFX の独立ワークスペース、26 のローカルツールと署名付き更新。 | [ダウンロード 1.0.0](https://github.com/rememberber/MooTool/releases/tag/next-fx-v1.0.0) | [ガイド](next-fx/README.md) |

Electron 1.6.1 / Classic 2.0.2 / Tauri 1.2.0 の Apple Silicon DMG のサイズは **Electron 約 128 MiB、Classic 約 122 MiB、Tauri 約 19 MiB** です。圧縮インストーラーのサイズであり、インストール後の容量やメモリ使用量ではありません。Windows/Linux はパッケージ形式が異なります。推奨主力版は Electron、より小さいインストーラーを望む場合は Tauri が選べます。

[すべての GitHub リリース](https://github.com/rememberber/MooTool/releases) · [Classic Gitee リリース](https://gitee.com/zhoubochina/MooTool/releases)

## はじめて使う

1. 上のガイドから OS と CPU に合うインストーラーを選択します。macOS は Apple Silicon（ARM64）/ Intel（x64）に対応し、DMG を開いてアプリケーションに移動します。Windows/Linux は x64、AppImage は実行権限が必要です。
2. 起動してサイドバー（Next）または Classic のタブからツールを開きます。必要に応じて JSON とクイックノートの保存先を設定します。通常ツールに別途 Java/Node.js は不要です。外部コード実行、OCR、Tauri AI 連携には個別要件があります。
3. 旧版からの移行前に各ガイドでバックアップ・データ移行手順を確認してください。各製品のインストールと更新は他の製品を上書きしません。
4. 現行の安定版では自動チェックとサイレントダウンロードが既定で有効です。明示的に無効化した設定は維持され、再起動インストールには確認、対応パッケージ、権限と検証が必要です。各ガイドで手動更新、安全上の制限を確認し、OS のセキュリティ通知に従ってください。

## 画面例

リポジトリに保存されている既存の画面例です。一部は以前の検証時のものであり、今回の実行確認を意味しません。

| Next Electron · JSON | Next Tauri · JSON |
| --- | --- |
| ![Electron JSON ワークスペース](next/doc/screenshots/p7-json-1440-light.png) | ![Tauri JSON ワークスペース](next-tauri/tests/e2e/__screenshots__/json-file-inspector-zh-light.png) |

[Classic](README_CLASSIC_ja.md) · [Electron](next/README_ja.md) · [Tauri](next-tauri/README_ja.md)

## 実験的な製品

以下は独立した試験的な実装であり、上記の安定版に代わるものではありません。対象 OS がすべて公開・検証済みとは限りません。

- **MooTool Next Compose** — Kotlin / Compose · Windows / Linux / macOS. [開発版 0.1.0（ソースのみ）](next-compose/README.md).

## 開発とリリース

開発は製品別ガイドを参照してください。ルートの Maven プロジェクトは Classic（JDK 25）、Electron は `next/`、Tauri は `next-tauri/`（Node.js 24+、Tauri は Rust 1.88+）です。各製品に独立したビルドとテストがあります。[リリース規約](RELEASE_CONVENTIONS.md) に従い、リポジトリ全体の Latest は Electron を指し、すべての製品の更新を表すものではありません。

README の更新時は 3 言語のトップページと製品別ガイドを同期してください。旧 `scripts/build_readme_i18n.py` は Classic 中心の構成用のため、新構成に対応するまではトップページの再生成に使用しないでください。

## プロジェクトについて

MooTool をご利用いただきありがとうございます。「Moo」は作者の娘の愛称です。

自分の日常の開発作業を支えるために、MooTool を作り続け、改善し続けています。

Swing で開発する Java 開発者は減りましたが、今でもその開発を楽しんでいます。空いた時間を少しずつ、このプロジェクトの開発に注いできました。Web 上に似たツールが多くある中でも、ひとつの形にすることができました。

開発したときと同じくらい、楽しく使っていただければ幸いです。

[![码云Gitee](https://gitee.com/zhoubochina/MooTool/badge/star.svg?theme=blue)](https://gitee.com/zhoubochina/MooTool)
[![GitHub stars](https://img.shields.io/github/stars/rememberber/MooTool.svg)](https://github.com/rememberber/MooTool)
[![GitHub release](https://img.shields.io/github/v/release/rememberber/MooTool)](https://github.com/rememberber/MooTool/releases)
[![GitHub license](https://img.shields.io/github/license/rememberber/MooTool)](https://github.com/rememberber/MooTool/blob/master/LICENSE.txt)

<a href="https://hellogithub.com/repository/4e5f287079734f98890a69d56000b361" target="_blank"><img src="https://api.hellogithub.com/v1/widgets/recommend.svg?rid=4e5f287079734f98890a69d56000b361&claim_uid=0UhXFJvP9ndHtiB" alt="Featured｜HelloGitHub" style="width: 250px; height: 54px;" width="250" height="54" /></a>

## 謝辞

[Hutool](http://hutool.cn/)  
[FlatLaf](https://github.com/JFormDesigner/FlatLaf)  
[vscode-icons](https://github.com/microsoft/vscode-icons)  
[iconfont](https://www.iconfont.cn/)

## 支援 / スポンサー

**MooTool がお役に立った場合は、日々の仕事終わりや週末に費やした開発への支援をご検討ください。皆さまの応援が励みになります。**

![zanshang](assets/material/wx-zanshang.jpg)
