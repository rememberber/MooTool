import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/app/settings.dart';
import 'package:mootool_next_flutter/core/desktop/desktop_host.dart';
import 'package:mootool_next_flutter/core/storage/credential_store.dart';
import 'package:mootool_next_flutter/main.dart';

void main() {
  testWidgets(
      'HTTP approved capsule workspace across languages, themes and widths; review never sends on cancel',
      (tester) async {
    final dir = Directory.systemTemp.createTempSync('mootool-http-widget-');
    final c = AppController(AppPaths(dir),
        desktopHost: MemoryDesktopHost(),
        credentialStore: MemoryCredentialStore());
    addTearDown(() {
      c.dispose();
      dir.deleteSync(recursive: true);
    });
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    await tester.runAsync(c.load);
    c.openTool('http');
    c.http.draft.url = 'https://example.invalid/demo?value=synthetic-private';
    for (final language in AppLanguage.values) {
      c.settings.language = language;
      for (final theme in [ThemePreference.light, ThemePreference.dark]) {
        c.settings.theme = theme;
        for (final width in [1440.0, 1024.0, 760.0]) {
          tester.view.physicalSize = Size(width, 760);
          await tester.pumpWidget(MooToolApp(controller: c));
          await tester.pumpAndSettle();
          expect(tester.takeException(), isNull,
              reason: '$language $theme $width');
        }
      }
    }
    c.settings.language = AppLanguage.zhCN;
    c.refresh();
    tester.view.physicalSize = const Size(760, 600);
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    await tester.tap(find.text('审阅发送'));
    await tester.pumpAndSettle();
    expect(find.text('审阅请求'), findsOneWidget);
    expect(find.textContaining('https://example.invalid'), findsWidgets);
    expect(find.textContaining('synthetic-private'),
        findsOneWidget); // URL editor only
    expect(c.http.sending, false);
    await tester.tap(find.text('取消').last);
    await tester.pumpAndSettle();
    expect(c.http.sending, false);
    expect(c.http.response, isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
