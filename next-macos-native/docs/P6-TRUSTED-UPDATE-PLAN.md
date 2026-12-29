# Native P6 0.14.0 安全、兼容与独立可信更新

基于 P5 0.13.0 本机 ARM 通过的源码。Native 不复用 Classic、Electron、Tauri、CPUI 或 Flutter 的数据目录、配置域、签名根、发布通道和安装身份。当前生产更新只检查发布页，而且所谓自动下载会打开浏览器，不是真正静默下载；新实现必须将两者分开，不在无信任根时自动访问/执行/安装。

## 按顺序门禁

1. **本地持久化**：固定私人工作区、单写者非阻塞跨进程锁（持有至退出）、无跟随文件读取、同目录原子保存、崩溃与坏档保护、外部变更提示。保持旧 0.8 文档、附件、独立配置、迁移预览及合成旧版本兼容；生产失败应只读/明确提示，不隐式创建覆盖。
2. **恢复与迁移**：严格限制输入大小、类型和路径，冻结预览；备份含附件和合法迁移数据；恢复采用独立候选或可恢复的双资源事务，持久记录及故障注入，未知原件保留。清理仅针对已知受控路径、期限和身份；保留旧版本数据与用户明确选择。
3. **独立签名信任**：CryptoKit Ed25519 验证 envelope 原始 payload，严格产品 / bundle / stable channel / 版本 / platform / arch / 大小与 SHA256/512 / 有效期限 / 发行 URL；防重放/降级及重复键拒绝。固定 HTTPS GitHub release asset origin，有限允许的跳转和流式边界；不信任未验签的 GitHub API JSON。生产信任根未配置时不访问可信更新入口。测试仅合成 key，不创建/读取真实生产密钥，正式新根须独立用户批准。
4. **静默下载**：自动检查和静默下载默认开启，既有明确关闭保留。元数据、文件、签封完整验证，独立 staging、取消、进度、失败不打扰，手动检查明确说明。重启安装始终明确确认；受保护位置只提供经验证的手动方法。
5. **重启事务**：可信旧 helper 移交、等待旧进程退出、数据/偏好独立快照、候选版本身份/架构/签封二次校验、同卷原子替换；只有候选真实运行、锁持有并首次显示窗口后才接受随机 nonce/实际 PID 就绪回执，失败可靠回滚。不执行外部下载脚本，不绕过系统保护，不把完整用户目录交给 helper。
6. **实际验收**：合成旧/新版本真实成功与故障回滚，恶意包/无写权限/崩溃恢复/超时；旧资料字节核验，明确清理边界。CI 严格 XCTest 和独立检查（不可 continue-on-error），ARM/Intel 候选、真实打包后运行，与公开 0.8 保持隔离；物理系统权限、IME、VoiceOver、睡眠须单独核实。源阶段只正常提交推送，不提前打正式标签。

全部新增操作只用私有合成 fixture，既有真实工作区、系统服务、其他产品、生产密钥和正式标签不触碰。


## 09:27 本机中间验收

- 上一份 0.13.0 原源码阶段已完成，P5 ARM 托管容量取消前未执行，已精确重跑一次。P6 仍为本机研发源码，不升版/推送/发布。
- 工作区固定 sibling 锁跨根目录交换不失效，生产先取锁再创建/读取，进程退出释放；真实第二进程无法取得且释放后可打开，旧 inode 的 lease 失效。工作区文件 no-follow、FIFO/链接拒绝、有界 descriptor 读取与同卷原子文件交换，外部身份变化拒绝或保留两份。
- 锁检查贯穿保存、镜像、Git、附件及恢复，三语原生保护页禁工具、设置、托盘和自动写入。真实独立 AppStore 竞争时拒绝读入、创建及保存，释放后恢复原 fixture。恢复先独立候选与镜像、全树有界 descriptor SHA-256、持久原/新 inode journal、同卷交换；原完整目录保留，旧实例冻结，新实例实际重开恢复文档。纯合成篡改/未知追加/链接拒绝；无个人数据参与。临时/旧资料清理与崩溃恢复扫描后续完成。
- Native 独立 CryptoKit Ed25519 原始 envelope 验证（双架构、严格字段、重复/转义键、固定 ZIP 名与 HTTPS 资产 URL、双摘要、版本/期限/防降级）合成正反测试通过。ROOT 仍为空，旧自动打开 GitHub 浏览器行为已禁用；默认偏好继续保留，手动明确说明待配置。还需持久最高可信版本、流式下载/私有缓存、ZIP/架构签封、确认重启事务和回滚、独立生产根批准。

- Durable monotonic acceptance watermark is stored alongside, never within, the swap-able profile. The held workspace lease, no-follow regular private file, bounded canonical version, serialized descriptor-anchored stage, fsync and atomic exclusive/swap commit protect acceptance; test-only signatures exercise persistence, rollback rejection, and symlink failure. Production trust remains unconfigured.

## 10:18 本机中间验收

- Native 固定 HTTPS 更新 registry 和版本固定资产 URL，跳转最多三次仅允许 GitHub 精确 assets hosts（测试内部仅同端口 127.0.0.1）；无 cookies/credential cache、系统 TLS、身份编码，元数据 64 KiB、严格签名长度、分块双 SHA/限长/取消；已确认高水位先持久到 profile sibling、每块检查 lease。独占 0700 stage/0600 file，fd 绑定身份、fsync 后才返回候选。真实同端口 loopback 3/3，短、长、变更、拒绝跳转、空生产 root、取消等全部拒绝。尚未连接自动安装 UI。
- 独立更新 ZIP 仅接受确定性、无压缩的 canonical stored 格式，避免膨胀与多个解析器歧义。禁止 ZIP64/链接/加密/extra/descriptor/大小写或父路径冲突、未允许执行文件、重叠与多余数据；严格本地及 central header 匹配/CRC/签名双摘要不可变内存快照。新私有目录 descriptor-relative no-follow 解包，不覆盖任何现有文件，校验 bundle ID/版本/两个薄 Mach-O 目标及系统 codesign deep strict。旧 P5 实际封印 ARM candidate 40 文件、28,437,603 bytes，SHA256 90135888ca7934b2b284fb0608564429b935cc07062118393c1612ff33bcaa11，实际 ZIP 解析、解包/签封 3/3 合成和真实测试通过。不是 Apple Developer ID 公证。
- CI 改为 ARM/Intel 单架构严格 XCTest、DMG/ZIP、独立挂载包与实际 ZIP 解包验收；不通过 tag 自动发布未签名 prerelease。生产签名根仍为空；下一步独立双资源更新事务、旧 helper/真实 ready、回滚和受控清理。

## 10:50 本机中间验收

- NativeUpdateTransaction 双资源私有 durable intent 绑定产品、版本、随机事务ID、app/profile 两父目录及原/新 inode、稳定 workspace lock inode。全部同父目录原子交换，两组身份在任何操作前重新检查；部分交换 crash 后通过两组 inode 真实状态识别，先 app 后 profile 恢复，异常保留双方；accepted 决议持久且不可再自动回滚，不清理旧资料。真实子进程锁持有、实际 nonce/PID 验证与候选活性后才接受，移除了未携带 proof 的直接接受入口；仍需产品实际 AppKit 首帧、可信 helper 和父进程退出接线。独立合成两组交换/部分 crash/未知身份/真实子进程测试 4 项通过。
- NativeUpdateProfileClone 保存完整工作区普通文件、未知数据、目录及可执行位（非便携备份归一化）；有界 12,000 条、384 MiB、120s，原 inode 锚定、nofollow/exclusive、fsync、前后源/候选文件树哈希包含模式；重复克隆和改变来源拒绝、链接拒绝、合成附件原字节保留通过。
- NativeUpdateReadiness 32-byte SecRandom nonce、产品/版本/事务ID、actual PID、600 无覆盖 receipt、严格当前 workspace lease/真实 painted 条件，合成独立 Python 子进程/live challenge 正反与 symlink/重复拒绝通过。生产 root 仍空，下一门禁为可信旧 helper 协议、产品候选真实 first-frame/lock、完成/回滚重启及清理；没有发布或安装真实资料。

## 11:13 本机中间验收

- 普通 AppStore 启动取得稳定锁后、在读取任何工作区文件之前，扫描锚定父目录有限的 Native 更新 journal。待决、半交换及损坏 journal 均拒绝普通打开，不启动镜像、Git 或其他自动写入；已完成回滚正常重开，另一独立 profile 不被合法 journal 误阻断。当前只是保守保护，实际旧 helper 的恢复入口仍待接线。
- 就绪回执改为私有暂存、fsync、RENAME_EXCL 原子发布；helper 不会在轮询中看到半份 JSON，不覆盖既有回执或意外链接。事务 6 项、就绪 2 项共 8 项本机合成测试通过。生产根和安装入口依然关闭。
- 11:20 增加真实进程出生时间、UID、内核可执行路径与文件 inode 校验（Darwin proc_pidinfo/proc_pidpath、realpath），等待原进程退出有界超时且 PID 重用不误判、不发送信号；真实自编译 C 子进程验证匹配、拒绝错误路径、超时、退出 1/1。事务真实候选接受入口要求此进程凭证与 nonce、实际锁、产品和版本相符，真实合成 C 子进程交换后通过，事务 7/7。此处仍是 helper 接线前置；未声称实际 GUI 首帧或正式更新成功。

## 11:50 本机中间验收

- 旧安装包门禁：只允许当前用户所有、可写、canonical 非链接 .app/父目录；Info.plist 产品、bundle ID、准确版本、薄旧程序和 worker 只读 descriptor 有界核验，系统 codesign deep strict。私有同父目录 exclusive 创建旧 helper，使用原 worker 精确字节、SHA256、fsync 与独立 codesign strict，重复检查原 bundle 与新 helper 字节。实际 P5 0.13.0 封印开发包复制到独立临时 fixture 后成功；错误版本、链接安装和篡改旧 Info.plist 均拒绝（1/1）。仍无正式入口、生产签名根或真实资料安装；后续旧 helper 双向握手和 trial GUI 阶段接线。
- 11:52 匿名双向 handoff frame：128 KiB 大小、非阻塞 poll 与单调 30s 上限、每描述符禁止 SIGPIPE、EOF/超时/错误即取消。prepared 与 commit 必须是独立控制帧、绑定同一 32B nonce/产品，开始 helper 不等于确认安装。真实独立子进程 70KiB request + prepared/明确 commit 往返，错 nonce、超限、断管和超时均拒绝（2/2）。待接实际签名计划、旧 helper 和候选 AppKit 启动。

## 12:18 本机中间验收

- NativeUpdateHandoffPlan 将一次性随机 nonce、旧进程 PID/出生时间/实际可执行文件、旧 helper 私有 sibling/SHA256、已签独立 envelope、准确版本与与固定默认工作区下载 sibling UUID 相绑定。复制旧 worker 在真正父进程仍存活、身份与代码签封确认后才可进入 prepared；生产 root 为空时拒绝入口。旧 helper 和原 worker 逐字节再校验；签名 ZIP 从私有普通文件 descriptor 读取、父目录/下载目录和文件 inode/权限/ctime 前后复核；签名原文与目标版本精确匹配。合成签名、错 nonce/版本/路径/摘要、权限、链接与实际旧封印 helper 复验 2/2。下一步接真实 worker 双向握手、父进程退出后新 lease/high-water 再核验、候选试运行并实际回滚；尚未开放生产安装。

- 12:20 实际两版本双资源准备/恢复：用独立合成签名的真实 0.13.0 canonical ZIP 与 0.12.0 旧封印 App，严格双摘要、限定同父目录无覆盖提取、候选完整树哈希/代码签封、profile 完整独立克隆、持久 intent、确认后双交换；实际新旧两 App 的 Info.plist 版本/代码签封均验真，失败后完整旧 App/profile 恢复且保留失败候选及资料，1/1 通过。候选启动前再次签封和树哈希门禁已具备；仍待真实 helper 启动候选 AppKit 进程、独立偏好及首次窗口回执接线。
