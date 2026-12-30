# MooTool Next FX

使用 **OpenJDK + OpenJFX（JavaFX）** 开发的跨平台桌面工具箱独立产品线。采用用户已确认的 **Precision Workspace** 独立设计语言；保留功能兼容目标，不复制 Electron 的布局与视觉。

当前稳定版：[**1.0.0**](https://github.com/rememberber/MooTool/releases/tag/next-fx-v1.0.0)。产品 ID `next-fx`，完整名称 `MooTool Next FX`。

## 下载与首次使用

| 平台 | 手动安装包 |
| --- | --- |
| macOS Apple Silicon (ARM64) | [DMG](https://github.com/rememberber/MooTool/releases/download/next-fx-v1.0.0/MooTool-Next-FX-1.0.0-macos-arm64.dmg) |
| macOS Intel (x64) | [DMG](https://github.com/rememberber/MooTool/releases/download/next-fx-v1.0.0/MooTool-Next-FX-1.0.0-macos-x64.dmg) |
| Windows x64 | [ZIP](https://github.com/rememberber/MooTool/releases/download/next-fx-v1.0.0/MooTool-Next-FX-1.0.0-windows-x64.zip) |
| Linux x64 | [tar.gz](https://github.com/rememberber/MooTool/releases/download/next-fx-v1.0.0/MooTool-Next-FX-1.0.0-linux-x64.tar.gz) |

macOS：打开 DMG，将独立应用拖入「应用程序」；应用为 ad-hoc 签名、未进行 Apple 公证，请遵循系统安全提示。Windows/Linux：解压整个目录后从其中的启动器打开，保留随附运行时，无需另外安装 Java。请勿将其他 MooTool 产品的应用或数据目录覆盖。

首次启动从侧栏选择 26 个工具，可切换简体中文、English、日本語及明暗主题。设置提供本地备份/恢复与更新检查；默认自动检查、静默下载，尊重手动关闭，安装重启需确认并验证独立 Ed25519 签名，异常启动可回滚。手动下载使用上表，`-update.zip` 与签名清单为客户端专用。

[验收与发布证据](docs/precision-workspace/progress.md) · [独立签名](docs/precision-workspace/release-signing.md) · [可信 CI 晋级](docs/ci-promotion.md)

## Precision Workspace 重构入口

- [1.0 路线图](docs/precision-workspace/roadmap.md)
- [视觉基线](docs/precision-workspace/design-baseline.md)
- [阶段进度](docs/precision-workspace/progress.md)
- [实际 JavaFX 设计样板](design-lab/README.md)

## Cursor 阅读入口

先读 [AGENTS.md](AGENTS.md)，再按以下顺序执行：

| 文档 | 内容 |
| --- | --- |
| [编码开发主指南](docs/cursor-development-guide.md) | 目标、边界、P0–P7 开发阶段、第一轮任务及完成标准 |
| [源码基线与参考地图](docs/baseline.md) | 实际源码、版本、默认值、容易误判的功能及官方技术资料 |
| [UI 与交互规格](docs/ui-spec.md) | 布局尺寸、页面结构、现代 UI Token、JavaFX CSS、窗口与键盘行为 |
| [逐工具功能规格](docs/feature-parity.md) | 首页 + 25 工具、11 类设置、功能细节和兼容验收 |
| [JavaFX 架构](docs/architecture.md) | 工程、线程、编辑器、状态、多窗口、算法和依赖策略 |
| [数据、平台与发布](docs/data-platform-release.md) | 独立身份、安装/数据隔离、Vault/Git、系统能力、自带运行时和更新 |
| [验收与进度](docs/acceptance.md) | 任务矩阵、测试场景、证据格式和共存测试 |
| [Cursor 提示词](docs/cursor-prompts.md) | 可直接复制的启动、续接、逐工具实现、视觉修订和发布审查任务 |

建议在 Cursor 单独打开 `next-fx/`。

## 本机命令

在 `next-fx/` 下执行，需要 JDK 25：

```bash
export JAVA_HOME="$(/usr/libexec/java_home -v 25)" # macOS example
./mvnw -version
./mvnw clean verify
./mvnw javafx:run
./scripts/package.sh --type app-image
./scripts/verify-package.sh "dist/MooTool Next FX.app"
```

开发身份默认 `--profile=dev`，数据写到 `com.rememberber.mootool.next.fx.dev`，不会打开其他产品的数据库。

## 产品独立性是硬约束

- 各产品拥有独立代码、构建、版本、依赖、安装身份、数据、凭据、进程锁、备份和更新通道。
- **允许重复代码，允许各自演进。** 禁止 parent POM、源码目录、符号链接或共享数据库依赖。
- 安装包自带匹配架构的 OpenJDK 运行时与 JavaFX；普通用户无需安装 Java。

1.0.0 已按精确候选完成工程验收并正式发布；后续继续进行真实交互与平台体验优化。

1.0.1 候选版新增可选的 **JavaFX 默认（Modena）** 外观：设置 → 外观 → 主题。使用 JavaFX 自带的标准控件样式，即时切换并保存选择；默认仍为 Precision 跟随系统，已有强调色设置保留。此新增功能尚未随 1.0.0 稳定版发布。
