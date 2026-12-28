# CPUI 阶段进度

记录真实完成、验收证据与开放问题。完整计划：[ROADMAP](ROADMAP.md)。

| 版本 | 状态 | 证据 |
| --- | --- | --- |
| 0.1.0 | 已提交/push；Mac原生，Windows/Linux CI通过 | f5ab9a80、c6af9181，7工具，9Rust测试、Clippy；master CI macOS runner未分配 |
| 0.2.0 | 已提交/push、Mac原生，远端CI待确认 | 8b31d073，9工具，13Rust测试/Clippy；真实多笔记/旧笔记保留/JSON Pointer/⌘K/UUID/计算器/设置搜索，7.4MiB app |
| 0.3.0 (P1) | 源码阶段完成；Windows/Linux CI通过，Mac CI未执行；小窗基准待验 | 20单元、strict Clippy/build、Mac 真机9工具/三语/备份恢复、7.7MiB |
| 0.4.0 (P2) | 核心源码及 Mac 交互通过，Windows/Linux CI通过；Mac CI未执行、精细编辑待验 | 34 Rust tests / Clippy / 8.2 MiB，合成1,203行编辑、JSON多文档、收藏 |
| 0.5.0 (P3) | 源码里程碑；GUI 与平台门禁待验 | 53 Rust tests、strict Clippy、12 MiB ARM包；合成HTTP/TLS/Hosts原子交换，Vision三组QR实际解码 |
| 0.6.0 (P4) | 待开始 | 文件、图片与PDF |
| 0.7.0 (P5) | 待开始 | 系统与工作流 |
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
- [ ] P3 实际 GUI 交互（独立进程运行，窗口读取不可用）；真实系统 credential store 各平台与 QR 界面缩放、完整跨平台 CI。
- [ ] P2 gutter、完整 syntax 着色、小窗三语和备份目录真实 UI。

P1 [精准 CI](https://github.com/rememberber/MooTool/actions/runs/52267193898)：`a5d77e7b` Windows/Linux 成功；P2 [精准 CI](https://github.com/rememberber/MooTool/actions/runs/52282372608)：`a5c52c62` Windows/Linux 成功。两次 macOS-14 job 未实际执行即取消，不能称全部远端通过。
