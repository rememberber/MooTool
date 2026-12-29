# MooTool Next Flutter 发布说明

产品 ID `next-flutter`。版本来源 `pubspec.yaml`。Git tag `next-flutter-v{semver}`。Release 标题 `MooTool Next Flutter {version}`。`make_latest: false`。

本文件补充客户端与打包细节。仓库根 `RELEASE_CONVENTIONS.md` 仍是多产品总约定；首次打 tag 前应把本产品行补进该表。此处仅实验候选，正式标签前再核对总约定。

## 安装包

| 平台 | 文件 |
| --- | --- |
| macOS arm64/x64 | `MooTool-Next-Flutter-{version}-mac-{arch}.dmg` 与自动更新候选 ZIP |
| Windows x64 安装版 | `MooTool-Next-Flutter-{version}-win-x64-setup.exe` |
| Windows x64 便携版 | `MooTool-Next-Flutter-{version}-win-x64-portable.zip` |
| Linux x64 | `MooTool-Next-Flutter-{version}-linux-x64.AppImage`、同前缀 `.deb` |

macOS 候选 ad-hoc 封印，不是 Developer ID 或 Apple 公证；不关闭 Gatekeeper。Windows/Linux 候选仅手动安装。Windows 安装器仅在 Inno Setup 可用时生成；Linux AppImage 仅在 appimagetool 可用时生成，不假称每个包都具备。Linux DEB 脚本核验 ELF 依赖、原生文件解包与图标/桌面项（真实 Linux CI 尚待执行）。

构建：

```bash
cd next-flutter
./scripts/package.sh macos    # 需要完整 Xcode
./scripts/package.sh windows  # 在 Windows 上
./scripts/package.sh linux    # 在 Linux 上
python3 scripts/check-release.py --root . # 本机候选不打标签
```

CI：`.github/workflows/next-flutter-build.yml`。路径过滤 `next-flutter/**`，tag `next-flutter-v*`。不构建其他产品。不更新其他产品的 `update-manifest.json`，路径/tag/手动触发只构建候选并验证 SHA256/512，不自动创建公开 Release。独立签名推广必须另行授权。

## 更新

客户端仅信任独立 Flutter 产品稳定签名入口、Ed25519 与 SHA-512、平台/架构/版本/资产身份。macOS 已实现明确确认重启、原 App 和资料双事务、实际启动握手及失败回滚、不确定时保护原副本、有限静默清理；真实合成签名链已验证，**实际生产信任根为空，不会联网检查或下载，不能正式更新**。一旦独立信任根经过批准并启用，自动检查和静默下载默认开启，安装重启仍用户确认。Windows/Linux、受保护或自定义安装使用手动验证升级。

卸载：Windows 卸载项名称独立；删除用户数据需用户自己清理 `Application Support` / `%APPDATA%\MooToolNextFlutter` / `~/.local/share/mootool-next-flutter`。脚本不得遍历删除 `MooTool*`。
