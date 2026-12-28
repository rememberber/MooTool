import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/core/storage/snapshot_backup.dart';
import 'package:mootool_next_flutter/features/host/host_review.dart';
import 'package:mootool_next_flutter/features/net/net_engine.dart';
import 'package:mootool_next_flutter/features/translation/translation_client.dart';

void main() {
  test(
      'hosts validates dual stack and conflicts; freezes diff and refuses overwrite/link',
      () async {
    final root = Directory.systemTemp.createTempSync('mootool-host-privacy-');
    addTearDown(() => root.deleteSync(recursive: true));
    final input = File('${root.path}/hosts');
    await input.writeAsString('127.0.0.1 localhost\n::1 localhost\n');
    final original = await readHostFile(input);
    expect(checkHosts(original).valid, true);
    expect(checkHosts('127.0.0.1 localhost\n127.0.0.2 localhost').valid, false);
    final result =
        reviewHosts(original, '127.0.0.1 test.invalid\n::1 localhost');
    expect(result.delta, contains('test.invalid'));
    expect(result.matches(result.draft), true);
    expect(result.matches('changed'), false);
    await expectLater(exportHostsDraft(input, result.draft),
        throwsA(isA<FileSystemException>()));
    expect(await input.readAsString(), original);
    final out = File('${root.path}/draft');
    await exportHostsDraft(out, result.draft);
    expect(await out.readAsString(), result.draft);
    if (!Platform.isWindows) {
      final link = Link('${root.path}/link');
      await link.create(input.path);
      await expectLater(readHostFile(File(link.path)), throwsFormatException);
    }
  });
  test(
      'network targets cannot inject options, referral cannot target private address',
      () {
    for (final value in [
      '-f',
      'bad host',
      'a;echo',
      'https://example.invalid',
      'hello\r\n'
    ]) {
      expect(() => normalizeNetworkTarget(value), throwsFormatException);
    }
    expect(normalizeNetworkTarget('127.0.0.1'), '127.0.0.1');
    expect(() => normalizeWhoisTarget('192.168.1.1'), throwsFormatException);
    expect(reviewedWhoisReferral('refer: 127.0.0.1'), isNull);
    expect(reviewedWhoisReferral('refer: whois.example.invalid'),
        'whois.example.invalid');
  });
  test(
      'translation must be reviewed, private legacy kept but excluded from backup',
      () async {
    final root =
        Directory.systemTemp.createTempSync('mootool-translation-privacy-');
    final paths = AppPaths(root);
    int calls = 0;
    final client = TranslationClient(fetch: (uri, timeout) async {
      calls++;
      expect(uri.host, 'translate.googleapis.com');
      return jsonEncode([
        [
          ['output-private']
        ]
      ]);
    });
    final c = AppController(paths, translationClient: client);
    addTearDown(() {
      c.dispose();
      root.deleteSync(recursive: true);
    });
    await c.load();
    await paths.workspaceFile.writeAsString(jsonEncode({
      'translation': {
        'source': 'legacy-secret',
        'target': 'legacy-result',
        'history': []
      },
      'runtime': {
        'codes': {'python': 'legacy-code'},
        'stdout': 'legacy-output'
      },
      'locals': {
        'net': {'left': 'legacy-address'},
        'variables': {
          'options': {'userValue': 'legacy-env'}
        }
      }
    }));
    await c.load();
    expect(c.translation.source, isEmpty);
    expect(c.hasPrivateLegacy, true);
    expect(c.exportPrivateLegacy(), contains('legacy-secret'));
    expect(c.exportPrivateLegacy(), contains('legacy-code'));
    c.translation.source = 'new-private-text';
    await c.translateText();
    expect(calls, 0);
    final stale = c.prepareTranslation();
    c.translation.source = 'new-changed-text';
    await c.translateText(confirmed: stale);
    expect(calls, 0);
    await c.translateText(confirmed: c.prepareTranslation());
    expect(calls, 1);
    expect(c.translation.target, 'output-private');
    c.runtime.code = 'new-private-code';
    c.runtime.stdout = 'new-private-output';
    await c.persist();
    final disk = await paths.workspaceFile.readAsString();
    for (final s in [
      'new-private-text',
      'new-changed-text',
      'output-private',
      'new-private-code',
      'new-private-output'
    ]) expect(disk, isNot(contains(s)));
    expect(disk, contains('legacy-secret'));
    await c.environmentStore.writeUser({'PRIVATE_FIXTURE': 'local-private'});
    await c.refreshEnvironment();
    expect(c.environmentUser.single.value, '[hidden]');
    expect(await c.revealEnvironmentValue('user', 'PRIVATE_FIXTURE'),
        'local-private');
    final backup = await SnapshotBackup.create(paths);
    final snapshot = await File('${backup.path}/workspace.json').readAsString();
    for (final secret in [
      'legacy-secret',
      'legacy-code',
      'legacy-address',
      'legacy-env'
    ]) expect(snapshot, isNot(contains(secret)));
    expect(Directory('${backup.path}/environment').existsSync(), false);
    c.openTool('hardware');
    expect(c.hardwareSnapshot, isNull);
    expect(c.hardwareBusy, false);
  });
}
