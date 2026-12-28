import 'dart:convert';
import 'dart:io';

Future<void> _regularOrAbsent(File file) async {
  final kind = await FileSystemEntity.type(file.path, followLinks: false);
  if (kind != FileSystemEntityType.file &&
      kind != FileSystemEntityType.notFound) {
    throw FileSystemException('Destination is not a regular file', file.path);
  }
}

Future<void> _privateMode(File file, int permission) async {
  if (Platform.isWindows) return;
  final result =
      await Process.run('/bin/chmod', [permission.toRadixString(8), file.path]);
  if (result.exitCode != 0)
    throw FileSystemException(
        'Could not set local file permissions', file.path);
}

/// Stage in a unique private directory on the destination filesystem. Never
/// truncate a fixed temp filename or follow an already-existing symlink.
/// Keep the previous valid file as a recovery copy. Same-UID racing path
/// substitutions and Windows native atomicity need platform-specific handling.
Future<void> writeAtomicFile(File file, String contents,
    {int permission = 384}) async {
  await file.parent.create(recursive: true);
  if (await FileSystemEntity.type(file.parent.path, followLinks: false) !=
      FileSystemEntityType.directory) {
    throw FileSystemException(
        'Parent is not a regular directory', file.parent.path);
  }
  final previous = File('${file.path}.prev');
  await _regularOrAbsent(file);
  await _regularOrAbsent(previous);
  final staging = await file.parent.createTemp('.mootool-write-');
  try {
    final next = File('${staging.path}/next');
    await next.create(exclusive: true);
    await _privateMode(next, permission);
    await next.writeAsString(contents, flush: true);
    if (await file.exists()) {
      await _regularOrAbsent(file);
      final backup = File('${staging.path}/previous');
      await backup.create(exclusive: true);
      await _privateMode(backup, permission);
      final writer = backup.openWrite();
      try {
        await writer.addStream(file.openRead());
        await writer.flush();
      } finally {
        await writer.close();
      }
      await _regularOrAbsent(previous);
      await backup.rename(previous.path);
    }
    await _regularOrAbsent(file);
    await next.rename(file.path);
  } finally {
    if (await staging.exists()) await staging.delete(recursive: true);
  }
}

Future<void> writeAtomicJson(File file, Object value) async {
  await writeAtomicFile(
      file, const JsonEncoder.withIndent('  ').convert(value));
}

class CorruptStoreException implements Exception {
  CorruptStoreException(this.path, this.cause);
  final String path;
  final Object cause;
  @override
  String toString() => 'Failed to read $path: $cause';
}

Future<Map<String, Object?>?> readJsonObject(File file) async {
  final previous = File('${file.path}.prev');
  await _regularOrAbsent(file);
  if (!await file.exists()) {
    await _regularOrAbsent(previous);
    if (await previous.exists()) return _decodeJsonFile(previous);
    return null;
  }
  try {
    return await _decodeJsonFile(file);
  } on CorruptStoreException {
    await _regularOrAbsent(previous);
    if (await previous.exists()) return _decodeJsonFile(previous);
    rethrow;
  }
}

Future<Map<String, Object?>> _decodeJsonFile(File file) async {
  try {
    await _regularOrAbsent(file);
    final decoded = jsonDecode(await file.readAsString());
    if (decoded is Map<String, Object?>) return decoded;
    if (decoded is Map) return Map<String, Object?>.from(decoded);
    throw const FormatException('JSON root is not an object');
  } catch (error) {
    if (error is CorruptStoreException) rethrow;
    throw CorruptStoreException(file.path, error);
  }
}
