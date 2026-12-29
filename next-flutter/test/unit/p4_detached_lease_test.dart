import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/core/desktop/desktop_host.dart';
import 'package:mootool_next_flutter/core/desktop/window_policy.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('leases require matching ready and monotonic edits; dock persists',
      () async {
    final root =
        await Directory.systemTemp.createTemp('mootool-detached-test-');
    final host =
        MemoryDesktopHost(caps: DesktopCapabilities(detachedEditors: true));
    final c = AppController(AppPaths(root), desktopHost: host);
    addTearDown(() async {
      c.dispose();
      await root.delete(recursive: true);
    });
    await c.load();
    c.setJsonText('{"start":1}');
    await c.detachTool('json');
    final payload = host.detachedSessions['json']!;
    Future<bool> send(String type, Map<String, Object?> data) =>
        host.emitDetached({
          'type': type,
          'id': 'json',
          'token': payload['token'],
          ...data,
        });
    final rev = payload['revision'];
    expect(c.detachedToolIds, {'json'});
    expect(c.coordinator.ownerOf('json'), 'main');
    expect(await send('ready', {'revision': rev, 'token': 'forged'}), false);
    expect(await send('ready', {'revision': -1}), false);
    expect(await send('ready', {'revision': rev}), true);
    expect(c.coordinator.ownerOf('json'), 'detached-json');
    c.setJsonText('forbidden');
    expect(c.json.document.text, '{"start":1}');
    Map<String, Object?> edit(int seq, String text) => {
          'sequence': seq,
          'text': text,
          'selectionStart': 0,
          'selectionEnd': text.length,
          'scrollX': 0.0,
          'scrollY': 12.0,
        };
    expect(await send('edit', edit(2, 'invalid sequence')), false);
    expect(await send('edit', edit(1, '{"child":2}')), true);
    expect(await send('edit', edit(1, 'replayed')), false);
    expect(await send('close', {'sequence': 0}), false);
    expect(await send('save', {'sequence': 1}), true);
    await c.confirmClose(CloseDecision.quit);
    expect(host.lastCloseAction, isNull);
    expect(await send('close', {'sequence': 1}), true);
    expect(c.coordinator.ownerOf('json'), 'main');
    expect(c.detachedToolIds, isEmpty);
    expect(await send('edit', edit(2, 'stale writer')), false);
    await c.persist();
    final reader =
        AppController(AppPaths(root), desktopHost: MemoryDesktopHost());
    await reader.load();
    expect(reader.json.document.text, '{"child":2}');
    reader.dispose();
  });

  test('cancel pending window preserves original and rejects late readiness',
      () async {
    final root =
        await Directory.systemTemp.createTemp('mootool-detached-abort-');
    final host =
        MemoryDesktopHost(caps: DesktopCapabilities(detachedEditors: true));
    final c = AppController(AppPaths(root), desktopHost: host);
    addTearDown(() async {
      c.dispose();
      await root.delete(recursive: true);
    });
    await c.load();
    c.setNoteText('synthetic note');
    await c.detachTool('quickNote');
    final p = host.detachedSessions['quickNote']!;
    await c.dockTool('quickNote');
    expect(c.detachedToolIds, isEmpty);
    expect(c.note.document.text, 'synthetic note');
    expect(
        await host.emitDetached({
          'type': 'ready',
          'id': 'quickNote',
          'token': p['token'],
          'revision': p['revision']
        }),
        false);
    await c.persist();
  });
}
