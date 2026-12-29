# Precision Studio · Design Lab（已认可的独立视觉实验）

2026-12-29 用户本机查看并认可。用于复现第一轮精密工作室的视觉方向，并非实际 MooTool 功能实现或发行版本。与正式 `composeApp` 构建和数据完全独立，默认不纳入发行工作流。使用本产品现有 Gradle Wrapper 与 JDK 21：

```bash
cd next-compose
./gradlew -p design-lab test createDistributable
./gradlew -p design-lab run
```

四页：工作台、JSON、随手记、设置。JSON 格式化、压缩、校验、显式应用和复制为真实本地操作；输入变化后预览失效，不覆盖新输入。随手记的多个文档只在当前进程内存，切换仍保留，退出不写数据。搜索、主题切换、检查器均真实可操作。样机不读取主产品配置、凭据、文件、数据库、不联网、不参与正式更新。打包后的 app 可传入 `--compact` 启动 960×650。实验原生 ARM 包约 128 MiB（含 runtime），不得引用该数值作为正式产品性能数据。

验收记录见 [视觉基线](../docs/precision-studio/design-baseline.md)。后续将设计组件和交互规则迁移到真实应用；不要用样机轻量编辑器替换已存在的高性能 EditorHost。
