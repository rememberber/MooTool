# Third-party notices

This product copies brand images from the MooTool Electron `next` product (`public/brand/mootool-logo.png`, `src/assets/wx-zanshang.jpg`) and the macOS native `AppIcon.icns` into this directory. Those assets remain MooTool project materials under the MIT license of this repository.

Runtime libraries are resolved from Maven Central at the versions locked in `gradle/libs.versions.toml`, including:

- JetBrains Compose Multiplatform 1.12.0 and Skiko
- Kotlin 2.2.21, kotlinx.coroutines, kotlinx.serialization
- Jackson 2.22.3 for existing data features; Jackson 3.1.10 for MCP SDK runtime
- MCP Java SDK 1.1.1, Reactor 3.8.7; Guava 33.8.0-jre; json-smart 2.5.2
- Bouncy Castle 1.85 and jsoup 1.23.2
- Jayway JsonPath 2.9.0
- SQLite JDBC 3.49.1.0
- RSyntaxTextArea 4.2.0 (BSD-3-Clause)

Their respective licenses apply. This file is not a substitute for the license texts of those artifacts.

Audited macOS ARM runtime coordinates and byte hashes: [inventory](gradle/runtime-inventory/macos-arm64.json), [Gradle lock](gradle/locks/runtime-macos-arm64.lockfile). Candidate inventories on other architectures require separate verification; this list does not claim full runtime license review complete.
