# Precision Studio · 阶段进度

| 阶段 | 当前状态 | 实际证据 |
|---|---|---|
| 设计实验 | 已认可 | 2026-12-29 本机真实 4 页面，2/2 单测，深浅主题、2窗口尺寸、输入/搜索/JSON交互；源见 design-lab |
| 规划 | 已制定 | roadmap.md/design-baseline.md；独立阶段推进 |
| P0 0.2.0 | 已验收 | 三平台精确 CI 1347 测试各零失败/2 条件跳过；154 组件零 OSV 公告，ARM 实包实际启动、平台 lock 与 SHA 一致 |
| P1 0.3.0 | 已验收 | 三平台精确 CI 各1351测试、零失败/2条件跳过，实际 18 布局及独立 ARM 启动 |
| P2 0.4.0 | 工程门禁已验收 | 三平台精确 CI 各 1362 测试零失败/2 条件跳过；双编辑器、草稿选区恢复、Vault 冲突保护、RSTA 4.2.0；物理手工 UAT 仍待验收 |
| P3 0.5.0 | 工程门禁已验收 | Windows/Linux 精确 CI 各 1401 测试零失败；经用户授权采用同提交本机 ARM 可信兜底 |
| P4 0.6.0 | 进行中 | Crypto、QR、Messageboard、Color、Image、PDF |
| P5-P8 | Pending | Roadmap and staged acceptance |

记录约定：区分局部/全量实测、历史记录和未验证能力，记录精确提交、CI run、资产来源。阶段验证失败保持原状态直到修复，不写伪通过。

## 2026-12-29 P0 实际证据

- 旧 0.1.0：1344 tests/1 failure/3 skips，实际 ARM 203MiB app-image；150 运行组件，8 个受影响 / 30 个 OSV 公告关联。
- 安全升级：Jackson 2.22.3、MCP 1.1.1（真实 toolCall API 迁移）、Jackson 3.1.10（新传递依赖安全版本）、Guava 33.8.0-jre、Reactor 3.8.7、json-smart 2.5.2、BC 1.85、jsoup 1.23.2；实际解析 154 components/105 artifact SHA-256，官方 OSV 零已知关联（非全仓库零漏洞）。实际 ARM 运行依赖 lock 与审计 hash 见 gradle/locks/runtime-macos-arm64.lockfile、gradle/runtime-inventory/macos-arm64.json；Gradle wrapper 官方 SHA-256 钉扎。
- 正则 worker 并行双向管道、限制输入/输出、真实超时/取消与清理，检测未读 stdin 的独立 JVM fixture 和超过 pipe buffer 的真实结果。更新测试使用明确旧版本 fixture 而非当前构建版本。
- 单一编译版本源 appVersion，生成 BuildConfig；现有设置加载后刷新自有数据 marker，拒绝其他产品和未来 schema、不覆盖原数据。合成旧设置实际启动时版本 marker 刷新为 next-compose/schema1/0.2.0，SQLite integrity_check OK。
- 完全本机测试 1347 tests/0 failure/0 error/3 conditional skips；实际 ARM app-image 约 207MiB，验证 metadata 与启动。既有截图测试写入历史 evidence 路径，未将其覆盖为新 UI 证据。
- 独立 path-scoped CI 与产物证据：macOS ARM/Windows x64/Linux x64。其他平台的运行库 lock 及哈希须在真实 CI 验证后单独固化，Intel 不假定为支持；P0 未完成，未签名、未发布。

- 第一轮精确 CI d2d9d8cf / 52489497151：Linux 28 失败，Windows 65 失败，ARM runner 未执行即取消；未通过阶段门。两平台均实际解析 154 组件、105 artifact，官方 OSV 复核各零已知公告关联，固化对应 lock 与 SHA-256 inventory；后续必须精确匹配。失败分类：测试 Git 身份无环境、Windows JSON 路径未正确转义、Windows 权限/Java 可执行文件/bash fixture、Linux ping 路径及生产 migration SQLite 泛型错误回退。修正实际产品错误和夹具后重新运行，不删除测试。
- 修正后 V6 本机真实回归：424 suites / 1347 tests / 0 failure / 0 errors / 3 conditional skips，独立 ARM app-image 构建成功，实际运行库 SHA 与已审计基线一致。重新提交后等待跨平台 CI，不视为阶段全通过。

- P0 最终验收 18:58：精确源码 6964c22415a03b760f7df7bbf680c5c56149d5f2、[CI 52493625015 attempt 2](https://github.com/rememberber/MooTool/actions/runs/52493625015) 三平台全部成功。初次 ARM runner 未分配；单 job 重试后成功，用户 18:57 已明确允许 Compose 本机 ARM 可信兜底，但因托管 ARM 已通过，实际不需替代。下载三平台各 424 XML suites / 1347 tests / 0 failure / 0 error / 2 conditional skips，source-commit 与精确提交一致，154 运行组件和 105 JAR/artifact SHA 与已审计基线逐项相同。独立本机精确提交全任务强制重跑同样 1347/0/0/2，通过真实 ARM bundle、合成 profile 0.2.0 marker/schema1 与 SQLite integrity。P0 通过，不是发布；P1 正式工作室与设计系统开始。

- P1 19:18 本机候选 0.3.0：实际 AppMooTheme 新 Precision graphite/paper/warm gold 语义 token、统一 EditorPalette/局部 Swing scrollbar、正常正文输入字重、原品牌、系统窗框（不改系统设置）。新安装默认 Precision/yellow，显式旧风格及 accent 保留、旧无效值兼容 modern/blue；新增真实持久收藏、最近、全部 26 路由、搜索/键盘回车及空结果、窄栏、独立设置、状态栏与工作区标签。关于保留原品牌/作者/贡献/赞赏/源码，未增加不存在的功能。原 1347 测试全部恢复，新增真实色板对比/持久化/原生 Swing 局部 scrollbar/生产工作台矩阵，最终 426 suites/1351 tests/0 failure/0 errors/2 conditional skips（仅可选公网 httpbin）；18种布局三语深浅及12张真实 scene、3张独立原生窗口（[P1 证据](evidence/p1/README.md)），ARM0.3.0 实包(1.3.0 native metadata) 154 组件/105 hash 精确匹配，三个真实窗口启动/marker/SQLite 检查通过。离屏不支持 SwingPanel Interop，另做真实 ARM 原生 JSON/QuickNote 复测；文档双栏和复杂编辑流程属于 P2，物理 IME 不假称已实测。跨平台 CI 待验收，未发布。

- P1 最终验收 19:46：精确提交 `36fa88db21d54f066179c03080afee18de0f5a82`，[CI 52509410605](https://github.com/rememberber/MooTool/actions/runs/52509410605) macOS ARM/Linux x64/Windows x64 三任务成功。实际下载三份独立报告每份 426 XML suites / 1351 tests / 0 failure / 0 error / 2 conditional skips；source-commit 完全一致，各自 154 组件/105 artifact SHA inventory 与已审计平台基线逐项相同。P1 通过，仍是源码阶段，不是公开发行。P2 开始实现真实文档流程、非破坏性 JSON 结果和复杂笔记持久化；不把 P1 的离屏局限视为实体原生通过。


## 2026-12-29 P2 实际证据

- JSON 格式化、压缩和转换先捕获源文精确修订/文件/库根，在有界后台协程生成只读预览；过期结果和取消不改原文，只有明确应用才作为单次可撤销事务写入源编辑器及相应历史。源/结果并排，紧凑内容区上下排列；预览时隐藏可选检查器和窄 Vault，避免挤占文档。后台校验、结构分析与路径列表按捕获修订丢弃陈旧结果。
- 真实 AWT ComposeWindow（生产 JsonScreen、两个原生 SwingPanel）测试实际识别 1440 像素并排与 640 像素堆叠两个编辑区；源可编辑、结果只读，数值 9007199254740993 原样保留，关闭后只剩原编辑器。测试首次发现普通字段未触发关闭重组，已改为可观察的预览和文档修订状态，测试无需外部强制刷新。窄 Vault 操作行整按钮自然换行，随手记控制行可滚动。
- EditorBuffer 保持现有驻留源/笔记、右键菜单所属文档绑定、平台 Cmd/Ctrl+A 全选实际 20,000 行/约 3MiB、反向选区和单次撤销/重做；RSyntaxTextArea 升至 4.2.0，官方哈希与全 154 组件查询无已知 OSV 关联，三平台 lock/inventory 仅该库按官方哈希更新；新版原生行高 API 不累加、CRLF 和 120k 长 token 真实 JFrame 绘制测试通过。
- 实际 SQLite 两次重启保留空笔记、未保存源文、光标选区、笔记元数据和持久化基线。旧版本未知基线时不静默覆盖；外部元数据变动、冲突原件消失、另存同名碰撞均保护现有文件，副本以完整暂存字节及独占 hard link 发布（不支持该安全操作的文件系统明确失败）；原件消失时选中已保存的副本。普通 Markdown 字体、颜色、行距和开头换行精确保留。原有附件、Git、列编辑、查找替换工作流复用而非替换。
- 物理中文 IME、真实操作系统剪贴板/鼠标拖放/分离窗口的人机走查仍待验收；不将平台快捷键绑定的实际 EDT 调用等同物理键入。开发候选不代表正式签名、安装或发行，也不声称完整产品功能已经验收。

- P2 23:17 本机最终候选：完整 431 XML suites / 1362 tests / 0 failure / 0 error / 3 条件跳过（两个可选公网 HTTP + HTTP Body editor 未获得真实 OS 焦点的既有条件测试）；P2 文档新增测试均通过，ARM 原生实际 0.4.0（native 1.4.0）构建。154 组件/105 artifact 验证与基线逐项一致，独立首页/JSON/随手记三路由实际启动、身份及 SQLite integrity 通过；JSON 启动后异步检查器指标实际正确，在 12 秒合成启动窗口复核。见 [P2 证据](evidence/p2/README.md)。109 张历史自动生成图单独备份并恢复原版。精确跨平台 CI 待验收。

- P2 工程门禁 2026-12-30 00:38：精确提交 `1e7b6976812c6551f580e0cf26b5c2bb0b3c0997`，[CI 52550722732 attempt 2](https://github.com/rememberber/MooTool/actions/runs/52550722732) macOS ARM、Linux x64、Windows x64 均成功。ARM 初次未获 runner，原提交重试成功，无需本机兜底。实际下载三份 431 XML suites/1362 tests/0 failure/0 error/2 条件跳过（可选公网 HTTP），source-commit 完全匹配；各平台 154 组件与 105 artifact SHA 对应已审计基线。ARM 报告工件 18161392860 的 SHA-256 `bc0b8cd6fc1bd458c711c024d5b5d9a6c5341dcba16b005afa4cd2811e573108` 且运行库锁逐字节匹配。本机原生打包与启动证据保留。物理 IME、实际系统剪贴板/鼠标分离与跨平台权限作为 P7 手工签收未完成项，不宣称完整产品正式验收。P3 开始按规划推进文本/数据/编解码。

## 2026-12-30 P3 0.5.0 development candidate (not a release)

- F03: non-destructive original/result panes, responsive layout, background immutable request, cancel/stale guards, exact source/result history. Strict bounded UTF-8 import and exclusive new-file export. Preserve full HTML/mixed content/entities, XML whitespace/character references and reject DTD, Nginx variables and limits. Actual 960/560 Compose screen verified result and errors without altering source.
- F06: background config conversion/validate/format, read-only YAML preview, distinct source. Reject duplicate YAML keys, recursive aliases, sparse path explosion and flattened collisions. Strict bounded exclusive file IO; explicit validation history state. Actual 960/560 UI preview passes.
- F13: background bidirectional encoding, explicit copies and cancel/stale protection; compact stacking; exact hexadecimal digits-only reverse, non-BMP URL and malformed percent escapes, limits. Actual responsive codepoint round trip passes.
- F07: private temporary protoc, real 8s timeout and bounded diagnostic/descriptor, exact qualified message lookup, reject silent unknown fields, correct Wire group tag and limits; background requests and read-only definition preview with explicit apply. Actual wide/compact new dynamic schema and exact 9007199254740993 golden bytes passed.
- Interim full regression for these four tools: 435 XML suites / 1382 tests / 0 failure / 0 error / 3 conditional skips. 109 regenerated historic PNGs backed up separately and restored.
- F02: aggregate complexity budget, exact coarse replacement for wholly unrelated 20k lines explicitly marked limited detail, Unicode codepoint ranges, unified header correction; single background dispatcher with cancel/stale guards, compact stacking and full patch copy with bounded display; strict bounded UTF-8 import. Actual 960/560 source-preserving UI and focused checks passed.
- F12: background UA inference, cap at 16k, iOS browser/engine and tablet/unknown handling; editing clears old results, sample does not automatically write history. Genuine 960/560 parse and stale-output workflow passed.
- F15: isolated Regex JVM with real deadline, pre-start cancellation and current generation; editing cancels the previous request, flags and result lists adapt to compact width. Focused worker and actual 960/500 UI passed.
- F16: strict bounded cron year, range and step parsing; efficient year jumps, snapshot of expression/timezone/language/from, responsive field builder and run list. Actual 960/560 valid and invalid workflow passed; narrow layout adjusted after screenshot review to show all seven fields and natural-language description.
- F18: exact millisecond round trip including negative epoch and long limits; DST gaps/overlap and overflow explicit, current zone label reflects actual offset, timezone changes preserve inputs. Actual 960/560 conversion tests passed.
- F21: exact decimal/integer arithmetic; non-terminating decimals DECIMAL128 (34 significant digits), bounded integer operations and exact combinatorial counts, asynchronous current request, narrow layout. Actual 960/560 exact 9007199254740993 + 1 and error-state test passed.
- Final local regression 442 XML suites / 1,401 tests / 0 failure / 0 error / 3 conditional skips (two optional public HttpBin and existing real-focus request-editor assumption), all 10 P3 workflow suites pass. Actual 180 production layouts (10 tools × 3 widths × 3 locales × 2 themes), 20 synthetic result captures. Narrow Protobuf Base64 label no longer wraps. Native package product 0.5.0/native 1.5.0 built successfully, audited runtime 154 components/105 artifact hashes exact. Three actual packaged ARM launches (formatter, Protobuf, calculator), separate synthetic profiles, exact marker, route, owned native window and SQLite integrity passed; window-only screenshot capture was unavailable at this check, so only matrix result screenshots are included. Historical captures backed up and restored; no legacy fixture rewrites. See [P3 evidence](evidence/p3/README.md). Exact independent cross-platform candidate CI pending; no formal release or physical IME/OS clipboard acceptance claimed.

- P3 工程门禁 2026-12-30 07:47：精确提交 `9f059f1f21c9b396d4e59e3b05108645585bb1f4`，[CI 52577477397 attempt 2](https://github.com/rememberber/MooTool/actions/runs/52577477397) Windows x64/Linux x64 通过，实际报告各 442 XML suites/1401 tests/0 failure/0 error/2 optional public HTTP skips，source-commit、154 components/105 artifact SHA 及平台 lock 逐项匹配。Windows artifact 18169348539 SHA-256 `bbafefb1ee2ad2f7c5dc628748ff76072ce655d1552b770f9365716aa82eb0bd`；Linux artifact 18169670748 SHA-256 `fc707b12c78b4ec47e346f7655796e9bccd00ae9168a3583f91282b48b3e58e2`。两次托管 ARM runner 均未获得容量、未执行任何步骤即取消；**不是托管 ARM 通过**。用户明确选择本机 ARM 可信兜底，此精确干净提交全量强制重跑 442 suites/1401 tests/0 failures/0 errors/3 条件跳过（两个可选 HTTP、既有真实焦点条件测试），154/105 运行依赖匹配已审计基线；arm64 Mach-O 原生 1.5.0，隔离 Protobuf 路由实际启动、0.5.0 marker、独立窗口和 SQLite integrity 通过。P3 工程阶段已验收，不是公开发行；后续进入 P4，正式版签名和 P7 实体操作仍需独立验收。
