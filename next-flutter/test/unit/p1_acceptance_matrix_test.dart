import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/app/settings.dart';
import 'package:mootool_next_flutter/core/desktop/desktop_host.dart';
import 'package:mootool_next_flutter/main.dart';

void main() {
  testWidgets('P1 five production tools in 3 languages x 2 themes x 3 widths',
      (tester) async {
    final dir = Directory.systemTemp.createTempSync('mootool-p1-matrix-');
    final c = AppController(AppPaths(dir), desktopHost: MemoryDesktopHost());
    addTearDown(() {
      c.dispose();
      if (dir.existsSync()) dir.deleteSync(recursive: true);
    });
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    await tester.runAsync(c.load);
    c.setJsonText('{"local":true}');
    c.setNoteText('# Synthetic note\n- Test line');
    for (final language in AppLanguage.values) {
      c.settings.language = language;
      for (final theme in [ThemePreference.light, ThemePreference.dark]) {
        c.settings.theme = theme;
        for (final width in [1440.0, 1024.0, 760.0]) {
          tester.view.physicalSize = Size(width, 820);
          for (final tool in [
            'json',
            'quickNote',
            'textDiff',
            'reformat',
            'ymlProperties'
          ]) {
            c.openTool(tool);
            await tester.pumpWidget(MooToolApp(controller: c));
            await tester.pumpAndSettle();
            expect(tester.takeException(), isNull,
                reason: '$language $theme $width $tool');
          }
        }
      }
    }
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
