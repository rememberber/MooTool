# MooTool Next Electron

[English](README.md) · [简体中文](README_zh_CN.md) · **日本語** · [MooTool](../README_ja.md)

Electron、Vite、React、TypeScript による推奨の主力デスクトップ版です。Classic / Tauri とは独立してインストール、データ保存、更新を行います。

## 安定版 1.6.0

[1.6.0 リリース](https://github.com/rememberber/MooTool/releases/tag/next-electron-v1.6.0) · [3言語のリリースノート](release-notes/1.6.0.md)

| プラットフォーム | インストーラー / ダウンロード | インストール方法 |
| --- | --- | --- |
| macOS Apple Silicon | [ARM64 DMG](https://github.com/rememberber/MooTool/releases/download/next-electron-v1.6.0/MooTool-Next-Electron-1.6.0-mac-arm64.dmg) | DMG を開き、アプリを「アプリケーション」へドラッグ |
| macOS Intel | [x64 DMG](https://github.com/rememberber/MooTool/releases/download/next-electron-v1.6.0/MooTool-Next-Electron-1.6.0-mac-x64.dmg) | DMG を開き、アプリを「アプリケーション」へドラッグ |
| Windows x64 | [EXE setup](https://github.com/rememberber/MooTool/releases/download/next-electron-v1.6.0/MooTool-Next-Electron-1.6.0-win-x64-setup.exe) · [Portable EXE](https://github.com/rememberber/MooTool/releases/download/next-electron-v1.6.0/MooTool-Next-Electron-1.6.0-win-x64-portable.exe) | インストーラーを実行。必要に応じてポータブル版 |
| Linux x64 | [DEB](https://github.com/rememberber/MooTool/releases/download/next-electron-v1.6.0/MooTool-Next-Electron-1.6.0-linux-x64.deb) · [AppImage](https://github.com/rememberber/MooTool/releases/download/next-electron-v1.6.0/MooTool-Next-Electron-1.6.0-linux-x64.AppImage) | パッケージマネージャーでインストール。必要に応じてポータブル版 |

公開パッケージは Apple Silicon / Intel macOS、Windows x64、Linux x64 に対応。macOS の初回インストールは DMG を選択（OTA ZIP、blockmap、署名は更新用）。Linux AppImage は実行権限が必要で、DEB はパッケージマネージャーを使用します。通常ツールは同梱ランタイムを使うため、別途 Node.js は不要です。macOS は ad-hoc 署名で Apple 公証なし、Windows は Authenticode 署名なし。公式配布元を確認し、OS のセキュリティ通知に従ってください。

## はじめて使う

- サイドバーまたは Cmd+K（macOS）/ Ctrl+K（Windows/Linux）からツールとコマンドパレットを開きます。ローカル処理レシピは手順のみ保存し、実際の入力・出力は自動保存しません。結果を確認してコピーできます。
- クイックノートと JSON ワークスペースは初回表示後に常駐し、他の未使用ビューは上限・期限付きで解放。編集中、処理中、分離ウィンドウは保持します。
- Classic からデータを移行する場合、設定で移行内容をプレビューし、現在のデータをバックアップしてから実行。ノートと JSON の Vault/Git ディレクトリを個別に設定できます。
- HTTP のフォルダー、環境設定、オリジンに紐づく認証情報参照に対応。明示的に保存するリクエスト・レスポンスは OS の安全なストレージで暗号化され、利用できない場合に平文保存しません。自動履歴はマスクされたメタデータのみで、過去の内容の復元・再送は行いません。環境変数は既定でマスクされます。1.5.1 以降、**設定 → データとバックアップ → プライバシーと自動記録 → プライベートモード** は既定でオフです。オンの間は対象の自動履歴・一時下書きを停止し、以前の記録や明示保存したファイル、Git 同期には影響しません。匿名化や暗号化ではありません。[用途と範囲](doc/privacy-mode.md#日本語) を参照。
- 一括リネームのプリセット、制限付き正規表現、プレビュー、競合確認と元に戻す操作。PDF ページのプレビュー、並べ替え、回転、削除、新規保存。元ファイルは上書きしません。安定版 1.6.0 では [PDF ローカル圧縮](doc/pdf-compression.md#日本語) に対応し、目標サイズ探索、プリセット／DPI・JPEG 品質指定、一括保存とページごとの前後比較を利用できます。
- 画像 OCR は macOS 13+ のシステム Vision を利用。公開 Windows/Linux x64 版では初回に確認・検証の上 PP-OCR コンポーネントをダウンロードし、再起動後はオフラインで認識します。

![Electron JSON ワークスペース（既存の画面例）](doc/screenshots/p7-json-1440-light.png)

[画面例](doc/screenshots/) · [HTTP プライバシー](doc/http-workspace.md) · [ツールビューのライフサイクル](doc/tool-view-cache.md) · [OCR コンポーネント](doc/optional-components.md)

## AI 連携

設定 → AI 連携で Codex、Claude Code、Cursor を選択できます。Codex/Claude Code は MCP と独立 Skill、Cursor は MCP に対応します。内蔵ランタイムを使うため別途 Node.js は不要で、ウィンドウを閉じていても呼び出し可能です。固定インストール先（macOS アプリケーション、Windows インストール版、Linux DEB）から、設定内容、接続を確認後にインストール。AppImage と Windows ポータブル版では一括登録できません。クイックノートと JSON 文書の読み取り許可は既定で無効、許可した内容は AI クライアントへ返される場合があり、随時取り消せます。[AI ガイド](doc/mootool-ai-integration.md) を参照してください。

## 自動更新

更新の自動確認とサイレントダウンロードは既定で有効、明示的に無効化した設定を保持します。インストール前に確認、署名・ハッシュの検証を行います。対応する書き込み可能な macOS App、Windows Portable EXE、Linux AppImage は再起動交換に対応し、安全な場合にロールバックします。Windows NSIS、Linux DEB、非対応・保護されたパスは手動またはパッケージ管理による更新となります。復旧データを保持し、旧版と一時更新ファイルのみを限定的にクリーンアップ。Classic/Tauri とは更新チャネルを分離しています。[更新・復旧ガイド](doc/update-products-and-assets.md) を参照。

## ローカル開発

Node.js 24（CI と同じ）、npm。macOS のソース OCR ビルドには Xcode Command Line Tools、Windows/Linux では [OCR コンポーネント準備](doc/optional-components.md) を参照。通常インストールに開発環境は不要です。

```bash
cd next
npm ci
npm run dev
npm run check
```

`npm run test:product` でキャッシュ、プライバシー、HTTP、PDF、リネーム、UI、レシピを検証。`npm run package:mac` / `package:win` / `package:linux` で対象パッケージを作成します。詳しいツールの使い方と検証は [English detailed README](README.md) にあります。
