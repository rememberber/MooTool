// Opt-in local benchmark. Runs the real production workbench and Markdown
// preview in an explicitly marked isolated synthetic profile.
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/features/quick_note/markdown_preview.dart';
import 'package:mootool_next_flutter/main.dart' as product;

Future<void> until(bool Function() predicate) async {
  final end = DateTime.now().add(const Duration(seconds: 25));
  while (!predicate()) {
    if (DateTime.now().isAfter(end)) throw StateError('Preview timeout');
    await Future<void>.delayed(const Duration(milliseconds: 20));
  }
}

(ListView?, int) preview() {
  ListView? list;
  var visibleText = 0;
  void inside(Element e) {
    if (e.widget is ListView) list = e.widget as ListView;
    if (e.widget is Text) visibleText++;
    e.visitChildren(inside);
  }

  void visit(Element e) {
    if (e.widget is MarkdownPreview) {
      e.visitChildren(inside);
    } else {
      e.visitChildren(visit);
    }
  }

  final root = WidgetsBinding.instance.rootElement;
  if (root != null) visit(root);
  return (list, visibleText);
}

Future<double> rss() async {
  final result = await Process.run('/bin/ps', ['-o', 'rss=', '-p', '$pid']);
  return double.parse((result.stdout as String).trim()) / 1024;
}

Future<void> main(List<String> args) async {
  WidgetsFlutterBinding.ensureInitialized();
  final path = LaunchArgs.parse(args).dataDir;
  if (path == null || !Platform.isMacOS) exit(2);
  final root = Directory(path).resolveSymbolicLinksSync();
  if (!root.startsWith('/private/tmp/mootool-flutter-preview-scale.') ||
      !File('$root/fixture-marker').existsSync()) exit(2);
  final report = File('$root/preview-result.json');
  final controller =
      AppController(AppPaths(Directory(root)), guardSingleWriter: true);
  final boot = Completer<void>();
  final key = GlobalKey();
  runApp(RepaintBoundary(
      key: key,
      child: product.MooToolBoot(
        controller: controller,
        onWorkbenchFrame: () {
          if (!boot.isCompleted) boot.complete();
        },
      )));
  try {
    await boot.future.timeout(const Duration(seconds: 25));
    final baseline = await rss();
    final lines = List.generate(20000, (i) {
      if (i == 0) return '# Synthetic local Markdown';
      if (i >= 1 && i < 5)
        return ['', '| A | B |', '|---|---|', '| one | two |', '| ragged |'][i];
      if (i >= 1000 && i < 3000) return '- list item $i 中文🙂';
      if (i == 6000 || i == 9000) return '```';
      if (i > 6000 && i < 9000) return 'const line$i = "synthetic 日本語";';
      return 'paragraph $i · 中文と日本語 🙂';
    });
    final source = lines.join('\n');
    final clock = Stopwatch()..start();
    controller.openTool('quickNote');
    controller.setNoteText(source);
    controller.note.viewMode = 'split';
    controller.refresh();
    await until(() => preview().$1 != null);
    await WidgetsBinding.instance.endOfFrame;
    final (list, visibleText) = preview();
    final blocks = list!.childrenDelegate.estimatedChildCount;
    if (blocks == null || blocks < 1000 || visibleText > 150)
      throw StateError('Preview is not lazy: $blocks, $visibleText');
    final splitMs = clock.elapsedMilliseconds;
    final splitRss = await rss();
    final boundary =
        key.currentContext?.findRenderObject() as RenderRepaintBoundary?;
    if (boundary != null) {
      final bitmap = await boundary.toImage(pixelRatio: 1);
      final bytes = await bitmap.toByteData(format: ui.ImageByteFormat.png);
      bitmap.dispose();
      if (bytes != null)
        await File('$root/synthetic-split.png')
            .writeAsBytes(bytes.buffer.asUint8List());
    }
    controller.openTool('json');
    final json =
        '[\n${List.generate(20000, (i) => '{"line":$i,"text":"synthetic"}').join(',\n')}\n]';
    controller.setJsonText(json);
    await WidgetsBinding.instance.endOfFrame;
    controller.openTool('quickNote');
    await until(() => preview().$1 != null);
    await WidgetsBinding.instance.endOfFrame;
    if (controller.note.document.text != source ||
        controller.json.document.text != json)
      throw StateError('Resident source changed');
    await controller.persist();
    final both = await rss();
    await Future<void>.delayed(const Duration(seconds: 10));
    final idle = await rss();
    await report.writeAsString(
        jsonEncode({
          'phase': 'passed',
          'pid': pid,
          'lines': lines.length,
          'noteBytes': utf8.encode(source).length,
          'previewBlocks': blocks,
          'visibleTextWidgets': visibleText,
          'splitRenderMs': splitMs,
          'baselineMiB': baseline,
          'splitMiB': splitRss,
          'bothResidentMiB': both,
          'idle10sMiB': idle,
          'sourceIntact': true,
        }),
        flush: true);
  } catch (e) {
    await report.writeAsString(
        jsonEncode({'phase': 'failed', 'pid': pid, 'error': e.toString()}),
        flush: true);
  }
}
