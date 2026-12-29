import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/app/settings.dart';
import 'package:mootool_next_flutter/core/desktop/desktop_host.dart';
import 'package:mootool_next_flutter/main.dart';
import 'package:mootool_next_flutter/design/widgets.dart';
import 'package:mootool_next_flutter/features/quick_note/markdown_preview.dart';

void main() {
  testWidgets('core workbench and overlays remain usable at system text scales',
      (tester) async {
    final dir = Directory.systemTemp.createTempSync('mootool-textscale-');
    final c = AppController(AppPaths(dir), desktopHost: MemoryDesktopHost());
    addTearDown(() {
      c.dispose();
      if (dir.existsSync()) dir.deleteSync(recursive: true);
    });
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await tester.runAsync(c.load);
    c.setNoteText('# Synthetic note\n- Test note');
    c.setJsonText('{"synthetic":true}');
    final failures = <String>[];
    for (final language in AppLanguage.values) {
      c.settings.language = language;
      for (final theme in [ThemePreference.light, ThemePreference.dark]) {
        c.settings.theme = theme;
        for (final scale in [1.5, 2.0]) {
          tester.platformDispatcher.textScaleFactorTestValue = scale;
          for (final size in [
            const Size(640, 480),
            const Size(760, 650),
            const Size(1024, 650)
          ]) {
            tester.view.physicalSize = size;
            final width = size.width;
            for (final tool in ['mootool', 'quickNote', 'json']) {
              c.openTool(tool);
              await tester.pumpWidget(MooToolApp(controller: c));
              await tester.pumpAndSettle();
              final err = tester.takeException();
              if (err != null)
                failures.add('$language $theme $scale $width $tool: $err');
            }
            for (final overlay in ['settings', 'search']) {
              if (overlay == 'settings')
                c.openSettings();
              else
                c.openSearch();
              await tester.pumpWidget(MooToolApp(controller: c));
              await tester.pumpAndSettle();
              final err = tester.takeException();
              if (err != null)
                failures.add('$language $theme $scale $width $overlay: $err');
              c.closeOverlays();
              await tester.pumpAndSettle();
              tester.takeException();
            }
          }
        }
      }
    }
    await tester.pumpWidget(const SizedBox.shrink());
    expect(failures, isEmpty, reason: failures.join('\n'));
  });
  testWidgets(
      'large split note and JSON remain editable in minimum window at 200 percent',
      (tester) async {
    final dir = Directory.systemTemp.createTempSync('mootool-large-textscale-');
    final c = AppController(AppPaths(dir), desktopHost: MemoryDesktopHost());
    addTearDown(() {
      c.dispose();
      if (dir.existsSync()) dir.deleteSync(recursive: true);
    });
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(640, 480);
    tester.platformDispatcher.textScaleFactorTestValue = 2;
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await tester.runAsync(c.load);
    c.settings.language = AppLanguage.enUS;
    c.setNoteText(List.generate(2000, (i) => 'Line $i synthetic').join('\n'));
    c.setJsonText(
        '[\n${List.generate(2000, (i) => '{"line":$i}').join(',\n')}\n]');
    for (final tool in ['quickNote', 'json']) {
      c.openTool(tool);
      if (tool == 'quickNote') c.note.viewMode = 'split';
      await tester.pumpWidget(MooToolApp(controller: c));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull, reason: tool);
      final editors = find.byType(MooCodeEditor);
      expect(editors, findsWidgets);
      expect(tester.getSize(editors.first).height, greaterThan(50));
      if (tool == 'quickNote')
        expect(find.byType(MarkdownPreview), findsOneWidget);
    }
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
