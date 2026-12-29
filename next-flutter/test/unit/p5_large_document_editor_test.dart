import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/core/editor/editor_document.dart';
import 'package:mootool_next_flutter/design/widgets.dart';

void main() {
  testWidgets(
      'bounded viewport retains whole-document keyboard selection, copy, cut, paste and undo',
      (tester) async {
    tester.view.physicalSize = const Size(1024, 760);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    var clipboard = '';
    tester.binding.defaultBinaryMessenger
        .setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'Clipboard.setData') {
        clipboard = (call.arguments as Map)['text'] as String;
        return null;
      }
      if (call.method == 'Clipboard.getData') return {'text': clipboard};
      return null;
    });
    addTearDown(() => tester.binding.defaultBinaryMessenger
        .setMockMethodCallHandler(SystemChannels.platform, null));
    final body = List.generate(6000, (i) => 'Line $i · 中文🙂\r\n').join();
    final doc = EditorDocument(text: body);
    var changed = 0;
    Widget app() => MaterialApp(
        home: Scaffold(
            body: MooCodeEditor(
                document: doc,
                boundedViewport: true,
                onChanged: (_) {
                  changed++;
                })));
    await tester.pumpWidget(app());
    await tester.pumpAndSettle();
    EditableText field() =>
        tester.widget<EditableText>(find.byType(EditableText));
    EditableTextState state() =>
        tester.state<EditableTextState>(find.byType(EditableText));
    expect(field().controller.text.length, lessThan(48 * 1024 + 1));
    expect(field().controller.text.length, lessThan(body.length));
    await tester.tap(find.byType(EditableText));
    await tester.pump();
    Future<void> shortcut(LogicalKeyboardKey key) async {
      await tester.sendKeyDownEvent(LogicalKeyboardKey.control);
      await tester.sendKeyEvent(key);
      await tester.sendKeyUpEvent(LogicalKeyboardKey.control);
      await tester.pumpAndSettle();
    }

    await shortcut(LogicalKeyboardKey.keyA);
    expect(doc.selection.start, 0);
    expect(doc.selection.end, body.length);
    await shortcut(LogicalKeyboardKey.keyC);
    expect(clipboard, body);
    await shortcut(LogicalKeyboardKey.keyX);
    expect(doc.text, isEmpty);
    expect(clipboard, body);
    await shortcut(LogicalKeyboardKey.keyZ);
    expect(doc.text, body);
    await shortcut(LogicalKeyboardKey.keyA);
    clipboard = 'replacement 😀';
    await shortcut(LogicalKeyboardKey.keyV);
    expect(doc.text, clipboard);
    await shortcut(LogicalKeyboardKey.keyZ);
    expect(doc.text, body);
    await shortcut(LogicalKeyboardKey.keyA);
    state().userUpdateTextEditingValue(
        const TextEditingValue(
            text: 'typed across all segments',
            selection: TextSelection.collapsed(offset: 24)),
        SelectionChangedCause.keyboard);
    await tester.pumpAndSettle();
    expect(doc.text, 'typed across all segments');
    await shortcut(LogicalKeyboardKey.keyZ);
    expect(doc.text, body);
    expect(changed, greaterThan(4));
    await tester.pumpWidget(const SizedBox.shrink());
  });
  testWidgets(
      'external global selection finds correct segment and IME commits exact original plus edit',
      (tester) async {
    final body = List.generate(6000, (i) => 'Line $i · 中文🙂\r\n').join();
    final doc = EditorDocument(text: body);
    final changes = <bool>[];
    Widget app() => MaterialApp(
        home: Scaffold(
            body: MooCodeEditor(
                document: doc,
                boundedViewport: true,
                onChanged: (_) {},
                onCompositionChanged: changes.add)));
    await tester.pumpWidget(app());
    await tester.pumpAndSettle();
    final start = body.indexOf('Line 4800');
    doc.restoreView(start: start, end: start + 9);
    await tester.pumpWidget(app());
    await tester.pumpAndSettle();
    final state = tester.state<EditableTextState>(find.byType(EditableText));
    final field = state.widget.controller;
    expect(field.text, contains('Line 4800'));
    expect(field.selection.textInside(field.text), 'Line 4800');
    final r = field.selection;
    final prefix = field.text.substring(0, r.start),
        suffix = field.text.substring(r.end);
    final next = '$prefix你好$suffix';
    state.userUpdateTextEditingValue(
        TextEditingValue(
            text: next,
            selection: TextSelection.collapsed(offset: prefix.length + 2),
            composing: TextRange(start: prefix.length, end: prefix.length + 2)),
        SelectionChangedCause.keyboard);
    await tester.pump();
    expect(doc.text, body);
    expect(changes.last, true);
    state.userUpdateTextEditingValue(
        TextEditingValue(
            text: next,
            selection: TextSelection.collapsed(offset: prefix.length + 2)),
        SelectionChangedCause.keyboard);
    await tester.pumpAndSettle();
    expect(
        doc.text, '${body.substring(0, start)}你好${body.substring(start + 9)}');
    expect(changes.last, false);
    await tester.pumpWidget(const SizedBox.shrink());
  });
  testWidgets(
      'native standard select intent and read-only copy handle whole range, including oversized grapheme',
      (tester) async {
    var clipboard = '';
    tester.binding.defaultBinaryMessenger
        .setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'Clipboard.setData') {
        clipboard = call.arguments['text'] as String;
        return null;
      }
      return null;
    });
    addTearDown(() => tester.binding.defaultBinaryMessenger
        .setMockMethodCallHandler(SystemChannels.platform, null));
    final body = List.generate(2000, (i) => 'line $i 你好🙂\n').join();
    final doc = EditorDocument(text: body);
    await tester.pumpWidget(MaterialApp(
        home: Scaffold(
            body: MooCodeEditor(
                document: doc,
                boundedViewport: true,
                readOnly: true,
                onChanged: (_) {}))));
    await tester.pumpAndSettle();
    final editor = tester.state<EditableTextState>(find.byType(EditableText));
    editor.widget.focusNode.requestFocus();
    await tester.pump();
    Actions.maybeInvoke(editor.context,
        const SelectAllTextIntent(SelectionChangedCause.keyboard));
    await tester.pumpAndSettle();
    expect(doc.selection.end, body.length);
    Actions.maybeInvoke(editor.context, CopySelectionTextIntent.copy);
    await tester.pumpAndSettle();
    expect(clipboard, body);
    Actions.maybeInvoke(editor.context,
        const CopySelectionTextIntent.cut(SelectionChangedCause.keyboard));
    await tester.pumpAndSettle();
    expect(doc.text, body);
    final huge = 'a${List.filled(60000, '\u0301').join()}';
    final long = EditorDocument(text: huge);
    await tester.pumpWidget(MaterialApp(
        home: Scaffold(
            body: MooCodeEditor(
                key: const ValueKey('oversized'),
                document: long,
                boundedViewport: true,
                onChanged: (_) {}))));
    await tester.pumpAndSettle();
    expect(find.byType(EditableText), findsNothing);
    await tester.tap(find.text('Select entire document'));
    await tester.pumpAndSettle();
    expect(long.selection.end, huge.length);
    await tester.tap(find.text('Copy selection'));
    await tester.pumpAndSettle();
    expect(clipboard, huge);
    expect(long.text, huge);
    await tester.pumpWidget(const SizedBox.shrink());
  });
  testWidgets(
      'crossing viewport threshold preserves keyboard undo and document identity',
      (tester) async {
    final body = List.filled(1599, 'line').join('\n');
    final doc = EditorDocument(text: body);
    await tester.pumpWidget(MaterialApp(
        home: Scaffold(
            body: MooCodeEditor(
                document: doc, boundedViewport: true, onChanged: (_) {}))));
    await tester.pumpAndSettle();
    final old = tester.state<EditableTextState>(find.byType(EditableText));
    expect(old.widget.controller.text, body);
    await tester.tap(find.byType(EditableText));
    await tester.pump();
    final next = '$body\nnew';
    old.userUpdateTextEditingValue(
        TextEditingValue(
            text: next,
            selection: TextSelection.collapsed(offset: next.length)),
        SelectionChangedCause.keyboard);
    await tester.pumpAndSettle();
    final current = tester.state<EditableTextState>(find.byType(EditableText));
    expect(doc.text, next);
    expect(current.widget.controller.text.length, lessThan(next.length));
    expect(current.widget.focusNode.hasFocus, true);
    await tester.sendKeyDownEvent(LogicalKeyboardKey.meta);
    await tester.sendKeyEvent(LogicalKeyboardKey.keyZ);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.meta);
    await tester.pumpAndSettle();
    expect(doc.text, body);
    await tester.pumpWidget(const SizedBox.shrink());
  });
  testWidgets(
      'global range, segment-boundary deletion and shortcuts never lose bytes',
      (tester) async {
    final body = List.generate(2200, (i) => 'Line $i 中文🙂\r\n').join();
    final doc = EditorDocument(text: body);
    Widget app() => MaterialApp(
            home: Scaffold(
                body: MooCodeEditor(
          document: doc,
          boundedViewport: true,
          onChanged: (_) {},
        )));
    await tester.pumpWidget(app());
    await tester.pumpAndSettle();
    EditableTextState editor() =>
        tester.state<EditableTextState>(find.byType(EditableText));
    Future<void> moveTo(int start, int end) async {
      doc.restoreView(start: start, end: end);
      await tester.pumpWidget(app());
      await tester.pumpAndSettle();
      editor().widget.focusNode.requestFocus();
      await tester.pump();
    }

    final boundary = body.indexOf('Line 400');
    await moveTo(boundary, boundary);
    expect(editor().widget.controller.text, startsWith('Line 400'));
    await tester.sendKeyEvent(LogicalKeyboardKey.backspace);
    await tester.pumpAndSettle();
    expect(
        doc.text, body.substring(0, boundary - 2) + body.substring(boundary));
    await tester.sendKeyDownEvent(LogicalKeyboardKey.control);
    await tester.sendKeyEvent(LogicalKeyboardKey.keyZ);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.control);
    await tester.pumpAndSettle();
    expect(doc.text, body);
    final start = body.indexOf('Line 390'), end = body.indexOf('Line 820');
    await moveTo(start, end);
    await tester.sendKeyEvent(LogicalKeyboardKey.backspace);
    await tester.pumpAndSettle();
    expect(doc.text, body.substring(0, start) + body.substring(end));
    await tester.sendKeyDownEvent(LogicalKeyboardKey.control);
    await tester.sendKeyEvent(LogicalKeyboardKey.keyZ);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.control);
    await tester.pumpAndSettle();
    expect(doc.text, body);
    await moveTo(start, start);
    await tester.sendKeyDownEvent(LogicalKeyboardKey.meta);
    await tester.sendKeyDownEvent(LogicalKeyboardKey.shift);
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowDown);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.shift);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.meta);
    await tester.pumpAndSettle();
    expect(doc.selection.start, start);
    expect(doc.selection.end, body.length);
    await tester.pumpWidget(const SizedBox.shrink());
  });
  testWidgets(
      'clicking an already collapsed viewport caret collapses the global range',
      (tester) async {
    final body = List.generate(2200, (i) => 'Line $i 中文🙂\n').join();
    final doc = EditorDocument(text: body);
    Widget app() => MaterialApp(
            home: Scaffold(
                body: MooCodeEditor(
          document: doc,
          boundedViewport: true,
          onChanged: (_) {},
        )));
    await tester.pumpWidget(app());
    await tester.pumpAndSettle();
    final boundary = body.indexOf('Line 400');
    doc.restoreView(start: boundary - 20, end: boundary);
    await tester.pumpWidget(app());
    await tester.pumpAndSettle();
    final field = tester.state<EditableTextState>(find.byType(EditableText));
    expect(field.widget.controller.selection.isCollapsed, isTrue);
    expect(field.widget.controller.selection.extentOffset, 0);
    expect(doc.selection.isCollapsed, isFalse);
    final render = field.renderEditable;
    final caret = render.getLocalRectForCaret(const TextPosition(offset: 0));
    final point = render.localToGlobal(Offset(caret.left + 1, caret.center.dy));
    await tester.tapAt(point);
    await tester.pumpAndSettle();
    expect(doc.selection.isCollapsed, isTrue);
    expect(doc.selection.start, boundary);
    await tester.pumpWidget(const SizedBox.shrink());
  });
  testWidgets(
      'character arrows cross viewport boundaries and keep global shift anchor',
      (tester) async {
    final body = List.generate(2200, (i) => 'Line $i 中文🙂\r\n').join();
    final doc = EditorDocument(text: body);
    Widget app() => MaterialApp(
        home: Scaffold(
            body: MooCodeEditor(
                document: doc, boundedViewport: true, onChanged: (_) {})));
    await tester.pumpWidget(app());
    await tester.pumpAndSettle();
    EditableTextState field() =>
        tester.state<EditableTextState>(find.byType(EditableText));
    final boundary = body.indexOf('Line 400');
    doc.restoreView(start: boundary, end: boundary);
    await tester.pumpWidget(app());
    await tester.pumpAndSettle();
    field().widget.focusNode.requestFocus();
    await tester.pump();
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowLeft);
    await tester.pumpAndSettle();
    expect(doc.selection.start, boundary - 2,
        reason: 'CRLF is a single grapheme');
    expect(field().widget.controller.text, contains('Line 399'));
    // Shift-right reaches the following page and further movement retains
    // the original anchor instead of replacing only the current page range.
    await tester.sendKeyDownEvent(LogicalKeyboardKey.shift);
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowRight);
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowRight);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.shift);
    await tester.pumpAndSettle();
    expect(doc.selection.start, boundary - 2);
    expect(doc.selection.end, boundary + 1);
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowLeft);
    await tester.pumpAndSettle();
    expect(doc.selection.isCollapsed, true);
    expect(doc.selection.start, boundary - 2);
    doc.restoreView(start: boundary + 1, end: boundary + 1);
    await tester.pumpWidget(app());
    await tester.pumpAndSettle();
    field().widget.focusNode.requestFocus();
    await tester.pump();
    await tester.sendKeyDownEvent(LogicalKeyboardKey.shift);
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowLeft);
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowLeft);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.shift);
    await tester.pumpAndSettle();
    expect(doc.selectionStart, boundary + 1);
    expect(doc.selectionEnd, boundary - 2);
    expect(doc.text, body);
    await tester.pumpWidget(const SizedBox.shrink());
  });
  testWidgets(
      'vertical arrows at segment boundaries keep logical column and shift range',
      (tester) async {
    final body = List.generate(
        2200, (i) => 'Line ${i.toString().padLeft(4, "0")} 中文🙂\r\n').join();
    final doc = EditorDocument(text: body);
    Widget app() => MaterialApp(
        home: Scaffold(
            body: MooCodeEditor(
                document: doc, boundedViewport: true, onChanged: (_) {})));
    await tester.pumpWidget(app());
    await tester.pumpAndSettle();
    EditableTextState field() =>
        tester.state<EditableTextState>(find.byType(EditableText));
    final previous = body.indexOf('Line 0399') + 5,
        next = body.indexOf('Line 0400') + 5;
    doc.restoreView(start: previous, end: previous);
    await tester.pumpWidget(app());
    await tester.pumpAndSettle();
    field().widget.focusNode.requestFocus();
    await tester.pump();
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowDown);
    await tester.pumpAndSettle();
    expect(doc.selection.start, next);
    expect(field().widget.controller.text, startsWith('Line 0400'));
    await tester.sendKeyDownEvent(LogicalKeyboardKey.shift);
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowUp);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.shift);
    await tester.pumpAndSettle();
    expect(doc.selectionStart, next);
    expect(doc.selectionEnd, previous);
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowUp);
    await tester.pumpAndSettle();
    expect(doc.selection.isCollapsed, true);
    expect(doc.selection.start, previous);
    expect(doc.text, body);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
