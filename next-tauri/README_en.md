# MooTool Next Tauri

**English** · [简体中文](README.md) · [日本語](README_ja.md) · [MooTool](../README.md)

A lightweight desktop developer toolbox, built with Tauri 2, Rust, React and TypeScript. Includes 27 tools, English, Simplified Chinese and Japanese, and installs, stores data and updates independently from Classic and Electron.

## Stable 1.2.1

**1.2.1 fixes a brief flash when switching tools in the sidebar.** The current tool stays visible until the next one appears, even when you click several tools in quick succession.

**1.2.0:** Fully local PDF compression with three presets, custom DPI/JPEG quality, per-file target size, bounded multi-round search, batch size comparison and non-overwriting output. Unmet size targets are reported. Includes the macOS Quick Notes full-document selection fix from 1.1.1.

[Release 1.2.1](https://github.com/rememberber/MooTool/releases/tag/next-tauri-v1.2.1) · [Trilingual release notes](release-notes/1.2.1.md)

| Platform | Installer / download | Installation |
| --- | --- | --- |
| macOS Apple Silicon | [ARM64 DMG](https://github.com/rememberber/MooTool/releases/download/next-tauri-v1.2.1/MooTool-Next-Tauri-1.2.1-mac-arm64.dmg) | Open DMG and drag app to Applications |
| macOS Intel | [x64 DMG](https://github.com/rememberber/MooTool/releases/download/next-tauri-v1.2.1/MooTool-Next-Tauri-1.2.1-mac-x64.dmg) | Open DMG and drag app to Applications |
| Windows x64 | [EXE setup](https://github.com/rememberber/MooTool/releases/download/next-tauri-v1.2.1/MooTool-Next-Tauri-1.2.1-win-x64-setup.exe) | Run installer; portable EXE/ZIP if preferred |
| Linux x64 | [DEB](https://github.com/rememberber/MooTool/releases/download/next-tauri-v1.2.1/MooTool-Next-Tauri-1.2.1-linux-x64.deb) · [AppImage](https://github.com/rememberber/MooTool/releases/download/next-tauri-v1.2.1/MooTool-Next-Tauri-1.2.1-linux-x64.AppImage) | Install with package manager; portable archive if preferred |

Install the matching OS and architecture package. Linux AppImage needs execute permission. Ordinary tools do not require installing Node.js or Rust separately; external runtimes/AI have specific requirements. macOS uses ad-hoc signing without Apple notarization; Windows has no Authenticode signing. Obtain the official package and follow OS security prompts. No need to disable system protections.

## Workspace and first use

- Open tools through the sidebar or command palette; pin and group favorites and detach tools into separate windows. JSON and Quick Notes remain resident after first opening; other clean inactive native views use a maximum three views and two-minute idle expiry. Edited, running, detached and recovering views are protected.
- Choose separate local Vault directories for Quick Notes and JSON. Git panels offer history and file diffs, optional auto-commit and periodic pull. Quick Notes support Markdown preview, image attachments and search.
- HTTP request folders, environment values and origin-bound HTTPS credential references are supported. Explicit saved requests and responses use AES-256-GCM protected by an OS credential-store key. Automatic history is metadata-only and does not restore previous body/headers/cookies or replay a request. Private mode pauses automatic history and draft persistence, and OS variables are masked by default. Locked/unavailable credential stores never fall back to plaintext. Legacy records are not silently deleted; clear intentionally. See [HTTP workspace privacy](doc/http-workspace.md).
- PDF page thumbnails, reorder/rotation/removal and export a new copy; fully local PDF compression (light/standard/high, custom target DPI and JPEG quality, per-file target size with up to ten attempts, batch comparison and non-overwriting copies). Only safely compatible RGB images are recompressed; text, vectors and special images are retained. Encrypted or signed PDFs are unsupported; unmet targets are reported. batch rename presets, bounded regex and reversible preview; command palette processing recipes retain only declared steps, not actual inputs/results.
- Optional external code execution uses locally configured Java/Groovy/Python/Node.js. Java regex mode needs JDK 11 or later.

![Tauri JSON workspace, existing synthetic validation screenshot](tests/e2e/__screenshots__/json-file-inspector-zh-light.png)

[Tool list](doc/feature-baseline.md) · [Idle native view cache](doc/idle-tool-webview-cache.md) · [Platform validation](doc/platform-acceptance.md)

## Migrating and backing up

In Settings → Data & Backup, choose a Java or Electron source and preview migration. Tauri backs up its current data before import and leaves source files intact. Review the import report; configure credentials, Git remotes and global shortcuts separately. Database schema 18 maintains compatibility with older supported backups; full v4 backup includes database, settings, image library, JSON and Quick Notes, and v2/v3 can be restored. Keep backups of earlier data. Encrypted HTTP records depend on the OS credential-store key and may be locked when moved to another machine. No plaintext fallback; saved rename presets are currently outside the general backup.

## AI integration

In Settings → AI integration choose Codex, Claude Code (MCP/Skill) or Cursor (MCP). Node.js **20+ is required for this optional Tauri feature**; use Settings → Runtime Environment to find or select Node. Preview configuration and test the local connection before installing, then reload the AI client. Existing config is backed up; repairs/uninstall are available. Read-only grants for Quick Notes and JSON documents are separate and off by default, can be revoked, and may return authorized content to the requesting client.

## Updates

Automatic checking and silent downloads are enabled by default, preserving explicit opt-outs. Restart installation still requires explicit confirmation and verification against Tauri's independent minisign trust key, checked platform metadata, size and SHA-512 digest. macOS writable installs use a restart helper and retain recoverable app/data backups, with rollback only when safe; Windows/Linux use native installer or package management and do not promise the same rollback semantics. Protected/unsupported installs require manual updates. Old successful update objects are cleaned with bounded rules; unresolved recovery data is preserved. See [restart update security and manual fallback](README.md#重启更新安全边界).

## Development

Node.js 24+, Rust 1.88+ and Tauri platform build dependencies. Linux build targets use Ubuntu 24.04 / PipeWire 1.0; see [platform acceptance](doc/platform-acceptance.md).

```bash
cd next-tauri
npm ci
npm run dev
npm run check:quick
npm run check
```

`npm run test:e2e` runs interactive/visual checks (install Chromium with `npx playwright install chromium` first). `npm run test:native-acceptance` uses isolated profiles for the 27 tools, reparenting and renderer recovery. `npm run release:rehearse` rehearses packaging, and `npm run build:desktop` builds the native executable. See the [release runbook](doc/release-runbook.md) and [detailed Chinese README](README.md).
