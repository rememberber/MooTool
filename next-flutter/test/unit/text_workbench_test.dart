import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/core/desktop/desktop_host.dart';
import 'package:mootool_next_flutter/design/widgets.dart';
import 'package:mootool_next_flutter/features/config/config_engine.dart';
import 'package:mootool_next_flutter/features/diff/diff_engine.dart';
import 'package:mootool_next_flutter/features/local/text_workbench.dart';
import 'package:mootool_next_flutter/features/reformat/reformat_engine.dart';
import 'package:mootool_next_flutter/main.dart';

void main() {
  test(
      'large near-identical diff aligns; unrelated quadratic input and nested config reject safely',
      () {
    final a = List.generate(4000, (n) => 'line $n');
    final b = [...a]..insert(2000, 'inserted');
    final result = DiffEngine().compareText(a.join('\n'), b.join('\n'), false);
    expect(result.added, 1);
    expect(result.removed, 0);
    expect(
        () => DiffEngine().compareText(List.filled(2200, 'a').join('\n'),
            List.filled(2200, 'b').join('\n'), false),
        throwsFormatException);
    expect(() => ConfigEngine().propertiesToYaml('a[999999999]=bad'),
        throwsFormatException);
    expect(
        () => ConfigEngine().formatYaml('a: &a [*a]'), throwsFormatException);
    expect(() => ReformatEngine().formatNginx('server {' * 100),
        throwsFormatException);
  });

  test('actual text isolates compare, format, convert, cancel', () async {
    Future<Map<String, Object?>> run(String tool, String mode, String left,
            [String right = '']) =>
        TextWorkbenchJob().run({
          'tool': tool,
          'mode': mode,
          'left': left,
          'right': right,
          'indent': 2
        });
    expect(
        (await run('textDiff', 'compare', 'one\ntwo', 'one\nthree'))['summary'],
        contains('~1'));
    expect((await run('reformat', 'nginx', 'server {listen 80;}'))['result'],
        contains('\n  listen 80;'));
    expect(
        (await run(
            'ymlProperties', 'propertiesToYaml', 'server.port=8080'))['result'],
        contains('port: 8080'));
    final cancelled = TextWorkbenchJob();
    final pending = cancelled.run({
      'tool': 'reformat',
      'mode': 'nginx',
      'left': 'server {}',
      'right': '',
      'indent': 2
    });
    cancelled.cancel();
    await expectLater(pending, throwsFormatException);
  });

  testWidgets(
      'three workbenches render at wide and narrow widths and explicit preview apply',
      (tester) async {
    final dir = Directory.systemTemp.createTempSync('mootool-text-workbench-');
    final c = AppController(AppPaths(dir), desktopHost: MemoryDesktopHost());
    addTearDown(() {
      c.dispose();
      if (dir.existsSync()) dir.deleteSync(recursive: true);
    });
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    await tester.runAsync(c.load);
    for (final width in [1440.0, 1024.0, 760.0]) {
      tester.view.physicalSize = Size(width, 820);
      for (final id in ['textDiff', 'reformat', 'ymlProperties']) {
        c.openTool(id);
        await tester.pumpWidget(MooToolApp(controller: c));
        await tester.pumpAndSettle();
        expect(find.byType(MooCodeEditor), findsNWidgets(2),
            reason: '$id $width');
        expect(tester.takeException(), isNull, reason: '$id $width');
      }
    }
    c.localFor('reformat').left = 'server {listen 80;}';
    c.openTool('reformat');
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('reformat-run')));
    await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 400)));
    await tester.pumpAndSettle();
    expect(c.localFor('reformat').left, 'server {listen 80;}');
    expect(c.localFor('reformat').right, contains('\n  listen 80;'));
    final apply = find.byKey(const ValueKey('reformat-apply'));
    expect(tester.widget<CompactButton>(apply).onPressed, isNotNull);
    await tester.tap(apply);
    await tester.pumpAndSettle();
    expect(c.localFor('reformat').left, contains('\n  listen 80;'));
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
