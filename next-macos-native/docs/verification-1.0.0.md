# 1.0.0 正式发行验收

- 用户 2026-12-29 16:15 明确授权配置 Native 专属独立签名信任并运行 CI。
- 前一阶段 P7 0.99.0 精确源码 0facaee9 的 [双架构 CI](https://github.com/rememberber/MooTool/actions/runs/52476990570) 全部成功；两架构完整 DMG/ZIP 独立摘要、来源、资源校验、实际挂载与规范 ZIP 解包均通过。master/develop 0facaee9。此前 151 XCTest（4 个条件 fixture 跳过）、83 独立检查、468 原生布局和 14 条实际原生交互的测试证据见 [0.99.0](verification-0.99.0.md)。这不是 1.0.0 最终候选的验证替代。
- 本机新建专属 Ed25519 签名密钥，私钥只留受保护本机独立目录，公开信任根随软件编译。公钥 SHA-256 指纹 b82138dbb1605d89d4c2fe7ea526600e65b5cc2fbfec2b044879d5cb6d22011c。不使用其他产品密钥；没有签发合成正式清单、没有把私钥交给 CI、没有公开发行。CI 源码验证稳定版本公钥根存在，单测拒绝合成不可信密钥，网络测试用隔离 fixture，不访问真实更新源。
- 1.0.0 精确 CI、重启实包验证、正式签名、公网上线及已发布资产独立校验均待完成；发布流程另行获得明确授权。保留历史标签与 0.8.0 预发布。
- 16:20 本机实际执行 151 XCTest（5 个条件 fixture 跳过），零失败；独立公钥拒绝合成签名、更新传输 fixture、回滚和其他核心回归均通过。独立签发合成契约、候选收集器测试与 23 npm + Yams 许可/摘要门禁成功。没有访问正式远端更新端点。

## 最终公开发行（2026-12-29）

- [精确双架构 CI](https://github.com/rememberber/MooTool/actions/runs/52480782732)（8f52aa85b12ea265e589e18c92f63f960ce91137）ARM/Intel 均通过所有强制步骤，四个候选 DMG/ZIP 独立核验。
- 16:58 维护者批准合并、独立签名与正式发行；master、develop 与新 tag 精确一致（正式 tag 不作后续移动）。
- 17:02 [正式发行](https://github.com/rememberber/MooTool/releases/tag/next-macos-native-v1.0.0) 公开且非预发布，8 件附件大小及 SHA-256 匹配，全部公开下载再次校验通过。Swift 生产验证器实际验证了两架构 ZIP 的 SHA-256/SHA-512 和独立签名，拒绝篡改签名。
- 17:05 [独立签名更新入口](https://github.com/rememberber/MooTool/releases/download/next-macos-native-updater/signed-release.json) 公开并再下载验证，字节与正式签名清单一致。该辅助元数据 Release 非全局 Latest，旧 0.8.0 不具有此正式信任根，应手动安装 1.0.0。
- ARM DMG 9,730,619 B；Intel DMG 10,292,426 B。采用已验收同一构建，不重复打包。ad-hoc 无 Apple 公证；未实际覆盖的旧系统版本和第三方服务不宣称验证通过。
