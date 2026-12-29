# P0 工程真实验收（2026-12-29）
候选 0.2.0-SNAPSHOT，不是正式发行。截图为本机 JavaFX Scene 实渲染 1440×920 合成 profile 的旧 UI 修复结果，非 P1 Precision Workspace 正式重构。12 张深浅界面实际渲染无 JavaFX 应用异常，代表性 JSON 截图见本目录。

- 48/48 Maven verify，3/3 GUI profile：万行全选/菜单/撤销、正则恢复、反复分离窗口。
- 实际 ARM 88 MiB app-image：JDK 25.0.4.1 runtime 与 Maven 唯一平台 JavaFX JAR，精确清单 21 JAR/18 去重组件（OSV 复查零关联）。不另下载不带摘要的 jmods。
- 实际首次启动自包含包、独立产品 marker/SQLite 完整性、第二个进程不能共享同一 profile、原进程保持运行；关闭独立测试进程。没有读取实际用户数据和系统剪贴板。
- 首次 CI 52485203770：Intel 全部通过；Linux/Windows 两项失败是旧 AppPathsTest 硬编码 Mac 路径，改为显式 OS 与环境参数，新增 Windows/XDG 两 profile 测试（全部本机单测通过）。ARM 队列容量不等同于源码失败。后续新精确候选 CI 仍须实际验证。
- 本机物理 IME 候选窗及平台特殊输入行为未实测，P2 手动 UAT 保留；真实系统剪贴板未改写。Windows app-image 发布打包在 P7；不以本机 ARM 结果宣称全平台。
