# MooTool Java Classic：重启自动更新

**默认更新策略：** 首次安装或缺失对应配置时，自动检查更新与静默下载均开启。已明确关闭的选项在重启、升级及支持的设置导入后继续生效；下载完成后仍需要用户明确确认才会重启安装。

## 使用方式

旧版继续使用原有 `version_summary.json` / `download_links.json` 通道，版本号仍为 `vX.Y.Z`。新版从“检查更新”或者静默下载侧栏发现更新，下载独立 Java Classic OTA 归档，先验证 Ed25519 签名、产品仓库/稳定 tag/平台/版本和 SHA-256，再提示“重启并安装”。签名缺失、旧版本、不同产品、下载错误、安装目录不可写、或不支持的数据目录，均只能跳转指定 Java Classic 的官方 GitHub Release，由用户自行下载常规安装包。不会自动执行未经验证的 DMG/EXE/DEB。

安装时先在同一文件系统建立专用私有目录，解包并验证启动器、JAR、系统及版本。macOS 额外验证完整 Bundle 的严格 ad-hoc 代码签名，不依赖 Apple Developer 证书。更新助手使用独立运行时，等待旧进程正常退出、确保数据目录独占，备份应用数据，再进行原位原子重命名。启动新版本后，只有数据库迁移成功、所选工具实际加载并且主窗口可用才标记完成。应用目录、旧程序以及数据快照保留。若新进程已确定退出但未就绪，恢复旧应用；若启动已修改数据，不盲目恢复数据库、不自动打开旧版本，提示从保留快照恢复或重新安装对应新版。无法确认新进程是否结束时，不强制结束进程，保留两套应用和数据。

## 支持范围

| 安装方式 | 自动原位替换 |
| --- | --- |
| macOS Apple Silicon / Intel，官方 `MooTool.app`、内置 JRE、父目录可写 | 支持；需安装已内置官方可信公钥的版本 |
| Windows x64，用户主目录中的独立便携目录、内置 JRE | 支持；安装器管理的目录及带卸载器的安装手动更新 |
| Linux x64，用户主目录中的独立便携目录、内置 JRE | 支持；系统包管理目录手动更新 |
| 非支持架构、IDE/JAR 单独运行、系统保护目录、符号链接路径、自定义数据库或笔记/JSON Vault 路径 | 手动更新 |

数据库及 SQLite 日志、config、quick-notes、json-beauty、attachments、images、environment 均纳入本地保护；自定义数据库或 Vault 路径只走手动更新。数据包含符号链接、路径异常或快照超过 10 GiB / 50,000 项时取消自动更新。快照不是长期数据备份，请按原功能定期备份。

静默清理启动时及每 24 小时执行：单次至多清理 64 个过期的专属更新文件及 4 个可证明已完成/已取消的专属阶段目录。已完成旧 App 和快照至少保留 7 天；部分下载和不再需要的旧版本归档至少一天；未完成、不确定、回滚及恢复所需快照不清理。不清理用户其他文件或已安装 App。

## 维护者：正式签名与发布（首次配置）

Java Classic 使用**独立 Ed25519 密钥对**，不使用其他产品的私钥；信任文件留空时自动安装安全关闭，正式 tag 工作流会停止。维护者应在安全环境生成并记录公钥指纹；经审核，将公钥的 DER SPKI Base64（单行）提交到 `src/main/resources/classic-update-public-key.txt`。只在 GitHub Actions Secrets 配置：
- `MOOTOOL_CLASSIC_SIGNING_KEY_ID` = `mootool-java-ota-v1`
- `MOOTOOL_CLASSIC_SIGNING_KEY_PKCS8_BASE64` = 对应私钥的 DER PKCS#8 Base64

公钥固定在客户端资源内，不能从远程更新响应、配置环境变量或其他产品的密钥替代。首个带公钥的新版本需要旧客户端/用户从常规官方安装包手动升级一次；此后才能验证后续更新。私钥不得提交仓库、进入安装包或输出日志。未来密钥轮换需提前设计并发布过渡信任版本。

`build-installers.yml` 在稳定 Java tag 下构建现有常规安装包及四个平台的 `MooTool-X.Y.Z-classic-update-PLATFORM.zip`，通过客户端同一 Java 解包器验证。最终发布 job 只在完整四包成功且签名私钥与固定公钥匹配时生成 `classic-update-manifest.txt` 及其 `.sig`；签名域为 `mootool-classic-update-v1\n`，绑定 `rememberber/MooTool`、Java tag、提交、key ID，以及每个确切归档名/大小/哈希。正式工作流拒绝覆盖已存在的 Release；旧版手动/部分补包流程仅发布常规安装包，不能追加或覆盖 OTA、签名或已签名的发行。旧官网下载链接选择常规包，不会选到 OTA 归档。

## 恢复指引

更新阶段目录是安装目录同级的 `.mootool-classic-update-<UUID>`。应保留其中的 `update.log`、`previous`、`profile-backup`、`failed-app`，不要任意清理未完成阶段。如果旧应用恢复但新程序已修改数据，先关闭所有 MooTool Classic 实例，保留当前数据及完整阶段备份，再手工恢复备份或重新安装对应新版。不得把备份覆盖到其他产品的目录或将私有配置/数据库上传到公开 issue。遇到未就绪或权限问题，从官方 Java tag 选择对应平台安装包。

## 验证

- `mvn -Dtest=ClassicUpdateTest,UpdateDownloadManagerTest test`：临时签名密钥的正确/错误产品及签名校验、哈希、路径遍历、原子替换及回滚、恢复通知、清理范围、旧版本和不同产品拒绝。
- `python -m unittest scripts.test_classic_update_package`：布局/权限、路径与符号链接、旧下载链接兼容。
- 本地 Mac ARM64 原生流程使用 `ClassicNativeUpdateSmoke`，仅允许指定的临时目录和临时 `user.home`，不可指向真实用户应用或数据。
- 正式签名、Intel Mac、Windows、Linux 实机重启须由对应发布流程及独立环境验证，不应以本地模拟代替。
