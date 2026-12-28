# CPUI 阶段进度

记录真实完成、验收证据与开放问题。完整计划：[ROADMAP](ROADMAP.md)。

| 版本 | 状态 | 证据 |
| --- | --- | --- |
| 0.1.0 | 已提交/push；Mac原生，Windows/Linux CI通过 | f5ab9a80、c6af9181，7工具，9Rust测试、Clippy；master CI macOS runner未分配 |
| 0.2.0 | 已提交/push、Mac原生，远端CI待确认 | 8b31d073，9工具，13Rust测试/Clippy；真实多笔记/旧笔记保留/JSON Pointer/⌘K/UUID/计算器/设置搜索，7.4MiB app |
| 0.3.0 (P1) | 源码阶段完成；Windows/Linux CI通过，Mac CI未执行；小窗基准待验 | 20单元、strict Clippy/build、Mac 真机9工具/三语/备份恢复、7.7MiB |
| 0.4.0 (P2) | 核心源码及 Mac 交互通过，Windows/Linux CI通过；Mac CI未执行、精细编辑待验 | 34 Rust tests / Clippy / 8.2 MiB，合成1,203行编辑、JSON多文档、收藏 |
| 0.5.0 (P3) | 源码里程碑；GUI 与平台门禁待验 | 53 Rust tests、strict Clippy、12 MiB ARM包；合成HTTP/TLS/Hosts原子交换，Vision三组QR实际解码 |
| 0.6.0 (P4) | 本机独立源码阶段；完整 CPUI 离屏宿主和真实 PDF helper 通过；系统文件对话框实机及跨平台仍待验 | 文件、图片与 PDF，67 主程序测试＋9 helper 测试（7 项重复、2 项真实独立进程） |
| 0.7.0 (P5) | 独立源码阶段；平台能力和真实权限门禁仍开放 | 76 主程序测试＋9 helper，72 全壳离屏布局，真实四语 Apple Vision，本地程序审阅及合成截图导出 |
| 0.8.0 (P6) | 待开始 | 迁移、备份、独立签名发行 |
| 0.9.0 (P7) | 待开始 | 预发布与全平台验收 |
| 1.0.0 (P8) | 待开始 | 首个正式稳定版 |

## P1 协作检查清单

- [x] 拆分入口、主题、AppState、工具 UI、设置 UI、纯工具及存储服务，避免继续扩充 main.rs。
- [x] 单实例锁、原子保存、损坏只读保护、路径/软链接/超限安全，保护原0.1/0.2数据。
- [x] 可验证完整备份和恢复预览，恢复先保护原文件或写入新目录。
- [x] 后台任务状态、有限并发、取消、结构化错误基础设施。
- [x] 实际 Mac 三语设置、9工具、20单元/Clippy/build、原生备份恢复，包体7.7MiB、使用后RSS 189.5MiB/CPU 0.0%。
- [ ] 精确小窗矩阵、冷启动性能、Windows/Linux/Mac远端CI，继续记录，不把未测标绿。
- [x] 0.3.0 版本源/锁文件、三语说明、准确阶段证据，仅 CPUI 提交并 push。

## P1 原生验收

隔离的 0.2 旧格式设置和两份合成笔记启动 0.3，设置系统文件选择器导出→导入预览显示2份/47B、校验通过→确认独立恢复副本；cmp 核对原始与恢复的两份笔记，设置内容一致，原文件未变。切换中→英→日→中；9工具逐项真机回归，旧/命名笔记切换、JSON格式化、Base64 hello、Unix0、SHA已知向量、正则2匹配、第二行差异、5个UUID和计算11。20单元覆盖锁生命周期、未来schema、篡改/路径/取消/no-clobber。第二实例锁已通过单元测试，未单独截取第二实例错误窗口。其他远端及窗口/性能门禁继续跟踪。


## P2 0.4.0 本机验收与开放项

- [x] 目录路径/原平面笔记兼容、嵌套备份 schema 2（平面仍 schema 1）、旧默认笔记不迁移；无覆盖/路径穿越/符号链接测试。
- [x] Unicode 文本/正则/全词查找，原生选择、替换、撤销、搜索标记高亮、行号定位和当前行统计；native 右键。
- [x] Markdown 原生只读预览（标题、列表、引用、围栏、粗体、行内代码；不载入外部资源）；实测 1,203 行初版预览产生过多 AX 节点，修为每页 80 行，重新封包，真实页码 1/16→2/16、首行 0079；长行预览截断不修改正文。
- [x] JSON 多会话、RFC6901 树节点点击、有限 JSONPath、结构 XML/YAML、安全上限；LCS diff 对齐；收藏分组/数字键与设置管理。
- [x] 真机 36,044 字节合成笔记：⌘A/⌘X → 0B；⌘Z → 36,044B；右键 Cut/Copy/Paste/Select All；跳转第1001行、查找 Line 1130 → 1132/1203；替换后36,047B自动落盘，撤销36,044B，独立文件原始字节完全一致。重启原始笔记仍在；Project 目录筛掉 Flat，Nested 内容14B。JSONDoc1 保存树选择/native结果true，Doc2 查询 $.second[*] → [42,7]，切换回 Doc1 值不变；收藏 JSON、切随手记再⌘1回 JSON 保持结果，原生 JSON→YAML 成功。
- [x] release 34/34 tests、strict Clippy、ad-hoc 签名 8.2MiB app；合成测试后 RSS 144,960 KiB，idle CPU 0.0%。非同负载比较，不宣称性能目标已达到。
- [ ] 完整精细编辑器同步行号 gutter/语言语法着色、更多 JSON 文档管理（显式关闭）、备份/恢复目录真机路径、所有狭窄窗口与三语言/深浅色、Windows/Linux/macOS精确CI和冷启动基线。保留这些明确开放门禁，不阻塞后续独立工具的开发；正式稳定版前完成。

## P3 开发与网络工具

- [x] HTTP 预览、发送/取消、受限 cURL、TLS/超时、脱敏、有界响应、OS 凭据 API 与 origin 绑定。
- [x] Hosts 合成临时文件备份/受限制原子交换、陈旧/符号链接拒绝及受保护目录手动降级。未测试真实系统 Hosts。
- [x] CIDR/环境/UA/TOML/Cron/HMAC/AES-GCM/随机/QR；macOS Vision 独立解码 ASCII、Unicode、512 字节三组原始 QR bitmap。
- [x] 本机 Apple Silicon 锁定 53 tests、strict Clippy、12 MiB ad-hoc 独立包。
- [ ] P3 实际 GUI 交互（独立进程运行，窗口读取不可用）；真实系统 credential store 各平台与 QR 界面缩放。P3 精确 CI 52296467723：Windows/Linux 成功，macOS-14 未执行即取消。
- [ ] P2 gutter、完整 syntax 着色、小窗三语和备份目录真实 UI。

P1 [精准 CI](https://github.com/rememberber/MooTool/actions/runs/52267193898)：`a5d77e7b` Windows/Linux 成功；P2 [精准 CI](https://github.com/rememberber/MooTool/actions/runs/52282372608)：`a5c52c62` Windows/Linux 成功。两次 macOS-14 job 未实际执行即取消，不能称全部远端通过。

## P4 文件与文档（开发候选）

- [x] 原生选定文件有界预览、SHA-256、无覆盖摘要；批量重命名冻结身份、冲突预览、两阶段原子 no-replace、持久恢复/撤销。
- [x] PNG/JPEG/BMP/WebP 本地静态图片尺寸、格式、质量、白底选项、五位置图片水印、实际输出缩略图、8 色调色板、纯本地 QR 解码；拒绝合成 APNG/动画 WebP 及超限头，冻结另存结果。
- [x] 1–20 PDF 压缩、三预设、自定义 JPEG/DPI、目标多轮，报告前后大小、实际降采样与无法达标。只对可证明直接图片放置尺寸降低 DPI；其他像素保持。选择性图像流压缩，不整页栅格化，签名/加密拒绝，复杂图片保留。原测试 1,125,775 → 529,077 bytes；72 DPI 实际 750×500 → 525×350，原文字与矢量命令不变。
- [x] PDF 拆分/合并/按每份文档页码与文件顺序整理，可倒序。独立 helper 真实合成混合页尺寸、继承资源/旋转、文字/矢量、顺序验证；拒绝不支持的签名、加密、书签、表单、附件及选中页注释/复杂结构，不转移文档级元数据。1–20 份、合计 50 MiB/500 页，不覆盖原件。
- [x] 不可信 PDF 均在独立本地进程解析；有界匿名句柄协议、取消/超时/回收、内存监控；Mac/Windows RSS 是采样监控并非绝对内存限额。真实可执行文件 helper 压缩与整理测试通过。
- [x] 60 组完整应用壳三语/两主题/两宽度（820/1120）/五任务离屏实际渲染，最小宽度切换选择器；真实 host 输入驱动文件选择对话框结果、摘要检查与另存、图片实际转换及另存、同目录交换重命名与完整撤销，合成输入输出实际验证；PDF 源文件对话框接入已验证，独立生产二进制 helper 压缩/整理由集成测试验证。最终 14 MiB Mac ARM ad-hoc 独立包已实际后台启动三组（中文深色 1098×758、英文浅色 804×600、日文深色 804×600 的系统报告窗口尺寸）；指定窗口截图接口未生成图像，离屏截图是独立证据。用户前台不受影响。
- [ ] 真实操作系统文件对话框交互、实体键盘及平台 CI/持续测试，0.6.0 尚未正式发布。

[文件工作台窄屏合成渲染](../docs/screenshots/p4-images-en-light-small.png) · [PDF 整理合成渲染](../docs/screenshots/p4-pdf-organize-zh-dark.png)。


## P5 0.7.0 系统与工作流
- 本机 76 主程序＋9 真实/共享 PDF helper 测试全部通过，strict Clippy，14 MiB ARM ad-hoc 包及独立 Vision helper 深度签名校验通过。scripts/verify-ocr-macos.sh 使用实际父进程→CPU-only Vision 独立 helper、四种合成语言图片、无效输入、1 ms timeout、取消均通过。此前多语言首次 Vision 初始化超时，改为单语显式选择 CPU-only 后通过；非 Mac 可选 OCR 模型仍未接入。
- 实际 CPUI Offscreen host 通过本地二进制/Hex Protobuf、系统概况、合成 Git refs、冻结运行时审阅/参数变化失效/明确执行、合成截图原子新文件另存与禁止覆盖；不点击真正截图选择器。合成可执行文件变化、字面参数、运行中取消、超时、输出/环境约束真实测试。运行时不是安全沙箱，Windows 尚未启用。
- 72 组全壳中英日/双主题/两宽/六工具实际渲染检查；窄窗将复制和截图另存提前。OCR 带 helper 的布局用隔离测试标记呈现，真实 OCR helper 另独立验证；截图为合成像素，不读取真实桌面。Git 仓库仅 HEAD/ref 元信息，无配置/hooks/remotes/工作树扫描或更改。复杂 Git 操作与非 Mac 系统能力开放。
- 0.6.0 精确 CI 52349540259 Ubuntu 成功；Windows Clippy 未使用 Unix import，P5 已修复，待远端重新验证；macOS runner 取消。本阶段源码不冒称所有物理平台或系统权限验收完成，不打正式 tag。P6 独立迁移/签名更新和 P7 完整能力/平台门禁继续推进。
