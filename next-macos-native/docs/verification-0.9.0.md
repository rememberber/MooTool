# Native P1 0.9.0 验收记录（2026-12-28）

本机 Apple Silicon macOS 27.3 / Xcode 27.3，纯本地合成工作区。0.9.0 为开发源码里程碑，不是公开发行。

## 通过

- 完整 Swift 构建及本地 0.9.0 debug .app ad-hoc 签名，独立测试数据/按目录散列的独立偏好域、测试模式禁止自动和手动更新联网。
- NativeNavigation 新增 2 项单测：核心入口与收藏去重、隐藏入口仍可在完整库检索、三语及25实际工具 ID。
- `bash scripts/smoke.sh --navigation-only` 实际主窗打开工具库，维持真实 catalog ID；原工具路由与同工具菜单命令可以离开库；JSON 草稿未变。12个主工作区布局（中英日 × 深浅 × 1150/760 pt）+6个设置布局+2个库/工具页面共20截图，持久化及独立真实应用重启恢复文档、文件夹、选择和编辑状态通过。
- 真实 macOS Accessibility 界面另行点击工具库选择 JSON：成功打开现有 JSON 工作区，输入合成样例 `{"native":true,"value":1}`，系统工具栏格式化后实际显示有效对象且已保存。设置中搜索“更新”定位软件更新；默认检查和自动下载偏好开启且提示当前下载签名机制尚待P6。真实 UI 与测试自动化已发现侧栏宽度保存错误并修正为185–260合法持久化范围；深色侧栏图标用系统 accent 语义，日文设置长标签缩短。
- 截图：[浅色工作区](screenshots/redesign-0.9/workspace-light.png) · [深色工作区](screenshots/redesign-0.9/workspace-dark.png) · [工具库](screenshots/redesign-0.9/library-light.png) · [日文深色设置](screenshots/redesign-0.9/settings-ja-dark.png) · [20项报告](screenshots/redesign-0.9/acceptance-report.json)。截图是合成测试，非用户数据。

## 仍需修复的旧核心问题

本轮对 P0 带旧0.8核心的未改源码执行原始 XCTest，65项测试共11个断言失败（4 unexpected）；P1 新增2项通过，67项全量仍同样11失败。逐个对照相同失败点和源文件未变，不把它们伪装成通过。正式版前必须清零：

| 问题 | 后续 |
| --- | --- |
| Xcode 27 SwiftPM 产品路径变更令 standalone script 找不到编译对象；XCTest JSON/Reformat helper 路径错误 | P3 修复构建/测试路径、进程隔离回归；实际打包 helper 本机通过 |
| 文档库文件同步读取/写入与 Git 历史行尾期望（3 测试） | P2 首要，检查实际路径/文件身份、外部变化、原字节一致、Git 无误 |
| multipart 测试对两次随机 boundary 的字节相等假设 | P4 明确边界一次生成、headers/body匹配、取消及超时 |
| SM4 兼容性向量及解密失败 | P5 首要，独立标准向量和旧格式验证，错误应明确，绝不假装兼容 |

全平台、实际 macOS 14/26、Intel、完整辅助功能、性能、具体工具工作区三栏重构、独立更新安全及正式公开发行属于后续 P2–P8。旧发布标签不动。
