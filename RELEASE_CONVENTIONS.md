# MooTool 多产品发布约定

MooTool 采用“同一仓库、多个独立产品线”的发布方式。本文件是版本号、Git tag、GitHub Release、更新通道和发布自动化的统一约定；具体客户端的更新协议可以在各自实现文档中补充，但不得与本文件冲突。

## 1. 基本原则

1. Java、Electron、Tauri、CPUI、Flutter、JavaFX 和原生 macOS 实现是不同产品线，各自维护版本号和发布节奏。
2. 产品版本遵循语义化版本，例如 `1.0.0`、`1.1.0`、`2.0.0-beta.1`；不同产品可以同时拥有相同版本号。
3. Git tag 在整个仓库内必须唯一，因此除历史 Java 产品线外，tag 必须带稳定的产品 ID 前缀。
4. 产品线由 tag、Release、安装包名称、应用 ID 和更新清单共同隔离，不依赖长期分叉的产品分支。
5. 已发布的 tag 和 Release 不得改指向其他提交，也不得被另一个产品复用。

## 2. 产品与 tag 命名

| 产品 ID | 产品 | 版本来源 | Git tag | Release 标题示例 |
| --- | --- | --- | --- | --- |
| `java` | MooTool Java | `pom.xml`、`UiConsts.APP_VERSION`、`version_summary.json` | `v{version}` | `MooTool Java 1.7.10` |
| `next-electron` | MooTool Next Electron | `next/package.json` | `next-electron-v{version}` | `MooTool Next Electron 1.0.0` |
| `next-tauri` | MooTool Next Tauri | `next-tauri/package.json`、Cargo.toml、tauri.conf.json | `next-tauri-v{version}` | `MooTool Next Tauri 1.0.0` |
| `next-macos-native` | MooTool Next macOS Native | `next-macos-native/VERSION` | `next-macos-native-v{version}` | `MooTool Next macOS Native 1.0.0` |
| `next-cpui` | MooTool Next CPUI | `next-cpui/Cargo.toml` | `next-cpui-v{version}` | `MooTool Next CPUI 1.0.0` |
| `next-flutter` | MooTool Next Flutter | `next-flutter/pubspec.yaml` | `next-flutter-v{version}` | `MooTool Next Flutter 0.6.0` |
| `next-fx` | MooTool Next FX | `next-fx/pom.xml` | `next-fx-v{version}` | `MooTool Next FX 1.0.0` |

示例：

```text
v1.7.9                         # Java 1.7.9
v1.8.0                         # Java 1.8.0
next-electron-v1.0.0           # Electron 1.0.0
next-electron-v1.1.0           # Electron 1.1.0
next-electron-v2.0.0-beta.1    # Electron 2.0.0 beta 1
next-tauri-v1.0.0              # Tauri 1.0.0
```

历史 Java tag `v1.0.0` 至 `v1.7.9` 保持不变，后续 Java 版本继续使用 `v*`。`v*` 命名空间保留给 Java；新产品不得使用无产品前缀的 tag。除非进行单独评审和迁移，否则不把 Java 改为 `java-v*`，以免破坏历史连续性和现有自动化。

## 3. GitHub Release 约定

每个 tag 对应一个且仅一个产品版本的 GitHub Release：

- Release 标题必须包含完整产品名和版本号，不能只写 `v1.0.0`。
- Release 正文开头必须说明产品线，并注明它是否替代其他实现。
- Release 只上传当前产品的安装包和更新元数据，不混入其他产品的产物。
- 安装包文件名必须包含产品名、版本、操作系统和架构；同一平台存在多种包型时还必须包含包型。
- GitHub 自动生成的源码压缩包包含整个仓库，这是 monorepo 的预期行为；面向普通用户的下载入口应指向 Release 安装包。
- Release Notes 只能比较同一产品线的前后两个 tag，不能把另一产品的最近 tag 当作上一个版本。
- Electron 的版本说明以 `next/release-notes/{version}.md` 为唯一人工维护来源，GitHub Release 和 `update-manifest.json` 均从该文件生成。
- Java 的版本说明继续以 `src/main/resources/version_summary.json` 为唯一人工维护来源，GitHub Release 从当前版本节点生成。
- GitHub Release 正文必须依次包含 English、中文、日本語三部分。Java 当前版本节点必须提供 `title`/`log`、`titleEn`/`logEn`、`titleJa`/`logJa`；Electron 版本 Markdown 必须直接维护完整三语内容。

建议在 Release 正文顶部使用类似说明：

```markdown
> 产品线：MooTool Next Electron
> 版本：1.0.0
> 本版本与 MooTool Java 独立安装、独立更新，不会覆盖 Java 版本。
```

## 4. `Latest` 与下载入口

GitHub 仓库只有一个全局 `Latest` Release，不能分别设置 `Latest Java` 和 `Latest Electron`。

本仓库约定：

1. `Latest` 表示当前推荐给新用户的主力稳定产品，而不是所有产品中数值最大的版本。
2. 当前主力产品为 MooTool Next Electron，因此稳定的 Electron Release 可以设为 `Latest`。
3. Java 独立维护版本及其他非主力产品发布时不得覆盖全局 `Latest`；自动化中应显式使用等价于 `make_latest: false` 的设置。
4. beta、rc 等测试版本必须标记为 pre-release，不得设为 `Latest`。
5. README 和官网应分别提供各产品的“最新版本”入口，不以仓库级 `/releases/latest` 代替产品更新清单。

Java 的历史更新协议没有预发布通道，因此 Java 发布工具只接受稳定版 `v{major}.{minor}.{patch}`。需要测试 Java 安装包时使用手动 CI 工件，不创建会被稳定客户端发现的预发布版本。Electron 支持 SemVer 预发布版本，并由客户端自动隔离稳定与预发布更新。

如果未来主力实现发生变化，应先修改本文件和下载入口，再调整哪个产品可以更新全局 `Latest`。

## 5. 分支策略

产品线不是分支线。默认分支应同时保存所有产品目录、公共资源、文档和 CI 配置。

- 日常开发使用当前主干与短期功能分支。
- 需要维护旧版本时，可以创建短期或维护型分支，例如 `release/java-1.x`，但发布身份仍由产品 tag 决定。
- 不为 Java 和 Electron 维护永久互不合并的两套主分支，避免公共文档、资源和自动化长期漂移。
- 同一提交可以被不同产品的 tag 引用，但每个 tag 只发布对应产品的产物。

## 6. CI 隔离与校验

发布工作流必须通过 tag 前缀触发，而不是根据整个仓库的最高版本判断产品：

| 工作流 | tag 触发规则 | 发布内容 |
| --- | --- | --- |
| `.github/workflows/build-installers.yml` | `v*` | MooTool Java |
| `.github/workflows/next-build-installers.yml` | `next-electron-v*` | MooTool Next Electron |
| `.github/workflows/next-tauri-release.yml` | `next-tauri-v*` | MooTool Next Tauri，自动发布并调用[更新通道工作流](next-tauri/doc/release-runbook.md)，不占全局 Latest |
| `.github/workflows/next-macos-native-build.yml` | `next-macos-native-v*` | MooTool Next macOS Native 独立双架构候选 CI（ARM64/Intel DMG + ZIP；签名发布复用精确验证资产，`make_latest: false`） |
| `.github/workflows/next-fx-ci.yml` + `.github/workflows/next-fx-promote.yml` | `next-fx-v*`（精确候选、master 手动晋级） | JavaFX 独立四平台发行；CI 内复核实际资产、本机独立 Ed25519 签名、验证后公开草稿，不重复构建、`make_latest: false` |

每条发布流水线至少应完成以下校验：

1. 从 tag 中解析产品 ID 和版本号。
2. 校验 tag 版本与该产品的版本来源完全一致。
3. 只构建、测试和收集当前产品目录的产物。
4. 校验产物文件名、操作系统、架构和包型没有冲突或缺失。
5. 创建或更新当前 tag 对应的 Release，并按本文件规则处理 pre-release 和 `Latest`。
6. 从当前产品的版本说明来源生成 Release Notes，不调用可能跨产品比较 tag 的默认自动说明。

普通提交或 Pull Request 可以使用目录过滤减少无关构建；正式发布必须以 tag 前缀作为最终产品边界。

## 7. 更新通道隔离

- Java 继续使用 `version_summary.json` 和 `download_links.json`，保证历史客户端兼容。
- Electron 使用根目录 `update-manifest.json` 中的 `next-electron` 节点。
- Native 1.0.0 使用独立 Ed25519 验签的 [固定更新入口](https://github.com/rememberber/MooTool/releases/download/next-macos-native-updater/signed-release.json)。根目录 `next-macos-native` 节点仅供版本与手动下载发现，不能替代签名清单。
- JavaFX 1.0.0 仅从稳定 `next-fx-v*` Release 发现版本，并独立验签 `next-fx-update-manifest.txt` 和 `.sig`；根 `next-fx` 节点仅供手动版本发现，不替代程序内固定公钥的验证。详见 [可信晋级](next-fx/docs/ci-promotion.md)。
- 未来产品必须在 `update-manifest.json` 使用自己的产品 ID，不得读取或写入其他产品节点。
- 各客户端只能比较自身产品节点中的版本，不能用 GitHub 仓库的全局 `Latest` 判断更新。
- 应用 ID、产品名和用户数据目录也应按产品隔离，保证不同实现可以同时安装。
- Electron 和 Tauri 稳定版客户端忽略 `prerelease` 版本；beta/rc 客户端可以继续接收后续预发布版本，并在正式版发布后升级到正式版。
- Java 使用 `versionIndex` 判断版本先后及汇总中间版本说明，不使用字符串比较版本号。

Electron 的清单格式、资产选择和自动下载细节见 [`next/doc/update-products-and-assets.md`](next/doc/update-products-and-assets.md)。

## 8. 发布顺序

正式发布按以下顺序执行：

1. 更新目标产品的版本来源、变更说明和必要文档，并完成测试。
2. 创建符合本文件命名规则的 tag；CI 校验版本一致性。
3. 构建安装包和自动更新元数据，由流水线核对平台、架构、签名状态、文件名和更新元数据。
4. 所有目标校验通过后发布 Release，并按产品角色设置 pre-release 和 `Latest`。
5. Release 资产可访问后，再更新并启用该产品的更新清单。
6. 验证 README 下载入口、客户端更新检查和安装流程。

不要在 Release 资产尚未可用时提前向已发布客户端暴露新版本，以免客户端发现版本后无法下载。

### 安全重启更新（Java Classic、Next Electron、Next Tauri、Next macOS Native）

操作系统的代码签名／公证证书与产品更新签名不是一回事。没有 Apple Developer ID 时仍可发布常规人工安装包；对于已经信任本产品更新公钥的客户端，只有在更新资产及其版本、产品、平台身份均经过验证，现有安装位置可由当前用户直接写入，且系统允许正常启动时，才可以使用应用内重启替换。不得修改系统安全设置、移除隔离属性、提升权限绕过受保护安装目录，或将一个产品的安装包用于更新另一个产品。

各产品线各自维护更新信任锚（不得复用其他项目的密钥），签名私钥只由维护者保管。发行过程中必须先完成包、签名、大小、摘要及产品边界校验，再公开更新入口。不能读取私钥或缺少可信签名时，绝不能降级成未签名自动安装；保留正常人工下载安装入口。历史客户端不必因此改变既有协议，但安全重启功能须以安装了支持新协议的客户端为前提。

重启更新必须由用户明确触发；后台检查/下载不能强制退出应用。支持原位替换的包型需先完成暂存与验证，退出当前应用后再替换，确认新版本正常就绪后才宣告成功；失败时保留或恢复旧安装。应用数据独立于安装文件，更新不得清空用户数据或覆盖其他产品。对于系统包管理器管理、受保护目录、无法正常启动验证的包型，提供明确的手动安装引导。仅清理本产品更新器能够证明来源、已过安全保留期限且非活动事务使用的临时文件和旧应用备份。

验收应覆盖独立产品身份、稳定/预发布分流、下载中断、内容篡改、错误产品/架构、正常启动、启动失败回滚、用户数据保持和清理边界。各端具体打包与更新协议以其实现文档和测试为准；发布前验证已配置的信任锚与对应签名密钥匹配。

- Java Classic：[重启自动更新与签名配置](CLASSIC_RESTART_UPDATE.md)
- Next Electron：[更新与安装包选择](next/doc/update-products-and-assets.md)
- Next Tauri：[自动更新与独立更新通道](next-tauri/doc/adr/008-updater-manifest.md)、[发行维护指南](next-tauri/doc/release-runbook.md)

## 9. Electron 首个正式版本

MooTool Next Electron 的首个正式版本固定使用：

```text
应用版本：1.0.0
Git tag：next-electron-v1.0.0
Release 标题：MooTool Next Electron 1.0.0
```

该版本不占用、删除或重建历史 Java tag `v1.0.0`，也不表示 Java 版本升级为 2.0.0。两个 `1.0.0` 属于不同产品线，可以在同一仓库中独立存在。

## CI release evidence and avoiding full artifact transfers

Routine release acceptance should read the small evidence report, not download
installers to a developer computer simply to repeat SHA verification. The
following command reads the report from the exact current GitHub Actions
attempt, verifies the report archive's GitHub SHA-256, the repository/workflow,
source SHA, platform job and required successful verification steps. For
published releases it also independently checks the tag, immutable release ID,
exact public asset IDs, sizes and GitHub SHA-256 digests. Each report carries
SHA-256 and SHA-512 of the actual files evaluated in CI.

```bash
python scripts/ci_release_evidence.py check \
  --product classic --platform all --version 2.0.3 \
  --commit EXPECTED_40_HEX_SOURCE_COMMIT --run EXACT_GITHUB_RUN_ID
```

Use `electron` or `tauri` with `--platform all` for the other official
publication workflows. For candidate-only CPUI and Flutter, request each
runner (`macos-15`, `macos-15-intel`, `windows-latest`, `ubuntu-latest`);
for Native, request `arm64` and `x86_64`. The reports bind the candidate
archive ID/digest to the same successful job, not a signature or authorization
to publish. Candidate collectors still retrieve exact bytes when signing
requires them. A missing/expired report or digest, stale run attempt, failed
verification, mutated or extra asset, or mismatched edition/version/SHA must
fail closed. No local fallback is represented as hosted CI success.

Classic download-link promotion consumes the same-run verified report rather
than downloading full packages again. Electron registry promotion consumes
the tiny signed metadata and exact evidence, reconstructs the signed
eight-asset manifest, and independently verifies its Ed25519 signature.
Existing Tauri signature checks and exact-candidate reuse remain intact.
Manual historical Classic append and actual package installation/smoke tests
continue to require their original files. Older releases without a report
remain subject to their original verification process.

Routine README-only changes do not trigger complete CPUI/Flutter/Native/Tauri
source builds; release notes, licenses, feature baseline documents and actual
product code still do. Superseded source checks can cancel, but explicitly
requested candidates and tag builds remain independent. Already-compressed
installers are uploaded without a redundant archive compression pass.
