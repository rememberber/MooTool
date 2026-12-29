# CPUI P8 1.0.0 首个稳定版交付（准备中）

当前进入 1.0.0 实验源码候选，尚未发布。所有正式 Tag、Release 和更新 registry 尚未创建；独立生产公钥已经项目所有者明确授权于本机生成并配置，私钥不在仓库、不上传；正式发行和稳定 registry 尚未创建。P7 0.9.0 精确三平台 CI、本机 ARM 可信回退验收及主线合并均已完成（0f09b5f3），正式 P8 独立门禁仍需核对。**不复用现有任何 MooTool 产品签名根，不生成/读取生产密钥，除非项目所有者明确批准。**

## 真实发行资产

四个平台的可信更新资产：`mootool-next-cpui-{version}-macos-arm64.zip`、`...-macos-x64.zip`、`...-windows-x64-portable.zip`、`...-linux-x64.deb`。额外发布两个 macOS DMG，用户可以拖动到 Applications；ZIP 保留给受信重启更新。DMG 从同一次已封印 app 生成，挂载只读、逐文件 SHA256/模式比对、codesign strict，绝不修改系统安全设置。macOS 无 Developer ID 的 ad-hoc 签名不等于公证。Windows portable ZIP、Linux DEB 是手动升级方式（静默验证下载之后仍需用户自己安装）；不提供未建成的 AppImage/Windows 安装器。Linux 依赖取实际 ELF，CI 仅验证 Ubuntu 对应 ABI。

## 一次精确构建

1. P7 所有必要门禁真实验证，明确物理 IME、VoiceOver、sleep/wake 和权限未测边界。完成 1.0.0 版本、独立公钥（另行确认）、说明、依赖审计；正常提交、push，不移动旧标签。
2. 在独立分支精确 SHA 手动 dispatch `next-cpui-ci.yml` 四平台，严格 locked Clippy、测试、真实 hosted 原生、候选 ZIP/DMG/DEB、QR/OCR、许可证及 inventory。失败不忽略，runner 容量不足只重跑精确 job，不重复通过的平台。Tag 阶段不重编译。
3. `python3 scripts/collect-release-candidate.py --run RUN_ID --commit SHA --version 1.0.0 --output /private/staging/new-dir`：通过 GitHub API 查精确 run/head repository/workflow/四 job/每个门禁；仅下载对应四个 artifact ID，核对 GitHub SHA256 归档、格式和边界；抽取六个固定名字及 SHA256、SHA512 sidecar，最后保存 candidate-evidence.json。未经真实 CI 证据不可签名。
4. 离线可信签名工具 `node scripts/sign-release.mjs --sign-release <stage> <version> <commit> <notes>` 仅在当前独立源码 root 已配置且 exact clean commit、独立 Ed25519 key ID 与 public key 一致时读取独占授权的本机私钥文件（环境仅传文件路径，不传私钥字节）。先双摘要匹配 CI sidecar，再签四 update asset 的 schema 1 原始 payload 与六分发资产/源 commit/CI 来源的独立 signed-distribution。不会上传/创建 Tag。独立 `--verify-distribution <stage> <version> <commit>` 不需要私钥，重新读取六份资产、证据并验双签名。当前测试只采用随机合成 key，已用 Rust 四平台 verifier 检验 Node 签名契约。
5. 正式 release Tag **next-cpui-v1.0.0** 必须新建、精确验证 tag/commit；新 draft 先上传六个资产、SHA256/512、双签名和证据，下载回读核验同 SHA/签名。正式稳定版非其它产品 Latest 的替代品。成功公开后才发布独立 `next-cpui-updater` registry `signed-release.json`，原有其它产品 registry 不动。回读确认 registry 仅有可信 CPUI schema 和四资产。
6. 真实独立 ARM 安装和 0.9/1.0 候选验签/重启回滚依照授权与合成夹具，不覆盖用户当前应用或真实资料。更新官网/三语 README 只在实际 stable 下载及 registry 核验后。生产正式发布之前/之后证据如实记录。失败保留 draft/candidate，不用未签名包顶替。

后续仍需真实 P8 精确 CI、可信生产根确认、最终用户可下载包及独立实际升级回归；本文件不代表已发布。

## 10:34 本机候选门禁

- 1.0.0 预发布精确本机源码：118 主程序、9 集成测试通过（8 个独立夹具入口默认忽略），严格 Clippy、fmt、Cargo locked metadata、diff、收集器 2/2 和 Node 合成签名 1/1。
- ARM 同一封印 app 生成 ZIP 和 DMG；ZIP 安全原生预检、DMG 只读挂载逐文件摘要与可执行位比对、codesign strict、独立真实进程 5.01 秒和 20,000 行合成笔记字节未改变。ZIP SHA256 b2e1d26d71cbfc4d2c8efd26b97228208a46bb902ca563e0b2f2faa3f90ab63d，DMG SHA256 2eb7ee4c186466ca537fbba1dabb72cd5ee298fd2092013b7da252d6f5545dc3。明确标为 local-arm-candidate，不冒称 hosted P8 或 P8 正式兜底。
- 四目标 397 实际组件及上游许可汇总均有 SPDX 与 notice 来源；与同日 P7 审核的 396 个公开包名称、版本、许可证、目标完全一致，不新增依赖；既有上游维护/许可注意项仍需遵守。正式版需重新构建含独立生产公钥的精确候选。

10:36：项目所有者明确授权独立 CPUI Ed25519 生产密钥和独立候选 CI。公钥已配置，独立 PKCS8 私钥仅留本机私有权限目录，未打印、未上传。正式发布和共享主线合并仍未授权。

签名操作使用 `MOOTOOL_CPUI_SIGNING_KEY_ID=mootool-next-cpui-ed25519-v1` 和 `MOOTOOL_CPUI_SIGNING_KEY_FILE`（仅文件路径）。拒绝私钥环境变量、非本机私有目录/文件权限、符号链接或硬链接，重新校验 descriptor 身份。
