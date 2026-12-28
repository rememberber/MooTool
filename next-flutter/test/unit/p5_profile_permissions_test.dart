import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';

void main() {
  test(
      'profile root and known directories enforce private permissions and reject linked child',
      () async {
    if (Platform.isWindows) return;
    final parent = Directory.systemTemp.createTempSync('mootool-p5-mode-');
    addTearDown(() => parent.deleteSync(recursive: true));
    final root = Directory('${parent.path}/profile')..createSync();
    final paths = AppPaths(root);
    await Process.run('/bin/chmod', ['777', root.path]);
    await paths.ensure();
    for (final d in [
      root,
      paths.cacheRoot,
      paths.updatesDir,
      paths.databaseDir,
      paths.jsonVaultDir,
      paths.noteVaultDir
    ]) {
      expect((await d.stat()).mode & 0xfff, 0x1c0);
    }
    await paths.ensure();
    // The linked target is synthetic and must never get chmod or data created.
    final outside = Directory('${parent.path}/outside')..createSync();
    await Process.run('/bin/chmod', ['755', outside.path]);
    await paths.imagesDir.delete();
    await Link(paths.imagesDir.path).create(outside.path);
    await expectLater(paths.ensure(), throwsA(isA<StateError>()));
    expect((await outside.stat()).mode & 0xfff, 0x1ed);
    expect(await outside.list().toList(), isEmpty);
  });
}
