import 'dart:async';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/app/product.dart';
import 'package:mootool_next_flutter/app/settings.dart';
import 'package:mootool_next_flutter/core/update/signed_update_service.dart';
import 'package:mootool_next_flutter/core/update/update_models.dart';
import 'package:mootool_next_flutter/features/settings/settings_page.dart';

void main() {
  test('restart is blocked by actual unfinished jobs, leases and IME',
      () async {
    final dir = Directory.systemTemp.createTempSync('flutter-update-gate-');
    addTearDown(() => dir.deleteSync(recursive: true));
    final c = AppController(AppPaths(dir));
    addTearDown(c.dispose);
    expect(c.restartTasksIdle, true);
    c.runtime.requestId = 'completed-runtime';
    c.translation.requestId = 'completed-translation';
    expect(c.restartTasksIdle, true);
    final done = Completer<void>();
    final task = c.updateProtectedJob(() => done.future);
    expect(c.restartTasksIdle, false);
    done.complete();
    await task;
    expect(c.restartTasksIdle, true);
    c.setEditorComposing('quickNote', true);
    expect(c.restartTasksIdle, false);
    c.setEditorComposing('quickNote', false);
    c.detachedToolIds.add('quickNote');
    expect(c.restartTasksIdle, false);
    c.detachedToolIds.clear();
    expect(c.restartTasksIdle, true);
    c.updateRestartBusy = true;
    var ran = false;
    await c.updateProtectedJob(() async {
      ran = true;
    });
    expect(ran, false);
    expect(c.canRestartToInstall, false);
  });
  testWidgets(
      'restart needs separate confirmation and cancel creates no update action',
      (tester) async {
    tester.view.physicalSize = const Size(1180, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final dir = Directory.systemTemp.createTempSync('flutter-confirm-gate-');
    addTearDown(() => dir.deleteSync(recursive: true));
    final paths = AppPaths(dir);
    final service = SignedUpdateService.forTesting(paths,
        rootHex: '01' * 32,
        identity: const UpdateClientIdentity(
            platform: 'darwin', architecture: 'arm64'),
        fetcher: (_) async => throw StateError('Must never fetch'),
        verifier: (_, __, ___) async => false,
        now: DateTime.now);
    final c = AppController(paths, updateService: service);
    addTearDown(c.dispose);
    c.settings.language = AppLanguage.enUS;
    c.updateResult = UpdateCheckResult(
        status: UpdateCheckStatus.available,
        productId: Product.id,
        productName: Product.displayName,
        currentVersion: Product.version,
        latestVersion: '0.6.0',
        releaseUrl: 'https://example.invalid',
        releaseNotes: 'synthetic',
        platform: 'darwin',
        architecture: 'arm64',
        checkedAt: DateTime.now(),
        download: const UpdateDownload(
            fileName: 'synthetic.zip',
            packageType: 'app_zip',
            url: 'https://example.invalid',
            sha512: 'fixture',
            size: 1,
            signed: true));
    c.updateLocalPath = 'synthetic-only';
    c.updateDownloadStatus = UpdateDownloadStatus.ready;
    if (!Platform.isMacOS) return;
    await tester.pumpWidget(MaterialApp(
        home: Scaffold(body: SettingsPage(controller: c, onBack: () {}))));
    await tester.pumpAndSettle();
    final restart = find.text('Restart to install…');
    await tester.ensureVisible(restart);
    await tester.tap(restart);
    await tester.pumpAndSettle();
    expect(find.text('Confirm restart and install'), findsOneWidget);
    expect(c.updateRestartBusy, false);
    await tester.tap(find.text('Cancel').last);
    await tester.pumpAndSettle();
    expect(c.updateRestartBusy, false);
    expect(c.updateLocalPath, 'synthetic-only');
    expect(dir.listSync(), isEmpty);
  });
}
