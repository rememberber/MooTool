# 0.4.0 / P2 本机源码验收

独立原生 Flutter 产品；保留已认可暖金胶囊、低对比纹理、磨砂短栏及明暗外观，不借用其他产品线数据。

- HTTP：明确冻结请求与确认、默认 HTTPS/不跟随跳转、明确代理和同源 GET/HEAD 可选、安全敏感头及 Cookie、限时与取消、源绑定凭据和独立 macOS Keychain（显式操作且隔离预览禁用），无请求/响应自动持久化。新模板仅来源与方法。旧数据冻结且可导出。
- Hosts：按明确选择的本地文件或只读系统记录审阅，合成双栈/冲突及映射差异验证，只另存审阅副本，不提权，不覆盖系统 Hosts；macOS 固定路径 O_NOFOLLOW/fstat，其他平台 Dart 静态链接及改变检测（不宣称同账号竞态绝对安全）。
- 网络：IPv4 本地转换；DNS/Ping/WHOIS 明确确认目标及传输目的地、超时、限量输出、取消等待（不能撤回系统已发送 DNS 请求）。WHOIS 明文、IANA referral 不自动跟随，另行确认并拒绝私网地址。仅合成/本地测试，未执行实际外部查询。
- 运行时：显示非沙箱提示，明确冻结并确认代码才运行、私有唯一临时目录、精简环境、取消和有界输出、实际合成 Python 加法/死循环/子进程取消回归。不能保证讨意代码或脱离的子进程受限；不自动持久化代码、参数、目录及输出。
- 环境变量：显式读取名称，单项揭示/复制需确认；本地用户变量只显式保存为私有 JSON（不是密码库，勿保存秘密），不修改系统，备份与恢复不覆盖本地变量文件。硬件默认只读概要、不自动收集本机标识；显式揭示。
- 翻译：精确冻结文本/语言/代理，确认 Google HTTPS 目的地、固定服务、不跳转或 fallback，整个任务超时、取消、响应界限及无历史；仅测试 mock Google 形状响应。用户明确另存旧私密会话，自动备份不含该类历史。旧数据不会自动读取或删除。
- 实测：146 全量 Flutter tests/0 failures；analyze 零问题；P2 HTTP 18 + 其余6工具108 三语×明暗×3宽真实 widget 布局，60 张合成真实 widget 渲染。最终 ARM debug .app 构建，独立合成数据、唯一 bundle 真机后台启动 Host（1120×792）、Translation、Runtime（1920×986），系统窗口截图不可用，已退出测试副本。未把 widget 截图冒称实际原生截图；物理操作、实际系统 Keychain、Intel/Windows/Linux、实体 IME 和正式更新签名门禁仍待完成。

[Hosts](screenshots/p2-system/host-dark-1440.png) · [翻译](screenshots/p2-system/translation-light-760.png) · [运行时](screenshots/p2-system/java-dark-1440.png) · [网络](screenshots/p2-system/net-dark-1440.png) · [环境](screenshots/p2-system/variables-light-760.png) · [硬件](screenshots/p2-system/hardware-light-1440.png)（合成 widget 渲染）。

下一阶段 P3 / 0.5.0 文件、媒体及日常工具。本机源码阶段，未授权远端 push 或正式发版。
