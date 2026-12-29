// Dedicated acceptance target; never included in the production entrypoint.
// Operates only on an explicit disposable profile, with two synthetic editors.
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/rendering.dart';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/main.dart' as product;
import 'package:mootool_next_flutter/features/workbench/detached_editor.dart';

String sample(String id) =>
    id == 'json' ? '{"detached":true}' : 'Detached synthetic note';
Future<void> until(bool Function() condition) async {
  final end = DateTime.now().add(const Duration(seconds: 25));
  while (!condition()) {
    if (DateTime.now().isAfter(end)) throw StateError('Timed out');
    await Future<void>.delayed(const Duration(milliseconds: 100));
  }
}

Future<void> main(List<String> args) async {
  WidgetsFlutterBinding.ensureInitialized();
  final paths = args.where((s) => s.startsWith('--data-dir=')).toList();
  if (paths.length != 1) return;
  final root = Directory(paths.single.substring('--data-dir='.length));
  if (!root.path.startsWith('/tmp/mootool-flutter-detached-native-') ||
      !root.existsSync()) return;
  final report = File('${root.path}/acceptance.json');
  final controller = AppController(AppPaths(root), guardSingleWriter: true);
  runApp(product.MooToolBoot(controller: controller));
  try {
    await until(() => controller.desktopCaps.detachedEditors);
    controller.setJsonText('{"initial":1}');
    controller.setNoteText('Initial test note');
    await controller.detachTool('json');
    await controller.detachTool('quickNote');
    await until(() =>
        controller.coordinator.ownerOf('json') == 'detached-json' &&
        controller.coordinator.ownerOf('quickNote') == 'detached-quickNote');
    await until(() =>
        controller.json.document.text == sample('json') &&
        controller.note.document.text == sample('quickNote'));
    await until(() =>
        File('${root.path}/child-json.png').existsSync() &&
        File('${root.path}/child-quickNote.png').existsSync());
    // Retain the actual three native windows long enough for external PID-
    // scoped enumeration. No system screenshots or production profile access.
    final hostWindows = await const MethodChannel(
            'com.rememberber.mootool.next.flutter/desktop')
        .invokeMethod<List<Object?>>('detachedWindowState');
    if (hostWindows == null ||
        hostWindows.length != 2 ||
        !hostWindows.every((e) =>
            e is Map &&
            e['visible'] == true &&
            e['ready'] == true &&
            (e['width'] as num) >= 640 &&
            (e['height'] as num) >= 480 &&
            (e['windowNumber'] as num) > 0)) {
      throw StateError(
          'Native child windows are not visible or correctly sized');
    }
    final windowNumbers =
        hostWindows.map((e) => (e as Map)['windowNumber']).toSet();
    if (windowNumbers.length != 2)
      throw StateError('Native window numbers are not distinct');
    await report.writeAsString(
        jsonEncode(
            {'phase': 'three-windows', 'pid': pid, 'hostWindows': hostWindows}),
        flush: true);
    await Future<void>.delayed(const Duration(seconds: 8));
    await controller.dockTool('json');
    await controller.dockTool('quickNote');
    await until(() => controller.detachedToolIds.isEmpty);
    await controller.persist();
    final workspace = await controller.paths.workspaceFile.readAsString();
    if (!workspace.contains('detached') ||
        !workspace.contains(sample('quickNote'))) {
      throw StateError('Missing persisted synthetic note');
    }
    await report.writeAsString(
        jsonEncode({
          'phase': 'passed',
          'pid': pid,
          'json': controller.json.document.text == sample('json'),
          'note': controller.note.document.text == sample('quickNote'),
          'owners': [
            controller.coordinator.ownerOf('json'),
            controller.coordinator.ownerOf('quickNote')
          ]
        }),
        flush: true);
  } catch (e) {
    await report.writeAsString(
        jsonEncode({'phase': 'failed', 'error': e.toString()}),
        flush: true);
  }
}

@pragma('vm:entry-point')
Future<void> detachedWindowMain() async {
  WidgetsFlutterBinding.ensureInitialized();
  final capture = Platform.environment['MOOTOOL_FLUTTER_DETACHED_CAPTURE_ROOT'];
  if (capture == null ||
      !capture.startsWith('/tmp/mootool-flutter-detached-native-') ||
      !Directory(capture).existsSync()) return;
  final initial =
      await detachedChannel.invokeMethod<Map<Object?, Object?>>('initial');
  if (initial == null) return;
  final id = initial['id'] as String;
  final key = GlobalKey();
  // Run the actual production editor component, not a synthetic placeholder.
  // Capture only this engine's own RepaintBoundary; no system screen access.
  runApp(RepaintBoundary(
      key: key,
      child: DetachedEditorApp(initial: Map<String, Object?>.from(initial))));
  EditableTextState? editor;
  void visit(Element node) {
    if (node is StatefulElement && node.state is EditableTextState) {
      final state = node.state as EditableTextState;
      if (!state.widget.readOnly) editor = state;
    }
    node.visitChildren(visit);
  }

  await until(() {
    final element = key.currentContext;
    if (element is Element) visit(element);
    return editor != null;
  });
  // Drive the actual editor's Flutter text input callback. Edits and save/
  // dock flow through production DetachedEditorApp and the native host.
  final text = sample(id);
  editor!.userUpdateTextEditingValue(
      TextEditingValue(
          text: text, selection: TextSelection.collapsed(offset: text.length)),
      SelectionChangedCause.keyboard);
  await Future<void>.delayed(const Duration(milliseconds: 500));
  await WidgetsBinding.instance.endOfFrame;
  final boundary =
      key.currentContext?.findRenderObject() as RenderRepaintBoundary?;
  if (boundary == null) return;
  final snapshot = await boundary.toImage(pixelRatio: 1);
  final png = await snapshot.toByteData(format: ui.ImageByteFormat.png);
  snapshot.dispose();
  if (png != null)
    await File('$capture/child-$id.png')
        .writeAsBytes(png.buffer.asUint8List(), flush: true);
}
