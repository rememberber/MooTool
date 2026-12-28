# Native 重构阶段进度

完整设计：[NATIVE-REDESIGN-ROADMAP](NATIVE-REDESIGN-ROADMAP.md)。

| 阶段 | 状态 | 验收 |
| --- | --- | --- |
| P0 设计/原型 | 设计方向已确认，源代码阶段完成 | 用户实看并反馈“挺好的”。macOS 27.3 Apple Silicon 原生原型 1.2MiB，合成数据；笔记切换、新建、编辑、收起侧栏、JSON压缩/格式化/检查器、HTTP本地fixture、工具收藏、独立设置及深浅主题实际通过。最后修复 JSON 内存文档隔离和搜索后重新编译签名；精确窄窗尺寸与 Accessibility 全矩阵移交 P1。 |
| P1 0.9.0 | 下一阶段 | 生产壳及新信息架构 |
| P2 0.10.0 | 待开始 | 随手记、文档库 |
| P3 0.11.0 | 待开始 | JSON、格式化、Diff |
| P4 0.12.0 | 待开始 | 网络及 HTTP |
| P5 0.13.0 | 待开始 | 其他工具 |
| P6 0.14.0 | 待开始 | 数据兼容与安全更新 |
| P7 0.99.0 | 待开始 | 候选及原生验收 |
| P8 1.0.0 | 待开始 | 正式发布 |

0.8.0 历史标签、用户当前安装和真实数据保持不变。阶段更新仅记录实际验证。

## P0 验收记录

2026-12-28 17:31，Bob 本机直接查看隔离 Design Lab 并确认方向。它使用系统 SidebarNavigationSplitView、Toolbar、Search、Settings、Inspector 与原生文本编辑。没有触碰原版安装或实数据。当前为中文概念验证，不宣称工具完整、设置持久化、系统最小版本或性能目标已达标。真实产品 P1 将接入现有 Catalog/AppStore，不将设计 lab 样例作为生产数据。

源码与构建：[Native Design Lab](../experiments/native-design-lab/README.md)。
