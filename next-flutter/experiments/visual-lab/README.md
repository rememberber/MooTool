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

## Rounded and frosted material — 22:42–22:47 feedback

Bob requested softer controls, subtle frosted and translucent surfaces, then explicitly pointed to HeroUI. Reference: [HeroUI default design guidance](https://heroui.com/react/DESIGN.md), [Surface variants](https://heroui.com/en/docs/react/components/surface), [button hierarchy](https://heroui.com/en/docs/react/components/button), [modal backdrop](https://heroui.com/en/docs/react/components/modal). Adapt the geometry and semantic surface hierarchy, not the third-party web technology or visual assets. The experiment now follows a related 12/16/24 radius scale, softer secondary action surfaces, one strong yellow primary action, quiet thin panel boundaries and light-only paper shadows. Material preview uses real clipped backdrop blur on the toolbar and transient tool deck, while the editor's surface stays 96% opaque, with no full-editor blur. Texture and frost can be switched independently. The controlled blur, reduced-motion selection, keyboard access, and existing original botanical line art preserve legibility.

Analyze clean, widget regression for 3 widths, 2 concepts, 2 theme modes, rounding, texture/frost switches, tool selection and JSON formatting/error passed. macOS ARM debug build and independent ad-hoc signed `com.rememberber.mootool.next.flutter.visual-lab.frost` preview opened active at 1920×987. [Actual light Focus screenshot](evidence/frost/focus-light-desktop.png), [dark Field widget](evidence/frost/A-dark-1440.png), [frosted tool deck widget](evidence/frost/deck-light-1440.png), [compact light Focus widget](evidence/frost/B-light-760.png).

Still an isolated design experiment. No product version bump or push.

## Capsule option — 23:00 user feedback

Bob requested actual pill-shaped controls, not merely a larger fixed radius. All primary, secondary and tool/mode tabs now use Flutter's real StadiumBorder, sharing paint, tap/ink outline and adaptive semicircular ends. Editor and card geometry remain distinct 16px surfaces, search field 12px, overlay 24px. Existing local frost and botanical/gridded texture toggles remain. The widget test explicitly verifies that the Format action uses a StadiumBorder, in addition to existing layout, theme and keyboard checks. Analyze clean, actual ARM debug package & ad-hoc verification, active 1920×988 desktop. [Desktop](evidence/capsule/field-dark-desktop.png) · [light Focus](evidence/capsule/B-light-1440.png) · [deck](evidence/capsule/deck-light-1440.png).

The user also chose HeroUI as the default reference when unsure how to design Flutter UI from now on. See the [long-term product design reference](../../docs/FLUTTER-REDESIGN-ROADMAP.md#视觉系统). This is an original Flutter implementation, not a React/Tailwind dependency. Capsule remains an experiment awaiting aesthetic feedback.
