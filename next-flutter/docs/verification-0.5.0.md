# 0.5.0 P3 本地源码验收

## 视觉与产品

沿用用户认可的 Capsule/HeroUI 设计语言，原生 Flutter：胶囊控制、静态渐变网格、局部磨砂、矢量暗纹，真实页面的深浅色系统。独立高可读色彩样本/对比卡片、算式结果和胶囊键盘，通用工具宽屏三栏、窄屏上下与可见横向滚动。随手记和 JSON 常驻，其他工具按需。未读取真实用户屏幕或文档。

- [色彩工作台](screenshots/redesign-0.5/color-dark.png)
- [紧凑计算器](screenshots/redesign-0.5/calculator-compact-dark.png)
- [日文 Cron](screenshots/redesign-0.5/cron-compact-ja.png)
- [时间转换](screenshots/redesign-0.5/time-en-dark.png)

以上为合成数据完整 Flutter widget 应用壳渲染，不是实体系统窗口截图。

## 能力与安全边界

- PDF：纯本地 Rust helper；轻度/标准/高强度、目标大小多轮、自定义 JPEG/DPI、批量、有序页整理；复杂图片保持原样，签名/加密及无法安全重映射的结构拒绝；保留已验证的文字/矢量。不覆盖原件，不保证任意文档达到目标。
- 图片/二维码：20 MiB / 有界像素/静态图像，EXIF 方向、显式白底、压缩/水印/矢量化准备、纯本地识读、不打开 URL。原子 no-clobber 新保存，图库本机原子 rename 读取前后核验 SHA 与身份，目标冲突不覆盖；开发未嵌 helper 时禁用真实重命名。未验证 Windows/Linux 实体操作，不宣称抵御同用户恶意竞态。
- 颜色：HEX/RGB/HSL 严格三通道，线性 sRGB 亮度和 WCAG 对比度；色阶/主题色板和仅明确选择图片后本地有界采样，不自动读取屏幕。色板可选颜色，不解释为完整色彩管理或 ICC 转换。
- 算术：精确有理数/整数，非终止小数舍入24位；长度、嵌套、位数和进制2–36有界。时间转换明确秒/毫秒/自动，自动是长度启发式；反向需明确单位，验证 DST 缺失及重复发生，负毫秒/日期越界校验。
- Cron：Unix五字段/Quartz六或七字段明确区分，限定星期的 OR/星期编号、拒绝0步长/非法范围，DST缺失跳过/重叠两次带偏移。L/W/#未实现，不实际调度任务。真实可取消 isolate。
- 正则：命名/编号组匹配、冻结替换预览、3秒超时/取消及有界输出；私密会话。
- 加密：AES-256-GCM 版本化本地信封，PBKDF2-SHA256 600000轮、随机盐/nonce/tag；用系统 CommonCrypto/CryptoKit 的合成向量独立验证，旧 ECB 仅显式兼容。RSA-PSS SHA256/32字节盐、2048/3072生成、严格两素数 PKCS#1 PEM、签名验证经 OpenSSL 双向互验；非对称加密、SM2 和其他 PEM 包装明确未支持。不是生产密钥管理器；Dart 不宣称硬内存擦除。所有敏感工具新输入/密钥/结果不自动持久化；旧历史冻结、默认备份排除，用户可明确保存和复制。
- Protobuf：1MiB/2048字段，严格 wire 类型、偏移、64-bit varint 和长度，不推断 schema；基础平坦 proto3 标量/repeated、负数/packed读取，不执行插件或加载外部文件；非法/未知字段拒绝，不静默丢失。复杂 schema 未支持。

## 门禁

本机开发源码阶段，不是正式注册发布，不推送或创建标签。P4 继续多窗口、桌面宿主和独立、签名可信重启更新；P5 覆盖真实 Windows/Linux/Intel Mac、物理 UI 权限/文件对话框、长时和性能、依赖审计等。未有独立生产签名根前不进入稳定更新通道。

- 最终精确版本 0.5.0+5：168 Flutter tests 全部通过，analyze 零问题；Rust 8 单元＋2实际 bridge 集成全部通过，strict Clippy。实际合成 widget 点击计算器/色值/时间/正则/Wire/Cron，162 日常布局与额外 72 全壳（3语言×2主题×2宽×6页），合计此前 PDF/媒体专用布局均通过。真实 Mac ARM 0.5.0 debug app ad-hoc 深度验签，独立非前台 1120×792 窗口，已嵌入 helper 的新名原子 rename、目标冲突和变更拒绝通过；未显示真实用户数据。debug 包约119M磁盘体积，不代表 release 大小。
