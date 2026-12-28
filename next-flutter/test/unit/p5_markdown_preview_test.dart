import 'dart:io';
import 'package:image/image.dart' as img;
import 'package:flutter/material.dart';
import 'package:mootool_next_flutter/features/quick_note/note_attachments.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/features/quick_note/markdown_preview.dart';

void main() {
  test('sanitizer omits active blocks, handles unterminated tags linearly', () {
    expect(
        sanitizeMarkdownSource(
            'before<SCRIPT>bad</script>middle<iframe>bad</IFRAME>after'),
        'beforemiddleafter');
    expect(sanitizeMarkdownSource('safe${'<script>'.padRight(900000, 'x')}'),
        'safe');
    expect(sanitizeMarkdownSource('A<scripture>B'), 'A<scripture>B');
  });
  testWidgets(
      'ragged and empty table cells keep rectangular layout at high scale',
      (tester) async {
    tester.view.physicalSize = const Size(440, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(MaterialApp(
        home: Scaffold(
            body: MediaQuery(
      data: const MediaQueryData(textScaler: TextScaler.linear(2)),
      child: const MarkdownPreview(
          source:
              '| A | B | C |\n|---|---|---|\n| one || three |\n| short |\n| extra | columns | stay | visible |'),
    ))));
    await tester.pumpAndSettle();
    final tables = tester.widgetList<Table>(find.byType(Table)).toList();
    expect(tables, hasLength(1));
    expect(tables.single.children.every((row) => row.children.length == 4),
        isTrue);
    expect(find.text('visible'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
  testWidgets(
      'large parse is asynchronous, lazy, and never publishes stale source',
      (tester) async {
    final source =
        List.generate(20000, (i) => 'line $i · Synthetic 中文🙂').join('\n');
    Widget app(String s) =>
        MaterialApp(home: Scaffold(body: MarkdownPreview(source: s)));
    await tester.pumpWidget(app(source));
    expect(find.text('Preparing preview…'), findsOneWidget);
    await tester.pump(const Duration(milliseconds: 120));
    // Give the real isolate time while the fake frame clock is paused.
    for (var i = 0;
        i < 30 && find.text('Preparing preview…').evaluate().isNotEmpty;
        i++) {
      await tester.runAsync(() async {
        await Future<void>.delayed(const Duration(milliseconds: 30));
      });
      await tester.pump();
    }
    await tester.pumpAndSettle();
    expect(find.text('line 0 · Synthetic 中文🙂', findRichText: true),
        findsOneWidget);
    expect(find.byType(Text).evaluate().length, lessThan(100));
    expect(
        tester
            .widget<ListView>(find.byType(ListView))
            .childrenDelegate
            .estimatedChildCount,
        20000);
    final next =
        List.generate(30000, (i) => 'OLD $i · synthetic 内容').join('\n');
    await tester.pumpWidget(app(next));
    await tester.pump(const Duration(milliseconds: 120));
    await tester.pumpWidget(app('new final source'));
    await tester.runAsync(() async {
      await Future<void>.delayed(const Duration(milliseconds: 150));
    });
    await tester.pumpAndSettle();
    expect(find.text('new final source', findRichText: true), findsOneWidget);
    expect(find.text('OLD 0 · synthetic 内容', findRichText: true), findsNothing);
    expect(tester.takeException(), isNull);
  });
  testWidgets('single large fenced/list/paragraph blocks remain bounded',
      (tester) async {
    final code = List.generate(900, (i) => 'code $i').join('\n');
    final long = 'A' * 9000;
    await tester.pumpWidget(MaterialApp(
        home: Scaffold(
            body: MarkdownPreview(
      source:
          '```\n$code\n```\n$long\n${List.generate(500, (i) => '- item $i').join('\n')}',
    ))));
    await tester.pumpAndSettle();
    final list = tester.widget<ListView>(find.byType(ListView));
    expect(list.childrenDelegate.estimatedChildCount, greaterThan(20));
    expect(
        tester
            .widgetList<Text>(find.byType(Text))
            .every((t) => (t.data?.length ?? 0) <= 4096),
        isTrue);
    expect(tester.takeException(), isNull);
  });
  testWidgets(
      'attachment preview decodes bounded static frame and preserves invalid original',
      (tester) async {
    final root = Directory.systemTemp.createTempSync('mootool-preview-images-');
    addTearDown(() => root.deleteSync(recursive: true));
    final attachments = NoteAttachmentStore(root);
    final picture = img.Image(width: 1600, height: 4);
    final relative = await tester.runAsync(() => attachments.importBytes(
        'fixture',
        name: 'wide.png',
        bytes: img.encodePng(picture)));
    final invalid = await tester.runAsync(() => attachments
        .importBytes('fixture', name: 'invalid.png', bytes: [1, 2, 3]));
    Widget app(String source) => MaterialApp(
        home: Scaffold(
            body: MarkdownPreview(
                source: source, noteId: 'fixture', attachments: attachments)));
    await tester.pumpWidget(app('![wide]($relative)'));
    for (var i = 0; i < 40 && find.byType(RawImage).evaluate().isEmpty; i++) {
      await tester.runAsync(() async {
        await Future<void>.delayed(const Duration(milliseconds: 20));
      });
      await tester.pump();
    }
    await tester.pumpAndSettle();
    final image = tester.widget<RawImage>(find.byType(RawImage)).image!;
    expect(image.width, lessThanOrEqualTo(1200));
    expect(image.height, greaterThan(0));
    await tester.pumpWidget(app('![invalid]($invalid)'));
    for (var i = 0;
        i < 40 && find.text('![invalid]($invalid)').evaluate().isEmpty;
        i++) {
      await tester.runAsync(() async {
        await Future<void>.delayed(const Duration(milliseconds: 20));
      });
      await tester.pump();
    }
    await tester.pumpAndSettle();
    expect(find.text('![invalid]($invalid)'), findsOneWidget);
    expect(
        attachments.resolve('fixture', invalid!)!.readAsBytesSync(), [1, 2, 3]);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
