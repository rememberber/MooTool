import 'dart:io';
import 'dart:typed_data';

import 'package:path/path.dart' as p;

class TextSelectionRange {
  const TextSelectionRange({required this.start, required this.end});
  final int start;
  final int end;
}

class MarkdownImageInsertion {
  const MarkdownImageInsertion(
      {required this.start,
      required this.end,
      required this.text,
      required this.caret});
  final int start;
  final int end;
  final String text;
  final int caret;
}

MarkdownImageInsertion prepareMarkdownImageInsertion(
    String content, TextSelectionRange requested, String markdown) {
  final start = requested.start.clamp(0, content.length);
  final end = requested.end.clamp(start, content.length);
  final leadingBreak = start > 0 && content[start - 1] != '\n' ? '\n' : '';
  final trailingBreak =
      end < content.length && content[end] != '\n' ? '\n' : '';
  final text = '$leadingBreak$markdown$trailingBreak';
  return MarkdownImageInsertion(
      start: start, end: end, text: text, caret: start + text.length);
}

class NoteAttachmentStore {
  NoteAttachmentStore(this.root);
  final Directory root;

  Directory directoryFor(String noteId) =>
      Directory(p.join(root.path, 'attachments', _safeId(noteId)));

  static const maxAttachmentBytes = 32 * 1024 * 1024;

  void _checkDirectory(String noteId) {
    final dir = directoryFor(noteId);
    for (final candidate in [
      root,
      Directory(p.join(root.path, 'attachments')),
      dir
    ]) {
      final type =
          FileSystemEntity.typeSync(candidate.path, followLinks: false);
      if (type != FileSystemEntityType.notFound &&
          type != FileSystemEntityType.directory) {
        throw const FormatException(
            'Attachment directory is not a regular directory');
      }
    }
  }

  Future<String> importFile(String noteId, File source) async {
    if (await FileSystemEntity.type(source.path, followLinks: false) !=
        FileSystemEntityType.file) {
      throw const FormatException('Select a regular local image file');
    }
    final expected = await source.length();
    if (expected < 1 || expected > maxAttachmentBytes) {
      throw const FormatException(
          'Image attachment exceeds 32 MiB or is empty');
    }
    final data = BytesBuilder(copy: false);
    await for (final chunk in source.openRead(0, expected + 1)) {
      if (data.length + chunk.length > expected) {
        throw const FormatException('Image changed while reading');
      }
      data.add(chunk);
    }
    if (data.length != expected || await source.length() != expected) {
      throw const FormatException('Image changed while reading');
    }
    return importBytes(noteId,
        name: p.basename(source.path), bytes: data.takeBytes());
  }

  Future<String> importBytes(String noteId,
      {required String name, required List<int> bytes}) async {
    if (!_isImageName(name)) {
      throw const FormatException('Only image attachments are accepted');
    }
    if (bytes.isEmpty || bytes.length > maxAttachmentBytes) {
      throw const FormatException(
          'Image attachment exceeds 32 MiB or is empty');
    }
    _checkDirectory(noteId);
    final dir = directoryFor(noteId);
    await dir.create(recursive: true);
    _checkDirectory(noteId);
    // New filenames stay valid markdown destinations. Existing attachments
    // are never renamed or removed as a side effect.
    final safeName = p
        .basename(name)
        .replaceAll(RegExp(r'[^\p{L}\p{N}._-]', unicode: true), '_');
    final targetName = _uniqueName(dir, safeName);
    final target = File(p.join(dir.path, targetName));
    if (!_isInside(dir, target)) {
      throw const FormatException('Attachment path escaped the note directory');
    }
    await target.create(exclusive: true);
    try {
      await target.writeAsBytes(bytes, flush: true);
    } catch (_) {
      await target.delete();
      rethrow;
    }
    return 'attachments/$targetName';
  }

  File? resolve(String noteId, String relative) {
    try {
      _checkDirectory(noteId);
      final cleaned = relative.replaceAll('\\', '/');
      if (!cleaned.startsWith('attachments/') || cleaned.contains('..'))
        return null;
      final name = cleaned.substring('attachments/'.length);
      if (name.isEmpty || name.contains('/')) return null;
      final file = File(p.join(directoryFor(noteId).path, name));
      if (!_isInside(directoryFor(noteId), file) ||
          FileSystemEntity.typeSync(file.path, followLinks: false) !=
              FileSystemEntityType.file ||
          file.lengthSync() > maxAttachmentBytes) return null;
      return file;
    } catch (_) {
      return null;
    }
  }

  /// Copy the original's local attachments to a fresh owner without renaming
  /// destinations, so the duplicated Markdown resolves independently.
  /// Never overwrite an existing destination. A partial failed copy is not
  /// published as a note, and is retained rather than deleting unknown files.
  Future<void> copyForDuplicate(String sourceId, String destinationId) async {
    _checkDirectory(sourceId);
    _checkDirectory(destinationId);
    final src = directoryFor(sourceId), dst = directoryFor(destinationId);
    if (!await src.exists()) return;
    if (await dst.exists())
      throw const FormatException('Duplicate destination already exists');
    final files = <File>[];
    var bytes = 0;
    await for (final item in src.list(followLinks: false)) {
      if (item is! File ||
          await FileSystemEntity.type(item.path, followLinks: false) !=
              FileSystemEntityType.file) {
        throw const FormatException('Unsupported attachment in original note');
      }
      final size = await item.length();
      bytes += size;
      if (files.length >= 200 ||
          size > maxAttachmentBytes ||
          bytes > 128 * 1024 * 1024) {
        throw const FormatException(
            'Duplicated attachments exceed the local copy limit');
      }
      files.add(item);
    }
    await dst.create(recursive: true);
    var totalCopied = 0;
    for (final file in files) {
      _checkDirectory(sourceId);
      _checkDirectory(destinationId);
      if (await FileSystemEntity.type(file.path, followLinks: false) !=
          FileSystemEntityType.file) {
        throw const FormatException('Original attachment changed');
      }
      final expected = await file.length();
      final target = File(p.join(dst.path, p.basename(file.path)));
      await target.create(exclusive: true);
      final out = target.openWrite();
      var copied = 0;
      try {
        await for (final chunk in file.openRead(0, expected + 1)) {
          copied += chunk.length;
          totalCopied += chunk.length;
          if (copied > expected ||
              copied > maxAttachmentBytes ||
              totalCopied > 128 * 1024 * 1024)
            throw const FormatException('Original attachment changed');
          out.add(chunk);
        }
        await out.flush();
        if (copied != expected || await file.length() != expected)
          throw const FormatException('Original attachment changed');
      } finally {
        await out.close();
      }
    }
  }

  // Explicit cleanup utility only. Automatic save must never call this,
  // because old image references may remain in undo/history/backups.
  Future<void> deleteOrphans(String noteId, String markdown) async {
    _checkDirectory(noteId);
    final dir = directoryFor(noteId);
    if (!await dir.exists()) return;
    final referenced = RegExp(r'!\[[^\]]*\]\(([^)]+)\)')
        .allMatches(markdown)
        .map((match) => p.basename(match[1]!.split('?').first))
        .toSet();
    await for (final entity in dir.list(followLinks: false)) {
      if (entity is File && !referenced.contains(p.basename(entity.path))) {
        await entity.delete();
      }
    }
  }

  bool _isImageName(String name) =>
      RegExp(r'\.(?:png|jpe?g|gif|bmp|webp)$', caseSensitive: false)
          .hasMatch(name);

  String _safeId(String id) {
    if (id == '.' ||
        id == '..' ||
        !RegExp(r'^[A-Za-z0-9._-]{1,128}$').hasMatch(id)) {
      throw const FormatException('Invalid attachment owner');
    }
    return id;
  }

  String _uniqueName(Directory dir, String name) {
    final base = p.basename(name);
    var candidate = base;
    var index = 2;
    while (FileSystemEntity.typeSync(p.join(dir.path, candidate),
            followLinks: false) !=
        FileSystemEntityType.notFound) {
      final stem = p.basenameWithoutExtension(base);
      final ext = p.extension(base);
      candidate = '$stem-$index$ext';
      index += 1;
    }
    return candidate;
  }

  bool _isInside(Directory root, File file) {
    final rootPath = p.normalize(root.absolute.path);
    final filePath = p.normalize(file.absolute.path);
    return filePath == rootPath ||
        filePath.startsWith('$rootPath${p.separator}');
  }
}
