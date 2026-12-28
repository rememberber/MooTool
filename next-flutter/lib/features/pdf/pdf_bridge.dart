import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:path/path.dart' as p;

const maxPdfBytes = 50 * 1024 * 1024;
const maxMediaBytes = 20 * 1024 * 1024;
const _maxHeader = 64 * 1024;

class PdfCancelled implements Exception {
  const PdfCancelled();
  @override
  String toString() => 'Cancelled';
}

/// Cancels this exact request, including a bridge launched after cancellation.
class PdfCancellation {
  bool _cancelled = false;
  void Function()? _listener;
  bool get cancelled => _cancelled;
  void cancel() {
    if (_cancelled) return;
    _cancelled = true;
    _listener?.call();
  }

  void check() {
    if (_cancelled) throw const PdfCancelled();
  }

  void attach(void Function() listener) {
    _listener = listener;
    if (_cancelled) listener();
  }

  void detach() => _listener = null;
}

class PdfCompressionRequest {
  const PdfCompressionRequest(
      {required this.quality, required this.dpi, this.targetBytes});
  final int quality, dpi;
  final int? targetBytes;
  Map<String, Object?> toJson() => {
        'quality': quality,
        'dpi': dpi,
        'target': targetBytes,
      };
}

class PdfSource {
  const PdfSource(this.path, {this.ranges = ''});
  final String path, ranges;
  String get name => p.basename(path);
  Map<String, String> toJson() => {'path': path, 'ranges': ranges};
}

class PdfPrepared {
  const PdfPrepared(
      {required this.data,
      required this.originalSize,
      required this.pages,
      required this.attempts,
      required this.optimizedImages,
      required this.resizedImages,
      this.quality,
      this.dpi,
      this.target});
  final Uint8List data;
  final int originalSize, pages, attempts, optimizedImages, resizedImages;
  final int? quality, dpi, target;
  bool get reduced => data.length < originalSize;
  bool get targetMet => target != null && data.length <= target!;
}

abstract interface class PdfEngine {
  bool get available;
  Future<PdfPrepared> compress(
      PdfSource source, PdfCompressionRequest request, PdfCancellation cancel);
  Future<PdfPrepared> organize(List<PdfSource> sources, PdfCancellation cancel);
  Future<void> export(String path, Uint8List bytes, PdfCancellation cancel);
}

/// Absolute companion executable from the installed bundle. The optional
/// executable argument is used only by isolated integration tests; production
/// never resolves a helper from PATH, environment variables or user data.
class PdfBridge implements PdfEngine {
  PdfBridge({String? executable})
      : executable = executable ??
            p.join(
                p.dirname(Platform.resolvedExecutable),
                Platform.isWindows
                    ? 'mootool-flutter-pdf-helper.exe'
                    : 'mootool-flutter-pdf-helper');
  final String executable;

  @override
  bool get available {
    try {
      return p.isAbsolute(executable) &&
          FileSystemEntity.typeSync(executable, followLinks: false) ==
              FileSystemEntityType.file;
    } catch (_) {
      return false;
    }
  }

  @override
  Future<PdfPrepared> compress(PdfSource source, PdfCompressionRequest request,
      PdfCancellation cancel) async {
    if (request.quality < 1 ||
        request.quality > 100 ||
        request.dpi < 72 ||
        request.dpi > 600 ||
        (request.targetBytes != null &&
            (request.targetBytes! < 1 || request.targetBytes! > maxPdfBytes))) {
      throw const FormatException('Invalid compression request');
    }
    final result = await _exchange({
      'op': 'compress',
      'path': source.path,
      ...request.toJson(),
    }, cancel);
    final prepared = _prepared(result);
    if (prepared.data.length > prepared.originalSize ||
        prepared.target != request.targetBytes) {
      throw const FormatException('Invalid compression response');
    }
    return prepared;
  }

  @override
  Future<PdfPrepared> organize(
      List<PdfSource> sources, PdfCancellation cancel) async {
    if (sources.isEmpty || sources.length > 20) {
      throw const FormatException('Choose 1–20 PDF files');
    }
    final result = _prepared(await _exchange({
      'op': 'organize',
      'sources': [for (final source in sources) source.toJson()]
    }, cancel));
    if (result.attempts != 0 ||
        result.quality != null ||
        result.dpi != null ||
        result.target != null) {
      throw const FormatException('Invalid organization response');
    }
    return result;
  }

  @override
  Future<void> export(
      String path, Uint8List bytes, PdfCancellation cancel) async {
    if (bytes.isEmpty || bytes.length > maxPdfBytes) {
      throw const FormatException('Invalid export size');
    }
    final response = await _exchange(
        {'op': 'export', 'path': path, 'bytes': bytes.length}, cancel,
        body: bytes);
    if (response.body.isNotEmpty || response.header['output_size'] != 0) {
      throw const FormatException('Invalid export response');
    }
  }

  Future<Uint8List> readMedia(
      String selectedPath, PdfCancellation cancel) async {
    final result =
        await _exchange({'op': 'read_media', 'path': selectedPath}, cancel);
    if (result.body.isEmpty ||
        result.body.length > maxMediaBytes ||
        result.header['output_size'] != result.body.length) {
      throw const FormatException('Invalid local image response');
    }
    return result.body;
  }

  Future<void> exportMedia(
      String path, Uint8List bytes, PdfCancellation cancel) async {
    if (bytes.isEmpty || bytes.length > maxMediaBytes)
      throw const FormatException('Image exceeds 20 MiB');
    final result = await _exchange(
        {'op': 'export_media', 'path': path, 'bytes': bytes.length}, cancel,
        body: bytes);
    if (result.body.isNotEmpty || result.header['output_size'] != 0)
      throw const FormatException('Invalid media export response');
  }

  Future<void> renameMedia(String path, String destination, String sha256,
      PdfCancellation cancel) async {
    final result = await _exchange({
      'op': 'rename_media',
      'path': path,
      'destination': destination,
      'sha256': sha256
    }, cancel);
    if (result.body.isNotEmpty || result.header['output_size'] != 0)
      throw const FormatException('Invalid media rename response');
  }

  Future<String> recognizeQr(String path, PdfCancellation cancel) async {
    final result = await _exchange({'op': 'scan_qr', 'path': path}, cancel);
    if (result.body.isEmpty ||
        result.body.length > 150 * 1024 ||
        result.header['output_size'] != result.body.length) {
      throw const FormatException('Invalid QR result');
    }
    return utf8.decode(result.body);
  }

  PdfPrepared _prepared(_PdfResponse response) {
    final h = response.header, data = response.body;
    int value(String key, int min, int max) {
      final v = h[key];
      if (v is! int || v < min || v > max) {
        throw const FormatException('Invalid PDF worker metadata');
      }
      return v;
    }

    int? optional(String key, int min, int max) =>
        h[key] == null ? null : value(key, min, max);
    if (data.length < 5 ||
        ascii.decode(data.sublist(0, 5), allowInvalid: true) != '%PDF-' ||
        value('output_size', 1, maxPdfBytes) != data.length) {
      throw const FormatException('Invalid PDF worker output');
    }
    return PdfPrepared(
        data: data,
        originalSize: value('original_size', 1, maxPdfBytes),
        pages: value('pages', 1, 500),
        attempts: value('attempts', 0, 6),
        optimizedImages: value('optimized_images', 0, 80000),
        resizedImages: value('resized_images', 0, 80000),
        quality: optional('quality', 1, 100),
        dpi: optional('dpi', 72, 600),
        target: optional('target', 1, maxPdfBytes));
  }

  Future<_PdfResponse> _exchange(
      Map<String, Object?> request, PdfCancellation cancel,
      {Uint8List? body}) async {
    cancel.check();
    if (!available) {
      throw const FormatException('Local PDF helper is missing');
    }
    final header = utf8.encode(jsonEncode(request));
    if (header.isEmpty || header.length > _maxHeader) {
      throw const FormatException('PDF request exceeds bounds');
    }
    final prefix = ByteData(4)..setUint32(0, header.length, Endian.big);
    final scratch = await Directory.systemTemp.createTemp('mootool-pdf-');
    Process? process;
    Timer? cancelKill;
    var exited = false;
    Future<void> closeInput(Process child) async {
      try {
        await child.stdin.close();
      } catch (_) {}
    }

    try {
      cancel.check();
      final child =
          process = await Process.start(executable, ['--flutter-pdf-bridge-v1'],
              workingDirectory: scratch.path,
              includeParentEnvironment: false,
              environment: {
                'MOOTOOL_FLUTTER_PDF_BRIDGE': '1',
                'HOME': scratch.path,
                'TMPDIR': scratch.path,
                'TMP': scratch.path,
                'TEMP': scratch.path,
                if (Platform.isWindows &&
                    Platform.environment['SystemRoot'] != null)
                  'SystemRoot': Platform.environment['SystemRoot']!,
              },
              runInShell: false);
      cancel.attach(() {
        // Closing stdin is the bridge's cooperating cancel signal. Give it
        // time to stop and reap its parser, then kill only this child if stuck.
        unawaited(closeInput(child));
        cancelKill ??= Timer(const Duration(seconds: 3), () {
          if (!exited) child.kill();
        });
      });
      final stdout = _readBounded(child.stdout, maxPdfBytes + _maxHeader + 4);
      final stderr = child.stderr.drain<void>();
      final exit = child.exitCode.then((code) {
        exited = true;
        return code;
      });
      final wait =
          Future.wait<Object?>([stdout, stderr, exit], eagerError: true);
      unawaited(wait.then<void>((_) {}, onError: (Object _) {}));
      try {
        cancel.check();
        child.stdin.add(prefix.buffer.asUint8List());
        child.stdin.add(header);
        if (body != null) child.stdin.add(body);
        // Keep stdin open until the reply so the parent can notice cancellation.
        await child.stdin.flush().timeout(const Duration(seconds: 15));
      } catch (_) {
        // The stream drains already have an error observer.
        cancel.check();
        rethrow;
      }
      final values = await wait.timeout(const Duration(seconds: 60));
      cancel.check();
      if (values[2] != 0) {
        throw const FormatException('PDF helper stopped or rejected input');
      }
      return _parse(values[0] as Uint8List);
    } on TimeoutException {
      cancel.cancel();
      throw const FormatException('PDF operation timed out');
    } finally {
      cancel.detach();
      cancelKill?.cancel();
      if (process != null) {
        // Cooperating EOF also stops the parser if the app exits unexpectedly.
        unawaited(closeInput(process));
        if (!exited) {
          try {
            await process.exitCode.timeout(const Duration(seconds: 3));
          } catch (_) {
            process.kill();
            try {
              await process.exitCode.timeout(const Duration(seconds: 2));
            } catch (_) {}
          }
        }
      }
      try {
        await scratch.delete(recursive: true);
      } catch (_) {}
    }
  }

  static Future<Uint8List> _readBounded(
      Stream<List<int>> source, int limit) async {
    final output = BytesBuilder(copy: false);
    await for (final bytes in source) {
      if (output.length + bytes.length > limit) {
        throw const FormatException('PDF response exceeds limit');
      }
      output.add(bytes);
    }
    return output.takeBytes();
  }

  static _PdfResponse _parse(Uint8List bytes) {
    if (bytes.length < 4) {
      throw const FormatException('Missing PDF worker response');
    }
    final length = ByteData.sublistView(bytes, 0, 4).getUint32(0, Endian.big);
    if (length == 0 || length > _maxHeader || 4 + length > bytes.length) {
      throw const FormatException('Invalid PDF response header');
    }
    final raw = jsonDecode(utf8.decode(bytes.sublist(4, 4 + length)));
    if (raw is! Map<String, dynamic>) {
      throw const FormatException('Invalid PDF response metadata');
    }
    if (raw['error'] != null) {
      final error = raw['error'];
      if (error is! String ||
          error.length > 2048 ||
          bytes.length != 4 + length) {
        throw const FormatException('Invalid PDF worker error');
      }
      if (error == 'Cancelled') throw const PdfCancelled();
      throw FormatException(error);
    }
    return _PdfResponse(Map<String, Object?>.from(raw),
        Uint8List.sublistView(bytes, 4 + length));
  }
}

class _PdfResponse {
  const _PdfResponse(this.header, this.body);
  final Map<String, Object?> header;
  final Uint8List body;
}
