# MooTool Classic (Java)

[English](README_CLASSIC.md) · [简体中文](README_CLASSIC_zh_CN.md) · **日本語** · [MooTool](README_ja.md)

MooTool Classic（Java/Swing）は保守を継続する従来のデスクトップ版です。通常インストーラーは Java ランタイムを内蔵し、以下の開発要件は一般ユーザーには不要です。

## 現在の安定版：2.0.2

従来の UI、レイアウト、タブを保持。2.0.2 は FlatLaf を 3.8.1、RSyntaxTextArea を 4.2.0 に更新し、表示とエディターの上流修正を適用し、クイックメモの既存の行間設定を維持します。2.0.0 は HTTP、Groovy、JSON/YAML、テキスト比較、正規表現の信頼性、認証情報、書き込み、SQLite エクスポートを改善。2.0.1 では自動チェックとサイレントダウンロードを既定化し、無効設定を維持、Windows PDF ファイルハンドルを修正しました。Groovy は現在のユーザー権限で動作し、サンドボックスではありません。

## ダウンロードとインストール

[2.0.2 リリース](https://github.com/rememberber/MooTool/releases/tag/v2.0.2)

| プラットフォーム | インストーラー / ダウンロード | インストール方法 |
| --- | --- | --- |
| macOS Apple Silicon | [DMG](https://github.com/rememberber/MooTool/releases/download/v2.0.2/MooTool-2.0.2-mac-apple-silicon.dmg) · [PKG](https://github.com/rememberber/MooTool/releases/download/v2.0.2/MooTool-2.0.2-mac-apple-silicon.pkg) · [TAR.GZ](https://github.com/rememberber/MooTool/releases/download/v2.0.2/MooTool-2.0.2-mac-apple-silicon.tar.gz) | DMG を開きアプリケーションへ移動。PKG またはアーカイブ展開も可 |
| macOS Intel | [DMG](https://github.com/rememberber/MooTool/releases/download/v2.0.2/MooTool-2.0.2-mac-intel.dmg) · [PKG](https://github.com/rememberber/MooTool/releases/download/v2.0.2/MooTool-2.0.2-mac-intel.pkg) · [TAR.GZ](https://github.com/rememberber/MooTool/releases/download/v2.0.2/MooTool-2.0.2-mac-intel.tar.gz) | DMG を開きアプリケーションへ移動。PKG またはアーカイブ展開も可 |
| Windows x64 | [EXE](https://github.com/rememberber/MooTool/releases/download/v2.0.2/MooTool-2.0.2-windows-x64.exe) · [MSI](https://github.com/rememberber/MooTool/releases/download/v2.0.2/MooTool-2.0.2-windows-x64.msi) · [ZIP](https://github.com/rememberber/MooTool/releases/download/v2.0.2/MooTool-2.0.2-windows-x64.zip) | EXE/MSI を実行。ZIP を展開してポータブル利用も可 |
| Linux x64 | [DEB](https://github.com/rememberber/MooTool/releases/download/v2.0.2/MooTool-2.0.2-linux-x64.deb) · [RPM](https://github.com/rememberber/MooTool/releases/download/v2.0.2/MooTool-2.0.2-linux-x64-1-64.rpm) · [TAR.GZ](https://github.com/rememberber/MooTool/releases/download/v2.0.2/MooTool-2.0.2-linux-x64.tar.gz) | パッケージマネージャーでインストール。必要に応じてポータブル版 |

macOS は ad-hoc 署名で Apple 公証なし、Windows は Authenticode 署名なしです。公式製品リリースから入手したことを確認し、通常の OS セキュリティ通知に従ってください。システム保護の無効化は不要です。

## 更新とデータ保護

アプリの更新確認を使用します。自動チェックとサイレントダウンロードが既定で有効ですが、インストールには明示的な確認が必要です。Classic 専用の Ed25519 署名と SHA-256 を検証し、再起動更新、データ保護、安全な場合のロールバックを行います。書き込み可能な公式 macOS App と独立した Windows/Linux ポータブル版が対象。インストーラーやパッケージ管理下のディレクトリ、保護されたパス、非対応データ構成は手動更新となります。信頼鍵を持たない旧版は一度手動更新してください。7日間のクリーンアップおよび復旧条件は [Classic 再起動更新ガイド](CLASSIC_RESTART_UPDATE.md) を参照。OTA ZIP は更新専用のため、初回は上表の通常パッケージを使用してください。

## スクリーンショット

> 以下は MooTool Classic の過去の画面例です（2.0.2 を再撮影したものではありません）。他の製品の画面と検証記録は各 README をご覧ください。

> 主要機能のスクリーンショットは以下の通りです。翻訳、UA 分析、画像アシスタント、PDF、環境変数、システム情報、設定ファイル変換、Protobuf などのモジュールは個別の画像がありません。インストール後、該当タブでお試しください。

![クイックメモ](screen_shoot/quick_note_2_mac.png)

![クイックメモ - クイック置換](screen_shoot/quick_replace_mac.png)

![Overview](screen_shoot/time_mac_2.png)

![Overview](screen_shoot/json_mac_2.png)

![Overview](screen_shoot/host_mac_2.png)

![Overview](screen_shoot/http_mac_2.png)

![Overview](screen_shoot/encode_mac_2.png)

![Overview](screen_shoot/qr_code_mac_2.png)

![Overview](screen_shoot/crypto_mac_2.png)

![Overview](screen_shoot/calculator_mac_2.png)

![Overview](screen_shoot/net_mac_2.png)

![Overview](screen_shoot/color_board_mac_2.png)

![Overview](screen_shoot/regex_mac_2.png)

![Overview](screen_shoot/cron_mac_2.png)

![Overview](screen_shoot/java_mac_2.png)

![Overview](screen_shoot/diff_mac.png)

![Overview](screen_shoot/mt-favoriteColor.png)

![Overview](screen_shoot/quick_note_light_mac.png)

![テーマと外観](screen_shoot/theme.png)

## MooTool 機能一覧

> 以下は MooTool Java の機能一覧です。他の製品の実装済み機能、差異、今後の予定は各ドキュメントをご覧ください。

> 多くのモジュールに **履歴** サブタブがあり、検索・適用・入出力のコピー・削除・全消去に対応しています。

```text
MooTool
├── クイックメモ
│   ├── 多言語シンタックスハイライト
│   ├── 主要言語のコード整形
│   │   ├── SQL
│   │   ├── JSON
│   │   └── Java
│   ├── 番号付き / 箇条書きリスト
│   ├── Markdown リアルタイムプレビュー
│   ├── Markdown への画像挿入
│   ├── エクスポート / 一括エクスポート、検索、全体検索
│   ├── ドキュメント情報（作成/更新日時、文字数など）
│   ├── リンク検出とクリックで開く
│   ├── フォント、サイズ、リストの色
│   └── クイック置換パネル
│       ├── サイドパネルで以下の一括テキスト操作（選択行のみも可）：
│       ├── 自動保存
│       ├── 空白を削除
│       ├── 空行を削除
│       ├── タブ (\t) を削除
│       ├── 指数表記 → 通常の数値
│       ├── 通常の数値 → 指数表記
│       ├── 通常の数値 → 桁区切り
│       ├── 桁区切り → 通常の数値
│       ├── snake_case → camelCase
│       ├── camelCase → snake_case
│       ├── 大文字 → 小文字
│       ├── 小文字 → 大文字
│       ├── 改行を削除
│       ├── 改行 → カンマ
│       ├── 改行 → ','
│       ├── 改行 → ","
│       ├── カンマ → 改行
│       ├── ',' → 改行
│       ├── "," → 改行
│       ├── タブ (\t) → 改行
│       ├── 行単位で重複削除
│       ├── 行単位で重複削除し出現回数を集計
│       ├── エスケープ
│       ├── アンエスケープ
│       ├── 行を逆順に
│       ├── 行を A→Z でソート
│       ├── 行を Z→A でソート
│       └── ピンイン順でソート
├── 時刻変換
│   ├── タイムスタンプ変換
│   │   ├── 日時 → タイムスタンプ（ミリ秒）
│   │   ├── タイムスタンプ（ミリ秒）→ 日時
│   │   ├── タイムスタンプ（秒）→ 日時
│   │   └── 日時 → タイムスタンプ（秒）
│   ├── 履歴
│   ├── フルスクリーン時計
│   └── タイムゾーン選択とショートカット
├── JSON
│   ├── JSON 整形
│   │   ├── キーをアルファベット順にソート
│   │   ├── キーの大文字小文字を無視
│   │   └── 重複キーをチェック
│   ├── JSON 圧縮
│   ├── エクスポート / 一括エクスポート、検索
│   ├── フォントとサイズ
│   ├── JSON キーと値の入れ替え
│   ├── JSON → XML
│   ├── XML → JSON
│   ├── JavaBean → JSON
│   ├── JSON → JavaBean
│   ├── エスケープ
│   ├── アンエスケープ
│   ├── JSON Path で JSON データを取得
│   └── JSON Path をビジュアル選択
├── 翻訳
│   ├── 20 以上の言語を相互翻訳（中/英/日/韓/仏/西/独/露など、自動検出対応）
│   ├── Google / Bing 翻訳（失敗時に自動フォールバック）
│   ├── 単語帳に保存
│   ├── 単語帳
│   │   ├── 検索、新規、編集、削除
│   │   └── 再翻訳
│   └── 翻訳履歴
├── Host
│   ├── Host 整形 / シンタックスハイライト
│   ├── システム hosts の管理 / 表示
│   ├── Host のインポート / エクスポート
│   └── 検索、検索と置換
├── HTTP
│   ├── HTTP リクエスト（GET/POST/PUT/DELETE/HEAD/PATCH/OPTIONS）
│   ├── cURL インポート
│   ├── HTTP ヘッダー / ボディの整形
│   ├── リクエスト管理
│   ├── リクエスト履歴
│   └── 検索
├── UA 分析
│   ├── User-Agent 解析（ブラウザ、エンジン、OS、デバイスタイプ/ブランド/モデルなど）
│   ├── モバイル / Bot クローラーの検出
│   ├── プリセット UA（Chrome、Firefox、Safari、Edge、WeChat 内蔵ブラウザ、curl など）
│   ├── 貼り付け / クリア
│   └── 履歴
├── エンコード / デコード
│   ├── Native → Unicode
│   ├── Unicode → Native
│   ├── URL エンコード / デコード
│   ├── Native → 16 進数
│   ├── 16 進数 → Native
│   ├── Native → ASCII（10/16 進コードポイント）
│   ├── ASCII → Native
│   └── 履歴
├── QR コード
│   ├── QR コード生成
│   │   ├── サイズをカスタム
│   │   ├── 誤り訂正レベルをカスタム
│   │   └── ロゴをカスタム
│   ├── QR コード解析
│   ├── クリップボードから読み取り
│   └── 履歴
├── 暗号化 / ランダム
│   ├── 中国国密 SM2 / SM3 / SM4 に対応
│   ├── 対称暗号の暗号化 / 復号
│   │   ├── AES
│   │   ├── DES
│   │   └── SM4
│   ├── 非対称暗号の暗号化 / 復号
│   │   ├── RSA
│   │   └── SM2（暗号化/復号、秘密鍵署名、公開鍵検証）
│   ├── ダイジェスト（ファイル / テキスト）
│   │   ├── MD5
│   │   ├── SHA1
│   │   ├── SHA256
│   │   ├── SHA384
│   │   ├── SHA512
│   │   └── SM3
│   ├── Base64 エンコード / デコード
│   ├── Base32 エンコード / デコード
│   ├── ランダム UUID 生成
│   ├── 数字 / 英字 / 英数字のランダム文字列（桁数指定）
│   ├── 複雑なランダムパスワード（桁数指定）
│   └── 履歴
├── 電卓
│   ├── 四則演算
│   ├── 進数変換
│   ├── 最大公約数
│   ├── 最小公倍数
│   ├── 順列と組み合わせ
│   └── 履歴
├── ネットワーク / IP
│   ├── IP 検索
│   ├── ドメイン検索
│   ├── netstat
│   ├── ping
│   ├── IPv4 ↔ long 変換
│   ├── WHOIS 検索
│   └── DNS フラッシュ
├── カラーパレット
│   ├── テーマ / 標準カラー
│   ├── スクリーンカラーピッカー
│   ├── 自由な色選択
│   ├── カラー形式変換
│   ├── お気に入りカラー
│   ├── カラー演算（反転、交差、加算、差分、平均）
│   └── 履歴
├── 画像アシスタント
│   ├── ローカル画像ホスト
│   ├── スクリーンショット
│   ├── クリップボードから取得 / クリップボードへコピー
│   ├── ズームツールバー（拡大/縮小/原寸/ウィンドウに合わせる）
│   ├── 画像 Base64 エンコード / デコード
│   ├── 画像圧縮
│   ├── 画像ウォーターマーク
│   └── 画像 OCR（Tesseract）
├── Cron
│   ├── Cron 式ビルダー
│   ├── Cron 式解析（Linux 5 フィールド / Quartz 6〜7 フィールド）
│   ├── Cron 式検証
│   ├── Cron を自然言語に変換
│   ├── 次の 10 回の実行時刻
│   ├── お気に入り Cron 式
│   ├── 履歴
│   └── よく使う Cron 式
├── 正規表現
│   ├── 正規表現マッチテスト
│   ├── お気に入り正規表現
│   ├── よく使う正規表現
│   └── 履歴
├── Java
│   ├── Java/Groovy 整形とハイライト
│   ├── Java/Groovy インタプリタ実行
│   └── 履歴
├── フォーマット
│   ├── アップロードファイルの整形
│   │   ├── Nginx 設定
│   │   ├── XML
│   │   ├── HTML
│   │   └── Java
│   ├── 貼り付けて整形（Nginx / Java / XML / HTML）
│   └── 履歴
├── PDF
│   ├── PDF 分割
│   └── PDF 結合
├── 環境変数
│   ├── システム環境変数（表形式）
│   ├── Java properties
│   └── 更新 / エクスポート
├── システム情報
│   ├── OSHI でローカルのシステム/ハードウェア情報を収集。初回タブ表示または更新時に読み込み：
│   ├── システム（OS、コンピュータ、ファームウェア、マザーボードなど）
│   ├── CPU
│   ├── メモリ
│   ├── ストレージ
│   └── ネットワーク
├── 設定ファイル変換
│   ├── Properties → YAML
│   ├── YAML → Properties
│   ├── YAML 検証（構文と行番号）
│   ├── YAML 整形
│   ├── 履歴
│   ├── JSON → YAML（TODO）
│   └── YAML → JSON（TODO）
├── テキスト比較
│   ├── 左右並列比較（スクロール同期）
│   ├── 統合 diff
│   └── diff をコピー
├── Protobuf
│   ├── JSON ↔ Protobuf バイナリ変換
│   │   ├── Hex / Base64 出力
│   │   └── `.proto` 定義の整形
│   ├── Wire Format デコード（`.proto` 不要）
│   ├── Hex / Base64 変換
│   └── 履歴
└── アプリと設定
    ├── 同期とバックアップ（Git 同期、データエクスポート）
    ├── キーボードショートカット
    ├── データディレクトリのカスタム
    ├── 更新の自動確認・ダウンロード（既定で有効、インストールは確認）
    ├── SQL 方言
    ├── システムトレイ
    ├── ウィンドウ動作
    │   ├── macOS / Windows：閉じるボタンで Dock / タスクバーに最小化、バックグラウンドで継続
    │   └── Linux：閉じるボタンでアプリを終了
    ├── 外観
    │   ├── 多数のテーマ（Flat Light/Dark、macOS、One Dark、Monokai など）
    │   ├── アクセントカラー
    │   ├── システムのアクセントに追従
    │   ├── ウィンドウ背景の没入型表示
    │   ├── 起動時に最大化
    │   └── タブをアイコンのみ表示
    └── レイアウト
        ├── パネル位置（上/下/左/右）
        └── 全体フォントとサイズ
```

## 開発者向けメモ

複数製品のバージョン、Git tag、GitHub Release、`Latest`、CI 分離ルールについては、[複数製品のリリース規約](RELEASE_CONVENTIONS.md)を参照してください。

各製品は独立したプロジェクトです。製品表の README を読み、対応するディレクトリで開発してください。以下の JDK、IntelliJ IDEA、Maven、パッケージ作成の説明は、リポジトリ直下の MooTool Java にのみ適用されます。

最低 JDK：**25**<br>
開発を始める前に、**下図のとおり IntelliJ IDEA を設定**し、**maven clean** を実行してください：
![considerations](assets/material/gui_build.png)

### パッケージングと CI

パッケージング用 JDK をローカルにダウンロードしてキャッシュできます：

- JDK アーカイブ：`downloads/jdks/`
- 展開済み JDK：`jdks/<os>/<arch>/home`

ダウンロードスクリプトは Eclipse Temurin 25 を使用し、バージョンが一致する JDK のみ再利用します。古いキャッシュは `--force` で置き換えてください。

#### ローカルパッケージング JDK の準備

```bash
python3 scripts/prepare_jdks.py --targets mac-x64
python3 scripts/prepare_jdks.py --targets mac-arm64
python3 scripts/prepare_jdks.py --targets windows-x64
python3 scripts/prepare_jdks.py --targets linux-x64
```

すべてのダウンロード先を一度に確認：

```bash
python3 scripts/prepare_jdks.py --targets all --resolve-only
```

#### ローカルパッケージコマンド

デフォルトの `mvn clean package` は現在の JDK で macOS universal パッケージをビルドします。

プロファイル `mac-intel`、`mac-apple-silicon`、`windows-x64`、`linux-x64` は `validate` 段階で `jdks/` の JDK を検証します。先に `scripts/prepare_jdks.py` を実行しないとビルドは失敗します。

キャッシュ済み JDK で特定プラットフォーム向けにパッケージ：

```bash
mvn clean package -Pmac-intel -Dmaven.test.skip=true
mvn clean package -Pmac-apple-silicon -Dmaven.test.skip=true
mvn clean package -Pwindows-x64 -Dmaven.test.skip=true
mvn clean package -Plinux-x64 -Dmaven.test.skip=true
```

出力ディレクトリ：

- デフォルト：`target/`
- Intel Mac：`target/mac-intel/`
- Apple Silicon Mac：`target/mac-apple-silicon/`
- Windows x64：`target/windows-x64/`
- Linux x64：`target/linux-x64/`
