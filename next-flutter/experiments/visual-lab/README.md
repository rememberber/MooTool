# Visual Lab — Flutter design reset

An independent experiment, not a replacement for the product. The production 0.2.0 entry point and its local commit are unchanged.

- A FIELD: two real JSON panes, horizontal tools, yellow functional control, graphite / ivory.
- B FOCUS: quieter single document with a result inspector; same input content and actions.
- Tool deck: local search with two implemented tools. Notes remain in the lab memory only.

Actual macOS ARM build, distinct preview bundle ID `com.rememberber.mootool.next.flutter.visual-lab`, explicit isolated HOME. 12 core widget layouts (2 concepts × 2 themes × 3 sizes), actual search/enter/format/error, analyze zero issues. Apple Silicon actual dark A / light B screenshot, both 1920x980; the UI is a low-scope design experiment, not validated feature parity. See evidence images. No real user data, project network actions, or product updates.

```sh
flutter test --no-pub test/unit/visual_reset_lab_test.dart
flutter build macos --debug --no-pub -t experiments/visual-lab/main.dart
```

Build in a separate worktree, copy to an isolated preview and distinguish bundle ID before launch. Do not replace a product installation or release. Use `MOOTOOL_VISUAL_LAB_WINDOW=wide` for wide prototype, `MOOTOOL_VISUAL_LAB_CONCEPT=focus` and `MOOTOOL_VISUAL_LAB_THEME=light` for the second screenshot, and isolated HOME. The lab is not intended to use product data directories.

Design research and assessment: [visual reset](../../docs/FLUTTER-VISUAL-RESET.md). The prototypes improve workflow structure but do not yet establish a distinct reason to add another supported product. Await Bob's visual judgment; freeze production iteration and release rather than add another interchangeable UI. If neither direction is persuasive, stop this product line instead of polishing for polishing's sake.
