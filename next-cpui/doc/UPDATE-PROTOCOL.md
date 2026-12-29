# CPUI 独立签名更新协议（P6 研发中）

本产品只接受独立 CPUI 签名根，1.0.0 已获项目所有者明确授权配置独立公钥并正式发行；[稳定更新 registry](https://github.com/rememberber/MooTool/releases/download/next-cpui-updater/signed-release.json) 已公开并核验。**任何安装或重启仍须合法受签候选、完整身份/数据/回滚门禁及用户确认**。生产私钥生成与保管、公钥配置和发布流程必须由项目所有者明确授权；不沿用 Classic、Electron、Tauri 或其他产品的密钥。本文件不是生产发布授权，也不提供生产签名密钥。

- 固定 metadata 入口：`https://github.com/rememberber/MooTool/releases/download/next-cpui-updater/signed-release.json`。稳定入口只在全部正式门禁通过后启用。单一 JSON envelope 包含 `payload`（标准 Base64 编码的原始 UTF-8 JSON 字节）和 `signature`（64-byte Ed25519 签名十六进制）。不对解析后的 JSON 重序列化验签。先限制大小、验证固定公钥和原始字节签名，再解析 strict schema。
- payload schema 1 的字段：product=next-cpui、channel=stable、canonical major.minor.patch、issued_at/expires_at UTC Unix 秒（最大有效期366天）、notes（≤8192字节）、assets（≤4个且平台/架构不可重复）。每项 platform=macos/windows/linux、arch=arm64/x64、kind=app_zip/portable_zip/deb、name、size（1 byte–256 MiB）、sha256（64 lowercase hex）。
- 包名由版本和平台固定生成：`mootool-next-cpui-{version}-macos-arm64.zip`、`...-macos-x64.zip`、`...-windows-x64-portable.zip`、`...-linux-x64.deb`。资产地址只能从官方 repo `next-cpui-v{version}` release 路径生成。不读取清单内的任意 URL。HTTPS only，手动≤3跳且仅允许 GitHub release asset 的精确 HTTPS hosts。正常信任系统 TLS，不能关闭。下载逐块限长、SHA-256、独立 private updates 目录随机临时文件、flush、无覆盖持久化、再次核对 identity + size + SHA。签名元数据最高有效版本记录仅在本地 independent highwater，不进入普通迁移备份；低于已安装或记录的较新版本、过期、错误产品/平台/签名拒绝。
- 自动检查（开启可信根后）和静默验证下载偏好默认均为 true；显式关闭保留，损坏的只读设置不自动执行。没有可信根时按钮禁用并提示原因，安装始终需要明确用户确认。检查/下载与取消在后台任务中完成，不阻塞界面。
- 下一门禁：包格式解析、路径/链接/文件总量及权限校验、候选身份/版本/架构和平台签名验证。独立可信 helper 再验证 envelope/size/SHA，获取安装位置和私有数据快照，准备同卷候选（禁止覆盖系统保护/非可写路径；手工升级）。Unix 原子 exchange/Windows portable 安全替换、独立持久事务日志（既有身份和方向可辨）、可靠父进程退出、带高熵 token 的新进程真实就绪信号，超时/崩溃/启动失败回滚；只删除自己创建并确认成功且过保留期的旧文件。实际成功/故障回滚门禁须在隔离合成应用上验证，不能自动覆盖用户已安装应用。其他安装方式的手工回退需明确说明。

## P6 安装核心中间实现（仍未开放安装）

- macOS ZIP：从已验签、当前版本仍新于本机的包重新打开 no-follow 句柄，在独立私有 staging 匿名文件中冻结并重新计算 SHA-256/长度/文件身份。固定单一根 `MooTool Next CPUI.app`，拒绝绝对路径、遍历、反斜杠、非规范 UTF-8/NFC、设备名、大小写/父路径碰撞、重复条目、链接、特殊文件、setuid 与未授权 executable。仅 Stored/Deflate，512 条、单条 256 MiB、展开合计 512 MiB；逐块取消、CRC/实际解压长度、create_new、仅许可文件模式、flush。在临时目录解析 Info.plist 的 bundle id、executable、版本、APPL；检查 ARM64 或 x64 的实际 Mach-O（主程序/OCR），调用固定系统 codesign --verify --deep --strict。ad-hoc  seal **不是 Apple Developer ID 或 notarization**。预检后丢弃解析副本；安装仍须新阶段复核。Windows/Linux 现阶段手工安装，不能宣称自动替换。
- `update_transaction.rs`（暂不接 UI）：原安装位置及 staging 必须同卷、真实目录、当前用户拥有、私有 staging 0700；独立 journal 先持久化 before/after device+inode 和 phase，再调用 macOS RENAME_SWAP 或 Linux RENAME_EXCHANGE；若文件系统不支持则拒绝。即使 swap 后 crash 未写 phase，双目录身份能判明方向；不明身份拒绝碰任一目录；失败恢复旧 app，确认健康后保留原 app，不自动删除。生产 helper 尚待验证当前正在运行的 CPUI 应用身份、路径权限、完整签名、最高版本记录、事务锁、持久日志发现/故障恢复、数据快照及重启。
- `update_readiness.rs`（暂不接 UI）：32-byte 随机令牌、严格版本与实际 child PID，0700 staging 和无覆盖 0600 receipt，严格有限读取，进程必须在回执后继续存活；缺失、错误、崩溃或超时不提交。失败候选需先 kill/reap，若仍运行保留两份。正式 helper 必须由独立已验证旧版启动，先安全保存用户数据和退出旧进程，候选在真实窗口首次成功呈现且打开正确独立 profile 后才出具回执，核对 journal 的新 app 路径与签名、PID。此阶段没有安装入口或已配置生产根。

### 旧应用交接与独立资料事务（P6 中间门禁，未接入口）

- 当前安装识别仅从当前进程的 canonical `Contents/MacOS/MooToolNextCPUI` 推导，核对 CPUI bundle/version/host Mach-O 和严格平台代码封印；只在当前用户 home 内、当前用户拥有且非 group/world-writable 的路径支持后续自动安装。系统安装、App Translocation、链接、不受支持的路径走手工升级。旧版主程序在私有同卷候选目录复制为 0500 helper，no-clobber、限 64 MiB、身份和 SHA-256 逐块核对、flush，复制前后再查旧 app 代码封印；实际执行前还需独立校验。
- helper 管道协议 CPUIUP01：原始受签 envelope、明确 old/new 版本、独立 profile 路径、真实 parent PID、32-byte nonce。strict schema/长度限制、限时读写，先由独立 helper 核对实际 getppid 和 plan 后返 nonce；仅当主进程已经保存并获用户确认时发送第二次 nonce。断管、超时、错误 nonce、父进程仍存在时均不允许替换。随后必须获得精确 profile 的 sibling lock。 helper 持锁时从原始 envelope 重新验证根、期限、版本、产品、平台、高水位，固定缓存目录生成资产名，重新校验大小/hash，无任意文件参数。安装根为空时始终拒绝。
- 更新资料保护使用独立同卷 profile 复制而非普通导出归一化：当前设置、默认记事、命名记事、JSON 草稿及 update-highwater 原字节保存；既有 cache 不读不删，留在旧 profile。现有 schema 可读、源文件 no-follow anchored handle、owner/单链接、深度/2,000 条/32 MiB、私有目录/文件、完整同步后才建 journal。发现未知文件/目录、链接、权限问题、取消、过限即拒绝自动更新，不删不改原资料。新旧 profile 根用同卷原子 exchange，独立 inode 日志可辨 crash 方向；失败候选完全停止且再获 profile sibling lock 后才反向 exchange，保留失败资料供恢复。确认健康仍留原始资料副本。候选运行持锁时只允许按已核验就绪 proof 标记独立私有日志，不变更活动资料。
- 下一门禁必须协调 app 与 profile 的双 journal：先从受信旧进程安全交接、旧进程结束再持锁克隆（避免主程序在克隆后写入），整体 coordinator durable intent/phase/双身份，任一交换失败恢复已交换的一侧，试运行期间拦截设置写入、凭据修改、外部动作与自动更新，确保完成绘制和正确 profile 锁而不是仅 build UI，确认后整体先持久化 healthy 决议再分别标记成功。未确认的 crash 优先保持两份/明确恢复路径；确认成功后的老副本只在有对应 journal/时间/身份、安全路径且无进行中的事务时有限清理。正式入口、helper 实际 end-to-end 成功/失败、两事务同步恢复和旧文件清理仍未通过门禁，因此不启用安装或发布。

### 双资源事务协调与外置 helper 试运行门禁

- 外层 coordinator 私有日志绑定两份 stage 的 dev/inode、应用 leaf、精确 profile 根、版本与 nonce，先记录交换意图，再依次交换 profile/app。任意一侧失败先核对两侧真实身份后恢复，不确定时留存所有副本。旧进程退出才取资料独占锁和克隆；候选启动前交还资料锁，候选拥有原 profile 路径且活动旧资料保留在私有 stage。候选失败必须 stop/reap 后再获资料锁回滚，失败写入留存；只有真实 child 就绪后先持久化 outer Accepted 决议，再分别标记两侧 Healthy，重入幂等；接受后的日志修复不允许自动回滚。合成真实子进程成功/故障、两交换之间 crash、双事务部分提交及身份异常测试通过。
- 内部 helper CLI 在编译根为空时直接拒绝；将旧 app 的 canonical 叶名和复制的 SHA 绑定进私有管道，helper 依据真实父 PID 的 macOS proc_pidpath、现有代码封印和旧程序 SHA 独立核对，不接受任意安装路径。确认 nonce 后必须等父 PID 已消失，再独占默认 profile、复验签名/本地高水位/ZIP、持久化事务并试运行。自定义 profile、系统保护安装手工处理；新进程用清理后的环境直接启动，失败只有确认两资源已恢复才重启旧 app 一次。
- 候选内部 trial CLI 核验独立根、精确当前 CPUI bundle/version/profile 锁/coordinator stage 与 nonce/PID。启动后构建实际主窗口 Home，禁用容器交互及全局快捷键，暂缓后台网络、更新和任务；上一帧确已绘制后才发就绪回执，收到 outer Accepted 才开放工作台。空生产根仍禁止试运行。真实根/签包及生产 UI 确认入口未启用。
- 下一步：独立临时 HOME 和源文件临时副本中的公开合成 Ed25519 seed、公钥和版本，用实际封印旧 app、实际签名 ZIP 新 app 及故障候选完成整个 helper→父进程退出→两资源交换→主窗口真实绘制→确认或可靠回滚。合成密钥/测试入口必须仅位于不可发布的临时源码，不进入生产版本。补齐恢复扫描与仅确认成功、经过保留期限、身份匹配、限定数量的旧 app/临时文件清理；未知/未确认资料副本不删除。正式 profile 不用于测试。完成后再接用户明确确认重启入口、保留编辑资料/任务阻断、正式发布门禁。
