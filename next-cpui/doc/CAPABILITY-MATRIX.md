# CPUI 产品功能与平台边界（P7 验收中）

CPUI 有 **24 个工具入口（不含工作台）**，不等同于 Electron/Tauri 的 27 个产品入口。对照当前 Tauri 源码 `src/app/toolCatalog.ts`；多个功能合并进入同一个工作台，且部分仅有不同程度的子集。以下“现有”表示源码已实现，不代表各平台真实安装/交互验收完毕。

| Electron/Tauri 产品工具 | CPUI 对应入口 | 目前边界 |
|---|---|---|
| 随手记 | 随手记 | 目录、全文查找替换、持久化、分页 Markdown；没有完整 gutter / detach |
| 文本对比 | 文本差异 | 行级有界 LCS、LF/CRLF；不支持完整字符级及合并器 |
| 格式化 | JSON / 配置转换 | JSON、结构化 XML/YAML；无 Java、HTML、Nginx 通用格式化 |
| JSON | JSON 工作台 | 保序、指针、受限 JSONPath、8 会话、显式保存副本；非完整 JSONPath |
| 代码运行 | 运行时工作区 | macOS/Linux 已选定可信可执行程序；非沙箱；Windows 未开放 |
| 配置文件转换 | 配置转换与 JSON | JSON/TOML、JSON/YAML；无完整 Java properties 等格式 |
| Protobuf | Protobuf 检查 | 无 schema wire 检查；无 proto schema 编译或编码 |
| 环境变量 | 环境变量 | 列表与明确单项揭示；无系统修改 |
| HTTP | HTTP 工作台 | 有界请求、明确发送/取消、TLS 校验、凭据别名；无自动重试/重定向/代理 |
| Host | Hosts 预览 | 差异、备份、确认；受保护文件手动方案、不提权 |
| 网络/IP | 网络与 IP | CIDR 及显式 DNS；无全部端口/Ping/Whois 网络工具 |
| UA | User-Agent | 启发式局部识别 |
| 编码解码 | 编码转换 | Base64、URL、Hex；无完整 Unicode/ASCII/Base32 工具集 |
| 加解密/随机 | 加密/QR、哈希、UUID | AES-GCM、HMAC、摘要、OS 随机；无全算法兼容 |
| Regex | 正则测试 | 有界 Rust regex，无回溯引用与 look-around |
| Cron | Cron | 五字段 UTC，不支持 Quartz 或本地 DST 预览 |
| 二维码 | 加密/QR、文件工作台 | 本地生成和识读，绝不自动打开识读 URL |
| 时间转换 | 时间转换 | Unix 秒/毫秒、带时区 RFC3339 |
| 留言板 | 无 | 当前不支持 |
| 翻译 | 无 | 当前不支持；不会自动向云端翻译服务发送文本 |
| 计算器 | 计算器 | 安全四则/余数，非高精度进制/科学计算器 |
| 调色板 | 文件工作台 | 静态图片色板采样；无独立通用颜色编辑工作台 |
| 图片工具 | 文件、OCR、区域截图 | PNG/JPEG/WebP/BMP、尺寸/质量/水印；OCR 和区域截图仅 macOS；无 SVG 编辑 |
| PDF | 文件工作台 | 批量压缩、DPI/质量/目标大小、拆分/合并；复杂文档结构拒绝，保留原件 |
| 文件预览 | 文件工作台 | 有界文本和十六进制、摘要，非完整系统文件预览 |
| 批量重命名 | 文件工作台 | 冻结文件身份、原子无覆盖、撤销日志 |
| 硬件与系统 | 系统信息 | 仅明确读取基础 OS、架构、CPU、RAM，非监控/遥测 |

额外独立入口：Git 概况（只读 HEAD、分支和提交）、哈希、UUID、Protobuf、OCR，部分原产品功能被拆分或组合。

## Desktop availability / デスクトップ対応

| Capability / 機能 | macOS ARM/Intel | Windows x64 | Linux x64 |
|---|---|---|---|
| Local text/JSON/files | Final ARM exact local fallback + Intel hosted native process/paint | Hosted portable package and native process/paint passed | Hosted installed DEB and native process/paint passed |
| OCR / region capture | System Vision / explicit native consent | Not implemented | Not implemented |
| Runtime workbench | Explicit trusted executable, not sandboxed | Disabled | Source/CI build passed; actual native test pending |
| Credentials | OS Keychain; physical permission acceptance pending | Credential Manager; physical acceptance pending | Secret Service; physical acceptance pending |
| Restart installer | Synthetic actual signed ARM update/rollback passed; production root empty | Manual only | Manual only |

`Preview / 実験版`: no stable package, no production update root. Host-specific features remain discoverable with labels, disabled controls and an explanation instead of silently failing. Cross-platform build, package, real usage, IME and accessibility remain separate gates.

Final [ee07a5a7](https://github.com/rememberber/MooTool/actions/runs/52417747264) three hosted platforms passed; ARM never began (twice), owner-approved exact local validation passed. Prior [a2f03c6c](https://github.com/rememberber/MooTool/actions/runs/52413538168) four hosted jobs succeeded. No production updater root or release.
