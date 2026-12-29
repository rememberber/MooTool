# Precision Workspace Design Lab

Approved on 2026-12-29. This is the actual JavaFX visual/interaction sample, not the application entry point and not an installable release. Uses the product's existing JsonEngine and RichTextFX. Contents of notes and JSON are synthetic; every run creates a separate temporary directory. It never opens regular FX profiles, app preferences, Vaults or credentials, and does not check for updates.

```bash
export JAVA_HOME="$(/usr/libexec/java_home -v 25)" # macOS example; select JDK 25 on other hosts
./mvnw clean verify
./design-lab/run.sh
./design-lab/run.sh --capture
```

Capture mode renders eight real 1280×820 scenes, plus format, compress, invalid JSON and local note-save/residency checks. It is not the production test suite. Production integration must use existing ProductIdentity/AppPaths/DocumentSession/EditorHost and i18n, async I/O, safe saves, limits, accessibility, and proper integration tests; do not copy hardcoded design-lab behavior as product architecture. The P1 gate includes matching the approved concept in all locales and layouts and retaining the approved dark and light visuals.
