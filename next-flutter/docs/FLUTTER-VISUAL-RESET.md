# Visual reset — 2026-12-28

Bob rejected 0.2.0's appearance: technically sound, but ordinary. The next work must prove design value before shipping additional features.

## Why 0.2 missed

The home page is a website landing page placed inside an app: a large slogan, oversized generic search card, three identical launch cards, an empty area and a long list of icons. The ring motif is decoration rather than part of a memorable interaction. The actual 800px window contains only the top of the home; the narrow unlabeled sidebar hides clarity. The settings form is competent, not distinctive. This is not a Flutter advantage, just a conventional Material skin. Do not polish the same layout.

## Reference research — principles, not copies

- [Pinterest desktop dark UI kit](https://www.pinterest.com/pin/736831189019027420/) is an instructive *negative*: lots of equal cards, complicated colors and superficial visual density. Do not turn the toolbox into a marketing analytics dashboard.
- [Equal, Developer workspace on Dribbble](https://dribbble.com/shots/24143765-Developer-workspace-interface-of-the-desktop-app-for-B2C-coding): separate file navigation, tabs and code properly. Use this discipline, not a copied screenshot.
- [Linear's 2026 UI refresh](https://linear.app/changelog/2026-03-12-ui-refresh), [team page](https://linear.app/docs/default-team-pages): information arrives at the level it belongs, tight chrome, sidebar and inspector are infrastructure, not content; carefully weighted text and low contrast dividers rather than card borders everywhere.
- [Raycast Clipboard History](https://manual.raycast.com/clipboard-history): immediate search and selection, actionable result preview, keyboard-first context actions. Use an action and result, not a passive shortcut directory.
- [Panic Nova](https://blog.panic.com/nova-is-here/): strong own brand and an actual technical editor, workspace and file tools; avoid making a "website with left rail."
- [Things 3](https://culturedcode.com/things/features/): direct typing to search, carefully shaped feedback, small delightful animations; the interface hierarchy helps strong features feel simple. No copy of macOS appearance.
- [Teenage Engineering Field system](https://teenage.engineering/products/field-system), [OP-1 field](https://teenage.engineering/products/op-1): compact physical precision, functional indications and restrained color-coded controls. Use the existing MooTool yellow logo as a functional accent, not a random blue theme. Treat each tool as an instrument with clear inputs and results. This is a product design reference, not an audio hardware feature request.

## Design lab — two genuinely different hypotheses

### A: FIELD / 工具台 (recommended)

A modern graphite / ivory industrial instrument, a little playful yet calm. The existing MooTool yellow becomes a precise action color: one luminous rectangular key, not all buttons. Thin grid lines and 01/02 input/output labels make real structure explicit. Navigation is a horizontal instrument selector with a tool library popover instead of the browser-style eternal sidebar. Open directly on the user's last tool with a working document; for first use, a blank input with sample action, not marketing text. JSON: a large type-led title, input on left, output on right, a slim center action key (or bottom rail on narrow screens), line counts, actual status; options are subtle and contextual. A memorable moment: Format moves the live result into the output with a short directional indicator and transitions to a confirmed byte/line result. Nothing animates continuously.

Motion is restrained (120–180 ms), color near-neutral (graphite #202124, black #151619, ivory #F5F2EC, ink #262521); yellow #E8C72F with dark label. Secondary punctuation/syntax is colored individually, not every UI element. Screen supports text labels and keyboard shortcuts. All visual elements correspond to meaningful actions; no fake charts.

### B: FOCUS / 纸面

A radically quieter document desk, high contrast editorial typography, warm light paper and night charcoal. A compact tool switcher and tabs at top, a single inspiring large work surface with contextual right inspector. The tool sidebar is hidden by default; quick launch is search-first. Unlike A's symmetric technical input/output instrument, B keeps a single document/editor in focus and shows a result/inspector as a collapsible pane, with action row and clear status. This is the opposite of copying Classic, Electron, or Native. Focus on typography, relationship of space and content, absence of chrome, direct command interaction. Active tool selection animates a short underline and preserves document context. No promotional home.

Both are standalone design-lab prototypes with synthetic sample note and JSON, real local formatting and errors, no real user data, no external connections, and no product update functions. Implement just enough to feel it, then review actual screenshots with Bob. Do not merge into production, bump version, or resume feature roadmap before the design is accepted. If the alternatives don't justify an independent Flutter line, stop rather than propping it up.

## Lab outcome

A/B were implemented in an isolated Flutter entry point, real task actions and two actual macOS ARM screenshots. No change to production 0.2.0 source entry or release. Static analysis zero, 12 synthetic layouts and keyboard/format/error test passed. [Visual Lab](../experiments/visual-lab/README.md). A improves operation structure, but independent visual/product differentiation is still uncertain. P1 stays paused until Bob reviews the experiment; it is preferable to freeze the line than ship another interchangeable toolbox.

### Quiet details (22:31 user feedback)

The user liked the revised experiment more and requested a quiet literary atmosphere: fading gradient square texture, plant and animal line engraving. Implemented a purely vector, theme-aware, optional texture; no dense repeated art, one leaf sprig on editing paper, small butterfly and clean inspector. Rebuilt and actually opened the dedicated macOS ARM Quiet Lab. Test/analysis passed; [evidence](../experiments/visual-lab/README.md). Production feature iteration still awaits aesthetic judgment.

### HeroUI direction (22:42–22:47)

Bob requested more rounded controls and frosted/translucent material, citing HeroUI's official site. Adapt the [HeroUI design system](https://heroui.com/react/DESIGN.md) to Flutter's native rendering: related 12/16/24 radii, subtle surfaces and emphasis, restrained shadow, clipped blur only on chrome/modal, high-relative-opacity working surface. Preserve the MooTool accent and original plant/butterfly line art. Angular panels move to 16px rounded geometry, dialog to 24px. Both material and texture can be independently hidden. [Actual desktop preview and tests](../experiments/visual-lab/README.md).

### Capsule and standing visual reference (23:00–23:01)

Bob requested actual capsule-shaped controls, and established HeroUI as the preferred design reference whenever Flutter UI decisions are unclear. Primary/secondary actions and navigation selections use StadiumBorder (true semicircular endcaps at any height); fields/panels/dialogs retain layered round shapes. The [roadmap visual section](FLUTTER-REDESIGN-ROADMAP.md#视觉系统) records the ongoing project-specific design direction. Native Flutter implementation, user feedback and functional/accessibility requirements take precedence.
