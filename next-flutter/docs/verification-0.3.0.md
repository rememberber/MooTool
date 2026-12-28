# MooTool Flutter 0.3.0 — P1 本机源码阶段验收

- 视觉方向：用户 2026-12-28 23:17 确认暖金胶囊、轻磨砂、淡方格与原创叶枝/蝶暗纹；后续以 HeroUI 设计语言为参考，不引入 React，不复制他人资产。
- **135 项全量测试全部通过，flutter analyze 零问题，ARM debug 构建成功**（Flutter 3.47.2 / Dart 3.13.2，macOS Apple Silicon）。独立 90 布局矩阵 = 5 个真实生产页面 × 3 语言 × 2 主题 × 3 宽度（1440/1024/760），无布局异常；32 张合成 widget 截图。
- 真实 ARM 0.3.0 独立预览（独立 bundle ID、HOME、数据目录、关闭 tray 及更新，后台显示窗口 1920×986）：[JSON](screenshots/redesign-0.3/actual-json.png) · [Diff](screenshots/redesign-0.3/actual-textDiff.png) · [Format](screenshots/redesign-0.3/actual-reformat.png) · [Config](screenshots/redesign-0.3/actual-ymlProperties.png)。分别使用中/英/日合成输入和本地结果；在最后 JSON 检查器主色层级微调前记录，最终源另行 build/test。此前的 [随手记真实 2200 行窗口](screenshots/redesign-0.3/actual-note-2200-lines.png) 展示滚动恢复 1250px 后实际行号与正文对应。未触碰真实用户安装或数据。
- JSON 独立文档、源 revision/ID 与格式选项 guard、非破坏预览、多文档撤销/重启、选择/滚动、明确 Git 库操作。随手记独立文档、附件复制/保留/禁止链接、过期剪贴板保护、真实 widget Meta+A 2200 行/Undo/右键、模拟系统 marked-text 不落盘直到提交。文本对比/格式化/配置为真实 Dart Isolate，输入及计算有界、真取消；4,000 行合成 diff 对齐，恶意复杂正则受时间限制，配置别名/巨大索引/冲突键拒绝。
- 数据安全：私有 staging 同文件系统、保存准确 revision、备份 manifest v2 inventory + SHA-256，旧 manifest 1 保守验收，恢复前完整预检并保留恢复目录；真实散列篡改拒绝、秘密文件不纳入快照、Git 元数据保留、外部 mirror 修改/删除拒绝覆盖，真实合成 Git 仓库只提交 app-owned 文件并拒绝配置钩子/外部路径。无真实外部网络发送。
- 开放门禁：Windows 原生原子替换、Intel/Linux/Windows包、物理系统 IME/完整平台矩阵、屏幕阅读器及全部历史翻译键、真正独立窗口、可信自动更新、P2网络与凭据、P3多媒体。实际 ARM 窗口是合成数据渲染而不是对真实用户文件的 GUI 操作；程序化 widget 交互、真实 worker/local Git、实际渲染证据分别注明。不得据此宣称正式发行。

本地源码 0.3.0，不 push、未打标签、未公开发布。下一阶段 0.4.0 开发与网络隐私。
