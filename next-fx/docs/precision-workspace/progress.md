# 阶段进度

- 2026-12-29：旧版源代码审计，51 主源文件/16 测试文件，Maven clean verify 44/44。真实 1440×920 深浅 Scene 共 12 张；正则初始化发生 NoSuchElementException，已列入 P0。注册表 26 个入口，22 占位。
- 2026-12-29：实际 JavaFX 独立样板开发、1280×820 深浅 8 张渲染，JsonEngine 非破坏格式化/压缩/错误、笔记驻留/保存实测通过；本机独立进程打开，用户明确确认设计方向。样板不接触正式 profile。
- 当前：落地路线图，P0 待开始。候选不是发布；后续逐阶段记录精确 commit、测试、截图、CI、实际制品与欠项。
- P0 2026-12-29 16:36：修复 RegexView 初始化时提前触发 selectedToggle listener；恢复草稿时不立即重写，实际 UI 测试覆盖默认/恢复 common tab 与切换，44/44 原单测、1/1 新 UI 用例通过。
- P0 2026-12-29 16:38：根据实际 runtime classpath 21 JAR 字节匹配 Maven 仓库，18 个去重坐标官方 OSV 查询返回 3 个受影响组件、17 条关联公告：Jackson core/databind 2.19.2 共 16，json-smart 2.5.0 1。下一步验证修复版本、实际重解析后复查，不得报告零漏洞或 P0 完成。
