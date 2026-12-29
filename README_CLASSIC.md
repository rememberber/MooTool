# MooTool Classic (Java)

**English** · [简体中文](README_CLASSIC_zh_CN.md) · [日本語](README_CLASSIC_ja.md) · [MooTool](README.md)

MooTool Classic (Java/Swing) is the original maintained desktop edition. The normal installer includes its own Java runtime. The development requirements below are not end-user requirements.

## Current stable release: 2.0.2

Retains the original interface, navigation, and tabs. 2.0.2 updates FlatLaf to 3.8.1 and RSyntaxTextArea to 4.2.0, with upstream display and editor fixes and the existing Quick Note line-spacing setting. 2.0.0 improved asynchronous HTTP, Groovy, JSON/YAML, comparison and regex reliability, credential safety, file writes and SQLite exports. 2.0.1 repairs Windows PDF file-handle retention and enables update checking/silent download by default while respecting saved opt-outs. Groovy runs with the current user’s permissions, not inside a security sandbox.

## Download and install

[Release 2.0.2](https://github.com/rememberber/MooTool/releases/tag/v2.0.2)

| Platform | Installer / download | Installation |
| --- | --- | --- |
| macOS Apple Silicon | [DMG](https://github.com/rememberber/MooTool/releases/download/v2.0.2/MooTool-2.0.2-mac-apple-silicon.dmg) · [PKG](https://github.com/rememberber/MooTool/releases/download/v2.0.2/MooTool-2.0.2-mac-apple-silicon.pkg) · [TAR.GZ](https://github.com/rememberber/MooTool/releases/download/v2.0.2/MooTool-2.0.2-mac-apple-silicon.tar.gz) | Open DMG and drag app to Applications; PKG or unpack archive as alternatives |
| macOS Intel | [DMG](https://github.com/rememberber/MooTool/releases/download/v2.0.2/MooTool-2.0.2-mac-intel.dmg) · [PKG](https://github.com/rememberber/MooTool/releases/download/v2.0.2/MooTool-2.0.2-mac-intel.pkg) · [TAR.GZ](https://github.com/rememberber/MooTool/releases/download/v2.0.2/MooTool-2.0.2-mac-intel.tar.gz) | Open DMG and drag app to Applications; PKG or unpack archive as alternatives |
| Windows x64 | [EXE](https://github.com/rememberber/MooTool/releases/download/v2.0.2/MooTool-2.0.2-windows-x64.exe) · [MSI](https://github.com/rememberber/MooTool/releases/download/v2.0.2/MooTool-2.0.2-windows-x64.msi) · [ZIP](https://github.com/rememberber/MooTool/releases/download/v2.0.2/MooTool-2.0.2-windows-x64.zip) | Run EXE/MSI installer; unpack ZIP for portable use |
| Linux x64 | [DEB](https://github.com/rememberber/MooTool/releases/download/v2.0.2/MooTool-2.0.2-linux-x64.deb) · [RPM](https://github.com/rememberber/MooTool/releases/download/v2.0.2/MooTool-2.0.2-linux-x64-1-64.rpm) · [TAR.GZ](https://github.com/rememberber/MooTool/releases/download/v2.0.2/MooTool-2.0.2-linux-x64.tar.gz) | Install with package manager; portable archive if preferred |

macOS packages use ad-hoc signing, not Apple notarization; Windows packages are not Authenticode-signed. Verify the official edition release and respect system security prompts. No need to disable system protections.

## Updates and data protection

Use the in-app Check for updates action. Checking and silent downloads default on; installation requires explicit confirmation. Classic verifies its own Ed25519 metadata and SHA-256, with app/data protection and rollback when safe. Official writable macOS apps and standalone portable Windows/Linux installs can use verified restart replacement; installed or system-managed packages, protected paths and unsupported data layouts use manual updates. Old clients predating the trusted updater need a one-time manual upgrade. See [Classic restart update guide](CLASSIC_RESTART_UPDATE.md), including the seven-day cleanup and recovery boundaries. OTA ZIPs and signatures on the release page are update-only artifacts; use the regular packages above for first installation.

## Screenshots

> Historical Classic screenshots (not a fresh capture of 2.0.2). See each product's README for its UI and acceptance records.

> Main feature screenshots below. Translation, UA analysis, Image assistant, PDF, environment variables, system info, config conversion, Protobuf, and other modules do not have dedicated screenshots yet — open the corresponding tabs after install.

![Quick Note](screen_shoot/quick_note_2_mac.png)

![Quick Note - quick replace](screen_shoot/quick_replace_mac.png)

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

![Theme & appearance](screen_shoot/theme.png)

## MooTool feature map

> This feature map describes MooTool Java. See each product's documentation for implemented features, differences, and planned work.

> Many modules include a **History** sub-tab: search, apply, copy input/output, delete, and clear all.

```text
MooTool
├── Quick Note
│   ├── Multi-language syntax highlighting
│   ├── Common code formatting
│   │   ├── SQL
│   │   ├── JSON
│   │   └── Java
│   ├── Ordered / unordered lists
│   ├── Markdown live preview
│   ├── Insert images in Markdown
│   ├── Export / batch export, search, global find
│   ├── Document info (created/updated time, word count, etc.)
│   ├── Link detection and click-to-open
│   ├── Font, font size, list colors
│   └── Quick replace panel
│       ├── Batch text operations in the side panel (selected lines only):
│       ├── Auto save
│       ├── Trim spaces
│       ├── Remove empty lines
│       ├── Remove tabs (\t)
│       ├── Scientific notation → plain number
│       ├── Plain number → scientific notation
│       ├── Plain number → thousands separator
│       ├── Thousands separator → plain number
│       ├── snake_case → camelCase
│       ├── camelCase → snake_case
│       ├── UPPER → lower
│       ├── lower → UPPER
│       ├── Remove line breaks
│       ├── Line break → comma
│       ├── Line break → ','
│       ├── Line break → ","
│       ├── Comma → line break
│       ├── ',' → line break
│       ├── "," → line break
│       ├── Tab (\t) → line break
│       ├── Deduplicate lines
│       ├── Deduplicate lines and count occurrences
│       ├── Escape
│       ├── Unescape
│       ├── Reverse lines
│       ├── Sort lines A→Z
│       ├── Sort lines Z→A
│       └── Sort by pinyin
├── Time convert
│   ├── Timestamp conversion
│   │   ├── Date/time → timestamp (ms)
│   │   ├── Timestamp (ms) → date/time
│   │   ├── Timestamp (s) → date/time
│   │   └── Date/time → timestamp (s)
│   ├── History
│   ├── Fullscreen clock
│   └── Timezone picker and quick shortcuts
├── JSON
│   ├── JSON format
│   │   ├── Sort keys alphabetically
│   │   ├── Ignore key case
│   │   └── Check duplicate keys
│   ├── JSON minify
│   ├── Export / batch export, find
│   ├── Font and size
│   ├── Swap JSON keys and values
│   ├── JSON → XML
│   ├── XML → JSON
│   ├── JavaBean → JSON
│   ├── JSON → JavaBean
│   ├── Escape
│   ├── Unescape
│   ├── Get JSON via JSON Path
│   └── Visual JSON Path picker
├── Translation
│   ├── 20+ languages with auto-detect (Chinese, English, Japanese, Korean, French, Spanish, German, Russian, …)
│   ├── Google / Bing translators with automatic fallback
│   ├── Save to word book
│   ├── Word book
│   │   ├── Search, create, edit, delete
│   │   └── Retranslate
│   └── Translation history
├── Host
│   ├── Host formatting / syntax highlight
│   ├── Manage / view system hosts
│   ├── Import / export hosts
│   └── Search, find & replace
├── HTTP
│   ├── HTTP requests: GET/POST/PUT/DELETE/HEAD/PATCH/OPTIONS
│   ├── Import cURL
│   ├── Format HTTP header/body
│   ├── Request management
│   ├── Request history
│   └── Search
├── UA analysis
│   ├── Parse User-Agent (browser, engine, OS, device type/brand/model, …)
│   ├── Detect mobile / bot crawlers
│   ├── Preset UAs (Chrome, Firefox, Safari, Edge, WeChat in-app browser, curl, …)
│   ├── Paste / clear
│   └── History
├── Encode / decode
│   ├── Native → Unicode
│   ├── Unicode → Native
│   ├── URL encode / decode
│   ├── Native → hex
│   ├── Hex → Native
│   ├── Native → ASCII (decimal/hex code points)
│   ├── ASCII → Native
│   └── History
├── QR code
│   ├── Generate QR code
│   │   ├── Custom size
│   │   ├── Custom error correction level
│   │   └── Custom logo
│   ├── Decode QR code
│   ├── Read from clipboard
│   └── History
├── Crypto / random
│   ├── Supports Chinese national crypto SM2 / SM3 / SM4
│   ├── Symmetric encrypt/decrypt
│   │   ├── AES
│   │   ├── DES
│   │   └── SM4
│   ├── Asymmetric encrypt/decrypt
│   │   ├── RSA
│   │   └── SM2 (encrypt/decrypt, sign, verify)
│   ├── Digest (file/text)
│   │   ├── MD5
│   │   ├── SHA1
│   │   ├── SHA256
│   │   ├── SHA384
│   │   ├── SHA512
│   │   └── SM3
│   ├── Base64 encode/decode
│   ├── Base32 encode/decode
│   ├── Random UUID
│   ├── Random numeric/alpha/alphanumeric strings (custom length)
│   ├── Random strong passwords (custom length)
│   └── History
├── Calculator
│   ├── Arithmetic
│   ├── Base conversion
│   ├── Greatest common divisor
│   ├── Least common multiple
│   ├── Permutations & combinations
│   └── History
├── Network / IP
│   ├── IP lookup
│   ├── Domain lookup
│   ├── netstat
│   ├── ping
│   ├── IPv4 ↔ long conversion
│   ├── WHOIS lookup
│   └── Flush DNS
├── Color board
│   ├── Theme / standard palettes
│   ├── Screen color picker
│   ├── Free-form color pick
│   ├── Color format conversion
│   ├── Favorite colors
│   ├── Color ops (invert, intersect, add, difference, average)
│   └── History
├── Image assistant
│   ├── Local image host
│   ├── Screenshot
│   ├── Clipboard import / export
│   ├── Zoom toolbar (in/out/original/fit)
│   ├── Image Base64 encode/decode
│   ├── Image compression
│   ├── Image watermark
│   └── Image OCR (Tesseract)
├── Cron
│   ├── Cron expression builder
│   ├── Parse cron (Linux 5-field / Quartz 6–7 field)
│   ├── Validate cron
│   ├── Cron to natural language
│   ├── Next 10 run times
│   ├── Favorite cron expressions
│   ├── History
│   └── Common cron examples
├── Regex
│   ├── Regex match test
│   ├── Favorite regex
│   ├── Common regex patterns
│   └── History
├── Java
│   ├── Java/Groovy format & highlight
│   ├── Java/Groovy interpret & run
│   └── History
├── Reformat
│   ├── Format uploaded files
│   │   ├── Nginx config
│   │   ├── XML
│   │   ├── HTML
│   │   └── Java
│   ├── Paste & format (Nginx / Java / XML / HTML)
│   └── History
├── PDF
│   ├── Split PDF
│   └── Merge PDF
├── Environment
│   ├── System environment variables (table)
│   ├── Java properties
│   └── Refresh / export
├── System info
│   ├── Collects local system/hardware info via OSHI; loads on first visit or refresh:
│   ├── System (OS, computer, firmware, motherboard, …)
│   ├── CPU
│   ├── Memory
│   ├── Storage
│   └── Network
├── Config conversion
│   ├── Properties → YAML
│   ├── YAML → Properties
│   ├── YAML validate (syntax & line numbers)
│   ├── YAML format
│   ├── History
│   ├── JSON → YAML (TODO)
│   └── YAML → JSON (TODO)
├── Text diff
│   ├── Side-by-side diff (sync scroll)
│   ├── Unified diff
│   └── Copy diff
├── Protobuf
│   ├── JSON ↔ Protobuf binary
│   │   ├── Hex / Base64 output
│   │   └── Format `.proto` definitions
│   ├── Decode wire format (no `.proto` required)
│   ├── Hex / Base64 conversion
│   └── History
└── App & settings
    ├── Sync & backup (Git sync, data export)
    ├── Keyboard shortcuts
    ├── Custom data directory
    ├── Automatic update check and silent download (default on; confirm install)
    ├── SQL dialect
    ├── System tray
    ├── Window behavior
    │   ├── macOS / Windows: close button hides to Dock/taskbar; app keeps running
    │   └── Linux: close button quits the app
    ├── Appearance
    │   ├── Many themes (Flat Light/Dark, macOS, One Dark, Monokai, …)
    │   ├── Accent color
    │   ├── Follow system accent
    │   ├── Immersive window background
    │   ├── Maximize on startup
    │   └── Tab icons only mode
    └── Layout
        ├── Panel position (top/bottom/left/right)
        └── Global font & size
```

## Developer notes

See the [multi-product release conventions](RELEASE_CONVENTIONS.md) for version, Git tag, GitHub Release, `Latest`, and CI isolation rules.

The JDK, IntelliJ IDEA, Maven and packaging instructions below apply only to Classic at the repository root.

Minimum JDK: **25**<br>
Before you start, **configure IntelliJ IDEA as shown below**, then run **maven clean**:
![considerations](assets/material/gui_build.png)

### Packaging & CI

Packaging JDKs can be downloaded and cached locally:

- JDK archives: `downloads/jdks/`
- Extracted JDKs: `jdks/<os>/<arch>/home`

The download script uses Eclipse Temurin 25 and reuses only a matching JDK. Add `--force` to replace an older cache.

#### Prepare local packaging JDKs

```bash
python3 scripts/prepare_jdks.py --targets mac-x64
python3 scripts/prepare_jdks.py --targets mac-arm64
python3 scripts/prepare_jdks.py --targets windows-x64
python3 scripts/prepare_jdks.py --targets linux-x64
```

Resolve all download targets:

```bash
python3 scripts/prepare_jdks.py --targets all --resolve-only
```

#### Local package commands

Default `mvn clean package` uses your current JDK and builds a macOS universal package.

Profiles `mac-intel`, `mac-apple-silicon`, `windows-x64`, and `linux-x64` validate cached JDKs under `jdks/` during `validate`; run `scripts/prepare_jdks.py` first or the build fails fast.

Package for a specific platform using cached JDKs:

```bash
mvn clean package -Pmac-intel -Dmaven.test.skip=true
mvn clean package -Pmac-apple-silicon -Dmaven.test.skip=true
mvn clean package -Pwindows-x64 -Dmaven.test.skip=true
mvn clean package -Plinux-x64 -Dmaven.test.skip=true
```

Output directories:

- Default: `target/`
- Intel Mac: `target/mac-intel/`
- Apple Silicon Mac: `target/mac-apple-silicon/`
- Windows x64: `target/windows-x64/`
- Linux x64: `target/linux-x64/`
