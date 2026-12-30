# MooTool Next FX — Precision Workspace 1.0 路线图

2026-12-29 • 用户已确认可运行 JavaFX 样板。此路线为下一阶段实施依据；原 feature-parity、architecture、data-platform-release 提供功能/隔离规格，视觉和阶段顺序以此文档为准。所有版本在正式发布之前均为源码候选，不能当已发行功能。

## 1. 为什么重构，而非移植其他产品的 UI

旧 0.1.0-SNAPSHOT 可构建（JDK25/JavaFX26.0.2，44/44 单测），但 26 个入口中 22 个占位；实际深浅色 Scene 渲染发现暗色编辑器对比度、列表与图标不一致、正则初始化异常。保留 ToolId、JsonEngine、EncodeEngine、RegexEngine（收敛安全边界）、RichTextFX/DocumentSession、SQLite/路径及构建基础；重新组织 Stage/Scene、控制器与工作台。拒绝在 Electron、Compose、Flutter 或 macOS Native 界面上简单换皮，拒绝 WebView 替代应用壳。参考 AtlantaFX、GemsFX 成熟设计原则，使用现有 JavaFX 原生控件，不贸然增加不兼容依赖。

## 2. 产品策略

专业、安静、精确的开发者工作台；工作区优先而非工具大卡片。冷蓝/墨蓝、暖中性浅色、少量功能强调，紧凑导航、原生可调整分栏、编辑器和结构检查器、稳定的键盘与文本处理。保持全部 26 稳定 ToolId；核心编辑器常驻（随手记、JSON），其他通过可测的会话生命周期，绝不丢失未保存数据。工具要可实际操作，不以占位页、空事件或假进度完成版本。

## 3. 阶段和版本

| 阶段 | 源码候选 | 交付范围 | 完成门禁 |
|---|---|---|---|
| P0 | 0.2.0-SNAPSHOT | 固化本次基线、依赖安全与锁定、JDK/runtime、修正正则初始化；验证 RichTextFX IME/选区、列编辑、全选、撤销、分离；P0 测试脚本与稳定身份 | 原测试全绿 + 新回归；真实 Scene 深浅色无异常；ARM app-image、自带运行时及启动/隔离检查；记录未验证平台 |
| P1 | 0.3.0-SNAPSHOT | F00：应用壳、导航与标签、命令面板、设置、状态栏、布局、三语言、矢量图标、设计令牌及主题；F04：JSON 真实双栏/结构/Vault | 以批准样板为视觉合同；1440/1280/1080/860 两主题三语言；键盘/焦点、暗色可读性、非破坏预览和 JSON 大数据回归 |
| P2 | 0.4.0-SNAPSHOT | F01 随手记完整 Vault、Markdown 预览/附件、索引/保存/冲突、快速替换/列编辑；F02 文本对比；F03 格式化；F04 JSON 文件、Git、导入 | 常驻，几百/万行全选、右键、正常字重、undo/IME、备份恢复、源文件不被覆盖；Git 只在明确配置后执行 |
| P3 | 0.5.0-SNAPSHOT | F06 配置转换、F12 UA、F13 编码（含 Base64/URL-safe）、F14 加解密与安全随机、F15 正则隔离、F16 Cron、F18 时间、F21 计算器、F22 颜色 | 真实算法 fixtures/边界/取消；科学计数与精度/时区；默认不保存密钥/密码；输入输出有明确上限 |
| P4 | 0.6.0-SNAPSHOT | F07 Protobuf、F09 HTTP、F08 环境变量、F10 Hosts、F11 网络、F20 翻译、F05 代码运行 | 执行前明确范围，短时子进程/输出上限/取消；HTTP 超时、TLS、重定向、凭据遮蔽；Hosts 与变量真实修改前预览/备份/确认；翻译不擅自上传，显式服务选择 |
| P5 | 0.7.0-SNAPSHOT | F17 QR、F19 本地展示、F23 图片、F24 PDF、F25 硬件/平台能力；完善颜色取色/权限/多显示器 | 媒体输出真实、批量预览/取消/原子文件；PDF 保留文本、矢量和页序/书签，目标体积多轮搜索并报告不可达；硬件不伪造数据 |
| P6 | 0.8.0-SNAPSHOT | 26 工具详细 parity、全部设置、历史/收藏、备份/恢复、导入、三语言、性能、可访问性、稳定性、文档 | 无占位、功能矩阵每项可追溯证据，兼容边界和实际平台状态如实记录；旧自有数据无损、其他产品隔离 |
| P7 | 0.99.0-RC | 四平台候选（ARM/Intel macOS、Windows x64、Linux x64）、独立 OTA 设计落地、真实启动和签名验证、安装共存、长时间编辑、完整回归 | 精确提交候选制品、独立信任根；升级就绪握手/回滚、手动安装兜底、源数据不损坏；未验证架构不得宣称支持 |
| P8 | 1.0.0 | 文档/变更日志/根发行最小登记、可信 CI 产物、独立签名、首个正式 release 与本产品更新入口 | 合并前全门禁；只有真实对应架构的经校验资产；按发行条件取得必要用户授权，不抢占全局 Latest，发布后下载/哈希/签名/入口实测 |

每阶段正常 commit、push 独立开发分支，更新 progress/acceptance 与 CI 证据，不强推、不回退其他线；独立 worktree 以当前 master 为基线。每阶段核查前序验收可重复，先修阻塞再推进。候选阶段保留清晰版本，不创建虚假 release 或为发布预填 URL。合并时基于新主线正常增量，保留其他产品并行变更。只在实际首发门禁通过后主线签名发布。

## 4. 架构和可靠性

- 应用：Stage 原生窗口/菜单；可观察的 ToolSession、DocumentSession；ToolRegistry 注册与懒加载；单实例锁按独立 product/profile，窗口分离同一 Node，主题与快捷键订阅按生命周期注销。
- 功能：现有 domain 纯算法 + typed application 服务 + 带 requestId/revision 的后台任务；FX 线程只负责状态与渲染。任务超时/取消真实停止，解析大输入、媒体和网络都有明确资源上限；受控 subprocess 非安全沙箱。
- 数据：使用现有 ProductIdentity/AppPaths，保留 FX schema 与稳定键；SQLite WAL 一致快照，原子写与失败显式恢复；外部文件保存前版本检测，另产品导入只读预览/复制。默认仅持久化明确允许的数据，凭据不进普通日志/历史，设置保留现有用户选择。
- 安全：依赖版本与来源可核查，锁定/校验候选字节；JS/Java regex 差异不得掩盖；高风险正则 worker 隔离、时间和输出限制。文件路径、zip-slip、symlink、压缩炸弹、网络重定向和授权边界独立测试。
- 交付：JDK25 与匹配 JavaFX native runtime。四平台优先用一次精确 CI build → 可信候选收集 → tag 消费相同制品。macOS DMG 用于人工安装、ZIP 用于验证 OTA；若无 Apple Developer ID，明确 ad-hoc 与 Gatekeeper 限制。独立 Ed25519 公钥钉扎、签名 product/version/platform/arch、SHA-256/512、限制下载、静默检查/下载默认开启（尊重旧配置）、显式安装/重启、原子替换、就绪握手与回滚、七天有界旧包清理。受保护安装仅给手动兜底。
- QA：单测、真实本地/合成端到端、深浅色可视验收、启动/CPU/memory/长输入基线；不承诺未测试 OS、真实外部网络/付费服务、系统权限。只用隔离合成文件和 loopback 测危险边界。

## 5. 范围纪律

本产品独立：产品 ID next-fx，bundle com.rememberber.mootool.next.fx，tag next-fx-v*，不同密钥与更新节点，不能复用其它线私钥或数据。自动更新和签名具体授权在 P7/P8 确认。Classic/Electron/Tauri/Flutter/CPUI/Native/Compose 不作无关修改。每阶段保持可运行，不以 1.0 为理由跳过质量门禁。
