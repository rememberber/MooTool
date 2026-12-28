# Flutter 重构阶段进度

完整方案：[FLUTTER-REDESIGN-ROADMAP](FLUTTER-REDESIGN-ROADMAP.md)。

| 阶段 | 状态 | 验收 |
| --- | --- | --- |
| P0 0.2.0 | 本机源码阶段完成，未推送/公开发行 | 114 Flutter tests 全部通过，analyze 零问题，36 组中英日/深浅/三宽核心布局检查，12 张 widget 合成截图及两种实际 macOS ARM 桌面窗口验证 |
| P1 0.3.0 | 进行中：23:17 确定 Capsule/HeroUI 风格并恢复产品开发 | 随手记、JSON、文本对比、格式化、配置转换 |
| P2 0.4.0 | 待开始 | HTTP、网络、运行时及凭据隐私 |
| P3 0.5.0 | 待开始 | 本地 PDF/图像、常用工具及能力边界 |
| P4 0.6.0 | 待开始 | 桌面宿主、可信更新、独立多窗口 |
| P5 0.9.x | 待开始 | 多平台质量、性能、可访问性 |
| 1.0.0 | 未发行 | 所有发布门槛完成、审批 |

## P0：静默工坊

重新设计独立工作台，而非移植旧 Electron 密集布局。温白/墨黑主题、对比度约束的强调色、双环识别符号、响应式导航、行动性首页、最近工具、Command/Ctrl+K 命令面板、单一分类侧栏的设置、可访问的空/读入/错误状态。随手记与 JSON Widget 在常规工具/搜索/设置之间保留，其他闲置视图不无限缓存。旧项目介绍与贡献者保留于设置 → 关于 → 项目介绍；用户现有样式及设置字段保留。没有加入不必要的音效或重型动画，减少动态设置控制导航的视觉变化。

详细证据及范围：[verification-0.2.0](verification-0.2.0.md)。历史 0.1.0 功能缺口仍然有效，P1–P5 逐步解决，不宣称独立多窗口、可信重启更新、跨平台或工具功能完整。

## 2026-12-28 22:05 视觉重置

用户认为 0.2.0 的界面一般，不再沿用该视觉方向推进功能。P0 技术成果保留，产品发布保持暂停。[设计研究与两种新方向](FLUTTER-VISUAL-RESET.md)。

## 23:17 认可视觉基准，P1 产品整合（中间源码检查点）

用户认可 Capsule Visual Lab 风格；HeroUI 是后续 UI 不确定时优先参考的设计语言，原生 Flutter 实现，保留 MooTool 品牌及现有用户数据。真实工作台已整合暖金主要操作、完整胶囊、16/24 层级圆角、轻量渐变网格与矢量叶枝/蝶、局部磨砂且可独立关闭，默认横向工具标签、工具舱、可选旧导航侧栏；首页是真实工具目录与最近入口，不是宣传页。保留26工具和旧主题、自定义 accent、设置与常驻编辑器。JSON实际工作面双栏/窄窗上下，格式化/压缩先预览、源文档ID+revision+正文校验后才明确应用，转换和历史结果不会自动覆盖原文。已验证117条全量测试、analyze零问题、20张2宽×2主题×5路由实际 widget 截图、最终确切ARM debug构建及一次ARM真包合成数据隔离启动（产品输入画面，输出高亮另在Widget验证）。未推送/未发版。P1仍需深度随手记、真实滚动/gutter/IME/全选、格式化/对比/配置工具和安全持久化等门禁。

[实际 ARM 输入窗口](screenshots/p1-approved-foundation/actual-arm-json-input.png) · [JSON 深色双面](screenshots/p1-approved-foundation/json-dark-1440.png) · [JSON 浅色窄窗](screenshots/p1-approved-foundation/json-light-760.png) · [工具目录](screenshots/p1-approved-foundation/home-light-1440.png) · [随手记](screenshots/p1-approved-foundation/note-light-1440.png)。
