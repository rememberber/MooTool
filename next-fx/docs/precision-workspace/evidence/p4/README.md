# P4 — engineering acceptance, layout and runtime evidence
These are rendered production layout scenes using isolated synthetic profiles (not all screenshots show completed results). Four widths, three languages and two themes were exercised, 168 combinations, plus translation collection tabs. The code runtime field is cleared in captures to avoid including the user's local path. No live secrets, real host edits, paid translation requests or real system environment edits were used. The screenshot set is not a claim of physical OS manual acceptance.

Final local integrated tests: 139 unit records (138 passed, one Windows-only fixture intentionally skipped), 35 actual JavaFX UI tests passed, no failures or errors. Actual self-contained Mac ARM product 0.6.0-SNAPSHOT, native 1.6.0, isolated startup/database/lock passed; packaged Java/Groovy/Python/Node executed synthetic output 42. 35 runtime JARs/32 Maven components; all former 34 are byte-identical, Groovy 6.0.2 new official checksum, separate pinned protoc helper. OSV full query 33 coordinates including helper, zero associated advisories at check time. Exact Windows registry fixture and bundled Groovy Unicode argument/streaming tests passed hosted Windows (not skipped).

## Exact hosted gate

[CI 52678939005](https://github.com/rememberber/MooTool/actions/runs/52678939005) for source `6c9615dea588413584ef0bb5e46f4667fd0b16fd`: four actual hosted platforms succeeded, including Mac ARM; no local fallback required. Each downloaded artifact has 70 XML suites and 174 records; Windows all 174 passed, other platforms 173 passed/one intentional Windows-only registry fixture skip; zero failures/errors. Verified precise source markers, 35 JARs/32 coordinates each. All 24 previously P3-audited per-platform JAR bytes unchanged; 11 additional audited shared JARs identical across platforms, ARM inventory byte-identical to local. Mac/Linux self-contained app-image and isolated start passed. Windows real registry fixture 2/2 (isolated synthetic HKCU only), bundled Groovy 4/4 CodeEngine tests including Unicode cwd, literal/empty/@/quote/emoji args and actual stdout/stderr. Artifacts and runtime inventories:

| Platform | Artifact id | Artifact SHA-256 | Inventory |
|---|---:|---|---|
| Mac ARM | 18211276423 | e002dfcb3260c37da641f7800ca44f43981058211f5cd225dca124a45f3590e6 | [runtime](runtime/macos-arm64.json) |
| Mac Intel | 18210902091 | 57880784d1f27360150af206305475425b15718aceeef7c5fbb0ebdacc0828ca | [runtime](runtime/macos-26-intel.json) |
| Windows x64 | 18210733819 | f5c1ed9a862c892cf53c66c337d66f253b74871b2d6424b7ef6016fd54230bad | [runtime](runtime/windows-latest.json) |
| Linux x64 | 18209918652 | 92c7dc67e640cfb924e0867f0b875b172a8d552233aee45d815c264c6cb45566 | [runtime](runtime/ubuntu-latest.json) |

Engineering stage accepted; not public release, physical system settings/clipboard/IME/paid service calls remain explicitly unverified.
