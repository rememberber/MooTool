import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/app/settings.dart';
import 'package:mootool_next_flutter/core/desktop/desktop_host.dart';
import 'package:mootool_next_flutter/design/theme.dart';
import 'package:mootool_next_flutter/features/home/studio_home.dart';
import 'package:mootool_next_flutter/features/settings/settings_page.dart';
import 'package:mootool_next_flutter/features/workbench/command_panel.dart';
import 'package:mootool_next_flutter/features/workbench/workbench.dart';
import 'package:mootool_next_flutter/design/studio.dart';
import 'package:mootool_next_flutter/design/widgets.dart';
import 'package:mootool_next_flutter/main.dart';

void main() {
  test('custom accents remain legible on both surfaces', () {
    for (final brightness in Brightness.values) {
      for (final accent in [
        Colors.white,
        Colors.black,
        Colors.yellow,
        Colors.blue,
      ]) {
        final theme = buildTheme(
          brightness: brightness,
          uiFontSize: 13,
          accent: accent,
        );
        final t = theme.extension<MooTokens>()!;
        final hues = [t.surface.computeLuminance(), t.accent.computeLuminance()]
          ..sort();
        expect(
          (hues.last + .05) / (hues.first + .05),
          greaterThanOrEqualTo(4.5),
        );
        final foreground = [
          t.onAccent.computeLuminance(),
          t.accent.computeLuminance(),
        ]..sort();
        expect(
          (foreground.last + .05) / (foreground.first + .05),
          greaterThanOrEqualTo(4.5),
        );
      }
    }
  });

  test('high contrast guarantees strong text and focus distinction', () {
    double contrast(Color a, Color b) {
      final levels = [a.computeLuminance(), b.computeLuminance()]..sort();
      return (levels.last + .05) / (levels.first + .05);
    }

    for (final style in InterfaceStyle.values) {
      for (final brightness in Brightness.values) {
        final theme = buildTheme(
            brightness: brightness,
            uiFontSize: 13,
            style: style,
            accent: Colors.yellow,
            highContrast: true);
        final t = theme.extension<MooTokens>()!;
        expect(contrast(t.textPrimary, t.surface), greaterThanOrEqualTo(7));
        expect(contrast(t.textSecondary, t.surface), greaterThanOrEqualTo(7));
        expect(contrast(t.accent, t.surface), greaterThanOrEqualTo(7));
        expect(contrast(t.border, t.surface), greaterThanOrEqualTo(3));
        final a = theme.extension<MooAppearance>()!;
        expect(a.quietTextures, false);
        expect(a.frostedSurfaces, false);
      }
    }
  });

  testWidgets(
      'system high contrast, search focus restoration and modal keyboard isolation',
      (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(1024, 760);
    tester.platformDispatcher.accessibilityFeaturesTestValue =
        const FakeAccessibilityFeatures(
            highContrast: true, disableAnimations: true, reduceMotion: true);
    addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    final semantics = tester.ensureSemantics();
    final root = Directory.systemTemp.createTempSync('mootool-p5-access-');
    final c = AppController(AppPaths(root), desktopHost: MemoryDesktopHost());
    addTearDown(() {
      c.dispose();
      if (root.existsSync()) root.deleteSync(recursive: true);
    });
    await tester.runAsync(c.load);
    c.settings.language = AppLanguage.enUS;
    c.settings.theme = ThemePreference.dark;
    c.openTool('json');
    await tester.pumpWidget(MooToolApp(controller: c));
    await tester.pumpAndSettle();
    final context = tester.element(find.byType(Workbench));
    expect(appearanceOf(context).frostedSurfaces, false);
    expect(appearanceOf(context).quietTextures, false);
    expect(studioMotion(context), Duration.zero);
    final editor = find
        .descendant(
            of: find.byType(MooCodeEditor).first,
            matching: find.byType(EditableText))
        .first;
    await tester.tap(editor);
    await tester.pump();
    final FocusNode? focused = FocusManager.instance.primaryFocus;
    expect(focused, isNotNull);
    c.openSearch();
    await tester.pumpAndSettle();
    expect(find.byType(CommandPanel), findsOneWidget);
    expect(FocusManager.instance.primaryFocus, isNot(same(focused)));
    expect(find.byWidgetPredicate((w) => w is ExcludeSemantics && w.excluding),
        findsWidgets);
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pumpAndSettle();
    expect(c.searchOpen, false);
    expect(FocusManager.instance.primaryFocus, same(focused));
    c.closePrompt = true;
    c.refresh();
    await tester.pumpAndSettle();
    await tester.sendKeyDownEvent(LogicalKeyboardKey.meta);
    await tester.sendKeyEvent(LogicalKeyboardKey.keyK);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.meta);
    await tester.pumpAndSettle();
    expect(c.searchOpen, false);
    expect(c.closePrompt, true);
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pumpAndSettle();
    expect(c.closePrompt, false);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
    semantics.dispose();
  });

  testWidgets(
    'home and settings fit three widths, three languages, both appearances',
    (tester) async {
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetPhysicalSize);
      final root = Directory.systemTemp.createTempSync('mootool-studio-shell-');
      final c = AppController(AppPaths(root), desktopHost: MemoryDesktopHost());
      addTearDown(() {
        c.dispose();
        if (root.existsSync()) root.deleteSync(recursive: true);
      });
      await tester.runAsync(c.load);
      for (final width in [1440.0, 1024.0, 760.0]) {
        tester.view.physicalSize = Size(width, 760);
        for (final lang in AppLanguage.values) {
          c.settings.language = lang;
          for (final mode in [ThemePreference.light, ThemePreference.dark]) {
            c.settings.theme = mode;
            c.activeToolId = 'mootool';
            c.closeOverlays();
            await tester.pumpWidget(MooToolApp(controller: c));
            await tester.pump(const Duration(milliseconds: 250));
            expect(find.byType(StudioHome), findsOneWidget);
            expect(
              tester.takeException(),
              isNull,
              reason: '$width $lang $mode home',
            );
            c.openSettings('general');
            await tester.pumpAndSettle();
            expect(find.byType(SettingsPage), findsOneWidget);
            expect(
              tester.takeException(),
              isNull,
              reason: '$width $lang $mode settings',
            );
            c.closeOverlays();
            await tester.pumpAndSettle();
          }
        }
      }
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );

  testWidgets(
    'keyboard search routes to JSON and leaves resident editor mounted',
    (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(1440, 900);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetPhysicalSize);
      final root = Directory.systemTemp.createTempSync(
        'mootool-studio-command-',
      );
      final c = AppController(AppPaths(root), desktopHost: MemoryDesktopHost());
      addTearDown(() {
        c.dispose();
        if (root.existsSync()) root.deleteSync(recursive: true);
      });
      await tester.runAsync(c.load);
      await tester.pumpWidget(MooToolApp(controller: c));
      c.openSearch();
      await tester.pumpAndSettle();
      expect(find.byType(CommandPanel), findsOneWidget);
      final field = find.descendant(
        of: find.byType(CommandPanel),
        matching: find.byType(TextField),
      );
      await tester.enterText(field, 'JSON');
      await tester.testTextInput.receiveAction(TextInputAction.done);
      await tester.pumpAndSettle();
      expect(c.activeToolId, 'json');
      expect(find.byKey(const ValueKey('resident-json')), findsOneWidget);
      c.openSettings();
      await tester.pumpAndSettle();
      expect(
        find.byKey(const ValueKey('resident-json'), skipOffstage: false),
        findsOneWidget,
      );
      c.closeOverlays();
      c.openSearch();
      await tester.pumpAndSettle();
      await tester.sendKeyEvent(LogicalKeyboardKey.escape);
      await tester.pumpAndSettle();
      expect(c.searchOpen, false);
      expect(c.activeToolId, 'json');
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );
}
