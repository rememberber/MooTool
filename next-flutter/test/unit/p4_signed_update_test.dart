import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/settings.dart';
import 'package:mootool_next_flutter/core/update/signed_update_service.dart';
import 'package:mootool_next_flutter/core/update/update_service.dart';
import 'package:mootool_next_flutter/core/update/update_models.dart';
import 'package:mootool_next_flutter/core/update/update_downloader.dart';

Uint8List bytes(String hex) => Uint8List.fromList(List.generate(hex.length ~/ 2,
    (i) => int.parse(hex.substring(i * 2, i * 2 + 2), radix: 16)));

class _RecordingUpdateService extends UpdateService {
  int calls = 0;
  final started = Completer<void>();
  @override
  bool get trustedChannelConfigured => true;
  @override
  Future<UpdateCheckResult> check(String version) async {
    calls++;
    if (!started.isCompleted) started.complete();
    return UpdateCheckResult(
        status: UpdateCheckStatus.latest,
        productId: 'next-flutter',
        productName: 'MooTool Next Flutter',
        currentVersion: version,
        latestVersion: version,
        releaseUrl: '',
        releaseNotes: '',
        platform: 'darwin',
        architecture: 'arm64',
        checkedAt: DateTime.now());
  }
}

void main() {
  test('only explicit ordinary installed launch opts into automatic checks',
      () async {
    final isolated =
        await Directory.systemTemp.createTemp('flutter-update-isolated-');
    final ordinary =
        await Directory.systemTemp.createTemp('flutter-update-ordinary-');
    addTearDown(() => isolated.delete(recursive: true));
    addTearDown(() => ordinary.delete(recursive: true));
    final isolatedService = _RecordingUpdateService();
    final preview =
        AppController(AppPaths(isolated), updateService: isolatedService);
    addTearDown(preview.dispose);
    await preview.load();
    expect(isolatedService.calls, 0);
    final ordinaryService = _RecordingUpdateService();
    final normal = AppController(AppPaths(ordinary),
        updateService: ordinaryService, automaticUpdateChecks: true);
    addTearDown(normal.dispose);
    await normal.load();
    await ordinaryService.started.future.timeout(const Duration(seconds: 2));
    expect(ordinaryService.calls, 1);
  });

  test('real bundled Rust verifier accepts RFC8032 vector and rejects tamper',
      () async {
    final helper = Platform.environment['MOOTOOL_FLUTTER_PDF_TEST_HELPER'];
    expect(helper, isNotNull);
    final root = bytes(
        '3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c');
    final signature = bytes(
        '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00');
    expect(
        await nativeVerifyEd25519(root, signature, Uint8List.fromList([0x72]),
            testExecutable: helper),
        true);
    expect(
        await nativeVerifyEd25519(root, signature, Uint8List.fromList([0x73]),
            testExecutable: helper),
        false);
  });
  test('signed schema, rollback and disabled root', () async {
    final root = await Directory.systemTemp.createTemp('flutter-signed-');
    addTearDown(() => root.delete(recursive: true));
    final paths = AppPaths(root);
    await paths.ensure();
    final now = DateTime.utc(2026, 12, 1),
        seconds = now.millisecondsSinceEpoch ~/ 1000;
    final data = Uint8List.fromList([1, 2, 3]);
    final signed = <String, Object?>{
      'schema': 1,
      'product': 'next-flutter',
      'channel': 'stable',
      'version': '0.6.0',
      'issued_at': seconds - 30,
      'expires_at': seconds + 300,
      'notes': 'synthetic',
      'assets': [
        {
          'platform': 'darwin',
          'arch': 'arm64',
          'kind': 'app_zip',
          'name': 'MooTool-Next-Flutter-0.6.0-mac-arm64.zip',
          'size': data.length,
          'sha512': base64Encode(sha512.convert(data).bytes)
        }
      ]
    };
    bool valid = true;
    final service = SignedUpdateService.forTesting(paths,
        rootHex: '01' * 32,
        identity: const UpdateClientIdentity(
            platform: 'darwin', architecture: 'arm64'),
        fetcher: (_) async => UpdateTextResponse(
            statusCode: 200,
            body: jsonEncode({
              'payload': base64Encode(utf8.encode(jsonEncode(signed))),
              'signature': '01' * 64
            })),
        verifier: (_, __, ___) async => valid,
        now: () => now);
    final result = await service.check('0.5.0');
    expect(result.download?.signed, true);
    expect(
        result.download?.fileName, 'MooTool-Next-Flutter-0.6.0-mac-arm64.zip');
    valid = false;
    await expectLater(service.check('0.5.0'), throwsFormatException);
    valid = true;
    signed['product'] = 'next-tauri';
    await expectLater(service.check('0.5.0'), throwsFormatException);
    signed['product'] = 'next-flutter';
    signed['expires_at'] = seconds - 1;
    await expectLater(service.check('0.5.0'), throwsFormatException);
    signed['expires_at'] = seconds + 300;
    signed['version'] = '0.4.0';
    await expectLater(service.check('0.3.0'), throwsFormatException);
    final production = SignedUpdateService(paths);
    expect(
        production.trustedChannelConfigured,
        RegExp(r'^[0-9a-f]{64}$').hasMatch(flutterUpdateRootHex) &&
            flutterUpdateRootHex != '00' * 32);
    for (final invalidRoot in ['', '00' * 32, 'invalid']) {
      final disabled = SignedUpdateService.forTesting(paths,
          rootHex: invalidRoot,
          identity: const UpdateClientIdentity(
              platform: 'darwin', architecture: 'arm64'),
          fetcher: (_) async => throw StateError('must not fetch'),
          verifier: (_, __, ___) async => throw StateError('must not verify'),
          now: () => now);
      expect(disabled.trustedChannelConfigured, false);
      await expectLater(disabled.check('0.5.0'), throwsFormatException);
    }
    expect(AppSettings().autoCheckUpdates && AppSettings().autoDownloadUpdates,
        true);
    expect(
        AppSettings.fromJson(
                {'autoCheckUpdates': false, 'autoDownloadUpdates': false})
            .autoDownloadUpdates,
        false);
  });
  test('actual signed manifest, cache and revalidation reject stale assets',
      () async {
    final temp =
        await Directory.systemTemp.createTemp('flutter-real-signature-');
    addTearDown(() => temp.delete(recursive: true));
    final paths = AppPaths(temp);
    await paths.ensure();
    final fixture = jsonDecode(
        await File('test/fixtures/p4-synthetic-signed-envelope.json')
            .readAsString()) as Map<String, dynamic>;
    final helper = Platform.environment['MOOTOOL_FLUTTER_PDF_TEST_HELPER']!;
    final envelope = jsonEncode(
        {'payload': fixture['payload'], 'signature': fixture['signature']});
    var body = envelope;
    var now = DateTime.utc(2026, 12, 29);
    final service = SignedUpdateService.forTesting(paths,
        rootHex: fixture['root'] as String,
        identity: const UpdateClientIdentity(
            platform: 'darwin', architecture: 'arm64'),
        fetcher: (_) async => UpdateTextResponse(statusCode: 200, body: body),
        verifier: (root, sig, raw) =>
            nativeVerifyEd25519(root, sig, raw, testExecutable: helper),
        now: () => now);
    final download = (await service.check('0.5.0')).download!;
    await service.revalidate(download, '0.5.0');
    final bad = UpdateDownload(
        fileName: download.fileName,
        packageType: download.packageType,
        url: download.url,
        sha512: download.sha512,
        size: download.size + 1,
        signed: true,
        expiresAt: download.expiresAt,
        signedEnvelope: download.signedEnvelope);
    await expectLater(service.revalidate(bad, '0.5.0'), throwsFormatException);
    final downloader = UpdateDownloader(
        directory: paths.updatesDir,
        fetcher: (_) async => UpdateBytesResponse(
            statusCode: 200, body: Uint8List.fromList([1, 2, 3])),
        revalidate: (candidate) => service.revalidate(candidate, '0.5.0'),
        opener: (_) async => true);
    final file = await downloader.download(download);
    expect(await downloader.openInstaller(file, expected: download), true);
    body = jsonEncode({'payload': fixture['payload'], 'signature': '00' * 64});
    await expectLater(service.check('0.5.0'), throwsFormatException);
    now = now.add(const Duration(hours: 2));
    await expectLater(downloader.openInstaller(file, expected: download),
        throwsFormatException);
    now = DateTime.utc(2026, 12, 29);
    await File('${paths.dataRoot.path}/.trusted-update-highwater')
        .writeAsString('0.7.0');
    await expectLater(
        service.revalidate(download, '0.5.0'), throwsFormatException);
    await expectLater(downloader.download(download), throwsFormatException);
    // Never overwrite the old cached bytes even when a release becomes stale.
    expect(await file.readAsBytes(), [1, 2, 3]);
  });
  test('cancel interrupts stalled fetch without waiting for network timeout',
      () async {
    final root =
        await Directory.systemTemp.createTemp('flutter-cancel-update-');
    addTearDown(() => root.delete(recursive: true));
    final stalled = Completer<UpdateBytesResponse>(),
        started = Completer<void>();
    final downloader = UpdateDownloader(
        directory: root,
        fetcher: (_) {
          started.complete();
          return stalled.future;
        });
    final candidate = UpdateDownload(
        fileName: 'fixture.zip',
        packageType: 'app_zip',
        url: 'https://example.test/fixture.zip',
        size: 3,
        sha512: base64Encode(sha512.convert([1, 2, 3]).bytes));
    final ongoing = downloader.download(candidate);
    final expectation = expectLater(ongoing, throwsA(isA<UpdateCancelled>()));
    await started.future;
    await expectLater(downloader.download(candidate), throwsFormatException);
    final timer = Stopwatch()..start();
    downloader.cancel();
    await expectation.timeout(const Duration(seconds: 2));
    expect(timer.elapsedMilliseconds, lessThan(2000));
    expect(await root.list().isEmpty, true);
  });
  test('verified cache cannot be replaced or opened after tampering', () async {
    final root = await Directory.systemTemp.createTemp('flutter-package-');
    addTearDown(() => root.delete(recursive: true));
    final data = Uint8List.fromList([1, 2, 3]);
    var fetched = 0, opened = false;
    final download = UpdateDownload(
        fileName: 'MooTool-Next-Flutter-0.6.0-mac-arm64.zip',
        packageType: 'app_zip',
        url:
            'https://github.com/rememberber/MooTool/releases/download/next-flutter-v0.6.0/MooTool-Next-Flutter-0.6.0-mac-arm64.zip',
        size: 3,
        sha512: base64Encode(sha512.convert(data).bytes),
        signed: true);
    final downloader = UpdateDownloader(
        directory: root,
        fetcher: (_) async {
          fetched++;
          return UpdateBytesResponse(statusCode: 200, body: data);
        },
        opener: (_) async {
          opened = true;
          return true;
        });
    final first = await downloader.download(download);
    expect((await downloader.download(download)).path, first.path);
    expect(fetched, 1);
    await first.writeAsBytes([4, 5, 6]);
    await expectLater(downloader.openInstaller(first, expected: download),
        throwsFormatException);
    expect(opened, false);
    final fresh = await downloader.download(download);
    expect(fresh.path, isNot(first.path));
    expect(first.readAsBytesSync(), [4, 5, 6]);
    expect(await downloader.openInstaller(fresh, expected: download), true);
  });
}
