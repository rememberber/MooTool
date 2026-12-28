import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/core/storage/atomic_file.dart';
import 'package:mootool_next_flutter/core/storage/snapshot_backup.dart';
import 'package:mootool_next_flutter/core/storage/vault_mirror.dart';
import 'package:mootool_next_flutter/core/git/git_service.dart';

void main() {
  test(
      'tampered snapshot rejected before any replacement, valid restore preserves previous data and secrets',
      () async {
    final root = Directory.systemTemp.createTempSync('mootool-backup-safety-');
    addTearDown(() => root.deleteSync(recursive: true));
    final paths = AppPaths(root);
    await paths.ensure();
    await writeAtomicJson(
        paths.productFile, {'productId': 'next-flutter', 'schemaVersion': 1});
    await writeAtomicJson(paths.workspaceFile,
        {'productId': 'next-flutter', 'activeToolId': 'json'});
    await paths.secretsFile.writeAsString('synthetic-secret');
    final note = File('${paths.noteVaultDir.path}/doc-a.md');
    await note.writeAsString('snapshot note');
    final git = Directory('${paths.noteVaultDir.path}/.git')..createSync();
    await File('${git.path}/config').writeAsString('synthetic Git metadata');
    final snapshot = await SnapshotBackup.create(paths);
    expect(Directory('${snapshot.path}/vaults/quick-note/.git').existsSync(),
        false);
    expect(File('${snapshot.path}/secrets.json').existsSync(), false);
    await writeAtomicJson(paths.workspaceFile,
        {'productId': 'next-flutter', 'activeToolId': 'quickNote'});
    await note.writeAsString('new note');
    final backupNote = File('${snapshot.path}/vaults/quick-note/doc-a.md');
    await backupNote.writeAsString('tampered');
    await expectLater(
        SnapshotBackup.restore(snapshot, paths), throwsFormatException);
    expect(note.readAsStringSync(), 'new note');
    expect(paths.workspaceFile.readAsStringSync(), contains('quickNote'));
    await backupNote.writeAsString('snapshot note');
    final recovery = await SnapshotBackup.restore(snapshot, paths);
    expect(note.readAsStringSync(), 'snapshot note');
    expect(
        File('${recovery.path}/vaults/quick-note/doc-a.md').readAsStringSync(),
        'new note');
    expect(File('${git.path}/config').readAsStringSync(),
        'synthetic Git metadata');
    expect(paths.secretsFile.readAsStringSync(), 'synthetic-secret');
  });

  test(
      'mirror preserves external modifications and deleted external files; no symlink follows',
      () async {
    final root = Directory.systemTemp.createTempSync('mootool-mirror-');
    addTearDown(() => root.deleteSync(recursive: true));
    final paths = AppPaths(root);
    await paths.ensure();
    final mirror = VaultMirror(paths);
    const key = 'vaults/quick-note/doc-a.md';
    final file = File('${paths.noteVaultDir.path}/doc-a.md');
    await file.writeAsString('legacy');
    await mirror.adoptKnown({key: 'legacy'});
    await mirror.write(key, 'app update');
    expect(file.readAsStringSync(), 'app update');
    await file.writeAsString('external edit');
    await expectLater(
        mirror.write(key, 'another app edit'), throwsFormatException);
    expect(file.readAsStringSync(), 'external edit');
    await file.delete();
    await expectLater(mirror.write(key, 'new'), throwsFormatException);
    final target = File('${root.path}/outside.md')
      ..writeAsStringSync('outside');
    await Link(file.path).create(target.path);
    await expectLater(mirror.write(key, 'overwrite'), throwsFormatException);
    expect(target.readAsStringSync(), 'outside');
  });

  test(
      'real local Git commits only owned paths, blocks executable configuration and unsafe remote',
      () async {
    final root = Directory.systemTemp.createTempSync('mootool-git-safe-');
    addTearDown(() => root.deleteSync(recursive: true));
    final git = GitService();
    if (!await git.available()) {
      markTestSkipped('Local Git unavailable');
      return;
    }
    await git.init(root);
    final owned = File('${root.path}/note.md')
      ..writeAsStringSync('synthetic note');
    final extra = File('${root.path}/other.txt')
      ..writeAsStringSync('not owned');
    await git.commitAll(root, 'owned note', paths: ['note.md']);
    final status = await git.status(root);
    expect(status.repository, true);
    expect(status.changes, contains('other.txt'));
    expect(status.changes, isNot(contains('note.md')));
    expect(await git.log(root), isNotEmpty);
    await expectLater(git.addRemote(root, 'file:///tmp/private'),
        throwsA(isA<GitException>()));
    await expectLater(git.commitAll(root, 'escape', paths: ['../outside']),
        throwsA(isA<GitException>()));
    expect(extra.readAsStringSync(), 'not owned');
    final config = File('${root.path}/.git/config');
    await config.writeAsString('\n[filter "bad"]\n clean = /usr/bin/false\n',
        mode: FileMode.append);
    await expectLater(git.status(root), throwsA(isA<GitException>()));
    expect(owned.readAsStringSync(), 'synthetic note');
  });
}
