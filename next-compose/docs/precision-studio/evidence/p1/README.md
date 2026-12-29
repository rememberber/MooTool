# P1 Precision Studio · 真实界面验收

2026-12-29：正式源代码 0.3.0 候选，18 组合（960/1200/1440宽 × 中文/英文/日文 × 深浅）运行生产 Workbench、真实收藏、搜索无结果与回车、计算器路由、设置滚动到 About 及归返；截图是其中中文 960/1440 深浅的12张真实 Compose scene。额外3张来自本机隔离 ARM app-image 的真实原生窗口，JSON/随手记使用原有 SwingPanel/RSyntaxTextArea，非重画或替代编辑器。仅隔离合成资料，禁用测试 profile 的更新/托盘。

- [深色工作台](dark-1440-home.png) · [浅色工作台](light-1440-home.png)
- [深色窄窗口设置](dark-960-settings.png) · [浅色窄窗口设置](light-960-settings.png)
- [深色计算器](dark-1440-calculator.png) · [浅色计算器](light-1440-calculator.png)
- [真实 ARM 原生工作台](dark-native-mootool.png) · [原生 JSON（现有编辑器）](dark-native-json.png) · [原生随手记（现有编辑器）](dark-native-quickNote.png)

最终全量 426 suites / 1351 tests / 0 failure / 0 error / 2 conditional skips（公网 HTTPBin GET/POST 可选 smoke），154 组件/105 artifact SHA-256 与 P0 审计基线一致，ARM 0.3.0 实包三路实际启动及 SQLite integrity。离屏 Compose 测试不提供 AWT LocalInteropContainer，真实原生三路启动验证 SwingPanel；P2 继续文档双栏/非破坏预览、常驻及编辑器高级/物理 IME 细节。此阶段未发布。
