# MooTool Next Tauri

[English](README_en.md) · [简体中文](README.md) · **日本語** · [MooTool](../README_ja.md)

Tauri 2、Rust、React、TypeScript を用いた軽量開発者向けデスクトップツールセット。27 種類のツール、簡体中文・英語・日本語に対応し、Classic / Electron とは独立してインストール、データ保存、更新を行います。

## 安定版 1.2.1

**1.2.1 ではサイドバーでツールを切り替えたときのちらつきを修正しました。** 複数のツールを続けてクリックしても、次のツールが表示されるまで現在の画面が残ります。

**1.2.0:** PDF の完全ローカル圧縮、3段階プリセット、DPI/JPEG品質、目標サイズ、複数回探索、一括サイズ比較、上書きしない保存。未達成の場合は明示します。1.1.1 のクイックノート全文選択修正も含みます。

[1.2.1 リリース](https://github.com/rememberber/MooTool/releases/tag/next-tauri-v1.2.1) · [3言語のリリースノート](release-notes/1.2.1.md)

| プラットフォーム | インストーラー / ダウンロード | インストール方法 |
| --- | --- | --- |
| macOS Apple Silicon | [ARM64 DMG](https://github.com/rememberber/MooTool/releases/download/next-tauri-v1.2.1/MooTool-Next-Tauri-1.2.1-mac-arm64.dmg) | DMG を開き、アプリを「アプリケーション」へドラッグ |
| macOS Intel | [x64 DMG](https://github.com/rememberber/MooTool/releases/download/next-tauri-v1.2.1/MooTool-Next-Tauri-1.2.1-mac-x64.dmg) | DMG を開き、アプリを「アプリケーション」へドラッグ |
| Windows x64 | [EXE setup](https://github.com/rememberber/MooTool/releases/download/next-tauri-v1.2.1/MooTool-Next-Tauri-1.2.1-win-x64-setup.exe) | インストーラーを実行。必要に応じてポータブル版 |
| Linux x64 | [DEB](https://github.com/rememberber/MooTool/releases/download/next-tauri-v1.2.1/MooTool-Next-Tauri-1.2.1-linux-x64.deb) · [AppImage](https://github.com/rememberber/MooTool/releases/download/next-tauri-v1.2.1/MooTool-Next-Tauri-1.2.1-linux-x64.AppImage) | パッケージマネージャーでインストール。必要に応じてポータブル版 |

OS/CPU に合うパッケージを選んでください。Linux AppImage には実行権限が必要です。通常ツールの利用に Node.js や Rust は不要ですが、外部ランタイムや AI 連携は個別要件があります。macOS は ad-hoc 署名で Apple 公証なし、Windows は Authenticode 署名なしです。公式配布元を確認し、通常の OS セキュリティ通知に従ってください。

## はじめて使う

- サイドバーまたはコマンドパレットからツールを開き、お気に入りをグループ分け、必要に応じて独立ウィンドウに分離。JSON とクイックノートは初回表示後に常駐。その他の未使用ビューは最大3件・2分間の上限で解放し、編集中、実行中、分離・復旧中のビューは保持します。
- ノートと JSON の各 Vault ディレクトリを設定。Git パネルで履歴や差分を確認し、任意でコミット・定期プルを設定できます。ノートは Markdown プレビュー、画像添付、検索に対応します。
- HTTP のフォルダー、環境変数、HTTPS オリジンに紐づく認証情報参照。明示的に保存するリクエスト・レスポンスは OS 認証情報ストアの鍵で AES-256-GCM により暗号化します。自動 HTTP 履歴はメタデータのみで、過去の本文、ヘッダー、Cookie を復元・再送しません。プライベートモードは履歴と下書きの自動保存を停止し、環境変数は既定でマスクされます。認証情報ストアが使えない場合に平文保存しません。旧レコードは明示的な削除まで保持します。[HTTP プライバシー](doc/http-workspace.md) を参照。
- PDF ページのサムネイル、並べ替え、回転、削除、新規保存。ローカル PDF 圧縮（軽度・標準・高圧縮、DPI と JPEG 品質、ファイルごとの目標サイズを最大10回探索、一括比較と上書きしない保存）。安全に互換性のある RGB 画像のみを再圧縮し、文字・ベクター・特殊画像は保持します。暗号化・署名付き PDF は未対応で、目標未達は明示します。一括リネームのプリセット、制限付き正規表現、プレビュー、元に戻す機能。コマンドパレットの保存レシピは手順のみで、実際の入力・出力を保存しません。
- 外部コード実行は設定した Java/Groovy/Python/Node.js を利用。Java 正規表現モードは JDK 11+ が必要です。

![Tauri JSON ワークスペース（既存の合成テスト画面）](tests/e2e/__screenshots__/json-file-inspector-zh-light.png)

[ツール一覧](doc/feature-baseline.md) · [ビューキャッシュ](doc/idle-tool-webview-cache.md) · [プラットフォーム検証](doc/platform-acceptance.md)

## データ移行とバックアップ

設定 → データとバックアップで Java / Electron のインポート元と内容を確認します。先に現在の Tauri データをバックアップし、元データは変更しません。移行レポートを確認し、認証情報、Git リモート、グローバルショートカットを個別に設定してください。DB schema 18 は対応する旧バックアップと互換性があり、完全バックアップは v4（DB、設定、画像、JSON、クイックノート）で v2/v3 の復元にも対応します。暗号化 HTTP データは OS の認証情報ストアに依存し、別マシンでロックされる場合があります。平文へのフォールバックはありません。現在のリネームプリセットは一般バックアップに含まれません。

## AI 連携

設定 → AI 連携で Codex、Claude Code（MCP/Skill）、Cursor（MCP）を設定できます。このオプション機能には **Node.js 20+** が必要です。設定 → 実行環境で Node.js を選択し、設定プレビューと接続テストを確認後インストール。既存設定はバックアップされ、修復・アンインストールに対応します。ノートと JSON 文書の読み取り許可は個別に既定で無効、取り消し可能。許可された内容は呼び出し元の AI クライアントへ返されます。

## 自動更新

更新の自動確認とサイレントダウンロードは既定で有効、明示的に無効化した設定を維持します。再起動インストールには確認が必要で、Tauri 専用 minisign 信頼鍵、プラットフォーム情報、サイズ、SHA-512 を検証します。書き込み可能な macOS App は再起動ヘルパーによる更新と条件付きロールバックに対応。Windows/Linux はネイティブインストーラーまたはパッケージ管理のルールに従い、macOS と同等の復旧を保証しません。非対応・保護されたパスは手動更新。成功した旧更新ファイルのみ限定的に清掃し、必要な復旧データは保持します。[安全な更新と復旧の境界](README.md#重启更新安全边界) を参照。

## ローカル開発

Node.js 24+、Rust 1.88+、Tauri 2 の各 OS ビルド依存関係。Linux ビルドは Ubuntu 24.04 / PipeWire 1.0 を基準にしています。[プラットフォーム検証](doc/platform-acceptance.md) を参照。

```bash
cd next-tauri
npm ci
npm run dev
npm run check:quick
npm run check
```

`npm run test:e2e` はブラウザ操作・視覚回帰（事前に `npx playwright install chromium`）。`npm run test:native-acceptance` は隔離データで27ツールとウィンドウ、レンダラーの回復を検証。パッケージ演習は `npm run release:rehearse`、デスクトップビルドは `npm run build:desktop`。詳細は [リリースガイド](doc/release-runbook.md)・[中国語の詳細 README](README.md) を参照。
