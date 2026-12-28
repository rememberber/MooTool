# MooTool Next Electron 独立更新机制

**默认更新策略：** 首次安装或缺失对应配置时，自动检查更新与静默下载均开启。已明确关闭的选项在重启、升级及支持的设置导入后继续生效；下载完成后仍需要用户明确确认才会重启安装。

> 仓库级版本、Git tag、Release 与产品边界以 [RELEASE_CONVENTIONS.md](../../RELEASE_CONVENTIONS.md) 为准。本文仅说明 Electron 客户端，不改变其他产品的更新协议。

## 产品、版本与通道

Electron 只读取根目录 `update-manifest.json` 的 `next-electron` 节点，应用 ID 固定为 `com.rememberber.mootool.next.electron`，原安装位置和用户数据目录不变。Java、Tauri、macOS Native 的版本不参与比较；不读取仓库级 Latest。稳定客户端忽略预发布版本，预发布客户端可升至后续预发布或正式版本，禁止降级及同版本重装。没有精确的平台、架构、包型匹配时提供本产品发行页。

根清单继续使用 schema 1，历史客户端可以按原有规则查找 DMG、NSIS、Portable、AppImage、DEB；它仅用于**发现版本**。新客户端不信任清单内的 SHA-512 单独授权执行：必须验证同一 tag 的签名发行元数据。

## 下载安装与回滚

1. 在设置 → 关于与更新中检查版本；自动下载仍由既有设置控制。
2. Electron 主进程固定构造官方 tag 下载 URL，有限次 HTTPS/GitHub 官方域名重定向；拒绝非官方域、过大响应及不符合产品的文件名。
3. 验证独立 Ed25519 公钥签名，检查仓库、产品、tag、版本、stable/prerelease、精确系统/架构、文件名、SHA-512、大小及旧清单对应安装包一致性。下载在独立私有缓存通过临时文件写入，完成后原子改名；安装/显示安装包前再次校验。
4. 下载完成后显示“安装并重启”。只有用户明确点击并确认才准备原位更新，不会在普通退出时安装。随手记或 JSON Vault 存在未保存修改时拒绝重启。仍可通过“显示已校验安装包”或官方发布页手动更新。
5. 更新助手等待旧进程结束，再在私有目录创建配置、SQLite 数据库及 WAL/SHM 的有界快照（总计不超过 512 MiB），保存 SHA-256 指纹。然后在同文件系统把安装对象改名为备份，再改名放入新对象，启动新应用。只有实际主窗口显示、工作区 hydration 与数据仓库初始化后写出精确版本和随机令牌就绪标记，才判定安装成功。旧应用和快照保留七天。若新进程退出且关键数据指纹未变化，恢复并尝试启动旧版本；若数据已变化或进程仍存活但 90 秒未就绪，判为不确定，保留新旧应用及快照，绝不强杀、强行替换正在运行的应用或盲目恢复旧数据。macOS 直接启动失败且数据未变化时尝试 LaunchServices；其结果仍不确定时保留备份。
6. 助手只改动经产品身份、版本、原位路径和权限校验的应用包或独立便携执行文件，不移动、删除用户数据目录、外部 Vault 或导出目录；仅复制上述有限的关键配置和数据库用于手动恢复，不自动覆盖。应用数据格式迁移仍是各版本自身兼容性责任。设置页面显示上次安装成功、回滚、不确定或需恢复。

| 当前安装包型 | 自动原位重启更新 | 手动 fallback |
| --- | --- | --- |
| macOS Apple Silicon / Intel 用户可写 `.app` | 签名 ZIP，验证同一产品 ID、版本、CPU 架构及 `codesign --verify --deep --strict`；允许已安全安装/改名的同产品应用 | 已校验 ZIP 或官方 DMG；只读磁盘映像、App Translocation、无权限时在系统界面手动安装 |
| Linux x64 正常 AppImage | 识别真实 AppImage 环境及格式，替换独立文件，启动就绪失败则恢复 | 已校验 AppImage；DEB 或其它包由系统包管理器升级 |
| Windows x64 保持官方命名的 Portable EXE | 验证 Electron 便携运行环境、文件身份与父目录权限；PowerShell 助手等待原进程退出，保留备份，启动就绪失败则恢复 | 已校验 Portable；改名、只读或执行策略限制时手动替换 |
| Windows x64 NSIS 安装版 | 不声明可回滚的全目录/注册表自动替换 | 显示已校验 NSIS 安装器，由用户通过系统安装界面升级，保持系统权限与 SmartScreen 保护 |

macOS release 构建使用 ad-hoc 签名，不需要 Apple Developer ID 证书，亦不声称通过 Apple 公证。Ed25519 是发行真实性信任，不代替 OS 安全机制。不会删除 quarantine、关闭 Gatekeeper、绕过系统执行策略、修改用户安全设置或获取管理员权限。

## 发行资产

原六个安装资产名、旧更新元数据保留，以兼容历史客户端：

- `MooTool-Next-Electron-{version}-mac-arm64.dmg`
- `MooTool-Next-Electron-{version}-mac-x64.dmg`
- `MooTool-Next-Electron-{version}-win-x64-setup.exe`
- `MooTool-Next-Electron-{version}-win-x64-portable.exe`
- `MooTool-Next-Electron-{version}-linux-x64.AppImage`
- `MooTool-Next-Electron-{version}-linux-x64.deb`

新增两份同一 ad-hoc 签名应用生成的 `mac-arm64.zip`、`mac-x64.zip`，仅在对应平台可安全原位替换时选择。旧 `x64.yml`、`x64-linux.yml` 继续发布，但新客户端不使用 electron-updater 或 Squirrel 安装。

`next-electron-update.json`（schema 1）中包含固定 `repository: rememberber/MooTool`、`productId: next-electron`、准确 `tag/version/channel`、公钥 SPKI SHA-256 `keyId`、八份安装资产及精确平台、架构、包型、文件名、URL、SHA-512、大小。独立 `next-electron-update.sig` 是 JSON 原始字节的 64 字节 Ed25519 签名；严禁使用其他产品的签名密钥。

## 维护者配置（首次发布前）

**本实现尚未配置长期 Electron 发行签名密钥。** 本地构建可以正常启动，但缺少公钥的应用只提示官方发布页，禁止自动下载/安装。正式 tag 发布必须配置独立密钥，否则 CI 拒绝发布。项目不内置测试密钥或跨产品信任锚。

由仓库维护者在受控环境生成并保管 Electron 专用 Ed25519 密钥；公钥使用 PEM SPKI，私钥为 PEM PKCS#8，可选择加密。不要将私钥写入仓库、发行资产、构建日志或共享文档。维护者仅配置：

- GitHub Actions Repository variable: `MOOTOOL_ELECTRON_OTA_PUBLIC_KEY`，公钥 PEM。
- GitHub Actions Secret: `MOOTOOL_ELECTRON_OTA_PRIVATE_KEY`，配对私钥 PEM。
- 若私钥加密，Secret: `MOOTOOL_ELECTRON_OTA_KEY_PASSWORD`。

Electron 每个目标包内的 `resources/ota-trust.json` 固定公钥并经 CI 检查。只有签名步骤接触私钥，验证其公钥与构建变量一致；Node 依赖安装和前端构建不读取私钥。

正式 `next-electron-v{version}` 流水线：

1. 校验 tag、版本、三语说明及产品专用公钥；测试应用，构建各平台产物。
2. 确保四个目标的应用包都实际包含同一公钥，验证 macOS ad-hoc bundle，归档两个 ZIP。
3. 收集所有资产，签署八份安装资产并复核签名及文件；拒绝覆写已有官方 Release。
4. 发布后核对公开 Release 中每个实际上传资产的大小、SHA-256（缺失摘要则下载对应公开资产校验）。
5. 用 tag 对应的脚本和版本说明，只更新 master 根清单中 Electron 产品节点，不修改其他产品。旧资产和更新客户端保持兼容。

已发布客户端固定其当时公钥；换钥不会自动信任新公钥，必须通过维护者批准的可信人工升级方式部署新信任锚。未签名历史版本不会被新客户端自动安装。

## 缓存清理

每次正式应用启动及每 6 小时检查 `userData/pending-updates`。清理 7 天以上的本产品普通下载文件、24 小时以上的残留临时下载、超过 7 天且有准确令牌和成功/回滚完成标记的本次助手目录；成功版本的外部同目录安装备份必须同时匹配本次所有权路径和移动前设备/文件 inode 才会清理，否则保留。下载及安装阶段受保护，不跟随符号链接；失败静默等待下次检查。失败或不确定恢复所需的安装备份、关键数据快照及计划不自动删除，避免损坏用户恢复能力。
