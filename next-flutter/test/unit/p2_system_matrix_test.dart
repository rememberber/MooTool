import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/app/settings.dart';
import 'package:mootool_next_flutter/core/desktop/desktop_host.dart';
import 'package:mootool_next_flutter/main.dart';

void main() {
  testWidgets(
      'P2 six remaining tools across three languages, two themes and three widths',
      (tester) async {
    final root = Directory.systemTemp.createTempSync('mootool-system-matrix-');
    final c = AppController(AppPaths(root), desktopHost: MemoryDesktopHost());
    addTearDown(() {
      c.dispose();
      root.deleteSync(recursive: true);
    });
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    await tester.runAsync(c.load);
    // Create a synthetic local profile without scheduling a persistence timer.
    c.createHostProfile();
    await tester.pump(const Duration(milliseconds: 500));
    for (final language in AppLanguage.values) {
      c.settings.language = language;
      for (final theme in [ThemePreference.light, ThemePreference.dark]) {
        c.settings.theme = theme;
        for (final width in [1440.0, 1024.0, 760.0]) {
          tester.view.physicalSize = Size(width, 760);
          for (final tool in [
            'host',
            'net',
            'hardware',
            'variables',
            'translation',
            'java'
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
    await tester.pump(const Duration(milliseconds: 500));
  });
}
