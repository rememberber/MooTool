# MooTool Next CPUI · 1.0.0

一种独立的 Rust + [CPUI](https://github.com/DEEIX-AI/cpui) 原生桌面工具箱。受 [Winc](https://github.com/DEEIX-AI/Winc) 的低开销桌面体验、搜索式双栏设置窗口启发，采用 CPU 渲染，不嵌入 WebView、Chromium 或 Node.js。

1.0.0 是首个正式稳定版本，已于 2026-12-29 发布，采用独立 CPUI 产品 ID、配置、数据和 Ed25519 更新通道，保留 24 个独立工具入口。查看 [正式发布页](https://github.com/rememberber/MooTool/releases/tag/next-cpui-v1.0.0) 与 [发行验收记录](doc/P8-RELEASE-PROTOCOL.md)。

[完整产品路线图：0.2.0 → 1.0.0](doc/ROADMAP.md) · [阶段进度](doc/PROGRESS.md)

## 下载与安装

| 平台 | 官方安装包 |
| --- | --- |
| macOS Apple Silicon | [DMG](https://github.com/rememberber/MooTool/releases/download/next-cpui-v1.0.0/mootool-next-cpui-1.0.0-macos-arm64.dmg) · [ZIP](https://github.com/rememberber/MooTool/releases/download/next-cpui-v1.0.0/mootool-next-cpui-1.0.0-macos-arm64.zip) |
| macOS Intel | [DMG](https://github.com/rememberber/MooTool/releases/download/next-cpui-v1.0.0/mootool-next-cpui-1.0.0-macos-x64.dmg) · [ZIP](https://github.com/rememberber/MooTool/releases/download/next-cpui-v1.0.0/mootool-next-cpui-1.0.0-macos-x64.zip) |
| Windows x64 | [便携 ZIP](https://github.com/rememberber/MooTool/releases/download/next-cpui-v1.0.0/mootool-next-cpui-1.0.0-windows-x64-portable.zip) |
| Linux x64（Ubuntu 兼容） | [DEB](https://github.com/rememberber/MooTool/releases/download/next-cpui-v1.0.0/mootool-next-cpui-1.0.0-linux-x64.deb) |

macOS DMG 拖拽安装，ZIP 用于独立更新。ad-hoc 代码签封不等于 Apple 公证；遵循系统安全提示。默认自动检查和静默校验下载，重启安装需确认，受保护安装位置及 Windows/Linux 使用手动更新。

![0.1.0 原生工作台，合成测试截图](docs/screenshots/workbench-dark.png)

![Winc 风格的独立设置窗口，合成测试截图](docs/screenshots/settings-dark.png)

![0.2.0 JSON Pointer 查询（合成测试数据）](docs/screenshots/json-pointer-dark.png)

## 功能

- 工作台与工具搜索，原生工具导航，设置独立窗口（macOS Command+,）。
- 随手记：原生多行编辑、UTF-8 Markdown、手动保存与防抖原子保存；最多 200 个命名笔记、5 级目录路径、标题搜索与目录筛选、新建与切换；Unicode 查找/替换、行号定位、原生右键、Markdown 标记高亮和每页 80 行的只读预览，防止覆盖旧笔记。原 0.1.0 默认随手记文件保持不变。
- JSON 保序格式化、压缩、错误提示、可点击结构树和 RFC 6901 JSON Pointer 查询；支持有界 JSONPath 子集（如 `$.items[*]`）、本地 JSON↔YAML、XML↔明确的 JSON 树结构转换。最多 8 份内存会话，独立保留输入、结果和查询，不落盘。
- Base64、URL percent encoding、Hex 文本编码与解码。
- Unix 秒/毫秒与 RFC 3339 带时区时间转换。
- SHA-256 / SHA-512 摘要。
- 正则匹配、字节范围与资源上限（Rust regex，不支持回溯引用或 look-around）。
- 有界 LCS 文本差异对齐，插入删除不使未改行错位，保留 LF/CRLF 和尾部换行差异。
- UUID v4：使用 OS 随机性，可设置 1–100 个、大小写与连字符。
- 计算器：支持 + - * / % 与括号，限定输入长度和嵌套，绝不执行任意代码。
- Command+K 快速工具面板、收藏分组、Command+1–9 收藏快捷键（设置可调整顺序/解绑）。
- 中英日语言与外观、字体大小、强调色、紧凑布局、等宽笔记字体、记住上次工具、保存与隐私说明。默认深色，常规工具输入和结果不自动记历史；只有用户明确发送 HTTP 或执行 DNS 查询才联网。

### P3 开发与网络工具

- HTTP：方法、URL、参数、Headers、正文、环境变量、受限 cURL 粘贴导入，冻结请求预览后明确发送/取消；响应脱敏及有界内存预览（请求 1 MiB、响应 2 MiB、15s deadline）。不自动重试、不跟随跳转、不启用 Cookie jar/代理、不记录历史。TLS 正常校验；拒绝自签未信任证书，无忽略 TLS 开关。明文远程 HTTP 必须单独确认且禁止敏感头与环境变量。localhost 固定回环地址。
- 系统凭据存储：HTTPS 精确 origin 绑定的 Bearer 别名，macOS Keychain / Windows Credential Manager / Linux Secret Service；不可用就报错，不回落明文文件，不自动读取其他凭据。实际各平台 OS 凭据保存/删除流程仍待验证。
- Hosts：只读读取、检查冲突，冻结系统差异后确认，私有原件和草稿，安全条件下原子交换；系统目录受保护或元数据复杂时不提权，保留手动文件；不明确结果时先检查系统文件。自动应用只在受支持的私有、当前用户所有路径，不假设有管理员权限。
- CIDR / DNS、环境变量名列表与单项显式临时揭示、UA 启发式解析、严格 JSON↔TOML、UTC 五字段 Cron、HMAC-SHA256、AES-256-GCM（随机 nonce、认证失败拒绝）、OS 安全随机、二维码本地 bitmap/SVG；拒绝超限和不支持的语义。

### P4 文件工作台
- 文件选定后有界读取：SHA-256（最多 512 MiB）和文本/十六进制预览，只另存摘要。批量重命名前审阅原名/目标名及冲突，冻结文件身份，原子不覆盖，保留恢复日志和明确撤销。
- PNG、JPEG、WebP（无损）、BMP 静态图片，尺寸/质量/透明处理、EXIF 方向、图片水印五位置、编码结果预览；本地二维码识读与最多 8 色取色，不打开链接。动画图片和超限尺寸明确拒绝。
- PDF 压缩：每份最大 50 MiB / 500 页，批量 1–20 份；轻度、标准、高强度、自定义 JPEG 质量及 DPI、目标体积多轮选择。仅在可验证的直接图片放置中降低 DPI；未知布局保持像素。保留文字、矢量和未支持的图片，原文件不改，明确未达目标。
- PDF 整理：按指定页码范围（如 `3,1-2`、`5-3`）及文件顺序拆分、合并、重排；1–20 份合计 50 MiB/500 页。复制原页内容与资源、保留页框/旋转，拒绝签名/加密、书签/表单/附件等复杂结构；选中页注释或其他无法验证的结构拒绝。文档级元数据不转移。
- 不可信 PDF 在独立本地 helper 解析，引入输入/输出上限、取消、超时、采样内存监控；Mac/Windows 的内存采样不是硬隔离。所有另存不覆盖现有文件。

### P5 系统与工作流

- Protobuf：本地 Hex/Base64 或显式选择二进制文件，无需 schema，检查 wire 0/1/2/5、原始字段号与有界内容；不猜测 signed/string/message 类型，拒绝无效、group、截断、超限（1 MiB/2048字段）。
- 系统概况：明确读取 OS、架构、可用逻辑 CPU、物理内存，不读取身份、序列号、进程、环境或网络地址；部分细节因平台而异。
- macOS OCR：原生系统 Vision 独立 CPU-only helper，PNG/JPEG 静态图、单选英语/简体/繁体中文/日语，16 MiB/6000边/20MP，取消、限时、采样内存/输出，无本产品上传或自动模型下载。Windows/Linux 本地模型尚未接入。
- Git：明确选择普通仓库根目录，只读 HEAD、loose/packed branch refs 与 detached/未出生分支；不执行 Git、hooks、配置、网络或写入。链接式 worktree、工作树状态及更复杂 Git 操作尚未支持。
- macOS/Linux 运行时：明确选定程序、冻结实际路径/身份 SHA-256、JSON 参数数组后再确认运行；私有临时目录、最小环境、30 秒/512 KiB、进程组取消与采样内存。**不是安全沙箱**，只运行信任的程序；Windows 尚未启用。
- macOS 截图：点击后才打开系统交互区域选择器，用户手动选择，系统权限、独立临时目录、有界本地预览/明确另存新 PNG、不访问剪贴板。其他平台暂不可用；实际屏幕选择未自动测试。

## 本地构建和运行

Rust 1.89+，当前验证工具链 Rust 1.99.1，CPUI 锁定 0.4.3。

```bash
cargo run --release --locked
cargo run --release --locked -- --settings=appearance
cargo test --release --locked
cargo clippy --release --locked --all-targets -- -D warnings
```

macOS (13+) 本地预览应用：

```bash
./scripts/package-macos.sh
open "dist/MooTool Next CPUI.app"
```

隔离预览（不读取或修改平时的应用数据）：

```bash
preview=$(mktemp -d)
open -n --env "MOOTOOL_CPUI_DATA_DIR=$preview" "dist/MooTool Next CPUI.app" --args --settings=appearance
```

Linux x64 正式发行 DEB，Windows 为便携 ZIP，macOS 提供 DMG 及自动更新 ZIP。正式发行资产包含许可清单、双摘要与独立 Ed25519 签名元数据。

包使用独立 ID `com.rememberber.mootool.next.cpui` 与 ad-hoc 签名，没有 Apple 公证。不要关闭系统安全防护。正常数据目录由 `ProjectDirs` 决定；可在设置 → 数据与隐私查看。CPUI 所有工具输入/输出局限于本进程，默认笔记 `quick-note.md`、额外笔记 `notes/**/*.md` 和设置 `settings.json` 独立持久化，不读取现有 MooTool 版本的数据。数据损坏时保留原文件，禁止自动覆盖。

## 验证状态

- 0.7.0 Apple Silicon 锁定 76 主程序＋9 helper 测试、strict Clippy、14 MiB ad-hoc ARM 包；72 个全壳实际 Offscreen 三语/主题/宽度/工具组合，真正独立 Vision 四语合成识别与合成运行/截图导出；真实系统区域选择和全平台门禁仍开放。

- Apple Silicon 上 0.6.0 锁定 67 主程序测试＋9 helper 测试（7 项共享重复，2 项是真实独立进程）、严格 Clippy 与独立 ARM ad-hoc 包通过；全壳三语/双主题/两宽度/五任务 60 组 CPUI 离屏实际渲染；CPUI 离屏宿主通过真实按钮/对话框结果送入、文件预览/摘要另存、图片转换另存、重命名及撤销测试。PDF 真正独立 helper 压缩与整理通过。真实操作系统文件选择器与所有平台 GUI 仍待逐项验收，离屏验收不冒称真实桌面交互。
- CPUI 真实原生交互：深浅色切换、语言切换、JSON 样例格式化，1,100 行合成笔记 Command+A 替换后实际落盘。0.2.0 另已真机验证默认旧笔记保留、新命名笔记保存及切换、Command+K 搜索回车、5个UUID v4、计算结果11、JSON Pointer查询结果2与设置搜索跳转。
- 0.4.0 本地预览包 8.2 MiB，真实 1,203 行（36,044 B）全选剪切、撤销、跨页跳转/查找替换、自动保存再撤销后原文件逐字节一致；原生右键、目录筛选、分页预览、JSON结构树/通配查询/多会话切换、收藏快捷键均实测。使用笔记和JSON后 RSS 约141.6 MiB、瞬时CPU 0.0%，并非与P1完全相同的基准。
- 0.3.0 本地预览包 7.7 MiB（未压缩 app）；使用九工具及设置后的实际 RSS 约 189.5 MiB，瞬时 CPU 0.0%。内存目标尚未达到，后续需统一测量冷启、小窗与内存分布。
- Final [ee07a5a7](https://github.com/rememberber/MooTool/actions/runs/52417747264): Intel Mac, Windows and Linux hosted actual package/startup/20k-note paint passed. ARM capacity cancelled before steps twice; the owner approved exact local ARM fallback (117 main +9 integration, sealed ZIP, actual startup/paint and synthetic signed restart/rollback). Prior [a2f03c6c](https://github.com/rememberber/MooTool/actions/runs/52413538168) all four hosted platforms passed. This is a source milestone, not publication.
- 0.9.0 本机实测五次全新 / 五次重复资料启动首个工作台实际绘制报告 P50 142 / 144ms，Home RSS 约123MiB；真实 2 万行笔记初现13ms、10秒空闲142.5MiB。实际 CPU/系统文件缓存和机器差异会影响结果。[详细功能和平台边界](doc/CAPABILITY-MATRIX.md) · [安全和许可](doc/P7-SECURITY-REVIEW.md)。
- 24 个现有工具入口（不含 Home）不是与其他产品的全部工具等价。只读迁移和 macOS 重启更新机制已经合成签名实测；1.0.0 独立公钥及 registry 已公开并通过生产元数据实际验签。Windows/Linux 手动升级，生产跨版本重启需在后续正式版本验证。物理 IME、VoiceOver 和睡眠唤醒仍需专项验收。
- [1.0.0](https://github.com/rememberber/MooTool/releases/tag/next-cpui-v1.0.0) 精确 7e68e2b8：三托管平台 CI、用户批准本机 ARM 可信兜底，127 项测试、真实解包启动、2 万行随手记、六个资产/21 附件和独立更新入口全部核验。

## License / inspiration

MooTool source uses MIT. CPUI uses Apache-2.0; Winc's current version uses GPL-3.0-or-later. This project uses CPUI directly, not Winc source code or branding. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

**English:** The first stable CPUI release, 1.0.0, has 24 tools, adding schema-free Protobuf inspection, explicit hardware summary, macOS local OCR and region selection, local-only Git metadata, and reviewed runtime execution on macOS/Linux (not a sandbox). Earlier tools include local file inspection, static image conversion/watermarking, QR recognition, palette, PDF compression/organization and protected batch rename, alongside explicit HTTP/DNS, protected Hosts review, OS credential storage, CIDR, environment, UA, TOML, Cron, crypto and QR. The workspaces retain folders and full-document find/replace, paginated local Markdown preview, independent JSON sessions, pointer/tree and bounded JSONPath, structured XML/YAML conversion, aligned text diff, favorites and keyboard shortcuts. It preserves independent local data. Run the commands above to build, test, and package on macOS. The exact 1.0.0 release passed hosted Intel macOS, Windows x64, Linux x64 (Debian), and owner-approved local Apple Silicon fallback. The independent signed stable release and update registry are live; real platform-specific dialogs and physical accessibility acceptance remain open. See [the capability matrix](doc/CAPABILITY-MATRIX.md).

**日本語:** Rust/CPUI 製の独立した正式版 1.0.0 です。24種類のツール。Protobuf・システム情報・macOS ローカル OCR と領域撮影・Git 概要・macOS/Linux 実行確認（サンドボックスではない）を追加。以前の機能（ファイル摘要、静止画像変換、透かし、QR 読み取り、PDF 圧縮・整理、一括名前変更を追加）。明示 HTTP/DNS、Hosts、安全な資格情報、CIDR、環境変数、UA、TOML、Cron、暗号・QR に加えて、フォルダ、全文検索・置換、ページ分割 Markdown、複数 JSON 文書、構造ツリー、JSONPath の制限付きサブセット、XML/YAML 変換、差分、ショートカットに対応します。独立したローカルデータを保持します。上記コマンドでビルド・テストできます。1.0.0 は Intel Mac、Windows x64、Linux x64 の CI ビルド・パッケージおよび Apple Silicon のローカル検証を通過しました。独立署名済み更新チャネルは公開済みです。実機のファイルダイアログやアクセシビリティ検証は未完了です。

## P1 0.3.0 数据安全

- 设置 → 数据与隐私提供显式本地 JSON 备份（未加密，含设置、默认及命名笔记）、SHA-256 校验、恢复预览、明确确认创建独立恢复目录和可选独立打开，不覆盖正在使用的数据。后台任务可取消。
- 同一数据目录独占锁、旧版本设置兼容、未知 schema / 损坏 / 链接 / 超限安全、原子持久化。原生文件对话框实际导出、导入预览及创建恢复副本通过，原文件和副本逐字节一致。九工具、中英日设置通过。精确小窗矩阵、起动性能、Windows/Linux/Mac 远端 CI 待验。
- [0.3.0 阶段说明](release-notes/0.3.0.md)

## P2 0.4.0 工作区

- [0.4.0 阶段说明与边界](release-notes/0.4.0.md)。行号定位和当前行统计已实现；同步滚动的全行号 gutter、完整语言语法着色、精确小窗多语言与远端平台矩阵仍待跟进，不能视作稳定版。

## P3 0.5.0 開発工具 / 开发工具

- [0.5.0 阶段说明与边界](release-notes/0.5.0.md)。本机合成 loopback 与 Hosts 文件回归，不访问真实服务或真实系统凭据。使用 `scripts/verify-qr-macos.sh` 由独立系统 Vision 解码 ASCII、中日文及 512 字节样本，原始 bitmap 与输入一致；实际缩放界面仍需验收。

## P4 0.6.0 文件与文档 / Files & documents / ファイルと文書

- [0.6.0 阶段说明与明确边界](release-notes/0.6.0.md)。

## P5 0.7.0 系统与工作流 / System & workflow / システムと作業

- [0.7.0 阶段说明与平台边界](release-notes/0.7.0.md)。


## P6 0.8.0 兼容与独立安全更新 / Migration and signed updates / 移行と署名付き更新

从 Classic、Electron、Tauri 的已落盘笔记/JSON 目录只读预览，明确确认后创建独立副本，不覆盖来源或当前资料。macOS 用户目录安装支持独立签名 ZIP、检查、静默下载、明确重启确认与应用/资料双重交换回滚。源码阶段已使用公开合成根验证两份真实封印 app 的成功升级、受控启动失败恢复；1.0.0 生产公钥及独立更新入口已公开并通过实际元数据验签；未来生产跨版本重启仍需实际验证。Windows/Linux 自动替换未验收，采用手工升级。

Read-only migration of saved note and JSON vaults into an independent copy. The macOS restart updater verifies independent signatures and hashes, preserves the previous app/profile and rolls back failed startup. Real isolated signed-fixture success and failure passed; production trust is not configured. Windows/Linux use manual upgrades.

保存済みノート・JSON の読み取り専用移行と独立コピー。macOS の署名付き更新を実機の合成データで検証済み。本番信頼ルートは未構成です。Windows/Linux は手動更新です。

- [0.8.0 阶段说明及边界](release-notes/0.8.0.md)
- [独立更新协议](doc/UPDATE-PROTOCOL.md)
