# Native P5 0.13.0 — 本机验收范围 2026-12-29

## 核心与真实操作

- Full XCTest: 110 discovered, 109 passed, one TLS fixture intentionally skipped in this run (P4 had independently passed its actual synthetic TLS gate). Zero failures. Standalone same-core checks: 80 groups, zero failures.
- PDF UI: actual 36 layouts, actual batch preparation/export, smaller PDFs with selectable text, merge/split/preview/export, original bytes unchanged, duplicate output refused and restart verified.
- PDF: synthetic 2,473,545 bytes → 1,059,139 bytes, target 1,236,772 bytes, reached in two rounds. Tests compare text and page/bookmark structures, custom JPEG/DPI, actual isolated worker, bounded input/output and cancellation. Complex structures preserve original bytes or reject; no representation of arbitrary PDFs as guaranteed lossless or target-achievable.
- OCR: actual English/CoreText generated text, blank image, timeout/cancel; Simplified Chinese, Traditional Chinese and Japanese direct native worker each recognized its expected synthetic phrase. Vision with a single explicit language and private scratch environment; model cache allowance is separate from a strict 256 KiB recognized-text limit. Runtime RSS sampling is not a hard memory cap. No screen or personal photos read.
- Media: actual native image selected OCR, QR generation/recognition/export, batch conversion, source SHA/bytes and no-clobber, legacy private media/crypto not reopened or exported; scoped forget and intentional translation saved. 36 actual three-locale/two-appearance/three-width layouts (1440, 940, 760), restart verified.
- Daily: 126 actual layouts (7 tools × 3 locales × 2 appearances × 3 widths). Native runtime review, before-confirmation no run, cancel, changed variables reject until reviewed again, harmless Python with selected synthetic variables succeeds. Native time-zone roundtrip and DST, URL-safe Base64, exact large integer, regex worker cancellation, real binary file digest, AES/RSA, memory-only per-tab key isolation, ABA stale callback rejection and canonical tray color checks; isolated restart verified.
- The test harness used app-only synthetic content, not system screenshot capture or actual screen sampling, external requests, real credentials or user files. Physical Intel/older macOS/IME/VoiceOver/sleep-wake and production signed updater/rollback remain later gates.

[OCR dark](screenshots/redesign-0.13/media-image-en-US-dark-940.png) · [OCR compact Japanese](screenshots/redesign-0.13/media-image-ja-JP-light-760.png) · [PDF compression](screenshots/redesign-0.13/pdf-compress-zh-CN-dark-1440.png) · [time](screenshots/redesign-0.13/daily-time-zh-CN-light-1440.png) · [crypto compact](screenshots/redesign-0.13/daily-crypto-en-US-dark-760.png) · [color](screenshots/redesign-0.13/daily-colorBoard-en-US-light-940.png)

## ARM candidate and installed-bundle verification

Release configuration, ad-hoc signed (not notarized), ARM app + helper exact architecture with version 0.13.0. Actual DMG: 9,038,422 bytes, SHA-256 `f7863b088633d29f2d4bac04c96e1d12cd28a249a1cc28d6ee0a46fd62af659a`. Read-only mounted DMG, copied app to independent temp directory and detached; app/helper bytes matched build-info, codesign --deep --strict, DMG integrity and embedded resource/worker checks. Actual independent packaged process verified JSON + four formatters, note, text diff, attachment backup/restore, image decoding, Vision OCR, QR, PDF compression and selectable text; standalone helper self-timeout without parent watchdog passed. No installation in Applications or real user workspace.

No public release/tag or production signing configuration.
