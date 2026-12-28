# MooTool Next CPUI · 0.4.0 (Experimental)

一种独立的 Rust + [CPUI](https://github.com/DEEIX-AI/cpui) 原生桌面工具箱。受 [Winc](https://github.com/DEEIX-AI/Winc) 的低开销桌面体验、搜索式双栏设置窗口启发，采用 CPU 渲染，不嵌入 WebView、Chromium 或 Node.js。

0.4.0 是 P2 原生工作区源码迭代：笔记目录、长文档查找替换、Markdown 分页预览、JSON 多会话与结构树、JSONPath 子集、XML/YAML 转换、精确文本 diff 及收藏快捷键。保留 P1 数据安全机制及九个工具。此版本仍是实验性本地预览，不是已公开发行版本。

[完整产品路线图：0.2.0 → 1.0.0](doc/ROADMAP.md) · [阶段进度](doc/PROGRESS.md)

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
- 中英日语言与外观、字体大小、强调色、紧凑布局、等宽笔记字体、记住上次工具、保存与隐私说明。默认深色，工具输入与结果不记入历史、不会联网。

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

包使用独立 ID `com.rememberber.mootool.next.cpui` 与 ad-hoc 签名，没有 Apple 公证。不要关闭系统安全防护。正常数据目录由 `ProjectDirs` 决定；可在设置 → 数据与隐私查看。CPUI 所有工具输入/输出局限于本进程，默认笔记 `quick-note.md`、额外笔记 `notes/**/*.md` 和设置 `settings.json` 独立持久化，不读取现有 MooTool 版本的数据。数据损坏时保留原文件，禁止自动覆盖。

## 验证状态

- Apple Silicon 上实际编译、签名、运行独立设置窗与工作台；34 项 Rust release 单元测试、严格 Clippy 通过。
- CPUI 真实原生交互：深浅色切换、语言切换、JSON 样例格式化，1,100 行合成笔记 Command+A 替换后实际落盘。0.2.0 另已真机验证默认旧笔记保留、新命名笔记保存及切换、Command+K 搜索回车、5个UUID v4、计算结果11、JSON Pointer查询结果2与设置搜索跳转。
- 0.4.0 本地预览包 8.2 MiB，真实 1,203 行（36,044 B）全选剪切、撤销、跨页跳转/查找替换、自动保存再撤销后原文件逐字节一致；原生右键、目录筛选、分页预览、JSON结构树/通配查询/多会话切换、收藏快捷键均实测。使用笔记和JSON后 RSS 约141.6 MiB、瞬时CPU 0.0%，并非与P1完全相同的基准。
- 0.3.0 本地预览包 7.7 MiB（未压缩 app）；使用九工具及设置后的实际 RSS 约 189.5 MiB，瞬时 CPU 0.0%。内存目标尚未达到，后续需统一测量冷启、小窗与内存分布。
- 0.1.0 Windows/Linux GitHub CI 已构建和测试通过；macOS runner 未分配，本机 Apple Silicon 验证通过。0.2.0/0.3.0 远端精确 SHA 的结果另行核验。
- 尚未实现完整的 27 工具、历史迁移、命令面板、全量文件工作流、产品级签名自动更新。公共发布前须完成平台验收、完整依赖许可清单/审查以及应用身份与独立签名更新设计。
- 未来新产品 release 标识拟采用 `next-cpui-v{version}`；这次未打 tag 或创建发行。

## License / inspiration

MooTool source uses MIT. CPUI uses Apache-2.0; Winc's current version uses GPL-3.0-or-later. This project uses CPUI directly, not Winc source code or branding. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

**English:** The 0.4.0 experimental native CPUI edition has nine local tools, folders and full-document find/replace, paginated local Markdown preview, independent JSON sessions, pointer/tree and bounded JSONPath, structured XML/YAML conversion, aligned text diff, favorites and keyboard shortcuts. It preserves independent local data. Run the commands above to build, test, and package on macOS. The current preview is macOS-verified only.

**日本語:** Rust/CPUI 製の独立した実験版です。0.4.0 は9種類のローカルツール、フォルダ、全文検索・置換、ページ分割 Markdown、複数 JSON 文書、構造ツリー、JSONPath の制限付きサブセット、XML/YAML 変換、差分、ショートカットに対応します。独立したローカルデータを保持します。上記コマンドでビルド・テストできます。現時点では macOS だけを検証済みです。

## P1 0.3.0 数据安全

- 设置 → 数据与隐私提供显式本地 JSON 备份（未加密，含设置、默认及命名笔记）、SHA-256 校验、恢复预览、明确确认创建独立恢复目录和可选独立打开，不覆盖正在使用的数据。后台任务可取消。
- 同一数据目录独占锁、旧版本设置兼容、未知 schema / 损坏 / 链接 / 超限安全、原子持久化。原生文件对话框实际导出、导入预览及创建恢复副本通过，原文件和副本逐字节一致。九工具、中英日设置通过。精确小窗矩阵、起动性能、Windows/Linux/Mac 远端 CI 待验。
- [0.3.0 阶段说明](release-notes/0.3.0.md)

## P2 0.4.0 工作区

- [0.4.0 阶段说明与边界](release-notes/0.4.0.md)。行号定位和当前行统计已实现；同步滚动的全行号 gutter、完整语言语法着色、精确小窗多语言与远端平台矩阵仍待跟进，不能视作稳定版。
