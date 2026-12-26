# ADR-009：代码签名策略

> 状态：已采纳  
> 日期：2026-08-17

## 背景

MooTool Next Tauri 通过 GitHub Releases 独立分发，正式版和候选版均不采购平台证书。系统可能在首次安装或启动时提示无法验证开发者。应用内更新仍需验证更新包的来源与完整性。

## 决策

1. 所有可更新包使用本产品独占的 Tauri updater 私钥签名。该密钥可以自行生成，现有用户继续使用原有公钥。缺少私钥、密码或 `.sig` 时停止发布。
2. updater 私钥只保存在受限离线备份和 GitHub Actions Secrets 中。仓库只保存公钥，Java 和 Electron 不共用该密钥。
3. macOS 使用免费的 ad-hoc 签名（`signingIdentity` 为 `-`），不使用 Apple Developer ID，不提交公证。Windows 不使用 Authenticode。工作流不读取平台证书或开发者账户。Linux 继续校验包完整性与更新签名。
4. 上述方式适用于 1.0.0 及以后各版本。三语发布说明须披露平台签名状态和可能的系统警告。
5. 发布矩阵在上传前验证 updater 签名文件，并执行 macOS DMG/签名/首次启动、Windows 安装/首次启动/卸载、Linux 包检查/AppImage 首次启动冒烟。
6. updater 密钥丢失时不得静默更换。必须发布带旧密钥信任链的过渡版本，或通过独立安全公告和人工安装流程轮换。

## 结果

- updater 完整性是不可关闭的发布门禁。
- 正式发行无需购买证书，用户可在下载前查看平台限制，发布演练会检查 macOS 应用和磁盘映像中的 ad-hoc 签名。
