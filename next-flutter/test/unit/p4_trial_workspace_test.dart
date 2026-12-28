import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/main.dart';

void main() {
  testWidgets('trial workbench renders without accepting input or saving',
      (tester) async {
    final root = Directory.systemTemp.createTempSync('flutter-trial-widget-');
    addTearDown(() => root.deleteSync(recursive: true));
    final controller = AppController(AppPaths(root), updateTrialMode: true);
    addTearDown(controller.dispose);
    await tester.runAsync(() => controller.load());
    await tester.pumpWidget(MooToolApp(controller: controller));
    await tester.pump(const Duration(milliseconds: 200));
    expect(
        find.textContaining(
            RegExp('正在验证更新|Verifying the updated workspace|更新後のワークスペース')),
        findsOneWidget);
    expect(find.byType(AbsorbPointer), findsWidgets);
    final original = controller.activeToolId;
    final json = find.text('JSON').first;
    await tester.tap(json, warnIfMissed: false);
    await tester.pump(const Duration(milliseconds: 200));
    expect(controller.activeToolId, original);
    await controller.persist();
    expect(await tester.runAsync(() => controller.paths.workspaceFile.exists()),
        false);
    await tester.runAsync(() => controller.completeUpdateTrial());
    await tester.pumpAndSettle();
    expect(controller.updateTrialMode, false);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
