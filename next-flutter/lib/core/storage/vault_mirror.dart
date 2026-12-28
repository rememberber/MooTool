import 'dart:convert';
import 'dart:io';
import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;
import '../../app/app_paths.dart';
import 'atomic_file.dart';

/// Exported note/JSON files are editable by external Git tools. Their bytes
/// are never overwritten if changed since the last known app-authored version.
class VaultMirror {
  VaultMirror(this.paths);
  final AppPaths paths;
  Future<void> _queue = Future<void>.value();
  File get _manifest =>
      File(p.join(paths.databaseDir.path, 'vault-mirrors.json'));
  Future<Map<String, Object?>> _baseline() async {
    final type =
        await FileSystemEntity.type(_manifest.path, followLinks: false);
    if (type == FileSystemEntityType.notFound) return {};
    if (type != FileSystemEntityType.file ||
        await _manifest.length() > 2 * 1024 * 1024)
      throw const FormatException('Invalid local mirror manifest');
    final value = jsonDecode(await _manifest.readAsString());
    if (value is! Map)
      throw const FormatException('Invalid local mirror manifest');
    return Map<String, Object?>.from(value);
  }

  Future<File> _target(String key, {required bool createParents}) async {
    final components = key.split('/');
    final valid = RegExp(r'^[A-Za-z0-9._-]{1,128}\.(?:md|json)$');
    if (!valid.hasMatch(components.last) ||
        components.last.startsWith('..') ||
        !(key.startsWith('vaults/quick-note/') && components.length == 3 ||
            key.startsWith('vaults/json/files/') && components.length == 4)) {
      throw const FormatException('Invalid vault mirror path');
    }
    var directory = paths.dataRoot;
    for (final part in components.take(components.length - 1)) {
      directory = Directory(p.join(directory.path, part));
      final type =
          await FileSystemEntity.type(directory.path, followLinks: false);
      if (type == FileSystemEntityType.notFound) {
        if (createParents) await directory.create();
      } else if (type != FileSystemEntityType.directory)
        throw const FormatException(
            'Vault mirror parent is not a regular directory');
    }
    return File(p.join(directory.path, components.last));
  }

  Future<String?> _digest(File file) async {
    final type = await FileSystemEntity.type(file.path, followLinks: false);
    if (type == FileSystemEntityType.notFound) return null;
    if (type != FileSystemEntityType.file ||
        await file.length() > 12 * 1024 * 1024)
      throw const FormatException(
          'Vault mirror file is linked, oversized or invalid');
    return (await sha256.bind(file.openRead()).first).toString();
  }

  String _hash(String body) => sha256.convert(utf8.encode(body)).toString();
  Future<void> _serialized(Future<void> Function() operation) {
    final run = _queue.catchError((_) {}).then((_) => operation());
    _queue = run.catchError((_) {});
    return run;
  }

  Future<void> adoptKnown(Map<String, String> known) => _serialized(() async {
        final baseline = await _baseline();
        var changed = false;
        for (final entry in known.entries.take(2000)) {
          if (baseline.containsKey(entry.key)) continue;
          final digest = _hash(entry.value);
          if (await _digest(await _target(entry.key, createParents: false)) ==
              digest) {
            baseline[entry.key] = digest;
            changed = true;
          }
        }
        if (changed) await writeAtomicJson(_manifest, baseline);
      });
  Future<void> write(String key, String body) => _serialized(() async {
        if (utf8.encode(body).length > 12 * 1024 * 1024)
          throw const FormatException('Vault mirror text exceeds 12 MiB');
        final baseline = await _baseline();
        final target = await _target(key, createParents: true);
        final desired = _hash(body), current = await _digest(target);
        if (current == desired) {
          if (baseline[key] != desired) {
            baseline[key] = desired;
            await writeAtomicJson(_manifest, baseline);
          }
          return;
        }
        if (current != null && baseline[key] != current ||
            current == null && baseline.containsKey(key)) {
          throw FormatException(
              'Vault file changed outside MooTool; kept external file and workspace separately: ${p.basename(key)}');
        }
        // Recheck before the atomic write, without silently replacing unexpected
        // local content. Same-UID concurrent races are not claimed impossible.
        if (await _digest(target) != current)
          throw const FormatException('Vault mirror changed during save');
        await writeAtomicFile(target, body);
        baseline[key] = desired;
        await writeAtomicJson(_manifest, baseline);
      });
}
