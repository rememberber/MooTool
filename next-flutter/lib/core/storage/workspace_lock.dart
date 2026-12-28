import 'dart:io';
import 'package:path/path.dart' as p;

/// Sibling lock stays anchored while an automatic updater atomically
/// exchanges the data directory. Keep the older in-profile range lock as
/// well, so previously installed editions cannot write concurrently.
class WorkspaceLock {
  WorkspaceLock._(this.root, this._sibling);
  final Directory root;
  final RandomAccessFile _sibling;
  RandomAccessFile? _legacy;

  static Future<RandomAccessFile> _lockFile(String path) async {
    final file = File(path);
    final kind = await FileSystemEntity.type(path, followLinks: false);
    if (kind != FileSystemEntityType.notFound &&
        kind != FileSystemEntityType.file) {
      throw StateError('Workspace lock is not a regular file');
    }
    final handle = await file.open(mode: FileMode.append);
    try {
      // Dart uses POSIX fcntl byte-range locking on macOS. Native update
      // helper intentionally uses the same range (start 0, length 1).
      await handle.lock(FileLock.exclusive, 0, 1);
      if (await FileSystemEntity.type(path, followLinks: false) !=
          FileSystemEntityType.file) {
        throw StateError('Workspace lock changed during acquisition');
      }
      return handle;
    } catch (_) {
      await handle.close();
      throw StateError('Workspace is already open or its lock is unsafe');
    }
  }

  static Future<WorkspaceLock> acquire(Directory root) async {
    final absolute = root.absolute;
    final parent = absolute.parent;
    final leaf = p.basename(absolute.path);
    if (leaf.isEmpty || leaf == '.' || leaf == '..')
      throw StateError('Invalid workspace name');
    await parent.create(recursive: true);
    final canonicalParent = await parent.resolveSymbolicLinks();
    final canonicalRoot = Directory(p.join(canonicalParent, leaf));
    final rootKind =
        await FileSystemEntity.type(canonicalRoot.path, followLinks: false);
    if (rootKind != FileSystemEntityType.directory &&
        rootKind != FileSystemEntityType.notFound) {
      throw StateError('Invalid linked workspace');
    }
    final sibling =
        await _lockFile(p.join(canonicalParent, '.$leaf.mootool-flutter-lock'));
    return WorkspaceLock._(canonicalRoot, sibling);
  }

  Future<void> lockLegacy() async {
    if (_legacy != null) return;
    if (await FileSystemEntity.type(root.path, followLinks: false) !=
        FileSystemEntityType.directory) {
      throw StateError('Workspace is not a regular directory');
    }
    _legacy = await _lockFile(p.join(root.path, '.workspace-writer.lock'));
  }

  Future<void> close() async {
    // Stable sibling released last, so another up-to-date process cannot
    // enter while an older process lock is still held.
    try {
      await _legacy?.close();
    } finally {
      _legacy = null;
      await _sibling.close();
    }
  }
}
