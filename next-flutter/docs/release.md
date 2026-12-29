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

macOS 候选 ad-hoc 封印，不是 Developer ID 或 Apple 公证；不关闭 Gatekeeper。Windows/Linux 候选仅手动安装。Windows 托管候选要求 Inno Setup 安装器真实生成；本机构建缺少 Inno 时可只产便携 ZIP。Linux AppImage 仅在 appimagetool 可用时生成，不假称每个包都具备。Linux DEB 脚本核验 ELF 依赖、原生文件解包与图标/桌面项（此前精确候选 b82a3c61 的真实 hosted CI 已通过）。

构建：

```bash
cd next-flutter
./scripts/package.sh macos    # 需要完整 Xcode
./scripts/package.sh windows  # 在 Windows 上
./scripts/package.sh linux    # 在 Linux 上
python3 scripts/check-release.py --root . # 本机候选不打标签
```

CI：`.github/workflows/next-flutter-build.yml`。路径过滤 `next-flutter/**`，tag `next-flutter-v*`。不构建其他产品。不更新其他产品的 `update-manifest.json`，master 路径/tag/PR/手动触发只构建候选并验证 SHA256/512，不自动创建公开 Release。独立签名推广必须另行授权。

## 更新

客户端仅信任独立 Flutter 产品稳定签名入口、Ed25519 与 SHA-512、平台/架构/版本/资产身份。macOS 已实现明确确认重启、原 App 和资料双事务、实际启动握手及失败回滚、不确定时保护原副本、有限静默清理；真实合成签名链已验证，**独立 Flutter Ed25519 公钥已配置；正式生产签名更新入口和 Release 尚未公开。** 正常安装启动自动检查与静默下载默认开启，隔离预览不自动检查，安装重启仍需用户确认。Windows/Linux、受保护或自定义安装使用手动验证升级。

卸载：Windows 卸载项名称独立；删除用户数据需用户自己清理 `Application Support` / `%APPDATA%\MooToolNextFlutter` / `~/.local/share/mootool-next-flutter`。脚本不得遍历删除 `MooTool*`。

## 独立离线签名门禁（候选）

Dart 固定公钥与 Rust helper 固定公钥必须完全一致、非空非零；CI 检查合成 Node→Rust 四平台签名契约，不使用生产私钥。新密钥只由项目所有者明确批准生成，独占 0700 目录、0600 本机 Flutter 专属 PKCS8 私钥，不读取或复用其他产品密钥。正式签名与发布仍需单独授权。

四平台精确 CI 通过后，`python3 scripts/collect-release-candidate.py --run <run> --commit <sha> --version <version> --output <new-private-dir>` 核对实际 workflow、门禁、GitHub 归档 SHA256 及内层文件双摘要；不可伪造取消作业。独立分支只手动 dispatch 一次完整候选，避免重复 push CI。

仅在正式签名获准时，使用 `MOOTOOL_FLUTTER_SIGNING_KEY_ID=mootool-next-flutter-ed25519-v1` 与 `MOOTOOL_FLUTTER_SIGNING_KEY_FILE`（仅绝对文件路径）执行 `node scripts/sign-release.mjs --sign-release <stage> <version> <commit> <notes-file>`。要求精确干净源码及其固定公钥，拒绝私钥环境字节、链接或权限不安全文件；缓冲区清零。`--verify-distribution <stage> <version> <commit>` 仅用公钥。签名更新入口覆盖 macOS 两个 ZIP、Windows portable、Linux DEB 的 SHA512 base64；分发签名覆盖实际全部包 SHA256/SHA512，包括 DMG、Inno 安装器、如实际构建的 AppImage。次要分发包不冒充自动更新候选。
