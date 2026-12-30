# P1 本机实际生产界面证据

2026-12-29 PV：真实 JavaFX 0.3.0-SNAPSHOT 源码，三种语言与两主题、1440/1280/1080/860 四宽度、首页/JSON/设置共 72 布局组合通过。12 张合成数据截图为其中 zh_CN 的双主题 1440×760 / 860×760；JSON 截图在真实后台格式化完成后独立 FX pulse 采集，原文不变、结构真实、可显式应用，未读取用户数据。

- [深色首页](DARK-1440-home.png) · [深色 JSON](DARK-1440-json.png) · [深色设置](DARK-1440-settings.png)
- [浅色首页](LIGHT-1440-home.png) · [浅色 JSON](LIGHT-1440-json.png) · [浅色设置](LIGHT-1440-settings.png)
- [窄窗深色 JSON](DARK-860-json.png) · [窄窗浅色 JSON](LIGHT-860-json.png)

本机单测54/54、真实GUI5/5；ARM app-image完整校验和隔离启动/SQLite/跨进程锁通过。物理 IME、外部 Git、其他未实现工具、Windows 安装包并非本阶段完成项；语言切换已打开工具需重启（界面提示）。正式跨平台 CI 待精确候选验收。
