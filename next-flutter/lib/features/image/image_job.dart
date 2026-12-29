import 'dart:convert';
import 'dart:isolate';
import 'dart:typed_data';
import 'dart:math' as math;
import 'image_process.dart';
import 'image_tools.dart';
import 'safe_image.dart';

void _imageWork((SendPort, Map<String, Object?>) message) {
  final (port, r) = message;
  try {
    final bytes = r['bytes'] as Uint8List;
    if (bytes.length > maxRasterBytes)
      throw const FormatException('Image exceeds 20 MiB');
    Object result;
    switch (r['op']) {
      case 'inspect':
        final info = imagePixelSize(bytes);
        result = {
          'width': info.width,
          'height': info.height,
          'format': rasterFormat(bytes)
        };
      case 'palette':
        final image = boundedDecodeRaster(bytes);
        final buckets = <int, List<int>>{};
        final stepX = math.max(1, (image.width / 64).ceil()),
            stepY = math.max(1, (image.height / 64).ceil());
        for (var y = 0; y < image.height; y += stepY) {
          for (var x = 0; x < image.width; x += stepX) {
            final p = image.getPixel(x, y);
            if (p.a.toInt() < 128) continue;
            final r = p.r.toInt(), g = p.g.toInt(), b = p.b.toInt();
            final key = (r >> 3) << 10 | (g >> 3) << 5 | (b >> 3);
            final bucket = buckets.putIfAbsent(key, () => [0, 0, 0, 0]);
            bucket[0]++;
            bucket[1] += r;
            bucket[2] += g;
            bucket[3] += b;
          }
        }
        final ordered = buckets.entries.toList()
          ..sort((a, b) {
            final n = b.value[0].compareTo(a.value[0]);
            return n != 0 ? n : a.key.compareTo(b.key);
          });
        final colors = <List<int>>[];
        for (final item in ordered) {
          final c = [
            for (var i = 1; i <= 3; i++) (item.value[i] / item.value[0]).round()
          ];
          if (colors.any((v) {
            final dr = v[0] - c[0], dg = v[1] - c[1], db = v[2] - c[2];
            return dr * dr + dg * dg + db * db < 48 * 48;
          })) continue;
          colors.add(c);
          if (colors.length == 8) break;
        }
        if (colors.isEmpty)
          throw const FormatException('No sufficiently opaque colors found.');
        result = [
          for (final c in colors)
            '#${c.map((v) => v.toRadixString(16).padLeft(2, '0')).join().toUpperCase()}'
        ];
      case 'compress':
        result =
            compressImageBytes(bytes, r['options'] as CompressImageOptions);
      case 'watermark':
        result =
            watermarkImageBytes(bytes, r['options'] as WatermarkImageOptions);
      case 'svg':
        result = Uint8List.fromList(utf8
            .encode(vectorizeImage(bytes, r['options'] as VectorizeOptions)));
      case 'crop':
        result = cropImageBytes(bytes,
            left: r['left'] as int,
            top: r['top'] as int,
            width: r['width'] as int,
            height: r['height'] as int);
      default:
        throw const FormatException('Unsupported media task');
    }
    if (result is Uint8List && result.length > maxRasterBytes)
      throw const FormatException('Prepared image exceeds 20 MiB');
    port.send({'result': result});
  } catch (e) {
    port.send({'error': e.toString()});
  }
}

class ImageJob {
  final _port = ReceivePort();
  Isolate? _worker;
  bool _cancelled = false;
  Future<T> run<T>(Map<String, Object?> request) async {
    try {
      _worker = await Isolate.spawn(_imageWork, (_port.sendPort, request),
          onError: _port.sendPort,
          onExit: _port.sendPort,
          errorsAreFatal: true);
      if (_cancelled) _worker?.kill(priority: Isolate.immediate);
      final reply = await _port.first.timeout(const Duration(seconds: 18));
      if (_cancelled) throw const FormatException('Cancelled');
      if (reply is! Map || reply['error'] != null)
        throw FormatException(
            reply is Map ? reply['error'].toString() : 'Image worker stopped');
      return reply['result'] as T;
    } finally {
      _worker?.kill(priority: Isolate.immediate);
      _port.close();
    }
  }

  void cancel() {
    if (_cancelled) return;
    _cancelled = true;
    _worker?.kill(priority: Isolate.immediate);
    _port.sendPort.send(null);
  }
}
