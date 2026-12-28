// Isolated, non-production native acceptance for full-document editor scale.
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/main.dart' as product;
import 'package:mootool_next_flutter/design/widgets.dart';

EditableTextState? editor(Object document) {
  EditableTextState? found;
  void inside(Element child) {
    if (child is StatefulElement &&
        child.state is EditableTextState &&
        (child.state as EditableTextState).widget.maxLines == null) {
      found = child.state as EditableTextState;
    }
    if (found == null) child.visitChildren(inside);
  }

  void visit(Element child) {
    if (child.widget is MooCodeEditor &&
        identical((child.widget as MooCodeEditor).document, document)) {
      child.visitChildren(inside);
    } else if (found == null) {
      child.visitChildren(visit);
    }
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
  var phase = "boot";
  try {
    await boot.future.timeout(const Duration(seconds: 25));
    final lines = int.tryParse(args
                .where((a) => a.startsWith('--lines='))
                .firstOrNull
                ?.substring(8) ??
            '20000') ??
        20000;
    if (![2000, 5000, 20000].contains(lines))
      throw StateError('Unsupported fixture size');
    final wrap = !args.contains('--nowrap');
    c.note.wrap = wrap;
    c.json.wrap = wrap;
    Future<double> rss() async {
      final p = await Process.run('/bin/ps', ['-o', 'rss=', '-p', '$pid']);
      return double.parse((p.stdout as String).trim()) / 1024;
    }

    final baseline = await rss();
    final reports = <Map<String, Object?>>[];
    final note =
        List.generate(lines, (i) => 'Line $i · 中文と日本語 🙂 synthetic note')
            .join('\n');
    final json =
        '[\n${List.generate(lines, (i) => '{"line":$i,"text":"合成 synthetic"}').join(',\n')}\n]';
    for (final task in [('quickNote', note), ('json', json)]) {
      final (id, body) = task;
      phase = "$id render";
      final document = id == "json" ? c.json.document : c.note.document;
      final clock = Stopwatch()..start();
      c.openTool(id);
      if (id == 'json') {
        c.setJsonText(body);
      } else {
        c.setNoteText(body);
      }
      await until(() => editor(document) != null);
      await WidgetsBinding.instance.endOfFrame;
      final renderMs = clock.elapsedMilliseconds;
      final state = editor(document)!;
      final field = state.widget.controller;
      final visibleUnits = field.text.length;
      final afterRender = await rss();
      phase = "$id select";
      state.widget.focusNode.requestFocus();
      await WidgetsBinding.instance.endOfFrame;
      clock.reset();
      if (!state.mounted) throw StateError('Editor not mounted before select');
      if (Actions.maybeFind<WholeDocumentSelectIntent>(state.context) != null) {
        Actions.maybeInvoke(state.context, const WholeDocumentSelectIntent());
      } else {
        state.selectAll(SelectionChangedCause.keyboard);
      }
      await WidgetsBinding.instance.endOfFrame;
      final selectMs = clock.elapsedMilliseconds;
      if (document.selection.start != 0 ||
          document.selection.end != body.length)
        throw StateError('Select all limited to visible viewport');
      phase = "$id edit";
      final next = id == 'json' ? '$body ' : '$body\nlast synthetic line';
      clock.reset();
      state.userUpdateTextEditingValue(
          TextEditingValue(
              text: next,
              selection: TextSelection.collapsed(offset: next.length)),
          SelectionChangedCause.keyboard);
      await WidgetsBinding.instance.endOfFrame;
      final editMs = clock.elapsedMilliseconds;
      if (document.text != next)
        throw StateError('Native production editor did not synchronize');
      await until(() => editor(document) != null);
      phase = "$id undo";
      final editedState = editor(document)!;
      if (!editedState.mounted)
        throw StateError('Editor unmounted during edit');
      final previous =
          Actions.maybeInvoke(editedState.context, const UndoIntent());
      await WidgetsBinding.instance.endOfFrame;
      if (document.text != body)
        throw StateError('Undo did not restore original text ($previous)');
      await c.persist();
      reports.add({
        'tool': id,
        'lines': body.split('\n').length,
        'utf8Bytes': utf8.encode(body).length,
        'renderMs': renderMs,
        'visibleCodeUnits': visibleUnits,
        'rssAfterRenderMiB': afterRender,
        'rssAfterUndoPersistMiB': await rss(),
        'allSelectionMs': selectMs,
        'editMs': editMs,
        'undo': true,
        'retainedCodeUnits': document.retainedCodeUnits
      });
    }
    c.openTool('mootool');
    await WidgetsBinding.instance.endOfFrame;
    if (editor(c.note.document) == null || editor(c.json.document) == null)
      throw StateError('Resident editors were lost');
    final afterBoth = await rss();
    await Future<void>.delayed(const Duration(seconds: 1));
    final idle1 = await rss();
    await Future<void>.delayed(const Duration(seconds: 9));
    final idle10 = await rss();
    await report.writeAsString(
        jsonEncode({
          'phase': 'passed',
          'linesPerTool': lines,
          'wrap': wrap,
          'baselineMiB': baseline,
          'bothResidentMiB': afterBoth,
          'idle1sMiB': idle1,
          'idle10sMiB': idle10,
          'pid': pid,
          'tools': reports,
          'resident': true
        }),
        flush: true);
  } catch (e) {
    await report.writeAsString(
        jsonEncode({'phase': 'failed', 'pid': pid, 'error': '$phase: $e'}),
        flush: true);
  }
}
