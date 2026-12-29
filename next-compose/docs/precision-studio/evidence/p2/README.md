# P2 native acceptance evidence · 2026-12-29

Screenshots are real macOS ARM native packaged 0.4.0 application windows from fresh synthetic profiles, captured by that launched process's owned window only. No private vault/clipboard or installed app was involved.

- [Home](dark-native-home.png), [JSON](dark-native-json.png), [Quick Note](dark-native-quicknote.png). The JSON scene allows the asynchronous inspector to complete; the real sample has Object root, 9 nodes, 5 keys, depth 2, 164 UTF-8 bytes. Whole-button Vault wrapping is visible.
- The actual native `JsonNativePreviewLayoutTest` creates the production JSON screen in a ComposeWindow; it asserts both real SwingPanel editor bounds side-by-side at 1440 and stacked at 640, exact integer preservation, read-only result, editable source, and successful close without manual global refresh. The screenshot is the launched workspace, not a fabricated screenshot of that test's preview interaction.
- Final regression: 431 suites / 1,362 tests / 0 failures / 0 errors / 3 conditional skips (two optional public HttpBin network checks and the HTTP request-editor focus-owner check, which did not gain actual window focus). All P2 document-specific native/logic tests passed. Actual ARM runtime inventory 154 components / 105 artifact hashes matched exactly; native metadata 1.4.0 and product 0.4.0. Three independent native launches and SQLite integrity passed.
- Physical IME, OS clipboard, mouse drag/reattach and cross-platform actual OS permissions remain separate acceptance items. No production release is claimed.
