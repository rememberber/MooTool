import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;

import 'update_models.dart';
import 'signed_update_service.dart';

typedef UpdateBytesFetcher = Future<UpdateBytesResponse> Function(Uri url);

class UpdateBytesResponse {
  const UpdateBytesResponse({required this.statusCode, required this.body});
  final int statusCode;
  final Uint8List body;
  bool get ok => statusCode >= 200 && statusCode < 300;
}

class DownloadProgress {
  const DownloadProgress({
    required this.percent,
    required this.transferred,
    required this.total,
  });
  final double percent;
  final int transferred;
  final int total;
}

class UpdateDownloader {
  UpdateDownloader({
    required this.directory,
    this.fetcher,
    this.revalidate,
    this.opener = openLocalPath,
  });

  final Directory directory;
  final UpdateBytesFetcher? fetcher;
  final Future<void> Function(UpdateDownload)? revalidate;
  final Future<bool> Function(String path) opener;
  bool _cancelled = false;
  bool _active = false;
  HttpClient? _client;
  Completer<void>? _cancelSignal;

  void cancel() {
    _cancelled = true;
    _client?.close(force: true);
    final signal = _cancelSignal;
    if (signal != null && !signal.isCompleted) signal.complete();
  }

  void _checkCancelled() {
    if (_cancelled) throw const UpdateCancelled();
  }

  Future<T> _cancellable<T>(Future<T> task) {
    final signal = _cancelSignal;
    if (signal == null) return task;
    return Future.any(
        [task, signal.future.then<T>((_) => throw const UpdateCancelled())]);
  }

  Future<void> _checkTrust(UpdateDownload candidate) async {
    if (revalidate != null) {
      await revalidate!(candidate);
    } else if (fetcher == null) {
      throw const FormatException(
          'No independent package revalidation service');
    }
    _checkCancelled();
  }

  Future<File> download(
    UpdateDownload download, {
    void Function(DownloadProgress progress)? onProgress,
  }) async {
    if (_active)
      throw const FormatException('Another download is already running');
    _active = true;
    _cancelled = false;
    _cancelSignal = Completer<void>();
    try {
      return await _download(download, onProgress: onProgress);
    } catch (_) {
      if (_cancelled) throw const UpdateCancelled();
      rethrow;
    } finally {
      _client?.close(force: true);
      _client = null;
      _active = false;
      _cancelSignal = null;
    }
  }

  Future<File> _download(UpdateDownload download,
      {void Function(DownloadProgress progress)? onProgress}) async {
    await _checkTrust(download);
    final uri = Uri.parse(download.url);
    if (uri.scheme != 'https' ||
        download.size < 1 ||
        download.size > maxSignedAsset ||
        !RegExp(r'^[a-zA-Z0-9][a-zA-Z0-9._-]{0,180}$')
            .hasMatch(download.fileName) ||
        download.fileName == '..' ||
        download.sha512.length != 88 ||
        (fetcher == null &&
            (!download.signed ||
                !officialAssetUri(uri) ||
                download.expiresAt == null ||
                !download.expiresAt!.isAfter(DateTime.now())))) {
      throw const FormatException('Untrusted update package identity');
    }
    await directory.create(recursive: true);
    if (await FileSystemEntity.type(directory.path, followLinks: false) !=
        FileSystemEntityType.directory)
      throw const FormatException('Unsafe updates directory');
    // Existing verified copies are never overwritten. Reuse only after
    // a complete rehash, and never follow links.
    var inspected = 0;
    await for (final entity in directory.list(followLinks: false)) {
      _checkCancelled();
      if (++inspected > 128) break;
      if (entity is! Directory ||
          !p.basename(entity.path).startsWith('verified-')) continue;
      final file = File(p.join(entity.path, download.fileName));
      try {
        if (await _safeCacheFile(file, download) &&
            await _verify(file, download)) {
          await _checkTrust(download);
          onProgress?.call(DownloadProgress(
              percent: 100, transferred: download.size, total: download.size));
          return file;
        }
      } on UpdateCancelled {
        rethrow;
      } catch (_) {}
    }
    final stage = await directory.createTemp('verified-');
    final temporary = File(p.join(stage.path, '.partial'));
    final destination = File(p.join(stage.path, download.fileName));
    HttpClient? client;
    RandomAccessFile? writer;
    var completed = false;
    try {
      if (!Platform.isWindows) {
        final mode = await Process.run('/bin/chmod', ['700', stage.path]);
        if (mode.exitCode != 0)
          throw const FormatException('Cannot secure update staging');
      }
      await temporary.create(exclusive: true);
      writer = await temporary.open(mode: FileMode.writeOnly);
      final digestSink = _DigestSink();
      final hash = sha512.startChunkedConversion(digestSink);
      var transferred = 0;
      final watch = Stopwatch()..start();
      onProgress?.call(
          DownloadProgress(percent: 0, transferred: 0, total: download.size));
      Future<void> append(List<int> chunk) async {
        if (_cancelled) throw const UpdateCancelled();
        if (watch.elapsed > const Duration(minutes: 5) ||
            transferred + chunk.length > download.size)
          throw const FormatException('Update exceeded signed bounds');
        transferred += chunk.length;
        hash.add(chunk);
        await writer!.writeFrom(chunk);
        onProgress?.call(DownloadProgress(
            percent: transferred * 95 / download.size,
            transferred: transferred,
            total: download.size));
      }

      if (fetcher != null) {
        final response = await _cancellable(
            fetcher!(uri).timeout(const Duration(seconds: 30)));
        if (!response.ok)
          throw const FormatException('Download response failed');
        await append(response.body);
      } else {
        client = HttpClient()..connectionTimeout = const Duration(seconds: 10);
        _client = client;
        _checkCancelled();
        var url = uri;
        var streamed = false;
        for (var hop = 0; hop <= 3; hop++) {
          if (_cancelled) throw const UpdateCancelled();
          final req =
              await client.getUrl(url).timeout(const Duration(seconds: 10));
          req.followRedirects = false;
          req.headers.set(HttpHeaders.acceptHeader, 'application/octet-stream');
          final response =
              await req.close().timeout(const Duration(seconds: 15));
          if (response.isRedirect) {
            final location = response.headers.value(HttpHeaders.locationHeader);
            if (location == null || hop == 3)
              throw const FormatException('Invalid asset redirect');
            url = url.resolve(location);
            if (!officialAssetRedirect(url))
              throw const FormatException('Unapproved asset redirect');
            continue;
          }
          if (response.statusCode != 200 ||
              response.contentLength >= 0 &&
                  response.contentLength != download.size)
            throw const FormatException(
                'Download response size/status mismatch');
          await for (final chunk
              in response.timeout(const Duration(seconds: 15))) {
            await append(chunk);
          }
          streamed = true;
          break;
        }
        if (!streamed) throw const FormatException('Download did not complete');
      }
      hash.close();
      if (_cancelled) throw const UpdateCancelled();
      if (transferred != download.size ||
          base64Encode(digestSink.digest!.bytes) != download.sha512)
        throw const FormatException(
            'Update download checksum or size mismatch');
      await _checkTrust(download);
      await writer.flush();
      await writer.close();
      writer = null;
      if (await FileSystemEntity.type(destination.path, followLinks: false) !=
          FileSystemEntityType.notFound)
        throw const FormatException('Unexpected update destination');
      await temporary.rename(destination.path);
      if (!await _safeCacheFile(destination, download) ||
          !await _verify(destination, download))
        throw const FormatException('Cached package failed verification');
      await _checkTrust(download);
      completed = true;
      onProgress?.call(DownloadProgress(
          percent: 100, transferred: transferred, total: download.size));
      return destination;
    } finally {
      client?.close(force: true);
      await writer?.close();
      if (!completed && await stage.exists())
        await stage.delete(recursive: true);
    }
  }

  Future<bool> _safeCacheFile(File file, UpdateDownload expected) async {
    if (p.basename(file.path) != expected.fileName ||
        !p.basename(p.dirname(file.path)).startsWith('verified-')) return false;
    final folder = Directory(p.dirname(file.path));
    if (await FileSystemEntity.type(folder.path, followLinks: false) !=
            FileSystemEntityType.directory ||
        await FileSystemEntity.type(directory.path, followLinks: false) !=
            FileSystemEntityType.directory) return false;
    final canonicalRoot = await directory.resolveSymbolicLinks();
    final canonicalStage = await folder.resolveSymbolicLinks();
    if (p.dirname(canonicalStage) != canonicalRoot ||
        (!Platform.isWindows && (await folder.stat()).mode & 0x3f != 0))
      return false;
    if (await FileSystemEntity.type(file.path, followLinks: false) !=
        FileSystemEntityType.file) return false;
    return await file.resolveSymbolicLinks() ==
        p.join(canonicalStage, expected.fileName);
  }

  Future<bool> _verify(File file, UpdateDownload expected) async {
    if (await FileSystemEntity.type(file.path, followLinks: false) !=
            FileSystemEntityType.file ||
        await file.length() != expected.size) return false;
    final before = await file.stat();
    var count = 0;
    final sink = _DigestSink(), hash = sha512.startChunkedConversion(sink);
    await for (final chunk in file.openRead()) {
      if (_cancelled) throw const UpdateCancelled();
      count += chunk.length;
      if (count > expected.size) return false;
      hash.add(chunk);
    }
    hash.close();
    final after = await file.stat();
    return count == expected.size &&
        before.modified == after.modified &&
        before.size == after.size &&
        await FileSystemEntity.type(file.path, followLinks: false) ==
            FileSystemEntityType.file &&
        base64Encode(sink.digest!.bytes) == expected.sha512;
  }

  Future<bool> openInstaller(File file, {UpdateDownload? expected}) async {
    if (expected == null ||
        !expected.signed ||
        (fetcher == null &&
            (expected.expiresAt == null ||
                !expected.expiresAt!.isAfter(DateTime.now()))) ||
        !await _safeCacheFile(file, expected) ||
        !await _verify(file, expected))
      throw const FormatException(
          'Downloaded update is missing or no longer verified');
    await _checkTrust(expected);
    return opener(file.path);
  }
}

class _DigestSink implements Sink<Digest> {
  Digest? digest;
  @override
  void add(Digest data) {
    digest = data;
  }

  @override
  void close() {}
}

class UpdateCancelled implements Exception {
  const UpdateCancelled();
  @override
  String toString() => 'Update download cancelled';
}

int pidOrZero() {
  try {
    return pid;
  } catch (_) {
    return 0;
  }
}

Future<UpdateBytesResponse> defaultUpdateBytesFetcher(Uri url) async {
  final client = HttpClient();
  try {
    client.connectionTimeout = const Duration(minutes: 2);
    final request = await client.getUrl(url);
    request.headers.set(HttpHeaders.acceptHeader, 'application/octet-stream');
    request.headers.set(HttpHeaders.userAgentHeader, 'MooTool-Next-Flutter');
    final response = await request.close().timeout(const Duration(minutes: 30));
    final builder = BytesBuilder(copy: false);
    await for (final chunk in response) {
      if (builder.length + chunk.length > maxSignedAsset)
        throw const FormatException("Update asset exceeds size limit");
      builder.add(chunk);
    }
    return UpdateBytesResponse(
      statusCode: response.statusCode,
      body: builder.takeBytes(),
    );
  } finally {
    client.close(force: true);
  }
}

Future<bool> openLocalPath(String path) async {
  if (Platform.isMacOS) {
    final result = await Process.run(
        '/usr/bin/open', [if (path.toLowerCase().endsWith('.zip')) '-R', path]);
    return result.exitCode == 0;
  }
  if (Platform.isWindows) {
    final result = await Process.run('explorer.exe', [path], runInShell: false);
    return result.exitCode == 0;
  }
  final result = await Process.run('xdg-open', [path]);
  return result.exitCode == 0;
}
