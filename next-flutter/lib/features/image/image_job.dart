import 'dart:convert';
import 'dart:isolate';
import 'dart:typed_data';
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
