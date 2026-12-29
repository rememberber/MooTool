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
| 0.8.0 (P6) | 本机兼容及安全更新源码阶段；生产根未配置 | 只读迁移、独立资料保护及真实合成签名跨版本成功/故障回滚 |
| 0.9.0 (P7) | Source milestone accepted, not published | 117 main + 9 integration; final Intel/Windows/Linux CI; owner-approved exact ARM local fallback |
| 1.0.0 (P8) | [正式稳定版已发布](https://github.com/rememberber/MooTool/releases/tag/next-cpui-v1.0.0) | 7e68e2b8；三托管平台 + 本机 ARM 可信兜底、127 测试、21 附件与正式签名入口 |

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

## P6 兼容与发行（03:38 中间源码检查点，版本仍 0.7.0）

- P5 确切提交 `6b558aa6` 的 [CI](https://github.com/rememberber/MooTool/actions/runs/52365384857) Windows/Linux 成功；macOS-14 job 容量取消，已有本机 ARM 实测，不宣称全平台验收。
- P6 新增明确选择 Classic/Electron/Tauri 源目录的只读迁移预览，只读取选择内已保存的 quick-notes 与 json-beauty / json-vault，200 文档、每份 1 MiB、总计 16 MiB、2000 目录项。Unix 固定根目录描述符及逐层 openat/no-follow，文件身份前后校验、Windows reparse/路径检查；链接跳过或拒绝，冲突名称可见映射，非法 UTF-8/超限/歧义拒绝，无效 JSON 作为原文保留。冻结预览后明确确认，创建新私有 CPUI 目录；不自动切换、不覆盖当前或来源，原数据不会重读。未导入数据库、设置、凭据、历史、附件或外部自定义目录；界面说明边界。
- JSON 仓库仅显式保存为新文件或开启新会话，不自动持久化临时输入/输出。备份 schema 3 加入已保存 JSON；schema 1/2 保持兼容，原始文本完整恢复至独立目录，不覆盖既有文件。备份仍为未加密本地 JSON。
- 三来源合成 fixtures、冻结后源修改、新副本不覆写、链接和超限、取消、schema3 往返均通过；实际 CPUI Offscreen 宿主点击选择目录、预览（确认前无副本）、确认创建新副本，现有笔记和原始文件保持不变。80 主程序＋9 集成测试，strict Clippy 与 fmt 全部通过。尚未执行真实系统目录选择或访问个人数据。下一步 3 语/深浅/窗口布局、JSON 真实操作、独立可信更新器/握手/回滚与跨平台门禁；本阶段尚未提交推送、发版或生产密钥配置。

## P6 04:08 更新中间源码检查点（仍 0.7.0）

- 36 组实际 Offscreen 设置/更新/JSON 全壳渲染（3语×2主题×2宽×3内容），真实宿主控件确认导入新副本、JSON 新会话与同名拒绝，检查后优化紧凑标题、迁移清单和打开/保存后的编辑区。合成截图：[迁移](../docs/screenshots/p6/migration-compact-dark.png) · [JSON](../docs/screenshots/p6/json-vault-compact-ja.png) · [更新](../docs/screenshots/p6/update-about-light.png)。
- 已实现独立 Ed25519 envelope、严格 schema/product/channel/version/time/platform/arch/asset SHA 和 size、最高版本防重放；固定 HTTPS GitHub origin 和仅精确 release-asset hosts 的有限 redirect，流式下载校验、私有目录暂存无覆盖及二次验证、取消/进度、自动检查与静默下载默认偏好；生产公钥未配置时不访问实际 feed、不安装重启。合成签名、错误密钥/内容/产品/通道/平台/过期/降级/越界、缓存验证和默认偏好测试通过。合成 localhost 流式真实读取/正确摘要、篡改同长度、超限 chunked 与错误 Content-Length 均验证；最终完整 86 主程序＋9 集成测试/0，strict Clippy 与 fmt/diff check 通过。生产网络入口仍为固定 HTTPS，未访问真实更新端点。
- [独立更新协议](UPDATE-PROTOCOL.md)；下一步是实际隔离安装包安全提取、helper 原子替换、真实启动就绪、持久恢复日志和失败回滚，平台实机验证以及明确审批独立生产密钥。尚未形成正式版本，不提交推送。

### P6 安装预检、原子事务与就绪协议（研发中，尚未完成）

ZIP 4.6.1 受限解析（仅 deflate/stored）、签名后二次冻结与大小/SHA/身份复核，路径/链接/权限/总量边界和 macOS bundle identity/version/arch/codesign strict 已实现，下载时可做隔离包预检；自动安装仍禁用。使用历史隔离 0.7.0 ARM app 和合成 Ed25519 key 生成 ZIP 后验签、冻结、解包、真实平台签封验证成功；错误版本与改动资源拒绝。同卷原子交换 journal 的实际临时目录替换/回滚/模拟交换后 crash/健康保留与未知身份拒绝均通过。就绪层使用随机 token、版本和实际 child PID、私有 receipt、失败/超时 kill/reap；初次全量发现 tempfile 默认目录权限宽松，已显式强制 0700 并重跑。尚未接正式安装按钮或 helper；生产 key 为空，未实际更新、推送、版本升级或发行。

最终中间门禁：原锁文件仅追加 ZIP 与两项解析依赖（34 行，无其他依赖降级）；96 主程序测试、9 集成测试通过，2 个仅显式运行的测试入口；独立 ARM ZIP 签包预检入口另行通过，严格 Clippy 0，fmt/diff check 通过。就绪真实合成子进程、失败退出与超时 reaping 均通过。

- P6 继续：更新安装预检重新核对当前高水位；旧 app canonical 位置、版本/独立身份/平台封印与旧 helper 私有复制前置门禁；CPUIUP01 双 nonce、真实父进程退出及有限管道；更新专用原字节资料副本与同卷双向交换日志，不读旧下载缓存、不改现有用户数据，未知内容/无锁/失败则保留原始资料。各模块仍与正式安装入口隔离，下一步协调应用和独立 profile 双日志以及实际 UI 就绪、外部 helper 集成试装、恢复、清理。

- P6 双事务协调与真实 helper 入口中间门禁：外层 durably accepted 决议、两侧分别交换/失败恢复、实际合成 child 就绪/故障与 crash 方向验证；真实父进程消失与第二次确认 nonce 门禁；独立 old helper CLI/default profile/原始签名与固定资产验证，候选真实绘制后回执且成功前禁用交互/网络任务。生产根仍为空、实际用户更新入口未开放。待实际合成签名应用跨版本整链、恢复扫描/清理、编辑及任务确认，仍未正式发布。

### P6 0.8.0 本机真实签名试装

在独立临时 HOME 与不可发布的测试源码内生成公开固定合成 Ed25519 根，构建两份真实封印的 CPUI 0.7.0/0.8.0 ARM app。完整旧版父进程→外置旧助手→原始签名/资产校验→资料锁和双交换→实际新窗口绘制/精确 PID 就绪→确认，实际通过。第二轮新程序在候选 profile 写入合成失败文字后退出，helper 回滚应用和原资料，实际重启旧版；原始 settings、默认笔记、命名笔记、无效 JSON 原文及 highwater 保留，失败写入放在独立副本。两轮应用封印复核通过。只终止测试 app，未修改用户真实安装或资料。

接入更新确认/后台路径：保留所有未关闭的 JSON 会话、保存笔记和设置、活跃任务/DNS/凭据操作阻断，用户明确确认后才簇拥旧 helper；取消不会确认。启动检测不明确事务时挡住普通资料写入，接受后可幂等补记；仅准确确认健康且7天已过才清理旧 app/助手，资料恢复副本不删除。生产信任根 **仍为空**，不会对真实服务器请求或执行真实更新；保护安装及 Windows/Linux 仍为手工路径。未创建、读取、复用生产秘钥。

0.8.0 精确本机回归：112 主程序＋9 独立 helper 测试通过，6 个内部合成子进程/单独实包入口标为忽略并由对应验收独立运行；strict Clippy、rustfmt 和差异检查通过。P6 0.8.0 仍是源码阶段，无正式 tag 或生产信任根。

### 06:37 · P7 安全、跨平台和可用性中间检查（仍为 0.8.0，不是 0.9.0 完成）

精确 P6 CI Ubuntu 通过，Windows strict Clippy 仅两处 Unix-only mutable 声明失败，macOS-14 无步骤即取消；修正两个 cfg 分支并在本机 strict Clippy、112+9 测试、0.8.0 封印 ARM 包通过。P7 四平台候选 workflow 增 macos-15/macOS Intel（GitHub 官方 runner 文档），Mac 原生 ZIP 验证、Windows portable ZIP 和 Linux CI tar（不是 AppImage）、SHA256/512、每目标依赖清单，未公开 release。全工具图标区分、搜索中英日跨语言及 PDF/二维码/文件等别名、空搜索提示、按平台标签、Win/Linux Ctrl+K 正确提示、小窗工作台列数和 P6 过期说明修正。完整对照见 [CAPABILITY-MATRIX](CAPABILITY-MATRIX.md)。

[安全依赖检查](P7-SECURITY-REVIEW.md)：ZIP 4.6.1 九通报，升级 9.10.1 并明确要求全档双头一致性；升级后实际目标 397 组件（396 公共）OSV 查询仅 6 维护状态通报，源代码和具体许可仍待审核。待最终双头实测、全部测试与实际 ZIP seal，P7 未完成、未推送。

06:38 双头回归明确拒绝，实际0.8.0 ARM 6.7MiB ZIP 深度封印与精确版本/架构校验通过；strict Clippy 及114主程序+9集成测试通过。准备独立 P7 检查分支触发四平台 CI，尚未完成P7/合并master/发布。

07:05 CI 精确检查分支 5ec38b99：Ubuntu 及 Intel macOS 完整候选验收成功；Windows strict Clippy 通过但 ZIP synthetic fixture 默认 DOS host 丢 Unix mode，采用显式 Unix metadata、保留生产检查，本机4项专项及 strict Clippy通过；ARM runner 未执行取消，本机完整候选验证通过。397 实际依赖通知汇总及24缺失归档文本按精确上游补全，MPL对应归档随附；dispatch MIT仅元数据及 objc2 SDK caveat 如实记录。各目标候选嵌入通知，Mac ARM 6.8MiB 真包预检通过。独立诊断分支继续 CI，P7仍进行中、不合并、不发布。

07:08 P7 独立候选分支 ed6d42e4 已推送，Windows 单目标诊断 [52405211861](https://github.com/rememberber/MooTool/actions/runs/52405211861) 进行中。实际 CPUI 离屏主壳、空结果模态及键盘回车选择共 24 组合（3语言×2主题×2宽度×2状态）通过；访问树中模态遮挡背景导航，空结果不可选，PDF 别名正确进入文件工作台。日语暗色820截图确认可读；命令舱首帧处于淡入过渡，重新保存 250ms 稳定帧进行中。实际离屏笔记 20,000 行、668,890 UTF-8 字节：渲染48.3ms，全选/剪切至0字节/撤销/逐字节落盘17.7ms；非物理事件或真实窗口性能。后续实际原生冷启/闲置/长文档和跨平台稳定候选，仍为 P7 源码中间阶段。

07:34 P7 中间检查：先后精确 Windows / Linux / Intel CI 及本机 ARM 验收通过，最终候选仍需统一。发现命令面板离屏实际渲染出现背景文字透过的过渡，禁用 Popup 动画（不禁用全部交互反馈），立即显示不透明高可读面板；三语双主题双宽度 Home/命令舱 24 组通过。还补充空搜索的简短指引与自适应高度。新增 Linux x64 独立 Debian 候选：使用系统 dpkg-shlibdeps 推导实际 ELF 依赖，附目标依赖库存/许可、desktop entry、图标及 SHA256/512、解包逐字节检查和 desktop 文件校验；无 maintainer 脚本或修改其他产品，暂未在 Linux CI 运行。已有 TAR 仍明确不是 AppImage。

07:34 本机实际 CPUI 进程性能（显式 opt-in benchmark feature，生产包未包含；非前台合成数据目录）。五次全新资料与五次重复资料启动，从进程创建到检测到实际 Home 绘制的中位 142.3 / 143.6ms，样本最大 566.3 / 147.2ms（未清 OS 缓存，也不等于桌面合成器已显示或物理冷启动）；十次 Home RSS 122.8–123.0 MiB。0.5s 后 ps CPU 3.2–4.9% 仍包含启动过程，**不是稳定 idle CPU**。另一个独立 20,000 行中文/日文/Emoji 笔记 888,890 bytes，实际原生 Note 绘制约13ms，10s RSS 142.5 MiB、ps CPU 0.0%，原文保持完全一致。跨段/全文剪切撤销与真实原文持久化已在 Offscreen 专项验收。不是物理 IME、sleep/wake或30分钟测试；原始数据 [p7-native-performance-arm64.json](../docs/evidence/p7-native-performance-arm64.json)。

将独立源码候选版本推进至 0.9.0，P7 未标记完成；统一精确候选再验收，绝非正式发行。

07:35 0.9.0 精确源码 116 主程序 + 9 集成测试通过（7 个独立 fixture 入口默认忽略）；strict Clippy / fmt / diff 检查通过；ARM 实际 6.8 MiB sealed ZIP、安全解包/架构/身份/错误版本拒绝、SHA256/512、248目标组件许可汇总通过。仅作为 P7 独立分支候选继续统一 CI，未正式发布。

07:36 使用独立临时源码的公开固定合成签名根（非生产），旧 0.8.0 基于 ZIP 9.10.1 安全修复后的 ed6d42e4、新 0.9.0 精确候选，真实 sealed 应用 ZIP、旧父进程退出与新真实绘制/PID 就绪后确认、双资源交换通过。故意候选启动失败且写入合成故障笔记，真实 helper 终止候选、恢复 0.8.0 原 App 和原始资料、重启旧应用；旧 note/settings/nested notes/JSON draft 保持精确，故障候选写入保留。成功/失败两轮均通过。只在独立临时 HOME，未读取用户生产目录或签名密钥。生产源码 ROOT_HEX 继续为空；合成测试根没有进入候选或提交。最终精确候选 [b2261116 的四平台 CI](https://github.com/rememberber/MooTool/actions/runs/52409585718) 进行中。

已开始另一个真实独立 CPUI 20k 笔记 30 分钟长时空闲测试，每分钟自身进程 RSS/CPU 及原文字节验证；此处尚未将长时结果标记通过。

08:01 [b2261116 精确 CI](https://github.com/rememberber/MooTool/actions/runs/52409585718)：Intel macOS、Windows x64、Ubuntu x64 完整锁定测试/构建/目标许可库存/候选资产通过。Linux 新增的 Debian 构建、真实 ELF 依赖、解包逐字节检查及 desktop 校验成功；Windows portable ZIP 成功；Intel Mac 真实 ZIP 原生安全预检及 Vision/QR 通过。托管 ARM runner 未进入任何步骤即取消，本机 exact 0.9.0 已完成。仍不是所有物理桌面验收，正式发布未开始。

08:03 在独立分支 CI 增加真实 hosted 运行验收：Linux runner 临时安装自己的 DEB（检查版本、Xvfb 启动实际安装二进制），Windows runner 解开 portable ZIP 比对 EXE SHA，再实际启动。随后专门 feature（默认发行包不含）真实 CPUI 工作台/2万行笔记绘制、原文哈希、独立临时资料与子进程退出。只在 GitHub runner 安装，绝非用户设备；不冒称真实物理 IME/文件选择器/VoiceOver/sleep 验收。等待远端结果。

08:06 实际独立非前台 ARM 30 分钟 20,000 行合成笔记长时空闲验收 PASS：31次一分钟采样原文逐字节一致，过程 RSS 起始143.55MiB、末81.77MiB（系统内存可回收，非保证固定占用），第1至30分钟 ps CPU 均0.0%，未发生增长或崩溃。仅真实独立原生进程，不冒称物理 sleep/wake。证据 [p7-native-soak-arm64.json](../docs/evidence/p7-native-soak-arm64.json)。

新增最大字体20/最窄 820×580三语深浅 Home、无匹配工具舱、独立 Settings、About 共24组实际离屏布局，Done 按钮 AX 边界与空搜索通过。大字号导航自适应加宽，完整名称 tooltip，工作台卡片按字号减列。实际检查英文设置与 Home、日文浅色 About 截图；已实现但未配置生产信任根的自动更新明确说明，General 提供更新设置跳转。默认字号保持原样。最新候选仍在独立分支迭代。

08:07 最新字号与设置优化本机精确源码117 主程序+9集成全部通过，strict Clippy、fmt、diff、真实 ARM ZIP 封印和原生安全预检成功。托管候选 a2f03c6c 当前四个 runner 均实际开始执行（本轮 ARM 已获分配）；等待其 Windows/Linux 原生工作台门禁结果，再一起推送当前本机中间检查点，避免反复浪费全平台构建。下一精确候选还补充托管 macOS 实际包启动与绘制，物理权限交互仍单独验收。


## P7 final source acceptance 2026-12-29 09:36

- [Final exact candidate ee07a5a7](https://github.com/rememberber/MooTool/actions/runs/52417747264) Intel macOS, Windows x64 and Ubuntu x64: locked tests, strict Clippy, package, actual native process and 20,000-line paint passed. Hosted ARM was cancelled twice before any steps (not a final four-platform hosted success).
- [Prior candidate a2f03c6c](https://github.com/rememberber/MooTool/actions/runs/52413538168) all four hosted jobs actually passed. Owner explicitly approved a final exact-source local ARM trusted fallback. Sealed ZIP SHA256 92eb76e61ef64a521939cf4e8c301debb2f676669e3fa7458f9ed7991cea2488, default package process survived 5.01s, actual 20,000-line (888890B) native isolated paint home 175ms/note 14ms with original SHA intact. [Package](../docs/evidence/p7-final-local-arm-package.json) and [benchmark](../docs/evidence/p7-final-local-arm-benchmark.json). 117 main +9 integration, Clippy, 30-minute real ARM soak and signed synthetic 0.8-to-0.9 success/failure rollback previously passed.
- Source milestone only. No public release/tag/production root. Physical IME, VoiceOver, system file chooser, actual OS credential consent, region permission and sleep/wake remain distinct unverified gates. P8 remains preparation.
