import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/features/workbench/detached_editor.dart';

void main() {
  testWidgets(
      'child editor waits for ready, sends content and docks only after ack',
      (tester) async {
    tester.view.physicalSize = const Size(900, 650);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final messages = <MethodCall>[];
    bool allow = false;
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(detachedChannel, (call) async {
      messages.add(call);
      return call.method == 'close' ? allow : true;
    });
    addTearDown(
        () => messenger.setMockMethodCallHandler(detachedChannel, null));
    await tester.pumpWidget(const DetachedEditorApp(initial: {
      'id': 'json',
      'text': '{"start":1}',
      'selectionStart': 0,
      'selectionEnd': 0,
      'revision': 7,
      'language': 'enUS',
      'theme': 'dark',
      'fontSize': 14.0,
    }));
    await tester.pumpAndSettle();
    expect(messages.first.method, 'ready');
    await tester.enterText(find.byType(EditableText).first, '{"child":2}');
    await tester.pump(const Duration(milliseconds: 120));
    await tester.pumpAndSettle();
    expect(messages.where((m) => m.method == 'edit').last.arguments['text'],
        '{"child":2}');
    await tester.tap(find.text('Return to main'));
    await tester.pumpAndSettle();
    expect(messages.last.method, 'close');
    expect(find.textContaining('Sync or save failed'), findsOneWidget);
    final editor = tester.widget<EditableText>(find.byType(EditableText).first);
    expect(editor.controller.text, '{"child":2}');
    allow = true;
    await tester.tap(find.text('Return to main'));
    await tester.pumpAndSettle();
    expect(messages.last.method, 'close');
  });
  testWidgets('actual detached editor layout 24 locale/theme/size combinations',
      (tester) async {
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(detachedChannel, (_) async => true);
    addTearDown(
        () => messenger.setMockMethodCallHandler(detachedChannel, null));
    for (final id in ['json', 'quickNote']) {
      for (final lang in ['zhCN', 'enUS', 'jaJP']) {
        for (final theme in ['light', 'dark']) {
          for (final size in [const Size(640, 512), const Size(900, 680)]) {
            tester.view.physicalSize = size;
            await tester.pumpWidget(DetachedEditorApp(
                key: ValueKey('$id-$lang-$theme-$size'),
                initial: {
                  'id': id,
                  'text': List.generate(300, (i) => 'synthetic row $i 中文・日本語')
                      .join('\n'),
                  'selectionStart': 0,
                  'selectionEnd': 0,
                  'revision': 1,
                  'language': lang,
                  'theme': theme,
                  'fontSize': 14.0,
                  'style': 'modern',
                  'quietTextures': true,
                  'frostedSurfaces': true,
                }));
            await tester.pumpAndSettle();
            expect(tester.takeException(), isNull,
                reason: '$id $lang $theme $size');
            expect(find.byType(EditableText), findsOneWidget);
            expect(
                tester.widget<EditableText>(find.byType(EditableText)).readOnly,
                false);
            expect(tester.getSize(find.byType(EditableText)).width,
                greaterThan(300));
          }
        }
      }
    }
  });
}
