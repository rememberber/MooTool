import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/app/settings.dart';
import 'package:mootool_next_flutter/core/desktop/desktop_host.dart';
import 'package:mootool_next_flutter/design/quiet_canvas.dart';
import 'package:mootool_next_flutter/design/theme.dart';
import 'package:mootool_next_flutter/design/widgets.dart';
import 'package:mootool_next_flutter/main.dart';

void main() {
  test('approved appearance persists without replacing existing custom accent',
      () {
    final fresh = AppSettings();
    expect(fresh.accentColor, 'yellow');
    expect(fresh.quietTextures, true);
    expect(fresh.frostedSurfaces, true);
    expect(fresh.showToolSidebar, false);
    final stored = AppSettings.fromJson({
      'accentColor': 'purple',
      'quietTextures': false,
      'frostedSurfaces': false,
      'showToolSidebar': true
    });
    final roundtrip = AppSettings.fromJson(stored.toJson());
    expect(roundtrip.accentColor, 'purple');
    expect(roundtrip.copy().quietTextures, false);
    expect(roundtrip.frostedSurfaces, false);
    expect(roundtrip.showToolSidebar, true);
    final tokens = buildTheme(
            brightness: Brightness.light,
            uiFontSize: 13,
            accent: const Color(0xFFFFCF46))
        .extension<MooTokens>()!;
    expect(tokens.actionFill, const Color(0xFFFFCF46));
    expect(tokens.onActionFill, Colors.black);
    expect(tokens.accent, isNot(tokens.actionFill));
  });
  testWidgets(
      'approved shell JSON preview requires explicit application and rejects stale source',
      (tester) async {
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    final root =
        Directory.systemTemp.createTempSync('mootool-approved-studio-');
    final c = AppController(AppPaths(root), desktopHost: MemoryDesktopHost());
    addTearDown(() {
      c.dispose();
      if (root.existsSync()) root.deleteSync(recursive: true);
    });
    await tester.runAsync(c.load);
    c.setJsonText('{"x":1}');
    c.openTool('json');
    for (final width in [1440.0, 1024.0, 760.0]) {
      tester.view.physicalSize = Size(width, 820);
      await tester.pumpWidget(MooToolApp(controller: c));
      await tester.pumpAndSettle();
      expect(find.byType(MooCodeEditor), findsOneWidget);
      c.previewJson();
      await tester.pumpAndSettle();
      expect(c.json.document.text, '{"x":1}');
      expect(c.canApplyJsonPreview, true);
      expect(find.text('应用到原文'), findsOneWidget);
      expect(tester.takeException(), isNull, reason: 'preview at $width');
      c.clearJsonPreview();
      await tester.pumpAndSettle();
    }
    c.previewJson();
    c.setJsonText('{"x":2}');
    expect(c.canApplyJsonPreview, false);
    c.applyJsonPreview();
    expect(c.json.document.text, '{"x":2}');
    c.previewJson();
    expect(c.canApplyJsonPreview, true);
    final formatted = c.json.outputBody;
    c.applyJsonPreview();
    expect(c.json.document.text, formatted);
    c.setJsonText('{broken');
    c.previewJson();
    expect(c.canApplyJsonPreview, false);
    expect(c.json.document.text, '{broken');
    await tester.pumpAndSettle();
    c.settings.quietTextures = false;
    c.settings.frostedSurfaces = false;
    c.refresh();
    await tester.pumpAndSettle();
    expect(
        find.byWidgetPredicate(
            (w) => w is CustomPaint && w.painter is QuietCanvas),
        findsNothing);
    expect(find.byType(BackdropFilter), findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
