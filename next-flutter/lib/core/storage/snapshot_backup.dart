import 'dart:convert';
import 'dart:io';
import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;
import '../../app/app_paths.dart';
import '../../app/product.dart';
import 'document_vault.dart';
import '../../features/http/http_session.dart';
import '../../features/translation/translation_client.dart';

const backupNames = [
  'product.json',
  'settings.json',
  'workspace.json',
  'vaults',
  'images',
  'environment',
  'database',
  'workspace',
];
const _maxFile = 128 * 1024 * 1024,
    _maxTotal = 1024 * 1024 * 1024,
    _maxCount = 8192;

class _Entry {
  const _Entry(this.path, this.bytes, this.digest);
  final String path, digest;
  final int bytes;
  Map<String, Object?> toJson() =>
      {'path': path, 'bytes': bytes, 'sha256': digest};
}

class _Inventory {
  final entries = <String, _Entry>{};
  int count = 0, total = 0;
  void add(_Entry entry) {
    count++;
    total += entry.bytes;
    if (count > _maxCount || total > _maxTotal)
      throw const FormatException('Backup exceeds 8,192 files / 1 GiB');
    if (entries.containsKey(entry.path))
      throw const FormatException('Duplicate backup path');
    entries[entry.path] = entry;
  }
}

/// Data-only snapshot: no secrets.json, cache, runtime temp files or executable
/// Git metadata. All entries are frozen via bounded copy and digest. Legacy
/// manifests are accepted only after the same path/structure validation.
class SnapshotBackup {
  static bool _excluded(String name) =>
      name == '.git' ||
      name == 'secrets.json' ||
      name.endsWith('.prev') ||
      name.startsWith('.mootool-write-') ||
      name.contains('.tmp.');
  static Future<String> _realDirectory(Directory directory) async {
    if (await FileSystemEntity.type(directory.path, followLinks: false) !=
        FileSystemEntityType.directory) {
      throw const FormatException('Backup path is not a regular directory');
    }
    return p.normalize(await directory.resolveSymbolicLinks());
  }

  static Future<void> _mode(File file) async {
    if (!Platform.isWindows) {
      final result = await Process.run('/bin/chmod', ['600', file.path]);
      if (result.exitCode != 0)
        throw const FormatException('Cannot protect backup file');
    }
  }

  static Future<_Entry> _copy(File source, File target, String relative) async {
    if (await FileSystemEntity.type(source.path, followLinks: false) !=
        FileSystemEntityType.file)
      throw const FormatException('Backup source is not a regular file');
    final before = await source.stat();
    if (before.size > _maxFile)
      throw const FormatException('Backup file exceeds 128 MiB');
    await target.parent.create(recursive: true);
    await target.create(exclusive: true);
    await _mode(target);
    final writer = target.openWrite();
    var copied = 0;
    try {
      await for (final bytes in source.openRead()) {
        if (copied + bytes.length > before.size ||
            copied + bytes.length > _maxFile)
          throw const FormatException('Backup source changed while reading');
        copied += bytes.length;
        writer.add(bytes);
      }
      await writer.flush();
    } finally {
      await writer.close();
    }
    final after = await source.stat();
    if (copied != before.size ||
        after.size != before.size ||
        after.modified != before.modified)
      throw const FormatException('Backup source changed while reading');
    final digest = await sha256.bind(target.openRead()).first;
    return _Entry(relative, copied, digest.toString());
  }

  static Future<void> _walk(
      String from, String to, String relative, _Inventory inventory,
      [int depth = 0]) async {
    if (depth > 32)
      throw const FormatException('Backup directory nesting exceeds 32');
    final source = p.join(from, relative), dest = p.join(to, relative);
    final kind = await FileSystemEntity.type(source, followLinks: false);
    if (kind == FileSystemEntityType.notFound) return;
    if (kind == FileSystemEntityType.file) {
      inventory.add(
          await _copy(File(source), File(dest), p.split(relative).join('/')));
    } else if (kind == FileSystemEntityType.directory) {
      await Directory(dest).create(recursive: true);
      await for (final item in Directory(source).list(followLinks: false)) {
        final name = p.basename(item.path);
        if (_excluded(name)) continue;
        if (name == '.' || name == '..' || name.contains('\\'))
          throw const FormatException('Unsafe backup entry name');
        await _walk(from, to, p.join(relative, name), inventory, depth + 1);
      }
    } else {
      throw const FormatException(
          'Symbolic links and special files are not eligible for backup');
    }
  }

  static Future<Directory> create(AppPaths paths, {Directory? into}) async {
    final source = await _realDirectory(paths.dataRoot);
    final root = into ?? Directory(p.join(source, 'backups'));
    await root.create(recursive: true);
    final destination = await _realDirectory(root);
    for (final name in backupNames) {
      final child = p.join(source, name);
      if (destination == child || p.isWithin(child, destination))
        throw const FormatException('Backup destination overlaps source data');
    }
    final dest = await Directory(destination).createTemp('backup-');
    try {
      final inventory = _Inventory();
      for (final name in backupNames) {
        if (name == 'environment')
          continue; // app-local variables may contain secrets
        if (name == 'settings.json' || name == 'workspace.json') {
          final file = File(p.join(source, name));
          if (await FileSystemEntity.type(file.path, followLinks: false) ==
              FileSystemEntityType.notFound) continue;
          final before = await file.stat();
          final json = await _jsonFile(file.path, required: true);
          final after = await file.stat();
          if (before.size != after.size || before.modified != after.modified)
            throw const FormatException('Snapshot source changed');
          if (name == 'settings.json') {
            json.remove('gitToken');
            json.remove('proxyPassword');
            final remote = json['gitRemote'];
            if (remote is String && remote.isNotEmpty) {
              final uri = Uri.tryParse(remote);
              if (uri == null ||
                  uri.scheme != 'https' ||
                  uri.host.isEmpty ||
                  uri.userInfo.isNotEmpty ||
                  uri.hasQuery ||
                  uri.hasFragment) json['gitRemote'] = '';
            }
          } else {
            // New HTTP backups contain only origin-only templates and
            // non-sensitive UI preferences. Do not stage old raw requests,
            // responses, or legacy history even transiently in the backup.
            if (json['http'] is Map) {
              final session = HttpSession()
                ..restore(Map<String, Object?>.from(json['http'] as Map));
              json['http'] = session.toJson(includeLegacy: false);
            }
            json.remove('privateLegacy');
            json.remove('pdf');
            if (json['translation'] is Map) {
              final session = TranslationSession()
                ..restore(
                    Map<String, Object?>.from(json['translation'] as Map));
              json['translation'] = session.toJson(includeLegacy: false);
            }
            bool privateTool(Object? id) => [
                  'net',
                  'hardware',
                  'variables',
                  'translation',
                  'java',
                  'pdf',
                  'qrCode',
                  'image',
                  'regex',
                  'crypto',
                  'protobuf'
                ].contains('$id'.split(':').first);
            for (final key in ['drafts', 'locals']) {
              if (json[key] is Map)
                json[key] = {
                  for (final entry in (json[key] as Map).entries)
                    if (!privateTool(entry.key)) entry.key: entry.value
                };
            }
            if (json['favorites'] is List)
              json['favorites'] = [
                for (final item in json['favorites'] as List)
                  if (item is! Map ||
                      !['regex', 'crypto', 'protobuf']
                          .contains(item['toolId']) ||
                      (item['toolId'] == 'regex' &&
                          item['name'] == item['value']))
                    item
              ];
            if (json['runtime'] is Map) {
              final saved = json['runtime'] as Map;
              json['runtime'] = {
                'privacySchema': 2,
                'tab': saved['tab'],
                'javaMode': saved['javaMode']
              };
            }

            if (json['histories'] is List)
              json['histories'] = [
                for (final item in json['histories'] as List)
                  if (item is! Map ||
                      (item['toolId'] != 'http' &&
                          !privateTool(item['toolId'])))
                    item,
              ];
          }
          final bytes =
              utf8.encode(const JsonEncoder.withIndent('  ').convert(json));
          if (bytes.length > _maxFile)
            throw const FormatException('Sanitized snapshot exceeds limit');
          final target = File(p.join(dest.path, name));
          await target.create(exclusive: true);
          await _mode(target);
          await target.writeAsBytes(bytes, flush: true);
          inventory.add(
              _Entry(name, bytes.length, sha256.convert(bytes).toString()));
        } else {
          await _walk(source, dest.path, name, inventory);
        }
      }
      final manifest = File(p.join(dest.path, 'manifest.json'));
      await manifest.create(exclusive: true);
      await _mode(manifest);
      await manifest.writeAsString(
          const JsonEncoder.withIndent('  ').convert({
            'productId': Product.id,
            'schemaVersion': Product.schemaVersion,
            'formatVersion': 2,
            'createdAt': DateTime.now().toUtc().toIso8601String(),
            'entries': [
              for (final entry in inventory.entries.values) entry.toJson()
            ],
          }),
          flush: true);
      return dest;
    } catch (_) {
      await dest.delete(recursive: true);
      rethrow;
    }
  }

  static Future<Map<String, Object?>> _jsonFile(String path,
      {bool required = false}) async {
    final file = File(path);
    if (!await file.exists()) {
      if (required) throw const FormatException('Backup manifest is missing');
      return {};
    }
    if (await FileSystemEntity.type(path, followLinks: false) !=
            FileSystemEntityType.file ||
        await file.length() > _maxFile)
      throw const FormatException('Invalid backup JSON file');
    final value = jsonDecode(await file.readAsString());
    if (value is! Map)
      throw const FormatException('Backup JSON must be an object');
    return Map<String, Object?>.from(value);
  }

  static void _verifyIdentity(Map<String, Object?> value) {
    if (value['productId'] != null && value['productId'] != Product.id)
      throw const FormatException('Backup does not belong to this product');
    if (value['schemaVersion'] != null &&
        (value['schemaVersion'] is! int ||
            (value['schemaVersion'] as int) > Product.schemaVersion ||
            (value['schemaVersion'] as int) < 1))
      throw const FormatException('Backup schema is unsupported');
  }

  /// Returns retained original data in a recovery directory. Validation and
  /// staging finish before a synchronous same-filesystem publish; exceptions
  /// roll back completed moves. No deletion of the old data or secret store.
  static Future<Directory> restore(Directory snapshot, AppPaths paths,
      {bool Function()? allowPublish}) async {
    final source = await _realDirectory(snapshot),
        root = await _realDirectory(paths.dataRoot);
    if (source == root || p.isWithin(source, root))
      throw const FormatException('Backup overlaps live data');
    for (final name in backupNames) {
      if (p.isWithin(p.join(root, name), source))
        throw const FormatException('Backup overlaps live entry');
    }
    final manifest =
        await _jsonFile(p.join(source, 'manifest.json'), required: true);
    if (manifest['productId'] != Product.id)
      throw const FormatException('Backup does not belong to this product');
    _verifyIdentity(manifest);
    final format = manifest['formatVersion'] ?? 1;
    if (format != 1 && format != 2)
      throw const FormatException('Unsupported snapshot format');
    final stage = await Directory(root).createTemp('.restore-stage-');
    Directory? recovery;
    var published = false;
    var rollbackBlocked = false;
    try {
      final inventory = _Inventory();
      for (final name in backupNames) {
        await _walk(source, stage.path, name, inventory);
      }
      if (inventory.entries.isEmpty)
        throw const FormatException('Backup contains no data');
      if (format == 2) {
        final listed = manifest['entries'];
        if (listed is! List || listed.length != inventory.entries.length)
          throw const FormatException('Backup inventory is incomplete');
        final seen = <String>{};
        for (final raw in listed) {
          if (raw is! Map ||
              raw['path'] is! String ||
              !seen.add(raw['path'] as String))
            throw const FormatException('Invalid backup inventory');
          final entry = inventory.entries[raw['path']];
          if (entry == null ||
              raw['bytes'] != entry.bytes ||
              raw['sha256'] != entry.digest)
            throw const FormatException('Backup checksum mismatch');
        }
      }
      for (final name in ['product.json', 'settings.json', 'workspace.json']) {
        _verifyIdentity(await _jsonFile(p.join(stage.path, name)));
      }
      final workspace = await _jsonFile(p.join(stage.path, 'workspace.json'));
      if (workspace['vault'] is Map) {
        final vault = DocumentVault.fromJson(
            Map<String, Object?>.from(workspace['vault'] as Map));
        vault.validate();
        for (final item in vault.documents) {
          if (item.id == '.' ||
              item.id == '..' ||
              !RegExp(r'^[A-Za-z0-9._-]{1,128}$').hasMatch(item.id))
            throw const FormatException('Invalid vault identifier');
        }
      }
      final settingsFile = File(p.join(stage.path, 'settings.json'));
      if (await settingsFile.exists()) {
        final settings = await _jsonFile(settingsFile.path);
        // Old snapshots may embed credential fields. Never restore those over
        // the current dedicated secret store.
        for (final secret in ['gitToken', 'proxyPassword']) {
          settings.remove(secret);
        }
        await settingsFile.writeAsString(
            const JsonEncoder.withIndent('  ').convert(settings),
            flush: true);
      }
      final recoveryRoot = Directory(p.join(root, 'backups'));
      await recoveryRoot.create(recursive: true);
      await _realDirectory(recoveryRoot);
      recovery = await recoveryRoot.createTemp('pre-restore-');
      if (allowPublish != null && !allowPublish())
        throw const FormatException(
            'Live data changed while validating backup; retry restore');
      final moved = <String>[], installed = <String>[], gitMoved = <String>[];
      final available = [
        for (final name in backupNames)
          if (name != 'environment' &&
              FileSystemEntity.typeSync(p.join(stage.path, name),
                      followLinks: false) !=
                  FileSystemEntityType.notFound)
            name
      ];
      // Preflight the entire publication before moving anything.
      for (final name in available) {
        final target =
            FileSystemEntity.typeSync(p.join(root, name), followLinks: false);
        final desired = FileSystemEntity.typeSync(p.join(stage.path, name),
            followLinks: false);
        if (target != FileSystemEntityType.notFound && target != desired)
          throw const FormatException(
              'Live backup entry has unexpected file type');
      }
      void rename(String from, String to) {
        final type = FileSystemEntity.typeSync(from, followLinks: false);
        if (FileSystemEntity.typeSync(to, followLinks: false) !=
            FileSystemEntityType.notFound)
          throw const FormatException(
              'Restore destination unexpectedly exists');
        if (type == FileSystemEntityType.directory)
          Directory(from).renameSync(to);
        else if (type == FileSystemEntityType.file)
          File(from).renameSync(to);
        else
          throw const FormatException('Unexpected restore entry');
      }

      try {
        for (final name in available) {
          final target = p.join(root, name);
          if (FileSystemEntity.typeSync(target, followLinks: false) !=
              FileSystemEntityType.notFound) {
            rename(target, p.join(recovery.path, name));
            moved.add(name);
          }
          rename(p.join(stage.path, name), target);
          installed.add(name);
        }
        // Git configuration/history is excluded from exported backups, but
        // preserve the current local repository rather than silently detach it.
        if (installed.contains('vaults')) {
          for (final vault in ['json', 'quick-note']) {
            final relative = p.join('vaults', vault, '.git');
            final old = p.join(recovery.path, relative),
                live = p.join(root, relative);
            final kind = FileSystemEntity.typeSync(old, followLinks: false);
            if (kind == FileSystemEntityType.notFound) continue;
            if (kind != FileSystemEntityType.directory)
              throw const FormatException(
                  'Git metadata is not a regular repository directory');
            Directory(p.dirname(live)).createSync(recursive: true);
            rename(old, live);
            gitMoved.add(relative);
          }
        }
      } catch (error) {
        try {
          for (final relative in gitMoved.reversed)
            rename(p.join(root, relative), p.join(recovery.path, relative));
          for (final name in installed.reversed)
            rename(p.join(root, name), p.join(stage.path, name));
          for (final name in moved.reversed)
            rename(p.join(recovery.path, name), p.join(root, name));
        } catch (rollback) {
          rollbackBlocked = true;
          throw FileSystemException(
              'Restore rollback blocked; preserve recovery and staging: $rollback',
              recovery.path);
        }
        rethrow;
      }
      published = true;
      return recovery;
    } finally {
      // Retain the stage if a partial rollback may need manual recovery.
      if (published || !rollbackBlocked) {
        if (await stage.exists()) await stage.delete(recursive: true);
      }
    }
  }
}
