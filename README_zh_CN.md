![logo](assets/logo/logo-128.png)

<p align="center">
  <a href="README.md">English</a> ·
  <strong>简体中文</strong> ·
  <a href="README_ja.md">日本語</a>
</p>

# MooTool

开发者常备小工具

## 关于

你好！感谢使用 MooTool。「Moo」是我女儿的小名。

我持续构建和改进 MooTool，来支撑自己的日常开发工作。

现在用 Swing 做项目的 Java 开发者越来越少了，但我依然热爱它。所以每当有一点空闲时间，我都会投入到开发中。最终做出了一些成果，尽管网上已有很多类似工具。

希望你使用它的愉快程度，不亚于我开发它时的投入。

[![码云Gitee](https://gitee.com/zhoubochina/MooTool/badge/star.svg?theme=blue)](https://gitee.com/zhoubochina/MooTool)
[![GitHub stars](https://img.shields.io/github/stars/rememberber/MooTool.svg)](https://github.com/rememberber/MooTool)
[![GitHub release](https://img.shields.io/github/v/release/rememberber/MooTool)](https://github.com/rememberber/MooTool/releases)
[![GitHub license](https://img.shields.io/github/license/rememberber/MooTool)](https://github.com/rememberber/MooTool/blob/master/LICENSE.txt)

<a href="https://hellogithub.com/repository/4e5f287079734f98890a69d56000b361" target="_blank"><img src="https://api.hellogithub.com/v1/widgets/recommend.svg?rid=4e5f287079734f98890a69d56000b361&claim_uid=0UhXFJvP9ndHtiB" alt="Featured｜HelloGitHub" style="width: 250px; height: 54px;" width="250" height="54" /></a>

## 支持的平台

Windows • Linux • macOS。各产品的目标平台与当前状态见下表；开发中的版本尚未完成全部目标平台的发行验收。

## 产品线

MooTool 目前包含 7 条独立产品线，各自维护代码、构建、版本、安装身份、数据和更新通道，可并行安装与独立演进。不同产品的版本号不作横向比较，功能覆盖以各自文档为准。

| 产品 / 源码 | 技术与介绍 | 目标平台 | 当前状态 / 下载 |
| --- | --- | --- | --- |
| [**MooTool Next Electron**](next/README.md) | Electron、Vite、React、TypeScript；当前推荐的主力桌面版本。 | Windows / Linux / macOS | 稳定版：[下载 1.4.2](https://github.com/rememberber/MooTool/releases/tag/next-electron-v1.4.2) |
| [**MooTool Java**](src/) | Java、Swing；持续维护的原始桌面版本。 | Windows / Linux / macOS | 稳定版：[下载 1.8.9](https://github.com/rememberber/MooTool/releases/tag/v1.8.9) · [Gitee 镜像](https://gitee.com/zhoubochina/MooTool/releases) |
| [**MooTool Next Tauri**](next-tauri/README.md) | Tauri 2、Rust、React、TypeScript。内置 27 个工具，支持独立窗口、随手记和 JSON 文档的 Git 同步。 | Windows / Linux / macOS | 稳定版：[下载 1.0.2](https://github.com/rememberber/MooTool/releases/tag/next-tauri-v1.0.2) |
| [**MooTool Next macOS Native**](next-macos-native/README.md) | SwiftUI、AppKit、系统框架；原生工作区、JSON 文档库、随手记与图片附件。 | macOS 14+ | 预发布版：[下载 0.8.0](https://github.com/rememberber/MooTool/releases/tag/next-macos-native-v0.8.0) |
| [**MooTool Next Flutter**](next-flutter/README.md) | Flutter、Dart；工具与桌面通道已实现，平台验收和部分能力仍在完善。 | Windows / Linux / macOS | 0.1.0 开发版；提供本地运行与未签名打包脚本。 |
| [**MooTool Next Compose**](next-compose/README.md) | Kotlin、Compose Multiplatform Desktop；已实现多项工具、随手记及备份恢复。 | Windows / Linux / macOS | 0.1.0 开发版；已验证本机 macOS app-image 构建，自带 JVM 运行时。 |
| [**MooTool Next FX**](next-fx/README.md) | OpenJDK、OpenJFX（JavaFX）；已有应用壳、JSON 文档库、编码解码和正则工具。 | Windows / Linux / macOS | 0.1.0-SNAPSHOT 早期开发版；已实现本机 macOS app-image 打包。 |

点击产品名查看源码或产品 README；各产品 README 提供开发环境、运行、打包和验收说明。当前 macOS 原生产品位于 `next-macos-native/`，`macos/` 是早期 SwiftUI 原型。

## 开始使用 MooTool Next Tauri

按系统[选择安装包](next-tauri/README.md#安装与更新)。提供 Windows x64、macOS（Apple 芯片或 Intel）和 Linux x64（DEB 或 AppImage）版本。Tauri 可与 Java、Electron 并行安装，各自保存数据和接收更新。

- **从 Java 或 Electron 迁移**　打开 **设置 → 数据与备份**，预览导入内容。Tauri 会先备份当前数据，保留原版文件。
- **接入 Codex、Claude Code 或 Cursor**　打开 **设置 → AI 接入**。此功能需要本机 Node.js 20 或更高版本。随手记和 JSON 文档的读取权限默认关闭。

## 让 AI 使用 MooTool（Next Electron）

**MooTool Next Electron 1.4.2** 支持通过 MCP 或独立 Skill 向本地 AI 客户端提供工具能力。复用应用自带运行时，无需另装 Node.js，关闭 MooTool 窗口后仍可调用。

| 客户端 | 一键接入方式 |
| --- | --- |
| Codex | MCP、Skill，或同时安装 |
| Claude Code | MCP、Skill，或同时安装 |
| Cursor | MCP |

- **11 个工具**：JSON 格式化与 JSONPath 查询、编解码、时间戳、文本比较、摘要、UUID，以及随手记和 JSON 文档的搜索、读取。
- **安装维护**：预览配置、测试连接、查看安装状态、一键修复／更新和卸载。修改前备份已有配置，发现用户修改冲突时提示并保留。
- **文档只读访问**：默认关闭，两个文档库分别授权；关闭后下一次调用即失效，更换库位置会撤销授权。支持分页，排除隐藏文件、符号链接及库根目录 `.gitignore` 忽略的文件。

开始使用：

1. 将应用安装到固定位置：macOS「应用程序」、Windows 安装版或 Linux deb。AppImage 和 Windows portable 运行时不支持注册一键 AI 接入。
2. 打开 **设置 → AI 接入**，选择客户端和方式，检查预览后点击 **一键安装**。
3. 重启 AI 客户端或重新加载 MCP / Skill，并按提示启用工具。例如：「用 MooTool 把这段 JSON 按键排序」。
4. 如需访问已保存的文档，在同一页面开启 **允许读取随手记** 或 **允许读取 JSON 文档**，再让 AI 搜索对应文档库。

其他支持本地 stdio MCP 的客户端可使用 **复制 MCP 配置**。安装位置、调用限制、独立 Skill 用法及验收记录见 [AI 接入指南](next/doc/mootool-ai-integration.md)。

## MooTool Classic 2.0.0 开发候选版

保留 Classic 原有界面、导航和标签布局。本次仅优化底层稳定性与安全性：HTTP、Groovy、JSON/YAML、文本对比和正则的异步及处理限制，减少凭据日志，文件写入保护、SQLite 一致性导出及跨平台回归测试。Groovy 仍以当前用户权限执行，不是安全沙箱。下载链接仍指向公开稳定版。


## 截图速览

> 以下截图来自 MooTool Java；其他产品的界面与验收记录请查看各自 README。

> 以下为主要功能界面截图。翻译、UA分析、图片助手、PDF、环境变量、系统信息、配置文件转换、Protobuf 等模块暂未单独配图，可在安装后于对应 Tab 中体验。

![随手记](screen_shoot/quick_note_2_mac.png)

![随手记-快捷替换](screen_shoot/quick_replace_mac.png)

![Overview](screen_shoot/time_mac_2.png)

![Overview](screen_shoot/json_mac_2.png)

![Overview](screen_shoot/host_mac_2.png)

![Overview](screen_shoot/http_mac_2.png)

![Overview](screen_shoot/encode_mac_2.png)

![Overview](screen_shoot/qr_code_mac_2.png)

![Overview](screen_shoot/crypto_mac_2.png)

![Overview](screen_shoot/calculator_mac_2.png)

![Overview](screen_shoot/net_mac_2.png)

![Overview](screen_shoot/color_board_mac_2.png)

![Overview](screen_shoot/regex_mac_2.png)

![Overview](screen_shoot/cron_mac_2.png)

![Overview](screen_shoot/java_mac_2.png)

![Overview](screen_shoot/diff_mac.png)

![Overview](screen_shoot/mt-favoriteColor.png)

![Overview](screen_shoot/quick_note_light_mac.png)

![主题与外观](screen_shoot/theme.png)

## 下载

- [MooTool Next Electron 1.4.2（推荐）](https://github.com/rememberber/MooTool/releases/tag/next-electron-v1.4.2)
- [MooTool Java 1.8.9](https://github.com/rememberber/MooTool/releases/tag/v1.8.9)
- [MooTool Next Tauri 1.0.2（稳定版）](https://github.com/rememberber/MooTool/releases/tag/next-tauri-v1.0.2)
- [MooTool Next macOS Native 0.8.0（预发布版）](https://github.com/rememberber/MooTool/releases/tag/next-macos-native-v0.8.0)
- [全部 GitHub Releases](https://github.com/rememberber/MooTool/releases)
- [MooTool Java Gitee Releases](https://gitee.com/zhoubochina/MooTool/releases)

Flutter、Compose 和 FX 当前提供源码构建入口，详见上方产品表中的 README。开发版本号不代表已提供公开稳定安装包。

## 鼓励/赞赏

**如果MooTool项目对您有所帮助或带来便利，  
欢迎对我每天下班和周末时光的努力进行肯定，  
您的赞赏将会给我带来更多动力**

![zanshang](assets/material/wx-zanshang.jpg)

# MooTool全功能地图

> 以下为 MooTool Java 的功能地图；其他产品的已实现功能、差异和待办请查看各自文档。

> 多个工具模块提供统一的「历史记录」子 Tab，支持搜索、应用、复制输入/输出、删除与清空。

```text
MooTool
├── 随手记
│   ├── 多语言语法高亮支持
│   ├── 常见语言代码格式化
│   │   ├── SQL
│   │   ├── JSON
│   │   └── Java
│   ├── 有序/无序列表
│   ├── Markdown 实时预览
│   ├── Markdown 插入图片
│   ├── 导出/批量导出，搜索与全局查找
│   ├── 文档信息（创建/更新时间、字数等）
│   ├── 超链接识别与点击跳转
│   ├── 字体、字号、列表颜色
│   └── 快捷替换面板
│       ├── 侧栏集中提供以下批量文本操作，支持仅处理选中行：
│       ├── 自动保存
│       ├── 去掉空格
│       ├── 去掉空行
│       ├── 去掉Tab(\t)
│       ├── 科学计数法->普通数字
│       ├── 普通数字->科学计数法
│       ├── 普通数字->千分位
│       ├── 千分位->普通数字
│       ├── 下划线命名->驼峰命名
│       ├── 驼峰命名->下划线命名
│       ├── 大写->小写
│       ├── 小写->大写
│       ├── 去掉换行
│       ├── 换行->,
│       ├── 换行->','
│       ├── 换行->","
│       ├── ,->换行
│       ├── ','->换行
│       ├── ","->换行
│       ├── Tab(\t)->换行
│       ├── 按行去重
│       ├── 按行去重并统计出现次数
│       ├── 转义
│       ├── 反转义
│       ├── 按行倒序
│       ├── 按行A->Z排序
│       ├── 按行Z->A排序
│       └── 按拼音排序
├── 时间转换
│   ├── 时间戳转换
│   │   ├── 时间->时间戳(毫秒)
│   │   ├── 时间戳(毫秒)->时间
│   │   ├── 时间戳->时间(秒)
│   │   └── 时间->时间戳(秒)
│   ├── 历史记录
│   ├── 大屏时钟
│   └── 时区选择与快捷时区
├── JSON
│   ├── JSON格式化
│   │   ├── Key 按字母顺序排序
│   │   ├── 忽略 key 大小写
│   │   └── 检查重复 key
│   ├── JSON压缩
│   ├── 导出/批量导出，查找
│   ├── 字体、字号
│   ├── JSON Key Value互转
│   ├── JSON转XML
│   ├── XML转JSON
│   ├── JavaBean转JSON
│   ├── JSON转JavaBean
│   ├── 转义
│   ├── 反转义
│   ├── 通过JsonPath获取JSON数据
│   └── 可视化获取JsonPath
├── 翻译
│   ├── 多语言互译（中/英/日/韩/法/西/德/俄等 20+ 语言，支持自动检测）
│   ├── Google / Bing 翻译源，失败时自动降级
│   ├── 收藏到单词本
│   ├── 单词本
│   │   ├── 搜索、新建、编辑、删除
│   │   └── 重新翻译
│   └── 翻译历史记录
├── Host
│   ├── Host格式化/语法高亮
│   ├── 本机Host管理/查看
│   ├── Host导入/导出
│   └── 搜索与查找/替换
├── HTTP
│   ├── HTTP请求，支持GET/POST/PUT/DELETE/HEAD/PATCH/OPTIONS
│   ├── cURL 导入
│   ├── HTTP Header/Body格式化
│   ├── 请求管理
│   ├── 请求历史记录
│   └── 搜索
├── UA分析
│   ├── User-Agent 解析（浏览器、引擎、操作系统、设备类型/品牌/型号等）
│   ├── 识别移动端 / 爬虫 Bot
│   ├── 预设 UA 快速选择（Chrome、Firefox、Safari、Edge、微信内置浏览器、curl 等）
│   ├── 粘贴 / 清空
│   └── 历史记录
├── 编码转换
│   ├── Native->Unicode
│   ├── Unicode->Native
│   ├── URL编码/解码
│   ├── Native->十六进制
│   ├── 十六进制->Native
│   ├── Native->ASCII（十进制/十六进制字符码）
│   ├── ASCII->Native
│   └── 历史记录
├── 二维码
│   ├── 二维码生成
│   │   ├── 尺寸自定义
│   │   ├── 纠错等级自定义
│   │   └── logo自定义
│   ├── 二维码解析
│   ├── 从剪贴板识别
│   └── 历史记录
├── 加解密/随机
│   ├── 支持国密 SM2 / SM3 / SM4
│   ├── 对称加密/解密
│   │   ├── AES
│   │   ├── DES
│   │   └── SM4
│   ├── 非对称加密/解密
│   │   ├── RSA
│   │   └── SM2（加密/解密、私钥签名、公钥验签）
│   ├── 摘要算法（文件/文本摘要）
│   │   ├── MD5
│   │   ├── SHA1
│   │   ├── SHA256
│   │   ├── SHA384
│   │   ├── SHA512
│   │   └── SM3
│   ├── Base64编码/解码
│   ├── Base32编码/解码
│   ├── 随机UUID生成
│   ├── 随机生成只包含数字/字母/数字字母的字符串，位数自定义
│   ├── 随机生成复杂密码，位数自定义
│   └── 历史记录
├── 计算
│   ├── 四则运算
│   ├── 进制转换
│   ├── 最大公约数
│   ├── 最小公倍数
│   ├── 排列组合数
│   └── 历史记录
├── 网络/IP
│   ├── IP查询
│   ├── 域名查询
│   ├── netstat
│   ├── ping
│   ├── ipv4-Long互相转换
│   ├── WHOIS 查询
│   └── 刷新DNS
├── 调色板
│   ├── 主题颜色/标准颜色
│   ├── 屏幕取色器
│   ├── 自由选色
│   ├── 颜色格式转换
│   ├── 颜色收藏
│   ├── 颜色混合计算（取反、相交、相加、差值、平均）
│   └── 历史记录
├── 图片助手
│   ├── 本地图床
│   ├── 截图
│   ├── 从剪贴板获取 / 复制到剪贴板
│   ├── 图片缩放工具栏（放大/缩小/原始尺寸/适应窗口）
│   ├── 图片Base64编码/解码
│   ├── 图片压缩
│   ├── 图片加水印
│   └── 图片OCR识别（基于 Tesseract）
├── Cron
│   ├── Cron表达式生成
│   ├── Cron表达式解析（支持 Linux 5 段 / Quartz 6、7 段）
│   ├── Cron表达式校验
│   ├── Cron 转自然语言
│   ├── 最近 10 次运行时间
│   ├── Cron表达式收藏
│   ├── 历史记录
│   └── 常用Cron表达式
├── 正则
│   ├── 正则表达式匹配测试
│   ├── 收藏正则表达式
│   ├── 常用正则表达式
│   └── 历史记录
├── Java
│   ├── Java/groovy代码格式化、高亮
│   ├── Java/groovy代码解释执行
│   └── 历史记录
├── 格式化
│   ├── 上传文件格式化
│   │   ├── Nginx 配置文件
│   │   ├── XML
│   │   ├── HTML
│   │   └── Java
│   ├── 粘贴文本直接格式化（Nginx / Java / XML / HTML）
│   └── 历史记录
├── PDF
│   ├── PDF拆分
│   └── PDF合并
├── 环境变量
│   ├── 系统环境变量（表格浏览）
│   ├── Java properties
│   └── 刷新 / 导出
├── 系统信息
│   ├── 基于 OSHI 采集本机系统与硬件信息，首次进入 Tab 或点击刷新时按需加载：
│   ├── 系统（操作系统、计算机、固件、主板等）
│   ├── 处理器
│   ├── 内存
│   ├── 存储
│   └── 网络
├── 配置文件转换
│   ├── Properties->YAML
│   ├── YAML->Properties
│   ├── YAML 校验（语法校验、错误行号定位）
│   ├── YAML 格式化
│   ├── 历史记录
│   ├── JSON->YAML（TODO）
│   └── YAML->JSON（TODO）
├── 文本对比
│   ├── 并排对比（左右滚动同步）
│   ├── 统一差异
│   └── 复制差异
├── Protobuf
│   ├── JSON ↔ Protobuf 二进制互转
│   │   ├── 支持 Hex / Base64 输出
│   │   └── `.proto` 定义格式化
│   ├── Wire Format 解码（无需 `.proto` 定义）
│   ├── Hex / Base64 互转
│   └── 历史记录
└── 应用与设置
    ├── 同步和备份（Git 同步、数据导出）
    ├── 快捷键说明
    ├── 数据文件位置自定义
    ├── 启动时自动检查更新
    ├── SQL 方言设置
    ├── 系统托盘
    ├── 窗口行为
    │   ├── macOS / Windows：点击关闭按钮时隐藏到 Dock / 任务栏，应用继续在后台运行
    │   └── Linux：点击关闭按钮退出应用
    ├── 外观
    │   ├── 多主题风格（Flat Light/Dark、macOS、One Dark、Monokai 等）
    │   ├── 强调色
    │   ├── 主题颜色跟随系统
    │   ├── 窗口颜色沉浸式
    │   ├── 默认最大化窗口
    │   └── 功能 Tab 仅图标模式
    └── 使用习惯
        ├── 功能面板位置（菜单栏上/下/左/右）
        └── 全局字体与字号
```

## 特别感谢

[Hutool](http://hutool.cn/)  
[FlatLaf](https://github.com/JFormDesigner/FlatLaf)  
[vscode-icons](https://github.com/microsoft/vscode-icons)  
[iconfont](https://www.iconfont.cn/)

## 开发温馨提示

多产品的版本号、Git tag、GitHub Release、`Latest` 标记及 CI 隔离规则统一见[多产品发布约定](RELEASE_CONVENTIONS.md)。

各产品使用独立工程，请先阅读上方产品表链接的 README，并在对应目录开发。以下 JDK、IntelliJ IDEA、Maven 和打包说明仅适用于仓库根目录的 MooTool Java。

最低JDK版本要求：**25**<br>
在你开始开发之前, **请按下图设置IntelliJ IDEA**, 然后 **maven clean**:
![considerations](assets/material/gui_build.png)

### 打包与 CI

项目现在支持把打包 JDK 下载并缓存到仓库本地目录：

- JDK 压缩包缓存：`downloads/jdks/`
- 解压后的 JDK：`jdks/<os>/<arch>/home`

下载脚本默认使用 Eclipse Temurin 25；仅复用版本匹配的 JDK。旧缓存请加 `--force` 重新准备。

#### 先准备本地打包 JDK

```bash
python3 scripts/prepare_jdks.py --targets mac-x64
python3 scripts/prepare_jdks.py --targets mac-arm64
python3 scripts/prepare_jdks.py --targets windows-x64
python3 scripts/prepare_jdks.py --targets linux-x64
```

也可以一次性查看全部目标会下载到哪里：

```bash
python3 scripts/prepare_jdks.py --targets all --resolve-only
```

#### 本地打包命令

默认 `mvn clean package` 仍然会使用当前运行 Maven 的 JDK 打一个 macOS universal 包。

对于 `mac-intel`、`mac-apple-silicon`、`windows-x64`、`linux-x64` 这几个 profile，Maven 会在 `validate` 阶段先检查 `jdks/` 下是否已经准备好对应 JDK；如果缺失，会直接失败并提示先执行 `scripts/prepare_jdks.py`，避免打出“假成功”的安装包。

如果要使用仓库内缓存 JDK 打指定平台包：

```bash
mvn clean package -Pmac-intel -Dmaven.test.skip=true
mvn clean package -Pmac-apple-silicon -Dmaven.test.skip=true
mvn clean package -Pwindows-x64 -Dmaven.test.skip=true
mvn clean package -Plinux-x64 -Dmaven.test.skip=true
```

对应产物目录：

- 默认包：`target/`
- Intel Mac：`target/mac-intel/`
- Apple Silicon Mac：`target/mac-apple-silicon/`
- Windows x64：`target/windows-x64/`
- Linux x64：`target/linux-x64/`
