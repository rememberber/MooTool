# MooTool Next Flutter

独立 Flutter 桌面工具工作台。正在进行「静默工坊 / Quiet Precision」体验重构：保留 Dart 工具引擎和数据格式，构建独立、现代、精致的桌面交互。产品身份、数据、安装和更新与 Java / Electron / Tauri / macOS Native / CPUI 隔离。

当前 **[0.6.0 首个正式版本](https://github.com/rememberber/MooTool/releases/tag/next-flutter-v0.6.0)**（应用构建号 +6）。保留 Capsule/HeroUI 设计、原生分离编辑器、独立更新和资料双事务。三个托管平台 CI 与获授权本机 ARM 可信兜底通过，独立 Flutter Ed25519 签名及更新通道已启用；Windows/Linux 手动验证升级。[阶段进度](docs/FLUTTER-REDESIGN-PROGRESS.md) · [0.6.0 验收](docs/verification-0.6.0.md)。

P5 已完成本机的大文档性能、三语直接本地化、200% 字号与窄窗、全部 26 入口实际布局和本地更新安全中间验证。随手记与 JSON 常驻，2 万行合成 Markdown 分栏与 JSON 双常驻 30 分钟真实 ARM 进程，末 RSS 约 131 MiB、原文哈希一致；这是合成样本而非任何工作负载的保证。正式发行精确提交 e351b7ef，三托管 CI 平台与本机 ARM 包均已独立验收，物理 IME、VoiceOver、睡眠唤醒仍需专项验收。

![Flutter P5 真实原生合成随手记分栏](docs/screenshots/p5-quality/markdown-split-enUS.png)

[日语浅色](docs/screenshots/p5-quality/markdown-split-jaJP.png) · [中文深色](docs/screenshots/p5-quality/markdown-split-zhCN.png) · [现有能力与差异](docs/P5-CAPABILITY-MATRIX.md)

开发文档：

| 文档 | 用途 |
| --- | --- |
| [Flutter 重构路线图](docs/FLUTTER-REDESIGN-ROADMAP.md) | 视觉系统、P0–P5、稳定版门禁 |
| [Cursor 开发主指南](docs/cursor-development-guide.md) | 产品边界、阶段、架构 |
| [逐工具功能规格](docs/feature-parity.md) | 历史目标规格，不等同已验收 |
| [P5 当前能力矩阵](docs/P5-CAPABILITY-MATRIX.md) | 实际 26 入口 / 功能与平台边界 |
| [验收](docs/acceptance.md) | 状态与检查 |
| [ADR](docs/adr/) | 编辑器、窗口、算法、数据 |

## 环境

- Flutter 3.47.2 / Dart 3.13（本机记录于 `docs/evidence/2026-09-08-p0-p2/`）
- 目标：macOS、Windows、Linux 桌面。移动端和 Web 不在本轮。
- 本地 Rust helper（PDF、媒体安全操作、独立 macOS 更新）：Rust 1.89+（锁定依赖，无 WebView/Node）。安装包脚本会编译并嵌入 helper；直接 Flutter 热重载没有嵌入时会明确显示不可用，不会自动联网下载。未嵌入时不会假装功能可用。
- 本机若只有 Command Line Tools、没有完整 Xcode，可以跑 `flutter test`，但 `flutter run -d macos` 可能无法链接插件。

## 运行

```bash
export PATH="$HOME/sdk/flutter/bin:$PATH"   # 或你的 Flutter SDK
cd next-flutter
flutter pub get --enforce-lockfile
flutter test
flutter run -d macos -- --data-dir /tmp/mootool-next-flutter-dev
```

不要使用真实用户数据目录做测试。默认数据路径：

- macOS：`~/Library/Application Support/com.rememberber.mootool.next.flutter/`
- Windows：`%APPDATA%/MooToolNextFlutter/`
- Linux：`$XDG_DATA_HOME/mootool-next-flutter/`（未设置时 `~/.local/share/mootool-next-flutter/`）

## 产品边界

| 项目 | 值 |
| --- | --- |
| Product ID | `next-flutter` |
| 显示名 | `MooTool Next Flutter` |
| Dart package | `mootool_next_flutter` |
| 应用 ID | `com.rememberber.mootool.next.flutter` |
| 版本 | `pubspec.yaml` → `0.6.0+6` 正式版本 |
| Tag 规则 | `next-flutter-v{version}`；首个正式标签 `next-flutter-v0.6.0` |

## 本机构建候选包（不自动发布）

```bash
python3 scripts/check-release.py --root .
./scripts/package.sh macos     # 使用 /Applications/Xcode.app（即使 xcode-select 仍指向 CLT）
./scripts/package.sh windows   # 在 Windows 上
./scripts/package.sh linux     # 在 Linux 上
```

产物命名见 [docs/release.md](docs/release.md)。macOS DMG/ZIP 使用 ad-hoc 封印（不是 Developer ID 或 Apple 公证），Windows/Linux 目前手工升级。独立 CPUI/Native/其他产品线的密钥或资料不得复用；Flutter macOS 独立签名重启/资料事务已用公开合成夹具真实验证，独立生产公钥及正式签名更新入口已启用；正常安装自动检查与静默校验下载默认开启，隔离预览不自动联网。不关闭 Gatekeeper，不自动覆盖系统或用户应用。正式 0.6.0 的三托管平台及获授权本机 ARM 可信兜底已通过精确候选验收。

