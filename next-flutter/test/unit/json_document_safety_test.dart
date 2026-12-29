import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/core/desktop/desktop_host.dart';
import 'package:mootool_next_flutter/core/storage/atomic_file.dart';
import 'package:mootool_next_flutter/core/editor/find_replace.dart';
import 'package:mootool_next_flutter/design/widgets.dart';
import 'package:mootool_next_flutter/main.dart';

void main() {
  test(
      'JSON documents restore independent undo, path, selection, scroll and no stale preview',
      () async {
    final dir = Directory.systemTemp.createTempSync('mootool-json-docs-');
    final c = AppController(AppPaths(dir), desktopHost: MemoryDesktopHost());
    addTearDown(() {
      c.dispose();
      dir.deleteSync(recursive: true);
    });
    await c.load();
    c.setJsonText('{"first":1}');
    final a = c.createJsonDocument(name: 'a.json');
    c.setJsonText('{"first":2}');
    c.json.document.restoreView(start: 2, end: 6, scrollX: 17, scrollY: 120);
    c.json.jsonPath = r'$.first';
    c.json.findQuery = 'first';
    c.json.findOptions = const FindReplaceOptions(matchCase: true);
    c.previewJson();
    expect(c.canApplyJsonPreview, true);
    final b = c.newBlankJson();
    expect(c.json.document.text, '');
    expect(c.canApplyJsonPreview, false);
    expect(c.json.outputBody, '');
    expect(c.json.jsonPath, r'$');
    c.setJsonText('{"second":42}');
    c.json.jsonPath = r'$.second';
    c.openJsonDocument(a);
    expect(c.json.document.text, '{"first":2}');
    expect(c.json.document.selectionStart, 2);
    expect(c.json.document.scrollY, 120);
    expect(c.json.jsonPath, r'$.first');
    expect(c.json.findQuery, 'first');
    expect(c.json.findOptions.matchCase, true);
    expect(c.json.document.undo(), true);
    expect(c.json.document.text, '{"first":1}');
    c.openJsonDocument(b);
    expect(c.json.document.text, '{"second":42}');
    expect(c.json.jsonPath, r'$.second');
    c.openJsonDocument(a);
    expect(c.json.document.text, '{"first":1}');
    c.previewJson();
    c.updateJsonFormatOptions(c.json.formatOptions.copyWith(spaces: 4));
    expect(c.canApplyJsonPreview, false);
    c.previewJson();
    c.applyJsonPreview();
    expect(c.histories.first.input, '{"first":1}');
    await c.persist();
    final reopened = AppController(c.paths, desktopHost: MemoryDesktopHost());
    addTearDown(reopened.dispose);
    await reopened.load();
    expect(reopened.canApplyJsonPreview, false);
    expect(reopened.json.document.dirty, false);
    reopened.openJsonDocument(b);
    expect(reopened.json.jsonPath, r'$.second');
    expect(reopened.json.document.text, '{"second":42}');
    reopened.openJsonDocument(a);
    expect(reopened.json.formatOptions.spaces, 4);
    expect(reopened.json.findOptions.matchCase, true);
    await reopened.persist();
  });

  test(
      'private atomic staging rejects symlinks and retains previous complete data',
      () async {
    final dir = Directory.systemTemp.createTempSync('mootool-write-check-');
    addTearDown(() => dir.deleteSync(recursive: true));
    final f = File('${dir.path}/store.json'),
        outside = File('${dir.path}/outside.json')
          ..writeAsStringSync('outside');
    await writeAtomicJson(f, {'v': 1});
    await writeAtomicJson(f, {'v': 2});
    expect(await readJsonObject(File('${f.path}.prev')), {'v': 1});
    final prev = File('${f.path}.prev');
    await prev.delete();
    final link = Link(prev.path)..createSync(outside.path);
    await expectLater(
        writeAtomicJson(f, {'v': 3}), throwsA(isA<FileSystemException>()));
    expect(outside.readAsStringSync(), 'outside');
    expect(link.existsSync(), true);
    expect(await readJsonObject(f), {'v': 2});
    await link.delete();
    await f.delete();
    Link(f.path).createSync(outside.path);
    await expectLater(
        writeAtomicJson(f, {'v': 4}), throwsA(isA<FileSystemException>()));
    expect(outside.readAsStringSync(), 'outside');
  });

  testWidgets('JSON narrow panes close and document library uses explicit new',
      (tester) async {
    final dir = Directory.systemTemp.createTempSync('mootool-json-ui-');
    final c = AppController(AppPaths(dir), desktopHost: MemoryDesktopHost());
    addTearDown(() {
      c.dispose();
      dir.deleteSync(recursive: true);
    });
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(760, 820);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    await tester.runAsync(c.load);
    c.openTool('json');
    c.setJsonText('{"draft":1}');
    c.createJsonDocument(name: 'draft.json');
    await tester.pumpWidget(MooToolApp(controller: c));
    await tester.pumpAndSettle();
    await tester.tap(find.text('文档库').first);
    await tester.pumpAndSettle();
    expect(find.byType(Dialog), findsOneWidget);
    await tester.tap(find.text(c.t('json.vault.new')));
    await tester.pumpAndSettle();
    expect(c.json.document.text, '');
    await tester.tap(find.byTooltip(c.t('common.close')).last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('检查器').first);
    await tester.pumpAndSettle();
    expect(find.byType(Dialog), findsOneWidget);
    expect(find.byType(BoundTextField), findsWidgets);
    await tester.tap(find.byTooltip(c.t('common.close')).last);
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
