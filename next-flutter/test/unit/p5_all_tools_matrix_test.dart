import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/app/settings.dart';
import 'package:mootool_next_flutter/app/tool_registry.dart';
import 'package:mootool_next_flutter/core/desktop/desktop_host.dart';
import 'package:mootool_next_flutter/features/tools/pending_tool_page.dart';
import 'package:mootool_next_flutter/main.dart';
import 'package:mootool_next_flutter/features/http/http_models.dart';
import 'package:mootool_next_flutter/design/widgets.dart';

void main() {
  testWidgets('all 26 entrypoints in three languages, dark/light, three widths',
      (tester) async {
    final root = Directory.systemTemp.createTempSync('mootool-p5-all-tools-');
    final c = AppController(AppPaths(root), desktopHost: MemoryDesktopHost());
    addTearDown(() {
      c.dispose();
      if (root.existsSync()) root.deleteSync(recursive: true);
    });
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    await tester.runAsync(c.load);
    c.setNoteText('# Synthetic note\n- Local fixture');
    c.setJsonText('{"synthetic":true}');
    var count = 0;
    final failures = <String>[];
    for (final language in AppLanguage.values) {
      c.settings.language = language;
      for (final theme in [ThemePreference.light, ThemePreference.dark]) {
        c.settings.theme = theme;
        for (final size in [
          const Size(640, 480),
          const Size(760, 650),
          const Size(1120, 760)
        ]) {
          tester.view.physicalSize = size;
          for (final tool in toolRegistry) {
            c.openTool(tool.id);
            await tester.pumpWidget(MooToolApp(controller: c));
            await tester.pumpAndSettle();
            final error = tester.takeException();
            if (error != null)
              failures.add('$language $theme ${size.width} ${tool.id}: $error');
            if (find.byType(PendingToolPage).evaluate().isNotEmpty)
              failures.add('Pending page: ${tool.id}');
            count++;
          }
        }
      }
    }
    await tester.pumpWidget(const SizedBox.shrink());
    expect(count, 468);
    expect(failures, isEmpty, reason: failures.join('\n'));
  }, timeout: const Timeout(Duration(minutes: 3)));
  testWidgets(
      'compact HTTP busy/error/large response and message typing remain usable',
      (tester) async {
    final root =
        Directory.systemTemp.createTempSync('mootool-p5-compact-states-');
    final c = AppController(AppPaths(root), desktopHost: MemoryDesktopHost());
    addTearDown(() {
      c.dispose();
      if (root.existsSync()) root.deleteSync(recursive: true);
    });
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(640, 480);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    await tester.runAsync(c.load);
    c.settings.language = AppLanguage.enUS;
    c.openTool('http');
    c.http.sending = true;
    c.http.notice = 'TIMEOUT';
    await tester.pumpWidget(MooToolApp(controller: c));
    await tester.pump(const Duration(milliseconds: 100));
    expect(tester.takeException(), isNull);
    expect(find.byTooltip('Request tools'), findsOneWidget);
    c.http.sending = false;
    final body =
        List.generate(20000, (i) => 'synthetic response line $i').join('\n');
    c.http.response = HttpResponseResult(
        requestId: 'fixture',
        ok: true,
        status: 200,
        statusText: 'OK',
        url: 'https://example.invalid',
        durationMs: 17,
        body: body);
    c.refresh();
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ChoiceChip, 'Response'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    final editor = tester.widget<MooCodeEditor>(find.byType(MooCodeEditor));
    expect(editor.previewScope, true);
    expect(editor.boundedViewport, true);
    expect(editor.document.text.length, lessThan(body.length));
    expect(find.text('Select entire preview'), findsOneWidget);
    expect(c.http.response!.body, body);
    c.openTool('messageBoard');
    await tester.pumpAndSettle();
    final field =
        find.byWidgetPredicate((w) => w is TextField && w.maxLines == 3);
    expect(field, findsOneWidget);
    await tester.tap(field);
    await tester.enterText(field, 'Synthetic 🙂 message');
    await tester.pumpAndSettle();
    expect(c.messageBoard.message, 'Synthetic 🙂 message');
    expect(find.text('Synthetic 🙂 message'), findsWidgets);
    final originalController = tester.widget<TextField>(field).controller;
    c.refresh();
    await tester.pumpAndSettle();
    expect(
        identical(
            tester.widget<TextField>(field).controller, originalController),
        true);
    expect(originalController!.text, 'Synthetic 🙂 message');
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
