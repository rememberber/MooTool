// Opt-in synthetic visual evidence. Not a substitute for an actual desktop run.
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/app/settings.dart';
import 'package:mootool_next_flutter/core/desktop/desktop_host.dart';
import 'package:mootool_next_flutter/main.dart';
import 'package:mootool_next_flutter/features/http/http_models.dart';
import 'package:mootool_next_flutter/features/host/host_session.dart';

void main() {
  final output = Platform.environment['MOOTOOL_STUDIO_CAPTURE_DIR'];
  final sdk = Platform.environment['MOOTOOL_CAPTURE_FLUTTER_SDK'];
  testWidgets('synthetic studio visual captures', (tester) async {
    if (output == null || sdk == null || !Platform.isMacOS) return;
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    final root = Directory.systemTemp.createTempSync('mootool-studio-visual-');
    final controller = AppController(
      AppPaths(root),
      desktopHost: MemoryDesktopHost(),
    );
    addTearDown(() {
      controller.dispose();
      if (root.existsSync()) root.deleteSync(recursive: true);
    });
    await tester.runAsync(() async {
      await controller.load();
      for (final family in ['Roboto', 'Ahem', 'monospace']) {
        final font = FontLoader(family);
        font.addFont(
          File('/System/Library/Fonts/Supplemental/Arial Unicode.ttf')
              .readAsBytes()
              .then((b) => b.buffer.asByteData()),
        );
        await font.load();
      }
      final icons = FontLoader('MaterialIcons');
      icons.addFont(
        File(
          '$sdk/bin/cache/artifacts/material_fonts/MaterialIcons-Regular.otf',
        ).readAsBytes().then((b) => b.buffer.asByteData()),
      );
      await icons.load();
    });
    final boundary = GlobalKey();
    for (final width in [1440.0, 760.0]) {
      tester.view.physicalSize = Size(width, 840);
      for (final theme in [ThemePreference.light, ThemePreference.dark]) {
        controller.settings.theme = theme;
        for (final route in [
          'home',
          'search',
          'settings',
          'json',
          'note',
          'diff',
          'reformat',
          'config',
          'http',
          'host',
          'net',
          'hardware',
          'variables',
          'translation',
          'java'
        ]) {
          controller.activeToolId = 'mootool';
          controller.closeOverlays();
          if (route == 'settings') controller.openSettings('general');
          if (route == 'search') controller.openSearch();
          if (route == 'json') {
            controller.activeToolId = 'json';
            controller.json.document.apply(
                '{"workspace":"local-studio","tools":["JSON","Notes"],"version":{"major":0,"minor":3}}');
            controller.previewJson();
          }
          if (route == 'note') controller.activeToolId = 'quickNote';
          if (route == 'diff') {
            controller.activeToolId = 'textDiff';
            controller.localFor('textDiff').left =
                'name: Studio\nmode: local\nport: 8080';
            controller.localFor('textDiff').right =
                'name: Studio\nmode: offline\nport: 8081';
          }
          if (route == 'reformat') {
            controller.activeToolId = 'reformat';
            controller.localFor('reformat').left =
                'server {listen 8080; location / {return 200 "hello";}}';
            controller.localFor('reformat').right =
                'server {\n  listen 8080;\n  location / {\n    return 200 "hello";\n  }\n}';
          }
          if (['host', 'net', 'hardware', 'variables', 'translation', 'java']
              .contains(route)) {
            controller.activeToolId = route;
            if (route == 'host') {
              controller.host.profiles
                ..clear()
                ..add(HostProfile(
                    id: 'synthetic',
                    name: 'Local test',
                    content:
                        '127.0.0.1 localhost\n::1 localhost\n192.0.2.20 example.invalid'));
              controller.host.selectedId = 'synthetic';
            }
            if (route == 'translation')
              controller.translation.source =
                  'A quiet workspace for local tools.';
            if (route == 'java') controller.runtime.tab = 'python';
          }
          if (route == 'http') {
            controller.activeToolId = 'http';
            controller.http.draft = HttpRequestDraft(
                url: 'https://example.invalid/api/status',
                params: [
                  KeyValueEntry(name: 'format', value: 'json'),
                  KeyValueEntry(name: 'locale', value: 'zh-CN')
                ]);
            controller.http.response = HttpResponseResult(
                requestId: 'synthetic',
                ok: true,
                status: 200,
                statusText: 'OK',
                url: 'https://example.invalid',
                durationMs: 128,
                body: '{\n  "status": "ready",\n  "local": true\n}');
            controller.http.collection
              ..clear()
              ..add(SavedHttpRequest(
                  request: HttpRequestDraft(
                      id: 'synthetic-origin',
                      name: 'GET example.invalid',
                      url: 'https://example.invalid')));
            controller.http.notice = '';
          }
          if (route == 'config') {
            controller.activeToolId = 'ymlProperties';
            controller.localFor('ymlProperties').left =
                'server.port=8080\nserver.name=MooTool';
            controller.localFor('ymlProperties').right =
                'server:\n    port: 8080\n    name: MooTool';
          }
          await tester.pumpWidget(
            RepaintBoundary(
              key: boundary,
              child: MooToolApp(controller: controller),
            ),
          );
          await tester.pump(const Duration(milliseconds: 300));
          expect(tester.takeException(), isNull);
          final node = boundary.currentContext!.findRenderObject()!
              as RenderRepaintBoundary;
          await tester.runAsync(() async {
            final image = await node.toImage();
            final data = await image.toByteData(format: ui.ImageByteFormat.png);
            await File('$output/$route-${theme.name}-${width.toInt()}.png')
                .writeAsBytes(data!.buffer.asUint8List());
            image.dispose();
          });
        }
      }
    }
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
