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

Audited runtime coordinates and byte hashes: [macOS ARM64](gradle/runtime-inventory/macos-arm64.json), [Linux x64](gradle/runtime-inventory/linux-x64.json), [Windows x64](gradle/runtime-inventory/windows-x64.json), and their [platform Gradle locks](gradle/locks/). The [P7 runtime inventory](docs/precision-studio/evidence/p7/runtime-audit.json) records exact direct or inherited Maven POM license declarations for the 158-coordinate union and indexed OSV query results. Local embedded notice filenames are recorded where artifacts are present; platform-native license texts, JDK/system/build dependencies and redistribution obligations still need the separate final release review. Intel macOS is not yet audited or part of this candidate scope.
