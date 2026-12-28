import 'dart:typed_data';
import 'package:image/image.dart' as img;

const maxRasterBytes = 20 * 1024 * 1024;
const maxRasterPixels = 4096 * 4096;
const maxRasterSide = 8192;

bool _prefix(Uint8List b, List<int> magic, int offset) =>
    b.length >= offset + magic.length &&
    List.generate(magic.length, (i) => b[i + offset] == magic[i])
        .every((v) => v);

String rasterFormat(Uint8List b) {
  if (_prefix(b, [137, 80, 78, 71, 13, 10, 26, 10], 0)) return 'png';
  if (_prefix(b, [255, 216, 255], 0)) return 'jpg';
  if (_prefix(b, [71, 73, 70, 56], 0)) return 'gif';
  if (_prefix(b, [82, 73, 70, 70], 0) && _prefix(b, [87, 69, 66, 80], 8))
    return 'webp';
  if (_prefix(b, [66, 77], 0)) return 'bmp';
  throw const FormatException(
      'Unsupported image format; select PNG, JPEG, static GIF/WebP or BMP');
}

void _checkDimensions(int w, int h) {
  if (w < 1 ||
      h < 1 ||
      w > maxRasterSide ||
      h > maxRasterSide ||
      w * h > maxRasterPixels) {
    throw const FormatException('Image exceeds 8192 px / 16 megapixel limit');
  }
}

/// Cheap header-only library listing. Does not decode or allocate pixel arrays.
/// Actual source validation always goes through boundedDecodeRaster below.
({int width, int height})? quickRasterDimensions(Uint8List bytes) {
  try {
    final fmt = rasterFormat(bytes), d = ByteData.sublistView(bytes);
    int w = 0, h = 0;
    switch (fmt) {
      case 'png':
        if (bytes.length < 24) return null;
        w = d.getUint32(16, Endian.big);
        h = d.getUint32(20, Endian.big);
      case 'gif':
        if (bytes.length < 10) return null;
        w = d.getUint16(6, Endian.little);
        h = d.getUint16(8, Endian.little);
      case 'bmp':
        if (bytes.length < 26) return null;
        final dib = d.getUint32(14, Endian.little);
        if (dib == 12) {
          w = d.getUint16(18, Endian.little);
          h = d.getUint16(20, Endian.little);
        } else if (dib >= 40) {
          w = d.getInt32(18, Endian.little);
          h = d.getInt32(22, Endian.little).abs();
        }
      case 'webp':
        if (bytes.length < 30) return null;
        if (_prefix(bytes, [86, 80, 56, 88], 12)) {
          w = 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16);
          h = 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16);
        } else if (_prefix(bytes, [86, 80, 56, 76], 12) && bytes[20] == 0x2f) {
          final bits = d.getUint32(21, Endian.little);
          w = (bits & 0x3fff) + 1;
          h = ((bits >> 14) & 0x3fff) + 1;
        } else if (_prefix(bytes, [86, 80, 56, 32], 12) &&
            _prefix(bytes, [0x9d, 1, 0x2a], 23)) {
          w = d.getUint16(26, Endian.little) & 0x3fff;
          h = d.getUint16(28, Endian.little) & 0x3fff;
        }
      case 'jpg':
        int i = 2;
        const sof = {
          0xc0,
          0xc1,
          0xc2,
          0xc3,
          0xc5,
          0xc6,
          0xc7,
          0xc9,
          0xca,
          0xcb,
          0xcd,
          0xce,
          0xcf
        };
        while (i + 3 < bytes.length) {
          if (bytes[i++] != 0xff) return null;
          while (i < bytes.length && bytes[i] == 0xff) {
            i++;
          }
          if (i >= bytes.length) return null;
          final marker = bytes[i++];
          if (marker == 0xda || marker == 0xd9) return null;
          if (marker == 1 || (marker >= 0xd0 && marker <= 0xd7)) continue;
          if (i + 2 > bytes.length) return null;
          final n = d.getUint16(i, Endian.big);
          if (n < 2 || i + n > bytes.length) return null;
          if (sof.contains(marker) && n >= 7) {
            h = d.getUint16(i + 3, Endian.big);
            w = d.getUint16(i + 5, Endian.big);
            break;
          }
          i += n;
        }
    }
    _checkDimensions(w, h);
    return (width: w, height: h);
  } catch (_) {
    return null;
  }
}

void _rejectAnimated(Uint8List data, String fmt) {
  final d = ByteData.sublistView(data);
  if (fmt == 'png') {
    for (var pos = 8; pos + 12 <= data.length;) {
      final size = d.getUint32(pos, Endian.big);
      if (size > data.length - pos - 12)
        throw const FormatException('Truncated PNG');
      if (_prefix(data, [97, 99, 84, 76], pos + 4))
        throw const FormatException('Animated PNG is not supported');
      pos += 12 + size;
    }
  } else if (fmt == 'webp') {
    for (var pos = 12; pos + 8 <= data.length;) {
      final n = d.getUint32(pos + 4, Endian.little);
      if (n > data.length - pos - 8)
        throw const FormatException('Truncated WebP');
      if (_prefix(data, [65, 78, 73, 77], pos) ||
          _prefix(data, [65, 78, 77, 70], pos))
        throw const FormatException('Animated WebP is not supported');
      pos += 8 + n + (n & 1);
    }
  }
}

/// Validate bytes and dimensions before allocating decoded pixels. Called in
/// cancellable workers for UI operations. Preserve source bytes separately.
img.Image boundedDecodeRaster(Uint8List bytes) {
  if (bytes.isEmpty || bytes.length > maxRasterBytes)
    throw const FormatException('Image exceeds 20 MiB or is empty');
  final fmt = rasterFormat(bytes);
  final header = quickRasterDimensions(bytes);
  if (header == null)
    throw const FormatException('Invalid or oversized image header');
  _rejectAnimated(bytes, fmt);
  final img.Decoder decoder = switch (fmt) {
    'png' => img.PngDecoder(),
    'jpg' => img.JpegDecoder(),
    'gif' => img.GifDecoder(),
    'webp' => img.WebPDecoder(),
    'bmp' => img.BmpDecoder(),
    _ => throw const FormatException('Unsupported image')
  };
  final info = decoder.startDecode(bytes);
  if (info == null || decoder.numFrames() != 1 || info.numFrames != 1)
    throw const FormatException(
        'Invalid image or multiple frames; animation is not supported');
  _checkDimensions(info.width, info.height);
  final frame = decoder.decodeFrame(0);
  if (frame == null) throw const FormatException('Image decode failed');
  _checkDimensions(frame.width, frame.height);
  final oriented = img.bakeOrientation(frame);
  _checkDimensions(oriented.width, oriented.height);
  // Rebuild only the pixel raster: no EXIF/comment/ICC metadata gets copied
  // into new processed variants. Existing source bytes remain unchanged.
  final rgba = oriented.getBytes(order: img.ChannelOrder.rgba);
  return img.Image.fromBytes(
      width: oriented.width,
      height: oriented.height,
      bytes: rgba.buffer,
      bytesOffset: rgba.offsetInBytes,
      numChannels: 4,
      order: img.ChannelOrder.rgba);
}

bool hasTransparency(img.Image image) => image.any((pixel) => pixel.a < 255);
img.Image whiteMatte(img.Image image) {
  final result =
      img.Image(width: image.width, height: image.height, numChannels: 3);
  for (final pixel in image) {
    final a = pixel.a.toInt();
    int channel(num x) => ((x.toInt() * a + 255 * (255 - a) + 127) ~/ 255);
    result.setPixelRgb(
        pixel.x, pixel.y, channel(pixel.r), channel(pixel.g), channel(pixel.b));
  }
  return result;
}
