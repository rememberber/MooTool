# Native tool view cache and draft safety

MooTool Electron creates tool windows lazily. JSON Workspace (`json`) and Quick Note (`quickNote`) are **resident after first opening**: a Home navigation, idle timeout or cache pressure never discards them. Main Home is not a separate cacheable view.

Other supported tools use a soft cache of at most **three inactive, clean** WebContentsViews, ordered by last use; clean views also expire after two minutes of inactivity. The manager sweeps every 15 seconds and when switching tools/finishing a load. Active tools, detached windows, crashed/unready tools, and potentially dirty tools do not count toward this clean-cache limit. A dirty or busy exception can deliberately exceed the limit: losing a request draft, file selection or result would cost more than retaining a renderer. This is not a promise of a fixed process memory limit.

Before removing an invisible native view the main process asks its own renderer for a fresh, sender-bound, expiring token acknowledgement. The preload guards user interactions, unknown or mutating IPC, outstanding native requests and globally delivered image/color data. A clean acknowledgement freezes new IPC calls while the manager considers destruction. Reactivating/detaching/loading or a stale response cancels the probe. An unresponsive renderer is retained, never force-closed. A state query does not recreate an evicted tool; ordinary activation does.

Calculator may checkpoint when the newest entire draft is confirmed durably stored and its history dialog is closed. Regex may checkpoint when the newest input draft is confirmed stored, its matcher is finished, no result is selected and no dialog is active; it recomputes derived results on reopening. Private-mode edited drafts do **not** qualify; neither the preload nor main process accepts a private checkpoint. Checkpoints are only release eligibility, not additional writes or exports. No arbitrary editor or credential snapshot is serialized to disk. Cursor selection, scroll and transient UI of clean, re-created views may reset.

Other tools' interactive drafts (HTTP request bodies, image/file selections, PDF tasks and rename previews in particular) remain resident when the user has changed state or initiated a potentially meaningful operation. This is conservative until each tool implements lossless restoration. The shared non-native fallback applies the same clean cap only to known local conversion tools before interaction; complex views remain intact because they do not own independent IPC identities.

Verification:

- `npm test -- electron/main/toolWindowManager.test.ts src/shared/contracts/toolViewCache.test.ts`
- `npm run build && npx playwright test tests/electron/tool-cache.spec.ts`

The native test uses a separate temporary profile, checks actual WebContents IDs, clean-view count, resident JSON/Quick Note, detached window, a synthetic unsent HTTP draft and Calculator restoration, and prints process working-set totals. Working-set sums are diagnostic (shared pages may count more than once), not unique physical RAM. No real network request is sent.

## Local 1.5.0 comparison (Apple Silicon)

Same 1080-class isolated Electron tool-switch route (JSON, Quick Note, Diff, Regex, PDF, Image, Batch Rename, Config, Time, Cron, Calculator, Encode; return to Home): the 1.4.3 baseline retained all 12 tool views, 16 processes and approximately 2,304 MiB summed working set. The 1.5.0 candidate retained five tool views (the original JSON/Quick Note WebContents IDs plus three clean warm views), nine processes and approximately 1,375 MiB summed working set, about 40% lower in this measured route. This diagnostic is not a unique physical-memory measurement or universal RAM guarantee. A second native fixture preserves an edited HTTP draft, a detached tool, and both resident views; Calculator restores its acknowledged saved input.
