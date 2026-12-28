# P7 dependency and archive security checkpoint · 2026-12-29

工程阶段，不是正式发布或完整许可验收。

- 原 `0.8.0` Cargo.lock：492 个公开锁定组件，OSV batch 返回 492 条对应结果。`zip 4.6.1` 命中九条通报（其中 GHSA-m665-v7pm-7grj / RUSTSEC-2026-0548 涉及 ZIP 双头解析差异；固定版门槛 9.0.5）；另有 SUID/链接/AES 路径。旧源码仅使用手工有界提取，无生产信任根；不称其已满足生产门禁。
- 更新为 `zip 9.10.1`（MSRV 1.89，继续禁用默认/AES 特性，仅存储及 deflate）。除安全目录、链接、权限、长度、校验和等现有检查外，**明确启用 `validate_header_consistency()`**：仅 `by_index_raw` / `by_index` 并不会默认拒绝所有双头差异。合成回归覆盖本地头与中央目录文件名不一致。最终双头不一致合成样本明确拒绝；真实 0.8.0 ARM ad-hoc ZIP（6.7 MiB）完整解包、架构/身份/封印校验及错误版本拒绝通过，SHA256/512 均生成。严格 Clippy、114 主程序及 9 集成测试通过（其余专用 fixture 不作为默认通过）。
- 通过 `scripts/dependency-inventory.py`，锁定 Cargo metadata 与实际 target 的 normal/build tree 取交集；macOS ARM/Intel、Win x64、Linux x64 共 397 个组件（包含本产品），396 个公开包再查 OSV，返回 396 条对应结果。仅六个维护状态通报：chrono 0.4.46 (RUSTSEC-2026-0543)、Linux ttf-parser 0.25.1 (RUSTSEC-2026-0192)、unsafe-libyaml 0.2.11 (RUSTSEC-2024-0449)、Linux zbus_names 4.3.5 (RUSTSEC-2026-0371)、Linux zvariant / zvariant_derive 5.15.1 (RUSTSEC-2026-0370 / -0372)。未返回启用依赖的已知可利用 CVE/GHSA；不等于没有未知漏洞。`zbus 4.4.0` 是锁中未启用的可选路径；实际 Linux 依赖为已修复 5.19.1。后续跟踪这些上游维护状态及可替代组件。
- 所有 397 实际组件均有许可证元数据。`option-ext 0.2.0` 为 MPL-2.0（其余混合许可须按各组件核验）；必须提供准确的对应源代码位置、上游许可/通知，正式分发前补齐完整实际分发清单/许可证文本。本文件不是法律合规认证。
- 数据来源：OSV 官方 API `https://api.osv.dev/v1/querybatch`、`https://api.osv.dev/v1/vulns/{ID}`，以及锁定 Cargo 上游发布归档。只提交依赖名/版本查询，没有用户资料。未移动正式标签、未创建生产签名根或公开资产。

## 07:05 候选与许可补充检查

- 精确检查分支 [5ec38b99 的 CI](https://github.com/rememberber/MooTool/actions/runs/52400793079)：Linux 提交/测试/候选包与 Intel macOS 完整 Clippy、测试、Vision/QR、真实 ZIP 原生校验、候选包均成功。Apple Silicon runner 仍未开始执行即取消；本机独立 ARM 完整候选预检已通过。Windows Clippy 修复通过，两个 ZIP fixture 测试失败定位为 zip 9.10.1 在 Windows 写入默认 DOS 系统属性，从而丢失合成 Unix 权限。修正**测试构造器**显式 `System::Unix`（不是放宽生产校验），本机 ZIP 4 项回归及 strict Clippy 通过，待 Windows 实际复验。
- 397 组件的四目标对应许可/通知汇总已生成，24 个发布归档缺少独立许可文本已查证对应上游 commit，并保留来源映射及 SPDX 标准文本。dispatch 0.2.0 精确提交只有 MIT manifest 声明，未见独立版权/许可文件；汇总保留原 manifest 声明、标准 MIT 参考及此限制，未编造版权人。objc2 新版上游说明涉及 SDK-derived bindings，保留准确文字和标准许可选项，正式发行仍须审核这一限制。`option-ext 0.2.0` MPL 对应 Rust crate 源归档（从发布缓存读取，SHA256 对照 Cargo.lock 已核验）打包随附、亦注明官方固定源下载位置。
- macOS 目标实际生成 248 组件的 inventory 与 TRANSITIVE-NOTICES，放入应用资源并重新封印，实际 6.8 MiB ZIP 原生严格预检通过。Windows/Linux CI 候选也生成各自目标通知。无目录/路径泄露用户数据、无生产根或签名私钥、无 tag/正式发布；法律、SDK 许可和实际发行门禁未冒称全部解决。

07:31：Windows 专项精确提交 [ed6d42e4](https://github.com/rememberber/MooTool/actions/runs/52405211861) 成功，严格 Clippy、全部锁定测试与 release build、Windows portable ZIP、实际目标许可清单及 SHA256/512 全部完成；8分49秒。之前两个 Unix ZIP fixture 在 Windows 的失败已通过，不是降低生产验证。此前 Linux 与 Intel macOS 检查的不同提交已通过；最终候选必须重新在精确 SHA 验收。
