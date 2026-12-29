import 'dart:io';
import 'package:mootool_next_flutter/core/storage/workspace_lock.dart';

/// Disposable cross-process fixture invoked only by native test.
Future<void> main(List<String> args) async {
  if (args.length != 4) exit(2);
  final root = Directory(args[0]);
  final canonical = await root.resolveSymbolicLinks();
  final temp = await Directory.systemTemp.resolveSymbolicLinks();
  if (!canonical.startsWith('$temp/')) exit(2);
  WorkspaceLock? lock;
  try {
    lock = await WorkspaceLock.acquire(root);
    await lock.lockLegacy();
  } catch (_) {
    await lock?.close();
    exit(7);
  }
  if (args[1] == 'hold') {
    await File(args[2]).writeAsString('ready', flush: true);
    final end = DateTime.now().add(const Duration(seconds: 8));
    while (!await File(args[3]).exists() && DateTime.now().isBefore(end)) {
      await Future<void>.delayed(const Duration(milliseconds: 20));
    }
  }
  await lock.close();
}
