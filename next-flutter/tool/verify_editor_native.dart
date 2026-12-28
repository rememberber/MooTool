// Isolated, non-production native acceptance for full-document editor scale.
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/main.dart' as product;
import 'package:mootool_next_flutter/design/widgets.dart';

EditableTextState? editor(String text) {
  EditableTextState? found;
  void visit(Element child) {
    if (child is StatefulElement &&
        child.state is EditableTextState &&
        (child.state as EditableTextState).widget.controller.text == text) {
      found = child.state as EditableTextState;
    }
    if (found == null) child.visitChildren(visit);
  }

  final root = WidgetsBinding.instance.rootElement;
  if (root != null) visit(root);
  return found;
}

Future<void> until(bool Function() predicate) async {
  final end = DateTime.now().add(const Duration(seconds: 25));
  while (!predicate()) {
    if (DateTime.now().isAfter(end)) throw StateError('Timeout');
    await Future<void>.delayed(const Duration(milliseconds: 20));
  }
}

Future<void> main(List<String> args) async {
  WidgetsFlutterBinding.ensureInitialized();
  final requested = LaunchArgs.parse(args).dataDir;
  if (requested == null || !Platform.isMacOS) exit(2);
  final root = Directory(requested).resolveSymbolicLinksSync();
  if (!root.startsWith('/private/tmp/mootool-flutter-editor-scale.') ||
      !File('$root/fixture-marker').existsSync()) exit(2);
  final c = AppController(AppPaths(Directory(root)), guardSingleWriter: true);
  final report = File('$root/scale.json');
  final boot = Completer<void>();
  runApp(product.MooToolBoot(
      controller: c, onWorkbenchFrame: () => boot.complete()));
  try {
    await boot.future.timeout(const Duration(seconds: 25));
    final reports = <Map<String, Object?>>[];
    final note =
        List.generate(20000, (i) => 'Line $i · 中文と日本語 🙂 synthetic note')
            .join('\n');
    final json =
        '[\n${List.generate(20000, (i) => '{"line":$i,"text":"合成 synthetic"}').join(',\n')}\n]';
    for (final task in [('quickNote', note), ('json', json)]) {
      final (id, body) = task;
      final clock = Stopwatch()..start();
      c.openTool(id);
      if (id == 'json') {
        c.setJsonText(body);
      } else {
        c.setNoteText(body);
      }
      await until(() => editor(body) != null);
      await WidgetsBinding.instance.endOfFrame;
      final renderMs = clock.elapsedMilliseconds;
      final state = editor(body)!;
      final field = state.widget.controller;
      state.widget.focusNode.requestFocus();
      await WidgetsBinding.instance.endOfFrame;
      clock.reset();
      state.selectAll(SelectionChangedCause.keyboard);
      await WidgetsBinding.instance.endOfFrame;
      final selectMs = clock.elapsedMilliseconds;
      if (field.selection.start != 0 || field.selection.end != body.length)
        throw StateError('Select all limited to visible viewport');
      final next = id == 'json' ? '$body ' : '$body\nlast synthetic line';
      clock.reset();
      state.userUpdateTextEditingValue(
          TextEditingValue(
              text: next,
              selection: TextSelection.collapsed(offset: next.length)),
          SelectionChangedCause.keyboard);
      await WidgetsBinding.instance.endOfFrame;
      final editMs = clock.elapsedMilliseconds;
      final document = id == 'json' ? c.json.document : c.note.document;
      if (document.text != next)
        throw StateError('Native production editor did not synchronize');
      if (!state.mounted) throw StateError('Editor unmounted during edit');
      final previous = Actions.maybeInvoke(state.context, const UndoIntent());
      await WidgetsBinding.instance.endOfFrame;
      if (document.text != body)
        throw StateError('Undo did not restore original text ($previous)');
      await c.persist();
      reports.add({
        'tool': id,
        'lines': body.split('\n').length,
        'utf8Bytes': utf8.encode(body).length,
        'renderMs': renderMs,
        'allSelectionMs': selectMs,
        'editMs': editMs,
        'undo': true,
        'retainedCodeUnits': document.retainedCodeUnits
      });
    }
    c.openTool('mootool');
    await WidgetsBinding.instance.endOfFrame;
    if (editor(note) == null || editor(json) == null)
      throw StateError('Resident editors were lost');
    await report.writeAsString(
        jsonEncode({
          'phase': 'passed',
          'pid': pid,
          'tools': reports,
          'resident': true
        }),
        flush: true);
  } catch (e) {
    await report.writeAsString(
        jsonEncode({'phase': 'failed', 'pid': pid, 'error': e.toString()}),
        flush: true);
  }
}
