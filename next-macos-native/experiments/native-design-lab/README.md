# Native Design Lab · P0（独立交互原型）

本目录用于验证 MooTool macOS Native 全新信息架构，不是产品 0.9.0。
仅使用 SwiftUI / AppKit / Foundation 与系统组件，所有笔记、JSON、HTTP fixture 均为内存合成数据。
独立 App ID `com.rememberber.mootool.native.design-lab`，不访问 Native 0.8 的工作区、偏好或升级通道，任何按钮都不会真实发请求。退出后原型内容丢弃。

```bash
./build-preview.sh
open "dist/MooTool Native Design Lab.app"
```

- 原生三栏：少量主工作区、按日期的笔记列表、正文；原生工具栏、搜索和收起侧栏。
- 原生设置（通用、编辑器、隐私）、系统深浅色与检查器。
- 真实本地交互：切换/新建/编辑合成笔记；JSON 压缩/格式化及结构；HTTP 本地固定响应；工具库类别浏览与临时收藏。
- 中文原型；只有部分工具演示，原数据持久化/工作流/三语/平台兼容与窗口尺寸矩阵属于正式分阶段迁移。工具库标注未迁移项，不伪装已具备能力。
- macOS 27.3 Apple Silicon 真机验证；当前 app 约 1.2 MiB，不含既有核心，不用于与正式产品直接比包体。

详见 [原生重构路线图](../../docs/NATIVE-REDESIGN-ROADMAP.md)。
