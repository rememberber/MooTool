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

## Quiet refinement — user feedback 2026-12-28

The A/B experiment improved over the 0.2.0 appearance; Bob asked for quiet creative details: graded graph-paper texture, subdued botanical/animal line illustrations. The refined lab uses an original, resolution-aware Flutter CustomPainter instead of raster wallpaper: low-contrast tonal wash, fading grid and sparse gradient squares on surrounding surfaces, a leaf sprig in the editing margin, a small butterfly in the A output corner and a clear Focus inspector. No animated background or repeated dense ornaments. Pattern visibility is independently toggleable in the lab so users can compare, while the normal editor remains keyboard-accessible.

The lab still does not load product data. Static analysis zero; real JSON/notes lab interaction and theme/width checks with texture on/off pass. The new ARM ad-hoc signed build was copied to a separate bundle ID `com.rememberber.mootool.next.flutter.visual-lab.quiet` and actually launched in a 1920×985 window. The original lab and 0.2.0 production remain intact. [Actual FIELD dark screenshot](evidence/quiet/field-dark-desktop.png) and Widget [FOCUS light](evidence/quiet/B-light-1440.png), [FIELD light](evidence/quiet/A-light-1440.png), [narrow FIELD dark](evidence/quiet/A-dark-760.png).

This remains a visual experiment pending feedback. No product version bump, release or push.
