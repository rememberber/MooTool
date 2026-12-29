# 阶段进度

- 2026-12-29：旧版源代码审计，51 主源文件/16 测试文件，Maven clean verify 44/44。真实 1440×920 深浅 Scene 共 12 张；正则初始化发生 NoSuchElementException，已列入 P0。注册表 26 个入口，22 占位。
- 2026-12-29：实际 JavaFX 独立样板开发、1280×820 深浅 8 张渲染，JsonEngine 非破坏格式化/压缩/错误、笔记驻留/保存实测通过；本机独立进程打开，用户明确确认设计方向。样板不接触正式 profile。
- 当前：落地路线图，P0 待开始。候选不是发布；后续逐阶段记录精确 commit、测试、截图、CI、实际制品与欠项。
- P0 2026-12-29 16:36：修复 RegexView 初始化时提前触发 selectedToggle listener；恢复草稿时不立即重写，实际 UI 测试覆盖默认/恢复 common tab 与切换，44/44 原单测、1/1 新 UI 用例通过。
- P0 2026-12-29 16:38：根据实际 runtime classpath 21 JAR 字节匹配 Maven 仓库，18 个去重坐标官方 OSV 查询返回 3 个受影响组件、17 条关联公告：Jackson core/databind 2.19.2 共 16，json-smart 2.5.0 1。下一步验证修复版本、实际重解析后复查，不得报告零漏洞或 P0 完成。
- P0 16:50：Jackson 2.22.3 / json-smart 2.5.2 升级后实际 21 JAR、18 组件官方 OSV 复查为 0 条关联公告；不代表整仓库或未知漏洞。Maven 3.9.16 官方发行 ZIP 的 SHA512 核对后钉扎 SHA256，Maven-wrapper 3.3.4 官方 JAR SHA1 与既有文件一致后钉扎 SHA256。
- P0 16:50：原版 RichTextFX 添加三语言真实右键菜单、全量 Command/Ctrl+A、选区状态记录、深浅文字/行号/选择色；真实 10,000 行虚拟化编辑器用例发现初始装载被合并到首个 undo，已修复（不同文档/文本加载清理历史、程序化动作 preventMerge）。全选快捷键和右键菜单项目、替换/撤销/重做、列编辑一次撤销通过，未读取系统剪贴板。
- 0.2.0-SNAPSHOT 候选 Maven clean verify 44/44；UI profile 3/3（正则恢复、真实 RichTextFX、50 次窗口分离/收回），运行库哈希清单 21/18。独立候选 CI 工作流覆盖四架构/OS 编译回归并存证。暂未完成 ARM app-image、自带 runtime、IME/跨平台验收，不标 P0 完成，不发布。
- P0 17:20：首次精确 CI 52485203770 Intel 通过，Windows/Linux 旧 Mac 路径假设导致各 2 测试失败。修复显式 OS/env 路径并覆盖两 profile 与 XDG fallback，产品版本资源 fail closed。加入真实数据库单实例 OS 锁、拒绝外国 profile/未来 schema、原子 marker、写队列退出排空。Maven 48/48 与 FX GUI 3/3 全过。
- ARM 自包含 88 MiB app-image（平台 Maven JavaFX JAR + JDK jlink）逐哈希/内置 Java/架构/编译版本校验通过，实际隔离启动与 SQLite 完整性、同根第二进程拒绝 PASS。12 张深浅合成场景无应用异常；旧 JSON 暗色正文、列表和结果区对比已修复，[实际证据](evidence/p0/README.md)。四平台新候选 CI 及物理 IME 候选窗仍待验收，尚未正式进入 P1。

- P0 17:52：精确 CI 52490195427 Windows 与 Intel macOS 全部通过，Linux 48 单测/3 UI 通过但真实 app-image 验证器误把 launcher 当根目录文件；ARM runner 未执行即取消。按 [JDK 25 官方 app-image 布局](https://docs.oracle.com/en/java/javase/25/jpackage/packaging-overview.html) 修正为 `bin/MooTool Next FX`，增强 ELF 架构与配置检查，启动 smoke 使用相同路径并保留合成日志诊断。重新触发精确 CI，Linux 实包未通过前不标完成。

- P0 18:23 完成：精确源码 d83898144df39abdf4aa49f9dbbe9c48436789be 对应 [CI 52495607075](https://github.com/rememberber/MooTool/actions/runs/52495607075) 四平台均成功（Windows x64、Linux x64、macOS ARM64、macOS x64）；下载报告逐一核对 17 suites / 51 tests（48 unit + 3 GUI）/ 0 failure / 0 error / 0 skip，各 21 JAR / 18 Maven 坐标一致。含 Linux、ARM 与 Intel Mac 的真实自包含 app-image 启动/SQLite 完整性/跨进程单实例锁门禁，无需本机 ARM 兜底。精确运行库库存见 `evidence/p0/runtime/`。P0 工程门禁通过；Windows app-image/安装与物理 IME 等仍依规划在 P2/P7 验收，未发布。开始 P1 的生产界面与非破坏 JSON。

- P1 18:34 本机候选 0.3.0-SNAPSHOT：正式原生应用壳按 Precision Workspace 重建（非 design-lab），26 线性矢量图标、搜索对所有真实工具入口、可关闭非核心标签且保留会话、状态栏、深浅色、860 窄窗与本地工作台；首页保留原项目/关于入口、可实际进入 3 个已实现工具；设置修复旧值覆盖并生效字号/换行，语言重启范围诚实提示。JSON 双 RichTextFX 源/只读预览、语法高亮、结构检查器、Vault/检查器可折叠；UI 线程先快照再后台计算、陈旧预览失效、明确应用并可撤销，尾随未知 JSON 内容不再静默丢弃。输入8M/输出12M字符、高亮250k字符、树1200节点有界；Vault 外部修改比对拒绝覆盖、独占临时文件写入、后台保存、脏草稿切换确认。
- `clean verify` 54/54、`-Pui-tests test` 5/5；真实 72 场景组合及 12 张 [P1截图](evidence/p1/README.md)，原文/预览/高亮、实际窗口尺寸、设置/首页检查。实际 ARM 自包含 app-image 21 JAR/18 Maven 坐标和编译0.3.0-SNAPSHOT、Java/架构、隔离启动及 SQLite 跨进程锁通过，未安装/发布。四平台精确 CI 待验收；物理 IME、Git/F01 随手记、文件深层冲突、跨平台实际系统权限留 P2/P7，不宣称 22 个待开发工具已完成。

- P1 18:53 验收完成：精确 f6b1a5786358866b4456a00a7d6ee6e1a3ee9c81 对应 [CI 52502203906](https://github.com/rememberber/MooTool/actions/runs/52502203906) 4/4 全绿。下载四平台 22 suites / 59 tests（54单测+5GUI）/ 0 failure / 0 error / 0 skip 报告、21 JAR/18 坐标及精确源码 provenance；Linux、Mac 双架构真实 self-contained app-image 启动通过。P1 阶段通过；尚未正式发布，开始 P2 文档工作流。

- P2 20:31（本机开发中、未提交发布）：0.4.0-SNAPSHOT 原生随手记（Markdown Vault、驻留 per-note RichTextFX、10k行真实编辑/保存/重启恢复、24转换；持久化未打开的脏草稿防误删，异步写队列）、文本对比（有界精确行/Unicode字符对齐、统一/双列、异步陈旧保护）、本地 Nginx/Java/XML/HTML 文本与文件格式化（独立预览、取消、保存新文件不覆盖、JDK parser/XML安全/实际HTML parser，保守边界明确）、JSON转换非破坏预览（XML/JavaBean/键值/字符串转义）、有界查找替换、Vault异步文件操作。实际最新全量 Maven 69 单测 + 9 GUI，0失败/错误/跳过（p2-unit-v4.log/p2-ui-v4.log）；新增72个实际页面几何组合及12张合成截图（p2-scenes，早期截图为输入状态，不是功能验收）。上一私有 ARM app-image 22 JAR/19 Maven 组件、启动/SQLite完整性/跨进程锁通过；jsoup 1.23.2 SHA256 e9d8c856856680427f096d156f02a414289985c930998fcb519ce5be39b42003；官方 OSV 19组件0关联公告。最后查找替换变更需重新打包；当前P2尚待完整JSON路径选取/外部监听、Vault实际拖放/失效/窗口边界、Markdown渲染及附件安全场景、Git按P6计划，物理IME与跨平台验收。不得提前标完整 F01–F04 或阶段完成。

- P2 22:01（本机开发中，未发布）：新增真实 JSONPath 结构节点路径及过滤/切片/union，选中文件后台外部变更监测，随手记缓存文档重新加载与缺失文件重启恢复、冲突时不覆盖。Git 独立库本地裸仓/双克隆分歧 fast-forward-only 拒绝、冲突中止/解决后提交与未跟踪文件保留已实测；网络操作明确显示配置的上游目标。两个 Vault 支持内部拖放入口和异步移动、脏文件拒绝、路径重启恢复，真实目录移动及 JSON 活跃路径恢复通过；新增名称/修改/创建时间排序、展开及排序独立持久化、显式 Git ignore 过滤（真实 Git 规则、negation，缺独立仓库明确提示）。随手记本地多图与明确粘贴图片按钮，限制 8M 像素/10MiB PNG，合成 RGBA 精确像素、一次撤销通过，不读取实际系统剪贴板；Markdown 原生行内强调、代码、惰性链接、表格和本地缩略图。实际合成结果 12 张深浅色/宽窄截图检查发现深色行内文字黑色，已修复并增加真实颜色断言通过。上一完整回归 79 单测 + 13 GUI 全过；最新源码全回归及 ARM package 在途。物理 IME、真实剪贴板、原生鼠标拖放、完整导入元数据/附件跨目录迁移与可逆孤立附件清理仍待验收，不能声称全部 parity。

- P2 22:29 候选：完整本机 84 单测 + 16 实际 JavaFX GUI（100 项，零失败/错误/跳过），包括 72 个布局组合、12 张实际工具结果图及深浅预览文字对比断言。真实安全导入 Classic/Electron 风格有界 scalar frontmatter：正文不露出文件头，保留原始头及未知字段，应用安全字体、字号、默认换行和标题，外部仅元数据变化也拒绝覆盖，重启恢复实测保留。跨目录移动本地相对附件前复制并校验完全相同的字节，无覆盖；原件留存；ZIP 附件导出保留相对引用，拒绝覆盖。孤立附件候选扫描包含所有本地/打开/持久草稿引用，七天期限、大小、SHA 和新鲜复核，通过明确确认后移入带 manifest 的可恢复隔离区，不永久删除。实际保留新引用和恢复原件测试通过。原始资料均为合成 fixture。
- 最新实际 ARM 自包含 app-image 编译版本0.4.0-SNAPSHOT/native1.4.0，JDK25运行时、22个JAR和19 Maven去重坐标；实际22个SHA与此前21个审计JAR+jsoup1.23.2完全一致，19个坐标与20:30官方 OSV query完全一致（0条关联公告）。实际私有 profile 启动、SQLite完整性及跨进程锁通过。证据见 [P2 工具结果与依赖](evidence/p2/README.md)。候选四平台精确 CI 尚待验收。物理 IME、实际系统剪贴板和鼠标拖放/权限 UAT、本地备份完整恢复及签名更新门禁仍待 P6/P7；高级语言语法着色与外部笔记复杂 YAML/附件变体只保留原文不承诺完全迁移。不会将候选当正式版本。
