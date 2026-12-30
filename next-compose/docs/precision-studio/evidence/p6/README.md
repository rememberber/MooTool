# P6 0.8.0 engineering acceptance

Exact source [55059ab6](https://github.com/rememberber/MooTool/commit/55059ab614e9ead58eb1bfc886f700511b7feca9), [hosted candidate CI 52783558621](https://github.com/rememberber/MooTool/actions/runs/52783558621). [Compact machine-readable acceptance](acceptance.json) contains the verified source, hosted artifact IDs/digests, native archive sizes and hashes, actual test counts, official ARM queue annotations and local proof. No distribution media, private key, full logs, personal profile or runtime data is committed.

| Native target | Evidence | Tests / actual passed / conditional skips | Verified archive members |
|---|---|---:|---:|
| Linux x64 | Actual hosted job 163378374919 | 1445 / 1442 / 3 | 240 |
| Windows x64 | Actual hosted job 163378374338 | 1445 / 1443 / 2 | 290 |
| macOS ARM64 | Hosted job 163378375122 capacity cancellation, zero steps; exact trusted local ARM clean no-build-cache suite | 1445 / 1442 / 3 | 248 |

Zero errors/failures across accepted targets. The two hosted test/provenance ZIPs (382,432 and 386,244 bytes) were downloaded, matched GitHub's exact SHA-256 artifact digests, and their XML totals, source, audited runtime inventories/locks, real native restart/rollback success and exact child exit markers were independently verified. No full hosted app payload was transferred to the local computer. The local ARM build executed 23 Gradle tasks with no build cache, verified strict deep ad-hoc signature/native metadata, 154 runtime components and 105 hashed artifacts, actual packaged SVG/PDF/regex workers, and verified every candidate archive member. Existing exact local native restart and rollback proof used a separate temporary source/test key and disposable profiles. No production trust key embedded.

The actual native fixtures preserved SQLite drafts and vault note bytes and removed their owned temporary trees; Linux uses a real Xvfb display and Skiko CPU raster rendering, not a GPU acceptance claim. The hosted ARM job is **not** a hosted success. Optional public HTTP and platform-conditional skips are explicit. macOS Intel, formal installer media, physical IME/clipboard/permission interactions, notarization and public signing/release remain outside P6. Engineering gate accepted; proceed P7, not release.
