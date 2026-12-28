# Native P3 0.11.0 验收记录（2026-12-28）

macOS 27.3 / Apple Silicon / Xcode 27.3。本次仅源码阶段，0.8.0 历史公开预发布版本不变。

## 原生工作区

- 实际 AppKit NSSplitView：JSON 检查器、文件格式化与文本差异使用原生 divider 和稳定编辑容器；JSON 文档库宽度与检查器分开存储，实测 205/275 → 315，并真实 AppKit 鼠标拖拽 26 pt 后独立更新检查器宽度，库宽度保留，重启一致。
- 系统工具栏包含格式化、查找、检查器；JSONPath 移至转换之前，结果预览最多 600 字符，完整结果仍可打开、复制、导出。重新打开旧结果不重新绑定当前正文，应用须原始文档/正文/版本一致。
- 格式化移除两层永久工具条，文本/文件模式与类型缩进使用系统菜单，主要动作留在工具栏。实际完整窗口截图发现长 segmented picker 挤压其它按钮，已改成紧凑系统菜单复验。文本 Diff 同样保留对比、交换、前后导航，显示、忽略空白、复制、清空及历史收进菜单；支持统一视图、同步滚动、窄窗。
- `scripts/smoke.sh --json-only`：真实快捷键、原位自动保存、撤销/重做、JSON↔XML 对话框、应用结果、替换、过时文档保护与重启。
- `--format-only`、`--diff-only`：各 5 张含系统工具栏的真实窗口布局，真实操作和恢复；`--chrome-only`：12 组实际系统布局、拖拽、原生搜索清理、宽度与重启。合计 22 组布局；本目录仅精选 7 张实际图，[布局清单](screenshots/redesign-0.11/acceptance-report.json) 包含所有项。样例内容均为合成测试资料。

## 核心质量

- 完整 XCTest **79 tests / 0 failures**；此前 76 项 / 7 个历史失败断言全部关闭。命令行工具链共享测试体 `scripts/check-core.sh` 也通过 **64 groups / 0 failures**。Xcode 27 SwiftPM 产品和测试资源路径修复；正式应用只查自己包内 Worker，未知路径不回退到任意外部程序。
- 真实 worker timeout/cancel、2500 条 JSONPath 查询、10 MiB + 1 字节超限拒绝，保留重复/大小写/转义键、深度、2 MiB reformat 文件与非 UTF-8 边界检查。
- SM4 修复正确的先 S-box 后线性变换、纠正 S-box 0xB1→0xB3，拒绝空/非整块密文。标准块 681edf34d206965e86b3e94f536e4246 与原 Electron fixture 均通过。先前实验错误算法所得密文不兼容标准；不能回退生成有缺陷密文。
- multipart 两次编码的随机 boundary 应不同，测试按各自 boundary 完整验证正文、原始二进制、末尾及语义一致性，不固定生产随机边界。
- macOS 27 已打包应用不能以自己的 bundle ID 再构造 suite（错误导致 nil 崩溃）；正式使用自己的标准偏好域，开发版仍指定产品域，测试路径哈希独立域；统一核心语言和代理读取。Worker 明示隔离语言、不读取用户偏好作为 fallback。无隔离目录的 smoke/verify 在数据存储初始化前退出（验证退出码2）。

## 本机独立包

33 MiB Apple Silicon debug app，签名与 bundle/worker 资源校验通过，实际拷贝脱离源码目录再以隔离测试路径运行 `--verify-bundle`，JSON helper、四格式化器、Diff、随手记替换、附件备份恢复和解码全部通过。ad-hoc 签名不是 Apple Developer ID、公证或正式发行。仍须 Intel、macOS 14/26、完整辅助功能、所有语言/物理 IME、资源基准、签名更新及用户迁移的正式门禁；P4 后继续。
