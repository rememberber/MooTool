import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import '../../experiments/visual-lab/main.dart';
import '../../experiments/visual-lab/quiet_canvas.dart';

void main() {
  testWidgets('new design lab real formatting and themes', (tester) async {
    final out = Platform.environment['MOOTOOL_VISUAL_LAB_CAPTURE'];
    final sdk = Platform.environment['MOOTOOL_CAPTURE_FLUTTER_SDK'];
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    if (out != null && sdk != null && Platform.isMacOS) {
      await tester.runAsync(() async {
        for (final family in ['Roboto', 'Ahem', 'monospace']) {
          final font = FontLoader(family);
          font.addFont(
              File('/System/Library/Fonts/Supplemental/Arial Unicode.ttf')
                  .readAsBytes()
                  .then((b) => b.buffer.asByteData()));
          await font.load();
        }
        final icons = FontLoader('MaterialIcons');
        icons.addFont(File(
                '$sdk/bin/cache/artifacts/material_fonts/MaterialIcons-Regular.otf')
            .readAsBytes()
            .then((b) => b.buffer.asByteData()));
        await icons.load();
      });
    }
    final key = GlobalKey();
    for (final width in [1440.0, 1024.0, 760.0]) {
      tester.view.physicalSize = Size(width, 820);
      await tester
          .pumpWidget(RepaintBoundary(key: key, child: const FieldLab()));
      await tester.pumpAndSettle();
      for (final concept in ['A  FIELD', 'B  FOCUS']) {
        await tester.tap(find.text(concept));
        await tester.pumpAndSettle();
        for (final mode in ['dark', 'light']) {
          final toggle = find.byTooltip(mode == 'dark' ? '深色' : '浅色');
          if (toggle.evaluate().isNotEmpty) {
            await tester.tap(toggle);
            await tester.pumpAndSettle();
          }
          expect(tester.takeException(), isNull,
              reason: '$width $concept $mode');
          if (out != null && sdk != null && width != 1024.0) {
            final node = key.currentContext!.findRenderObject()!
                as RenderRepaintBoundary;
            await tester.runAsync(() async {
              final img = await node.toImage();
              final data = await img.toByteData(format: ui.ImageByteFormat.png);
              await File('$out/${concept[0]}-$mode-${width.toInt()}.png')
                  .writeAsBytes(data!.buffer.asUint8List());
              img.dispose();
            });
          }
        }
      }
    }
    tester.view.physicalSize = const Size(1440, 820);
    await tester.pumpAndSettle();
    await tester.tap(find.text('A  FIELD'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('工具舱 · ⌘K'));
    await tester.pumpAndSettle();
    expect(find.text('工具舱'), findsOneWidget);
    if (out != null && sdk != null) {
      final node =
          key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
      await tester.runAsync(() async {
        final img = await node.toImage();
        final data = await img.toByteData(format: ui.ImageByteFormat.png);
        await File('$out/deck-light-1440.png')
            .writeAsBytes(data!.buffer.asUint8List());
        img.dispose();
      });
    }
    final deckSearch = find.byWidgetPredicate(
        (w) => w is TextField && w.decoration?.hintText == '查找一个工具…');
    await tester.enterText(deckSearch, 'JSON');
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await tester.pumpAndSettle();
    expect(find.text('工具舱'), findsNothing);
    final engraved = find.byWidgetPredicate(
      (widget) => widget is CustomPaint && widget.painter is QuietCanvas,
    );
    expect(engraved, findsWidgets);
    await tester.tap(find.byTooltip('隐藏暗纹'));
    await tester.pumpAndSettle();
    expect(engraved, findsNothing);
    await tester.tap(find.byTooltip('显示暗纹'));
    await tester.pumpAndSettle();
    expect(engraved, findsWidgets);
    expect(find.byType(BackdropFilter), findsWidgets);
    await tester.tap(find.byTooltip('关闭磨砂质感'));
    await tester.pumpAndSettle();
    expect(find.byType(BackdropFilter), findsNothing);
    await tester.tap(find.byTooltip('开启磨砂质感'));
    await tester.pumpAndSettle();
    expect(find.byType(BackdropFilter), findsWidgets);
    final formatPill = find.ancestor(
      of: find.text('格式化'),
      matching: find
          .byWidgetPredicate((w) => w is Material && w.shape is StadiumBorder),
    );
    expect(formatPill, findsWidgets);
    await tester.enterText(find.byType(TextField), '{"x":1}');
    await tester.tap(find.text('格式化'));
    await tester.pumpAndSettle();
    expect(find.textContaining('已格式化'), findsOneWidget);
    await tester.enterText(find.byType(TextField), '{invalid');
    await tester.tap(find.text('格式化'));
    await tester.pumpAndSettle();
    expect(find.textContaining('JSON 语法错误'), findsOneWidget);
    expect(tester.widget<TextField>(find.byType(TextField)).controller!.text,
        '{invalid');
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
