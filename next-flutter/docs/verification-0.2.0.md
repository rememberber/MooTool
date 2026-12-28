# Flutter 0.2.0 P0 本机验收（2026-12-28）

- Mac Apple Silicon，Flutter 3.47.2 / Dart 3.13.2（官方归档 SHA256 校验成功，未修改全局 SDK/PATH）。
- pub get --enforce-lockfile：使用官方文档列出的镜像，原依赖版本及 SHA256 保持不变，仓库 pubspec.lock 未修改。
- flutter analyze --no-pub：No issues found。
- flutter test --no-pub：114 项全量通过（旧工具测试及新对比度、导航、编辑器常驻、键盘和布局）。旧更新测试改为相对当前版本的模拟新版，继续检查独立产品和未签名/manual 语义。
- 三个尺寸 1440 / 1024 / 760，三语，浅/深，首页和设置各 18 组，共 36 组核心 widget 布局检查。命令面板输入 JSON/回车进入、打开设置时仍挂载 JSON 编辑器、Escape 结束搜索；自定义白/黑/黄/蓝强调色与表面、按钮文字达到 4.5:1。
- 12 张合成 widget 截图（两宽、两主题、首页/搜索/设置），精选见 screenshots/redesign-0.2。注意：Widget 截图字体使用本机字体载入；不是每张都为真实操作系统截图。
- 实际 macOS debug .app 构建成功，codesign --verify --strict --deep 通过，Mach-O arm64。实际启动使用独立 HOME + 明确 --data-dir 合成目录，两个独立配置均生成正确 product marker, 禁用托盘、更新和网络请求；深色紧凑 800×632、浅色最大化 1920×985 真实 CGWindow 截图。应用 0.2.0 版本正确，未覆盖现有安装。测试结束只关闭隔离预览。
- Xcode 27 系统 CoreSimulator/CoreDevice 版本警告与插件 deprecated API 存在，但 macOS ARM 构建成功。未尝试重装 Xcode 或改变系统环境。初始窗口在 XIB 设定更大的默认尺寸，但本机真实启动仍恢复 800×600，最大化实际有效，窗口尺寸完整恢复机制留 P4。
- 尚未验证实际 Windows/Linux/Intel，系统 screen-reader 全流程、真实输入法、休眠、完整性能、安全签名、用户数据迁移；本次仅 P0 源码阶段。未签名旧更新链仍不能宣称自动更新默认安全，保留原默认关闭，P4 完成可信链后才开启。

示例仅合成空工作台：

- [实际深色窗口](screenshots/redesign-0.2/desktop-dark-compact.png)
- [实际浅色宽桌面](screenshots/redesign-0.2/desktop-light-wide.png)
- [Widget 深色首页](screenshots/redesign-0.2/home-dark-1440.png)
- [Widget 浅色设置](screenshots/redesign-0.2/settings-light-1440.png)
- [Widget 窄窗命令面板](screenshots/redesign-0.2/search-dark-760.png)
