# ADR-008：自动更新清单

> 状态：已采纳  
> 日期：2026-08-17

## 背景

仓库同时维护 Java、Electron 与 Tauri 产品。Tauri Updater 需要平台级静态 `latest.json`，仓库又需要统一入口表达不同产品的状态和历史。直接让 Tauri 读取 Electron 清单或让多个产品共用同一稳定更新 URL，会破坏独立产品边界。

## 决策

采用两层清单：

1. Tauri 客户端固定读取根清单的 `products.next-tauri`，验证名称、状态和专属更新地址。按语义版本筛选比当前版本新的记录并汇总说明。稳定版跳过预发布，预发布版也可升级至稳定版。
2. 从选定标签的 `latest.json` 读取平台、架构和包型对应的签名、大小和 SHA-512。下载后校验三项才可安装。Linux DEB 使用 `linux-x86_64-deb`，AppImage 使用 `linux-x86_64`。同时维护 `next-tauri-updater/latest.json` 供早期客户端使用。
3. 推送 `next-tauri-v{version}` 后先验证四个平台的产物和签名，在草稿中上传全部文件，自动公开该版本并直接调用提升工作流。人工发布事件和手动重试复用同一流程。
4. 提升前校验线上版本、文件大小、摘要、签名文件及公开下载地址。禁止降低更新通道版本，允许重试同一版本。先验证兼容通道已更新，再提交根清单。
5. Tauri Release 始终使用 `--latest=false`，兼容通道只上传清单，不更改仓库全局 Latest。

## 结果

- Java、Electron 和 Tauri 可以独立发布、回滚和演进。
- Draft 或资产不完整的 Release 不会被客户端发现。
- 首次正式提升前，`products.next-tauri.status` 保持 `planned`；首次成功提升后改为 `active`。
- 更新源固定且由 Rust Core 校验，不能由渲染层注入任意端点。
