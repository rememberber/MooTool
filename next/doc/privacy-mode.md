# Private mode / 私密模式 / プライベートモード (Electron)

[English](#english) · [简体中文](#简体中文) · [日本語](#日本語)

## English

Open **Settings → Data & Backup → Privacy & automatic records → Private mode**. The switch is not in the main tool sidebar. It is **off by default** for new profiles; an existing user's chosen setting is retained across restarts.

| When enabled | Behavior |
| --- | --- |
| Automatic tool histories | New general-tool history (for example JSON formatting, calculator and regex), HTTP's redacted metadata history and translation history are not saved. HTTP/translation requests still run normally; their automatic history is suppressed when the mode was enabled at start or enabled during the request. |
| Temporary drafts | Automatic regex, calculator, text comparison, message board and code runner draft/run-option writes are paused. Calculator/regex private drafts do not qualify for persisted recovery checkpoints. Current in-memory edits remain usable, but unsaved private drafts may be lost on quit. |
| Existing records and explicit persistence | Existing histories, drafts and backups remain. Quick Note and JSON file saving/autosave and Git synchronization, favorites, explicitly saved HTTP requests/environments, translation wordbook, saved workflow recipe metadata and pinned/recent command action IDs, other settings, explicit file writes, copy, export and backup are unchanged. Workflow recipes store rules, not processed input/results; avoid putting secrets in names or rule values. |

Turning it off resumes automatic records for new operations and subsequent edits; toggling off does not itself retrospectively save the existing private draft. Continuing to edit a private draft can save its retained contents with the new edit, so remove sensitive text first.

Privacy mode does **not erase or encrypt existing databases/files, hide identity/IP, prevent network traffic, or protect clipboard contents, logs, screenshots, the OS or other apps**. Remote HTTP/translation/Git services and AI clients may still receive data you send or authorize. Explicit exports/backups remain user-controlled and can contain sensitive data.

To delete retained data, use the relevant tool's history deletion controls, or Settings → Data & Backup → Clear legacy crypto history / Clear automatic drafts (enable private mode before clearing the latter). These are explicit cleanup actions, not guaranteed forensic erasure, and do not remove old backups or exported copies. Separately, sensitive crypto results are excluded from automatic history by default; environment values are masked by default; HTTP offers an independent per-request private option.

## 简体中文

打开 **设置 → 数据与备份 → 隐私与自动记录 → 私密模式**。主工具侧栏不再显示该开关。首次安装时**默认关闭**，重启后保留用户原有选择，不重置之前已经开启的设置。

| 开启后 | 行为 |
| --- | --- |
| 自动历史 | 暂停 JSON 格式化、计算器、正则等通用工具的新增历史、HTTP 的脱敏元数据历史和翻译历史。HTTP 和翻译仍可正常联网；请求开始时处于私密模式，或执行期间开启过私密模式，均不自动新增该请求的历史。 |
| 临时草稿 | 暂停正则、计算器、文本对比、留言板、代码运行的自动草稿和运行选项写入，计算器/正则的私密草稿不符合持久化恢复检查点条件。内存中的当前内容仍可使用，但未保存的私密草稿退出后可能丢失。 |
| 仍会保留的内容 | 既有历史、草稿与备份不删除。随手记、JSON 文档保存/自动保存及 Git 同步、收藏、显式保存的 HTTP 请求和环境、翻译生词本、已保存的工作流规则和命令置顶/最近动作 ID、其他设置、手动文件写入/复制/导出/备份均照常。工作流仅保存规则而非实际处理输入输出，请勿在名称或规则值中填写秘密。 |

关闭后，新操作和进一步编辑可恢复自动记录；关闭开关本身不会追溯保存当前私密草稿。如果继续编辑仍保留在内存中的私密草稿，其内容可能随新编辑保存，请先移除敏感内容。

私密模式**不会擦除或加密已有文件/数据库，不隐藏身份或 IP，不阻止网络通信，也不保护剪贴板、日志、截图、操作系统或其他应用**。HTTP、翻译、Git 服务、AI 客户端仍可能接收到你主动发送或授权读取的数据。手动导出、备份也可能包含敏感内容。

要移除已有记录，可在相应工具历史中明确删除，或在「数据与备份」使用「清理加解密旧历史 / 清理自动保存的草稿」（清理草稿需先开启私密模式）。这些是独立、明确的清理操作，不保证存储介质上的残留被彻底擦除，也不会清除旧备份与已导出的文件。其他保护独立生效：随机密码、解密等敏感结果默认不进加解密自动历史；环境变量值默认遮蔽；HTTP 可单次选择私密请求。

## 日本語

**設定 → データとバックアップ → プライバシーと自動記録 → プライベートモード** を開きます。ツールのメインサイドバーにスイッチはありません。新規インストール時は **既定でオフ**、選択した設定は再起動後も保持されます。

| オンの間 | 動作 |
| --- | --- |
| 自動履歴 | JSON 整形、電卓、正規表現などの一般履歴、HTTP のマスク済みメタデータ履歴、翻訳履歴を新規保存しません。HTTP/翻訳の通信は通常どおり行われます。開始時にオン、または実行中にオンへ切り替えたリクエストの自動履歴は保存されません。 |
| 一時下書き | 正規表現、電卓、テキスト比較、メッセージボード、コード実行の下書き・実行オプションの自動書き込みを停止します。電卓と正規表現のプライベート下書きは永続化する復旧チェックポイントの対象外です。メモリ内では使えますが、未保存の下書きは終了後に失われる場合があります。 |
| 保持される内容 | 既存履歴・下書き・バックアップは削除されません。クイックノート、JSON 文書の保存／自動保存と Git 同期、お気に入り、明示保存した HTTP リクエスト・環境、単語帳、ワークフロー手順、ピン留め・最近操作の ID、その他設定、明示的なコピー・エクスポート・バックアップ・ファイル出力は通常どおりです。ワークフローは処理内容ではなくルールを記録します。名前やルール値に秘密を入力しないでください。 |

オフに戻した後の新しい操作・編集は再び自動記録される場合があります。オフへの切替だけで私的な内容を遡って保存することはありません。ただし、メモリ内の下書きを引き続き編集すると内容が新しい編集と一緒に保存される場合があるため、機密内容は先に取り除いてください。

この機能は**既存ファイルや DB の消去・暗号化、身元/IP の匿名化、通信の停止、クリップボードやログ、スクリーンショット、OS、他のアプリの保護を行いません**。外部 HTTP/翻訳/Git サービスや AI クライアントは、送信した内容や許可した読み取り内容を受け取る場合があります。

削除するには各ツールの履歴削除、または設定の旧暗号化履歴・自動保存した下書きの削除機能を使います。下書きの削除は先にプライベートモードをオンにしてください。完全な痕跡消去は保証されず、旧バックアップやエクスポート済みファイルは削除されません。機密の暗号化結果は既定で自動履歴から除外され、環境変数値のマスクや HTTP のリクエスト単位のプライベート指定は独立して動作します。

[HTTP workspace privacy](http-workspace.md) · [Native tool view cache](tool-view-cache.md)
