# MooTool Next Electron

**English** · [简体中文](README_zh_CN.md) · [日本語](README_ja.md) · [MooTool](../README.md)

The currently recommended full-featured developer toolbox, built with Electron, Vite, React and TypeScript. Independent installation, data and updates from Classic and Tauri.

## Stable release 1.5.1

[Release 1.5.1](https://github.com/rememberber/MooTool/releases/tag/next-electron-v1.5.1) · [Release notes (EN/中文/日本語)](release-notes/1.5.1.md)

| Platform | Installer / download | Installation |
| --- | --- | --- |
| macOS Apple Silicon | [ARM64 DMG](https://github.com/rememberber/MooTool/releases/download/next-electron-v1.5.1/MooTool-Next-Electron-1.5.1-mac-arm64.dmg) | Open DMG and drag app to Applications |
| macOS Intel | [x64 DMG](https://github.com/rememberber/MooTool/releases/download/next-electron-v1.5.1/MooTool-Next-Electron-1.5.1-mac-x64.dmg) | Open DMG and drag app to Applications |
| Windows x64 | [EXE setup](https://github.com/rememberber/MooTool/releases/download/next-electron-v1.5.1/MooTool-Next-Electron-1.5.1-win-x64-setup.exe) · [Portable EXE](https://github.com/rememberber/MooTool/releases/download/next-electron-v1.5.1/MooTool-Next-Electron-1.5.1-win-x64-portable.exe) | Run installer; portable EXE/ZIP if preferred |
| Linux x64 | [DEB](https://github.com/rememberber/MooTool/releases/download/next-electron-v1.5.1/MooTool-Next-Electron-1.5.1-linux-x64.deb) · [AppImage](https://github.com/rememberber/MooTool/releases/download/next-electron-v1.5.1/MooTool-Next-Electron-1.5.1-linux-x64.AppImage) | Install with package manager; portable archive if preferred |

The official release covers Apple Silicon and Intel macOS, Windows x64 and Linux x64. Choose DMG for macOS first install, not OTA ZIP or signature assets. Linux AppImage requires execute permission; DEB uses the package manager. Installed ordinary tools use the bundled runtime. macOS ad-hoc signing is not Apple notarization; Windows packages have no Authenticode signature. Follow the OS prompts and do not disable system protections.

## Start using MooTool

- Open a tool or press Cmd/Ctrl+K to find commands. JSON Workspace and Quick Notes stay resident after first open; clean inactive views are bounded and evicted, while edited, detached and busy views remain protected.
- Save documents and optionally configure each local Vault/Git directory. Use the data/backup settings to preview supported Classic data migration and back up your existing data before importing.
- For HTTP, select a folder/environment and use origin-bound references. Explicit saved request content uses OS-backed encryption; automatic history stores metadata only. Since 1.5.1, **Settings → Data & Backup → Privacy & automatic records → Private mode** is off by default; enabling it pauses supported automatic histories and temporary drafts. It preserves existing records, explicit saves and file/Git workflows, and does not anonymize or stop network traffic. [What private mode does](doc/privacy-mode.md#english).
- Create local processing workflows, preview batch rename rules (including bounded regular expressions), or organize PDF pages into a new copy. Input/output of saved workflows is not stored.
- Open Settings → AI integration to configure Codex, Claude Code or Cursor. No separate Node.js is required for the bundled AI runtime. Note/JSON vault read grants are off by default; one-click installation requires a permanent install location.

Representative existing screenshot (earlier documentation capture, not new runtime acceptance).

![Electron JSON workspace, existing documentation capture](doc/screenshots/p7-json-1440-light.png)

[More example screenshots](doc/screenshots/) · [HTTP privacy](doc/http-workspace.md) · [Tool view lifecycle](doc/tool-view-cache.md)

## Updates

Automatic checking and silent downloads are enabled by default. Existing explicit opt-outs are preserved. Installation requires confirmation; signed metadata, package hash and supported installation location are checked first. Writable macOS apps, the supported Windows portable EXE and Linux AppImage can perform restart replacement and safe rollback where applicable. Windows NSIS and Linux DEB follow manual/system-managed installation. No update overwrites Classic or Tauri. Old-app and update-directory cleanup is bounded and preserves recovery data. See [independent update behavior and recovery](doc/update-products-and-assets.md).

## Development and detailed workflows

Use Node.js 24 (the release workflow uses Node 24), npm and the repository lockfile. Run the commands below from the repository root. For macOS source OCR development install Xcode Command Line Tools; for Windows/Linux source OCR see [optional components](doc/optional-components.md). These are development requirements, not first-install requirements.

## Design Direction

Historical design direction for the shared workspace:

- light, native-feeling sidebar with hidden-inset traffic lights
- quiet 1px separators and low-contrast hover states
- large central workspace with generous empty space
- rounded command/input surface as the primary interaction area
- icon-first navigation with restrained labels
- renderer kept separate from local system capabilities

## Commands

```bash
cd next
npm ci
npm run dev
npm run typecheck
npm run build
```

## Open files from the operating system

Installed builds advertise MooTool as an **Open With** candidate for JSON/JSONC, TXT/LOG, Markdown, XML, YAML, HTML, JavaScript, TypeScript, Java, Python and SQL files. Choose MooTool as the default application through the operating system:

- **macOS:** install in Applications, select a file in Finder → Get Info → Open with → MooTool → Change All.
- **Windows:** install the NSIS build, then use Open with → Choose another app → MooTool Next Electron → Always, or Settings → Apps → Default apps. Portable builds do not register file types.
- **Linux:** install the deb build and choose MooTool in the file manager's Open With / default application settings. AppImage requires desktop integration before it appears there.

Opening a supported file brings MooTool forward and asks whether to **add to Quick Notes**, **add to the JSON workspace**, or cancel. Each import creates a separate copy, automatically numbers duplicate names, and opens the result. Editing the copy never writes back to the source. Quick Notes retain the source syntax; the JSON workspace accepts the original text, including incomplete JSON that needs repair. Several files are handled in order, including requests received during startup or while MooTool is already running.

Text imports support UTF-8 and BOM-marked UTF-16 up to 20 MB. Binary, unsupported, missing, or unreadable files produce an error without blocking later files. File associations are part of the packaged application; `npm run dev` alone does not register them or change system defaults.

## Developer command palette

Press **Cmd+K** on macOS or **Ctrl+K** on Windows/Linux inside the main MooTool window, or click the sidebar search button. The palette searches both tool pages and executable actions. Use arrow keys to select an entry and Enter to run it. Tool-name searches retain tool pages as the first result.

Actions preview their result before copying. Enter on **Copy result** or click the button to update the clipboard; Esc returns to search, and another Esc closes the palette. Clipboard text is read only when you execute a text action without an inline argument. Opening or searching the palette does not read the clipboard.

| Action | Inline command example |
| --- | --- |
| Generate UUID v4 | `uuid` |
| Timestamp to date in the system timezone | `timestamp 1728000000` or `时间戳 1728000000000` |
| Format / minify JSON | `json {"a":1}` / `json minify {"a":1}` |
| Base64 encode / decode UTF-8 text | `base64 encode hello` / `base64 decode aGVsbG8=` |
| URL encode / decode UTF-8 text | `url encode hello world` / `url decode hello%20world` |
| Deduplicate lines in their original order | `deduplicate` or `按行去重` (uses clipboard text) |

Text actions accept up to 100,000 characters. Invalid JSON, duplicate JSON keys, malformed Base64, invalid UTF-8 Base64 output, and malformed URL percent escapes show errors without modifying the clipboard. The input and output are kept only for the current palette session. The palette runs locally and does not send text to an AI service.

Action metadata and execution live in `src/app/actionRegistry.ts`, separately from page navigation in `toolRegistry.ts`. Implementations load on demand and reuse the existing JSON, time, encoding and Quick Note transformation functions.

### Pinned and recent actions

With an empty search query, the palette groups **Pinned actions**, **Recently run**, **All actions**, and **Tools**. Select an action with arrow keys and click **Pin action**, or pin it from its result preview. Pinned actions appear in the order they were added; the remaining sections exclude duplicates. **Unpin action** removes the pin. Successful execution records up to five distinct recent actions, with repeat executions moved to the front. **Clear recent actions** clears that list while preserving pins.

Pins and recent actions survive restarts. Persistence stores validated action IDs and their order only; it does not store command arguments, clipboard text, previews, or generated results. Re-running a recent action reads the current clipboard when text is needed. Failed or superseded executions are not recorded.

The tray **Quick Actions** submenu follows the pinned list. With no pins, it offers **Generate UUID**, **Format JSON**, and **Base64 decode**. Selecting an entry restores the main window and executes the action into a preview; copying remains explicit. A newer quick action replaces an in-flight request, and its predecessor cannot overwrite the new preview or recent order.

The shared metadata and persistence rules live in `src/shared/contracts/commandPalette.ts`; the main process validates operations and owns storage and tray refresh. `tests/electron/command-preferences.spec.ts` covers pinning/unpinning, recent ordering and clearing, payload exclusion, quick-action dispatch above docked tools, repeated dispatch, stale results, failures and restart persistence.

### Global shortcut and tray access

Open **Settings → Keyboard Shortcuts → Global command palette** to enable a system-wide shortcut. It is **off by default**, including when upgrading existing installations. The default combination is **Cmd+Shift+Space** on macOS and **Ctrl+Shift+Space** on Windows/Linux. Enter a custom combination such as `Ctrl+Alt+Space`, then save; enabling, disabling and changing the combination take effect immediately. The settings page reports registration status, rejects invalid combinations and conflicts with built-in search/settings/editor shortcuts, and offers retry when the operating system rejects registration.

The shortcut works while MooTool runs in the background. It restores a hidden or minimized main window and opens the same command palette above any docked tool. The tray menu also provides **Command Palette…**. Disabling the shortcut, changing the combination, or quitting releases only the shortcut owned by this feature. It does not alter other apps or register a clipboard watcher.

Linux packages set `desktopName` and `linux.syncDesktopName` to align the installed desktop entry with the Electron app identity used by the Wayland global-shortcut portal. Wayland availability depends on the desktop portal and installation of that desktop entry; some desktops may show their own consent dialog. See the [Electron globalShortcut documentation](https://www.electronjs.org/docs/latest/api/global-shortcut#usage-on-linux). Windows and Linux runtime acceptance remain to be performed; the desktop tests run on macOS.

Implementation: `electron/main/globalCommandShortcut.ts` owns registration and cleanup; `src/shared/contracts/shortcuts.ts` validates combinations consistently in the renderer and main process. `tests/electron/global-shortcut.spec.ts` covers actual registration, simulated callback dispatch to restore hidden/minimized windows, registration failure/retry, persistence after restart and release on disable.

Validation: `npm run check`; `npx playwright test tests/electron/command-palette.spec.ts` covers keyboard navigation, preview/copy, clipboard isolation, invalid input, stale async results, compact layout, and light/dark themes.

Opening the palette above a native tool view transfers keyboard focus back to the main renderer after removing the tool view; the search input focuses once that handoff is ready. `tests/electron/command-palette-focus.spec.ts` verifies the in-app menu accelerator path from a docked editor, the sidebar shortcut, and a detached tool window, routing typing and arrow/Enter/Escape keys to the WebContents that actually owns native focus. Global-shortcut tests also check native focus before filling the input when restoring hidden/minimized windows.

## Calculator floating-point conversion

In **Calculator → Base conversion**, hexadecimal fractions convert exactly to decimal (for example, `A.F` → `10.9375`, or `-0xA.F` → `-10.9375`). Binary fractions and optional `0x` / `0b` prefixes are supported too. Integer precision is preserved with BigInt. Reverse conversions support fractions that terminate in the target base; repeating fractions report an error instead of rounding.

The separate **IEEE 754 floating point: HEX → DEC** section decodes 32-bit single-precision or 64-bit double-precision hexadecimal encodings. Select big-endian or little-endian byte order and enter exactly 8 or 16 hex digits, optionally with a `0x` prefix or spaces between bytes. For example, 32-bit big-endian `3F800000` and little-endian `00 00 80 3F` both produce `1.0`. Negative zero, subnormal numbers, Infinity and NaN are supported. Results use JavaScript's decimal representation of the decoded value; integral results include `.0`. Inputs, format, byte order and results survive restart, and successful conversions use the calculator's existing history.

Validation: `npm run test -- src/features/calculator/calculatorTools.test.ts` and, after building, `npx playwright test tests/electron/calculator-float.spec.ts`.

## Batch Rename

**Batch Rename** is available in the daily tools group and command-palette search (`rename` / `重命名`). Choose up to 500 regular files, set literal replacement, prefixes/suffixes or numbering, preview names/conflicts, then explicitly execute. The final extension is preserved by default. Changing rules or selection requires another preview.

The latest batch can be undone after restarting the app. Failed operations attempt rollback and retain a recovery journal when restoration cannot finish. Existing destination files are not overwritten. Requires a writable filesystem with hard-link support; it does not rename directories. Since 1.5.0, bounded regular-expression replacements and named presets are supported (preview validation still required). See [Batch Rename boundaries and verification](doc/batch-rename.md).

## Batch Image Resize

In **Image Assistant**, select library images and choose **Resize**. Use a preset or enter pixel dimensions (one side may be left empty), choose proportional fit, centered fill/crop, or stretch, and review each image's actual output size before processing. Shrink-only and keeping originals are enabled by default. Outputs support PNG and JPEG, report per-image progress/failures, and can be cancelled between images. New outputs receive numeric suffixes on name conflicts, including format conversions that would collide with another source. See [Image resize behavior and verification](doc/image-resize.md).

## Clipboard Conversion

The command palette includes **Rich text to Markdown**, **Table to JSON**, **Clipboard plain text**, and **Clipboard HTML source**. Actions read the clipboard only when executed, preview text without rendering copied HTML, and require a separate copy or save click. Every text preview can be saved through the native dialog as `.txt`, `.md`, `.json`, or `.html`; JSON saves require valid JSON. Table conversion keeps all values as strings and uses the first row as unique column names. See [Clipboard conversion boundaries and verification](doc/clipboard-actions.md).

## Image and Screenshot OCR

**Image Assistant → Recognize text** extracts text from the current image. **Screenshot OCR** opens the existing region selector and keeps the capture in the recognition preview. Start recognition, edit the result, then explicitly copy or save text. Recognition can be cancelled and does not modify the original image or automatically write the clipboard. macOS 13+ uses local Apple Vision and bundles no OCR model. Windows/Linux published x64 installers use an isolated CPU PP-OCRv6 small process covering Simplified Chinese, Traditional Chinese, English and Japanese. On first use, confirm the component download, wait for verification, then restart the app. Components are cached in the user data directory and subsequent recognition works offline without Python. macOS source builds need Xcode Command Line Tools; Windows/Linux source development needs `npm run ocr:prepare`; source backend architecture support is not a promise of public ARM installers.. Installer builds generate a separate, verified OCR release asset. See [OCR behavior](doc/image-ocr.md), [PP-OCR packaging](doc/ppocr-backend.md) and [package size and optional components](doc/optional-components.md).

## Quick File Preview

Open **Quick File Preview** in the daily tools group or search for `peek` / `preview` / `预览`. Drop or choose a batch of up to 100 files, then switch using the list, previous/next buttons, or Left/Right outside text controls. Text and JSON reuse the read-only code editor; JSON formatting preserves number tokens and duplicate keys. Images support fit/actual size/zoom, and PDF pages render locally with page selection and zoom. Every new selection replaces the batch; source files are never modified and preview contents are not added to history. See [formats, limits and verification](doc/file-preview.md).

Use **Cmd+F / Ctrl+F** to find literal text in the current text/JSON preview, with case/whole-word options and previous/next navigation. Returning to a file in the same batch restores its encoding, editor position, find settings, image zoom or PDF page/zoom. Cached settings are cleared with the batch and do not retain file contents or PDF workers.

## Developer translation

- **Split identifier** turns `getHTTPResponse` / `user_id` into words before translation.
- For a short English translation, **Copy name** offers camelCase, PascalCase, snake_case, UPPER_SNAKE_CASE and kebab-case. The preview shows exactly what will be copied.
- Google and Bing retain automatic translation and mutual fallback.
- **DeepL** uses your own API key: save it in **Settings → Tool Defaults → DeepL API key settings**, select DeepL, then click **Translate**. The key is stored through Electron safeStorage and read only in the main process; it is not included in translation history or ordinary settings. A Free key ending in `:fx` selects the Free endpoint; other keys select Pro. DeepL requests are explicit and never automatically fall back to another engine. Long input is split into bounded requests, so retrying a partially failed translation may consume quota again.

The engine registry and adapters live in `electron/main/translation/`; shared UI capabilities live in `src/shared/contracts/translationEngines.ts`. The implementation follows the [DeepL text API](https://developers.deepl.com/api-reference/translate/request-translation) and [authentication documentation](https://developers.deepl.com/docs/getting-started/auth). Developer naming interactions were inspired by [TranslationPlugin](https://github.com/YiiGuxing/TranslationPlugin).

## AI integration (MCP / Skill)

Available since **1.2.0**, AI integration connects local clients to MooTool's bundled runtime. Tools work with the MooTool window closed and do not require a separate Node.js installation.

| Client | MCP | Standalone Skill |
| --- | --- | --- |
| Codex | Yes | Yes |
| Claude Code | Yes | Yes |
| Cursor | Yes | Not offered by this installer |

Other clients supporting local stdio MCP can use **Copy MCP configuration**. Generated executable paths are for clients running on the same machine.

### Quick start

1. Install MooTool at a permanent location: move the macOS app into Applications, use the Windows installer, or install the Linux deb. AppImage, Windows portable and macOS App Translocation runtimes cannot be registered.
2. Open **Settings → AI integration**, choose a client and **MCP**, **Skill**, or **MCP + Skill**, then review the destinations and generated content.
3. Click **Install in one click**. MooTool tests the server and a sample tool call before writing configuration, and backs up existing files. **Test connection** also verifies the runtime on demand.
4. Restart the AI client or reload MCP / Skills, enabling the tools if prompted. Try “Use MooTool to format this JSON and sort its keys.” To use saved content, first enable the corresponding read-access switch in MooTool.

A standalone Skill includes instructions and the installed runtime command. If MCP is unavailable, it discovers schemas with `--list` and calls tools through `--call`; it supports the same tools and vault access grants.

### Available tools

| Tool | Capability |
| --- | --- |
| `mootool_json_format` | Format/minify JSON, sort keys and detect duplicate keys |
| `mootool_json_query` | JSONPath queries with script evaluation disabled |
| `mootool_encode` | Base64, URL, hexadecimal and Unicode encoding/decoding |
| `mootool_timestamp` | Timestamp/date conversion with timezone and seconds/milliseconds options |
| `mootool_diff` | Text comparison and unified diffs |
| `mootool_hash` | MD5, SHA-1, SHA-256/384/512 text digests |
| `mootool_uuid` | Generate UUID v4 values |
| `mootool_notes_search` / `mootool_notes_read` | Search and read authorized Quick Notes |
| `mootool_json_documents_search` / `mootool_json_documents_read` | Search and read authorized JSON documents |

### Read-only vault access

Document access is **off by default**. Enable **Allow reading Quick Notes** and **Allow reading JSON documents** separately in AI integration settings; the page shows each granted directory. Grants apply to all local clients using this MooTool runtime. Disabling a grant takes effect on the next call, and changing a vault location revokes access.

Search by title, relative path or content, then read a returned path with pagination. Tools exclude hidden files, symbolic links and files ignored by the vault root's `.gitignore`; they do not create or modify documents. Search returns up to 50 entries per page, reads return up to 50,000 characters per page, and files are limited to 2 MB. If search reports `truncated`, narrow the query rather than treating the results as exhaustive.

### Repair, update and uninstall

The page reports whether each integration is installed, missing, needs repair, or conflicts with user edits. After moving/updating MooTool or losing an installed Skill file, use **Repair / update** from the current app location. User-modified entries are preserved; save or adjust conflicting custom content before proceeding.

**Uninstall selected integration** removes only the managed MCP entry and/or Skill files for the chosen client and mode. Other configuration and user files remain available, and removing one client does not revoke vault grants used by other clients. Existing files are backed up before changes; incomplete changes are rolled back where possible.

See the [AI integration guide](doc/mootool-ai-integration.md) for configuration paths, limits, backup behavior, CLI details and the 1.2.0 acceptance record, including [actual Codex tool-call events](doc/verification/ai-codex-1.2.0.json).

## Releases

- Release convention: [`RELEASE_CONVENTIONS.md`](../RELEASE_CONVENTIONS.md)
- Update manifest and asset selection: [`doc/update-products-and-assets.md`](doc/update-products-and-assets.md)
- Write one source file per version under `release-notes/{version}.md` before pushing `next-electron-v{version}`.
- `.github/workflows/next-build-installers.yml` validates the tag, package version, release notes, installers, and updater metadata before publishing.

交互与键盘：弹窗焦点、持久错误提示、JSON 空状态、PDF 结果操作和 Esc 设置见 [弹窗、提示与任务反馈](doc/usability-and-keyboard.md)。

性能与恢复：大文本计算、PDF 后台任务、按需加载和崩溃恢复的边界与验证见 [后台计算与工具恢复](doc/performance-and-recovery.md)。

Tool pages live under `src/features/*`. Filesystem, storage, shell and OS capabilities are exposed through `electron/preload`; the independent MCP entry lives under `electron/mcp`.

### 窗口材质与顶部操作栏

“设置 → 外观 → 窗口材质”提供自动、实色、毛玻璃和 Liquid Glass。
自动模式在 macOS 26+ 尝试可选的 `electron-liquid-glass` 原生扩展，加载或挂载失败回退为 Electron vibrancy；较早 macOS 使用 vibrancy，Windows/Linux 使用实色。
系统减少透明度、高对比度或强制颜色偏好优先使用实色，并在运行期间响应变化。

材质选择在下次启动生效：原生扩展没有公开的移除接口，因此不为切换材质重建窗口，也不影响未保存编辑器和可拆卸工具视图。
侧栏通过浅色 0.4 / 深色 0.5 的背景 alpha 与平滑明度渐变显露材质，正文和按钮不降低 opacity；工具内容区和辅助窗口保持实色。主窗口和独立工具窗口保留各工具的沉浸式顶部，不额外增加标题栏；独立窗口默认显示原生红绿灯，仅在现有工具栏左侧预留安全区，关闭仍收回工具。
设置页显示当前实际材质、降级原因与待重启提示。侧栏状态规则集中在 `src/shared/styles/sidebar.css`，主题通过变量定制，避免重复覆盖。

原生扩展作为 macOS 可选依赖安装，打包时解包其原生二进制。验证：`npm run check`，以及 `npx playwright test tests/electron/window-material.spec.ts tests/electron/tool-windows.spec.ts`。

实现说明与打包验证见 [窗口材质与窗口布局](doc/window-material-and-chrome.md)。

## Workflows and privacy (1.5.0)

Open the command palette and choose **Workflows** to build a reusable sequence of up to 8 local text transforms. JSON Pointer extraction preserves numeric tokens and never evaluates code. Save rules, not inputs or results; explicitly preview and copy. JSON Workspace and Quick Note remain in memory once opened. Other clean idle native views use the bounded cache described in [Tool view lifecycle](doc/tool-view-cache.md).

Since 1.5.1, in **Settings → Data & Backup → Privacy & automatic records**, private mode (off by default, existing preferences retained) pauses supported automatic history and temporary draft writes. It does not delete prior records, block explicit saves, encrypt files or prevent network requests. You can separately configure the history limit and clear older records/drafts. See [privacy mode details](doc/privacy-mode.md#english). Environment-variable tables mask values by default, with scoped redacted export. HTTP requests use folders, named environment profiles, origin-bound credential references, metadata-only automatic history and protected explicit persistence. A history summary may open a linked current saved request; it does not restore the old request/response or replay a send. Older entries remain until explicitly removed. When secure OS storage is unavailable or locked, protected saves fail closed; there is no plaintext fallback. See [HTTP workspace and privacy](doc/http-workspace.md).

PDF page organization saves a new PDF without changing the source. The development checkout also includes [local PDF compression](doc/pdf-compression.md#english): target-size search, presets/custom DPI and JPEG quality, batch output and page-by-page before/after comparison. Batch Rename adds bounded regex preview and named rule presets while keeping conflict checks and undo.

Release targets run `npm run test:product` after building (macOS ARM, Windows and Linux via Xvfb), then perform the existing packaged AI/OCR acceptance. The focused suite checks cache retention and draft recovery, privacy, HTTP, PDF, rename, compact UI and saved processing workflows with isolated test profiles.
