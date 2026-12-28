# MooTool Next Flutter

独立 Flutter 桌面工具工作台。正在进行「静默工坊 / Quiet Precision」体验重构：保留 Dart 工具引擎和数据格式，构建独立、现代、精致的桌面交互。产品身份、数据、安装和更新与 Java / Electron / Tauri / macOS Native / CPUI 隔离。

当前本地源码阶段 **0.6.0**（尚未发行）：在获认可的 Capsule/HeroUI 风格基础上加入 macOS 真实 JSON / 随手记分离编辑窗口、独立签名更新、重启确认、可逆应用与资料事务和真实签名包成功升级/失败回滚。生产信任根暂未配置；Windows/Linux 自动替换仍为手工升级。继续保留 0.5.0 的本地媒体和开发工具能力。[阶段进度](docs/FLUTTER-REDESIGN-PROGRESS.md) · [0.6.0 验收](docs/verification-0.6.0.md)。

历史 **0.1.0**：P0–P6 工具与桌面通道已在代码侧落地；P7 更新只读 `next-flutter`，安装包脚本未签名。其余缺口见 [差异审查](docs/p7-gap-review.md)。页面不会提供假成功操作。

![Flutter 0.5.0 色彩工具合成工作区](docs/screenshots/redesign-0.5/color-dark.png)

开发文档：

| 文档 | 用途 |
| --- | --- |
| [Flutter 重构路线图](docs/FLUTTER-REDESIGN-ROADMAP.md) | 视觉系统、P0–P5、稳定版门禁 |
| [Cursor 开发主指南](docs/cursor-development-guide.md) | 产品边界、阶段、架构 |
| [逐工具功能规格](docs/feature-parity.md) | 26 个入口 |
| [验收](docs/acceptance.md) | 状态与检查 |
| [ADR](docs/adr/) | 编辑器、窗口、算法、数据 |

## 环境

- Flutter 3.47.2 / Dart 3.13（本机记录于 `docs/evidence/2026-09-08-p0-p2/`）
- 目标：macOS、Windows、Linux 桌面。移动端和 Web 不在本轮。
- P3 本地 PDF 开发：Rust 1.89+（锁定依赖，无 WebView/Node）。安装包脚本会编译并嵌入 helper；直接 Flutter 热重载没有嵌入时会明确显示不可用，不会自动联网下载。完整验证通过后才进入 0.5.0。
- 本机若只有 Command Line Tools、没有完整 Xcode，可以跑 `flutter test`，但 `flutter run -d macos` 可能无法链接插件。

## 运行

```bash
export PATH="$HOME/sdk/flutter/bin:$PATH"   # 或你的 Flutter SDK
cd next-flutter
flutter pub get
flutter test
flutter run -d macos -- --data-dir /tmp/mootool-next-flutter-dev
```

不要使用真实用户数据目录做测试。默认数据路径：

- macOS：`~/Library/Application Support/com.rememberber.mootool.next.flutter/`
- Windows：`%APPDATA%/MooToolNextFlutter/`
- Linux：`$XDG_DATA_HOME/mootool-next-flutter/`

## 产品边界

| 项目 | 值 |
| --- | --- |
| Product ID | `next-flutter` |
| 显示名 | `MooTool Next Flutter` |
| Dart package | `mootool_next_flutter` |
| 应用 ID | `com.rememberber.mootool.next.flutter` |
| 版本 | `pubspec.yaml` → `0.1.0+1` |
| Tag | `next-flutter-v0.1.0` |

## 打包（未签名）

```bash
python3 scripts/check-release.py --root .
./scripts/package.sh macos     # 使用 /Applications/Xcode.app（即使 xcode-select 仍指向 CLT）
./scripts/package.sh windows   # 在 Windows 上
./scripts/package.sh linux     # 在 Linux 上
```

产物命名见 [docs/release.md](docs/release.md)。更新检查只读 `next-flutter`，下载校验后手动打开安装包，不会提示自动安装成功。

