import 'dart:io';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/core/desktop/desktop_host.dart';
import 'package:mootool_next_flutter/core/editor/editor_document.dart';
import 'package:mootool_next_flutter/design/theme.dart';
import 'package:mootool_next_flutter/design/widgets.dart';
import 'package:mootool_next_flutter/main.dart';

void main() {
  testWidgets(
      'marked Chinese input is not saved or recorded until commit; all lines select, undo, scroll and wrap',
      (tester) async {
    final body =
        List.generate(2200, (i) => '第 $i 行  ${'wide 中文🙂 ' * 8}').join('\n');
    final doc = EditorDocument(text: body);
    var changes = 0;
    var wrap = true;
    await tester.pumpWidget(MaterialApp(
        theme: buildTheme(
            brightness: Brightness.dark,
            uiFontSize: 13,
            accent: const Color(0xFFFFCF46)),
        home: Scaffold(
            body: StatefulBuilder(
          builder: (context, setState) => Column(children: [
            TextButton(
                onPressed: () => setState(() => wrap = !wrap),
                child: const Text('wrap')),
            Expanded(
                child: MooCodeEditor(
                    document: doc,
                    wrap: wrap,
                    autofocus: true,
                    onChanged: (_) => changes++)),
          ]),
        ))));
    await tester.pumpAndSettle();
    final field = find.byType(TextField);
    final editable = find.byType(EditableText);
    expect(field, findsOneWidget);
    await tester.tap(field);
    await tester.pump();
    final controller = tester.widget<EditableText>(editable).controller;
    final original = doc.text;
    tester.testTextInput.updateEditingValue(TextEditingValue(
        text: '中$original',
        selection: const TextSelection.collapsed(offset: 1),
        composing: const TextRange(start: 0, end: 1)));
    await tester.pump();
    expect(doc.text, original);
    expect(doc.canUndo, false);
    expect(changes, 0);
    tester.testTextInput.updateEditingValue(TextEditingValue(
        text: '中文$original',
        selection: const TextSelection.collapsed(offset: 2),
        composing: TextRange.empty));
    await tester.pump();
    expect(doc.text, '中文$original');
    expect(changes, 1);
    await tester.sendKeyDownEvent(LogicalKeyboardKey.metaLeft);
    await tester.sendKeyEvent(LogicalKeyboardKey.keyA);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.metaLeft);
    await tester.pump();
    expect(controller.selection.start, 0);
    expect(controller.selection.end, doc.text.length);
    expect(doc.selection.end, doc.text.length);
    await tester.sendKeyDownEvent(LogicalKeyboardKey.metaLeft);
    await tester.sendKeyEvent(LogicalKeyboardKey.keyZ);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.metaLeft);
    await tester.pump();
    expect(doc.text, original);
    await tester.drag(field, const Offset(0, -500));
    await tester.pumpAndSettle();
    final scroll = tester.widget<TextField>(field).scrollController!;
    scroll.jumpTo(1250);
    await tester.pump();
    expect(doc.scrollY, closeTo(1250, 1));
    expect(tester.takeException(), isNull);
    await tester.tap(find.text('wrap'));
    await tester.pumpAndSettle();
    expect(doc.text, original);
    expect(tester.takeException(), isNull);
    await tester.tap(field, buttons: kSecondaryMouseButton);
    await tester.pumpAndSettle();
    expect(find.byType(AdaptiveTextSelectionToolbar), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  }, variant: TargetPlatformVariant({TargetPlatform.macOS}));

  testWidgets(
      'Note capsule modes and narrow library and replace panes remain reachable',
      (tester) async {
    final dir = Directory.systemTemp.createTempSync('mootool-note-approved-');
    final c = AppController(AppPaths(dir), desktopHost: MemoryDesktopHost());
    addTearDown(() {
      c.dispose();
      if (dir.existsSync()) dir.deleteSync(recursive: true);
    });
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    await tester.runAsync(c.load);
    c.openTool('quickNote');
    for (final width in [1440.0, 1024.0, 760.0]) {
      tester.view.physicalSize = Size(width, 820);
      await tester.pumpWidget(MooToolApp(controller: c));
      await tester.pumpAndSettle();
      expect(
          tester
              .widget<CompactButton>(find.byKey(const ValueKey('note-save')))
              .primary,
          true);
      await tester.tap(find.byKey(const ValueKey('note-mode-split')));
      await tester.pumpAndSettle();
      expect(c.note.viewMode, 'split');
      expect(find.byType(MooCodeEditor), findsOneWidget);
      expect(tester.takeException(), isNull, reason: 'width $width');
      await tester.tap(find.byKey(const ValueKey('note-mode-editor')));
      await tester.pumpAndSettle();
    }
    await tester.tap(find.byKey(const ValueKey('note-library')));
    await tester.pumpAndSettle();
    expect(find.byType(Dialog), findsOneWidget);
    expect(find.text(c.t('note.vault.new')), findsOneWidget);
    await tester.tap(find.byTooltip(c.t('common.close')).last);
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('note-replace')));
    await tester.pumpAndSettle();
    expect(find.byType(Dialog), findsOneWidget);
    expect(find.text(c.t('note.replace.hint')), findsOneWidget);
    await tester.tap(find.byTooltip(c.t('common.close')).last);
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('note-more')));
    await tester.pumpAndSettle();
    for (final key in [
      'note.image',
      'note.clipboardImage',
      'note.column',
      'note.columnDelete',
      'note.columnInsert',
      'json.action.import',
      'json.action.export'
    ]) {
      expect(find.text(c.t(key)), findsOneWidget, reason: key);
    }
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
