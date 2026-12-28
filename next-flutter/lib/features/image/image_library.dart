import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:path/path.dart' as p;

import '../pdf/pdf_bridge.dart';
import 'image_job.dart';
import 'safe_image.dart';

class ImageAssetSummary {
  ImageAssetSummary(
      {required this.name,
      required this.width,
      required this.height,
      required this.size});
  final String name;
  final int width, height, size;
}

class ImageAsset {
  ImageAsset(
      {required this.name,
      required this.width,
      required this.height,
      required this.bytes});
  final String name;
  final int width, height;
  final Uint8List bytes;
  int get size => bytes.length;
}

class ImageLibrary {
  ImageLibrary(this.directory, {PdfBridge? companion})
      : _companion = companion ?? PdfBridge();
  final Directory directory;
  final PdfBridge _companion;
  static const maxBytes = maxRasterBytes;
  static const maxPixels = maxRasterPixels;
  static const maxListed = 1000;
  bool get hasNativeFileGuard => _companion.available;

  Future<void> _ensureDirectory() async {
    await directory.create(recursive: true);
    if (await FileSystemEntity.type(directory.path, followLinks: false) !=
        FileSystemEntityType.directory) {
      throw const FormatException(
          'Image library directory is not a regular directory');
    }
  }

  Future<List<ImageAssetSummary>> list() async {
    await _ensureDirectory();
    final items = <ImageAssetSummary>[];
    // Only the product's explicitly imported library. No recursive traversal,
    // no symlink follow and no pixel decoding during automatic listing.
    await for (final entity in directory.list(followLinks: false)) {
      if (entity is! File) continue;
      final name = p.basename(entity.path);
      if (name.startsWith('.') || !_allowedName(name)) continue;
      if (items.length >= maxListed) break;
      try {
        if (await FileSystemEntity.type(entity.path, followLinks: false) !=
            FileSystemEntityType.file) continue;
        final stat = await entity.stat();
        if (stat.type != FileSystemEntityType.file) continue;
        ({int width, int height})? size;
        if (!name.toLowerCase().endsWith('.svg') &&
            stat.size > 0 &&
            stat.size <= maxBytes) {
          // Header only, never read a full library raster just to list it.
          final handle = await entity.open();
          try {
            size = quickRasterDimensions(await handle.read(64 * 1024));
          } finally {
            await handle.close();
          }
        }
        items.add(ImageAssetSummary(
            name: name,
            width: size?.width ?? 0,
            height: size?.height ?? 0,
            size: stat.size));
      } catch (_) {}
    }
    items.sort((a, b) => a.name.compareTo(b.name));
    return items;
  }

  /// Local helper opens selected regular files with no-follow and stable
  /// descriptor identity. Unbundled test/development fallback checks static
  /// links, size and timestamp before/after bounded streaming; same-UID races
  /// are not a security sandbox.
  Future<Uint8List> readSelected(File file, {PdfCancellation? cancel}) async {
    final token = cancel ?? PdfCancellation();
    token.check();
    if (_companion.available)
      return _companion.readMedia(file.absolute.path, token);
    if (await FileSystemEntity.type(file.path, followLinks: false) !=
        FileSystemEntityType.file) {
      throw const FormatException('Choose a regular image, not a symlink');
    }
    final before = await file.stat();
    if (before.size <= 0 || before.size > maxBytes)
      throw const FormatException('Image is empty or exceeds 20 MiB');
    final builder = BytesBuilder(copy: false);
    await for (final chunk in file.openRead(0, before.size + 1)) {
      token.check();
      if (builder.length + chunk.length > before.size)
        throw const FormatException('Selected image changed');
      builder.add(chunk);
    }
    final after = await file.stat();
    if (await FileSystemEntity.type(file.path, followLinks: false) !=
            FileSystemEntityType.file ||
        after.size != before.size ||
        after.modified != before.modified ||
        builder.length != before.size) {
      throw const FormatException('Selected image changed');
    }
    return builder.takeBytes();
  }

  Future<ImageAsset> _validated(String name, Uint8List bytes) async {
    _validateBytes(bytes);
    final ext = p.extension(name).toLowerCase();
    if (ext == '.svg') {
      // SVG is displayed as plain source text, never rendered by a WebView.
      if (bytes.length > 4 * 1024 * 1024)
        throw const FormatException('SVG source exceeds 4 MiB');
      final text = utf8.decode(bytes);
      if (!text.contains('<svg') || text.contains('\u0000'))
        throw const FormatException('Invalid SVG source');
      return ImageAsset(name: name, width: 0, height: 0, bytes: bytes);
    }
    final actual = rasterFormat(bytes);
    if (ext != '.$actual' && !(ext == '.jpeg' && actual == 'jpg')) {
      throw const FormatException(
          'Filename extension does not match image format');
    }
    final info = await ImageJob()
        .run<Map<String, Object?>>({'op': 'inspect', 'bytes': bytes});
    return ImageAsset(
        name: name,
        width: info['width'] as int,
        height: info['height'] as int,
        bytes: bytes);
  }

  Future<ImageAsset> read(String name) async {
    await _ensureDirectory();
    final safe = _safeName(name);
    return _validated(safe, await readSelected(_file(safe)));
  }

  Future<void> _writeNew(File target, Uint8List data) async {
    if (_companion.available) {
      await _companion.exportMedia(
          target.absolute.path, data, PdfCancellation());
      return;
    }
    if (await FileSystemEntity.type(target.parent.path, followLinks: false) !=
        FileSystemEntityType.directory) {
      throw const FormatException('Choose a regular destination folder');
    }
    // Exclusive creation in development; the packaged Rust companion uses
    // atomic same-filesystem no-clobber publication.
    await target.create(exclusive: true);
    if (await FileSystemEntity.type(target.path, followLinks: false) !=
        FileSystemEntityType.file) {
      throw const FormatException('Destination changed');
    }
    await target.writeAsBytes(data, flush: true);
  }

  Future<ImageAsset> save(
      {required String name, required Uint8List bytes}) async {
    final asset = await _validated(_safeName(name), bytes);
    await _ensureDirectory();
    await _writeNew(_file(asset.name), bytes);
    return asset;
  }

  Future<ImageAsset> saveUnique(
      {required String name, required Uint8List bytes}) async {
    final original = _safeName(name);
    await _ensureDirectory();
    final asset = await _validated(original, bytes);
    final stem = p.basenameWithoutExtension(original);
    final ext = p.extension(original);
    for (var i = 0; i < 1000; i++) {
      final proposed = i == 0
          ? original
          : '${stem.length > 150 ? stem.substring(0, 150) : stem}-$i$ext';
      final target = _file(_safeName(proposed));
      if (await FileSystemEntity.type(target.path, followLinks: false) !=
          FileSystemEntityType.notFound) continue;
      try {
        await _writeNew(target, bytes);
        return ImageAsset(
            name: proposed,
            width: asset.width,
            height: asset.height,
            bytes: bytes);
      } catch (error) {
        // Only retry an atomic native no-clobber rejection. An unrelated
        // write error may have left a partial development-fallback file.
        if (!_companion.available ||
            error is! FormatException ||
            !error.message.toString().contains('already exists')) rethrow;
      }
    }
    throw const FormatException('No unused filename; choose another name');
  }

  Future<ImageAsset> saveDataUrl(
      {required String name, required String dataUrl}) async {
    if (dataUrl.length > maxBytes * 2)
      throw const FormatException('Base64 exceeds image input limit');
    final payload = dataUrl.contains(',')
        ? dataUrl.substring(dataUrl.indexOf(',') + 1)
        : dataUrl;
    if (payload.length > ((maxBytes + 2) ~/ 3) * 4 + 16)
      throw const FormatException('Base64 exceeds image input limit');
    final bytes = Uint8List.fromList(base64Decode(payload));
    final format = rasterFormat(bytes);
    final normalized = '${p.basenameWithoutExtension(_safeName(name))}.$format';
    return saveUnique(name: normalized, bytes: bytes);
  }

  Future<ImageAsset> rename(String name, String nextName) async {
    final old = await read(name);
    final toName = _safeName(nextName);
    if (p.extension(old.name).toLowerCase() !=
        p.extension(toName).toLowerCase()) {
      throw const FormatException(
          'Rename preserves file format. Use conversion to change format.');
    }
    if (old.name == toName) return old;
    // Publish a new name before removing the old name. If the original changes
    // or deletion fails, retain both copies and explain rather than losing data.
    final saved = await save(name: toName, bytes: old.bytes);
    final current = await read(old.name);
    if (!_equal(current.bytes, old.bytes)) {
      throw const FormatException('Original changed; both copies retained');
    }
    await delete([old.name]);
    return saved;
  }

  Future<void> delete(List<String> names) async {
    await _ensureDirectory();
    for (final name in names.toSet()) {
      final file = _file(_safeName(name));
      if (await FileSystemEntity.type(file.path, followLinks: false) ==
          FileSystemEntityType.file) {
        await file.delete();
      } else {
        throw const FormatException(
            'Library entry is not a regular file; retained');
      }
    }
  }

  Future<String> exportTo(List<String> names, Directory destination) async {
    if (await FileSystemEntity.type(destination.path, followLinks: false) !=
        FileSystemEntityType.directory) {
      throw const FormatException('Choose an existing destination folder');
    }
    final frozen = List<String>.of(names);
    // Read explicitly selected owned assets and publish new files only.
    for (final name in frozen) {
      final asset = await read(name);
      await _writeNew(File(p.join(destination.path, asset.name)), asset.bytes);
    }
    return destination.path;
  }

  File _file(String name) => File(p.join(directory.path, name));
  String _safeName(String name) {
    final base = name.trim();
    if (!_allowedName(base)) throw const FormatException('Invalid image name');
    return base;
  }

  bool _allowedName(String name) {
    if (name.isEmpty ||
        name.startsWith('.') ||
        name.contains('..') ||
        name.contains('/') ||
        name.contains('\\') ||
        name.length > 180 ||
        name.contains(RegExp(r'[\x00-\x1f<>:"|?*]')) ||
        name.endsWith(' ') ||
        name.endsWith('.')) return false;
    return RegExp(r'\.(png|jpe?g|gif|webp|bmp|svg)$', caseSensitive: false)
        .hasMatch(name);
  }

  void _validateBytes(Uint8List bytes) {
    if (bytes.isEmpty || bytes.length > maxBytes)
      throw const FormatException('Image is empty or exceeds 20 MiB');
  }

  bool _equal(Uint8List a, Uint8List b) {
    if (a.length != b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (a[i] != b[i]) return false;
    }
    return true;
  }
}

class PreparedImageVariant {
  const PreparedImageVariant(
      {required this.sourceName,
      required this.outputName,
      required this.before,
      required this.bytes});
  final String sourceName, outputName;
  final int before;
  final Uint8List bytes;
}
