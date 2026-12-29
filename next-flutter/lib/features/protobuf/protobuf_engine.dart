import 'dart:convert';
import 'dart:typed_data';

import '../../core/samples/dynamic_proto.dart';

class ProtobufEngine {
  String jsonToProtobuf(
      String proto, String messageName, String jsonText, String format) {
    if (proto.length > 64 * 1024 ||
        jsonText.length > 1024 * 1024 ||
        messageName.length > 128)
      throw const FormatException('Schema/JSON exceeds limit.');
    final bytes = DynamicProto.parse(proto)
        .encodeJson(messageName, _asMap(jsonDecode(jsonText)));
    if (bytes.length > 1024 * 1024)
      throw const FormatException('Protobuf exceeds 1 MiB.');
    return format == 'Base64' ? base64.encode(bytes) : _toHex(bytes);
  }

  String protobufToJson(
      String proto, String messageName, String payload, String format) {
    if (proto.length > 64 * 1024 || messageName.length > 128)
      throw const FormatException('Schema exceeds limit.');
    final bytes = _decodePayload(payload, format);
    // Check every wire boundary before schema parsing.
    _inspect(bytes);
    final decoded = DynamicProto.parse(proto).decode(messageName, bytes);
    decoded.removeWhere((key, value) => value == null);
    return const JsonEncoder.withIndent('  ').convert(decoded);
  }

  String convertBinary(String payload, String from, String to) {
    final bytes = _decodePayload(payload, from);
    return to == 'Base64' ? base64.encode(bytes) : _toHex(bytes);
  }

  String decodeWire(String payload, String format) =>
      _inspect(_decodePayload(payload, format));
  String _inspect(Uint8List bytes) {
    final lines = <String>[];
    var offset = 0;
    while (offset < bytes.length) {
      if (lines.length >= 2048)
        throw const FormatException('Wire field limit (2048).');
      final start = offset, key = _readVarint(bytes, offset);
      if (key.value > BigInt.from(0xffffffff))
        throw const FormatException('Invalid field tag.');
      offset = key.next;
      final number = (key.value >> 3).toInt(),
          wire = (key.value & BigInt.from(7)).toInt();
      if (number < 1 || number > 536870911)
        throw const FormatException('Invalid field number.');
      final decoded = _readWire(bytes, offset, wire);
      offset = decoded.next;
      lines
          .add('field=$number wire=$wire offset=$start value=${decoded.value}');
    }
    return lines.join('\n');
  }

  String formatProtoDefinition(String source) {
    final buffer = StringBuffer();
    var level = 0;
    var quote = '';
    var escaped = false;
    var current = StringBuffer();
    void flushStatement({bool closing = false, bool opening = false}) {
      final text = current.toString().trim();
      current = StringBuffer();
      if (closing) {
        level = level > 0 ? level - 1 : 0;
        buffer.writeln('${'  ' * level}}');
      }
      if (text.isNotEmpty) {
        buffer.writeln('${'  ' * level}$text${opening ? ' {' : ';'}');
      } else if (opening) {
        buffer.writeln('${'  ' * level}{');
      }
      if (opening) level += 1;
    }

    for (var index = 0; index < source.length; index++) {
      final char = source[index];
      if (quote.isNotEmpty) {
        current.write(char);
        if (escaped) {
          escaped = false;
        } else if (char == r'\') {
          escaped = true;
        } else if (char == quote) {
          quote = '';
        }
        continue;
      }
      if (char == '"' || char == "'") {
        quote = char;
        current.write(char);
        continue;
      }
      if (char == '{') {
        flushStatement(opening: true);
        continue;
      }
      if (char == '}') {
        flushStatement(closing: true);
        continue;
      }
      if (char == ';') {
        flushStatement();
        continue;
      }
      current.write(char);
    }
    final leftover = current.toString().trim();
    if (leftover.isNotEmpty) buffer.writeln('${'  ' * level}$leftover');
    return buffer.toString().trimRight();
  }

  Map<String, Object?> _asMap(Object? value) {
    if (value is Map<String, Object?>) return value;
    if (value is Map) {
      return {for (final entry in value.entries) '${entry.key}': entry.value};
    }
    throw const FormatException('JSON root must be an object');
  }

  Uint8List _decodePayload(String payload, String format) {
    if (payload.length > 2 * 1024 * 1024 + 4096)
      throw const FormatException('Encoded input exceeds limit.');
    final cleaned = payload.replaceAll(RegExp(r'\s+'), '');
    if (cleaned.isEmpty) throw const FormatException('Empty Protobuf payload.');
    if (format == 'Base64') {
      final bytes = base64.decode(cleaned);
      if (bytes.length > 1024 * 1024)
        throw const FormatException('Protobuf exceeds 1 MiB.');
      return bytes;
    }
    if (format != 'Hex' ||
        cleaned.length.isOdd ||
        cleaned.length > 2 * 1024 * 1024 ||
        !RegExp(r'^[0-9a-fA-F]+$').hasMatch(cleaned))
      throw const FormatException('Invalid hexadecimal content.');
    final bytes = Uint8List(cleaned.length ~/ 2);
    for (var i = 0; i < bytes.length; i++)
      bytes[i] = int.parse(cleaned.substring(i * 2, i * 2 + 2), radix: 16);
    return bytes;
  }

  String _toHex(List<int> bytes) =>
      bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
  ({BigInt value, int next}) _readVarint(Uint8List bytes, int offset) {
    var value = BigInt.zero;
    for (var i = 0; i < 10; i++) {
      if (offset + i >= bytes.length)
        throw const FormatException('Truncated varint.');
      final byte = bytes[offset + i];
      if (i == 9 && byte > 1)
        throw const FormatException('64-bit varint overflow.');
      value |= BigInt.from(byte & 127) << (i * 7);
      if (byte < 128) return (value: value, next: offset + i + 1);
    }
    throw const FormatException('64-bit varint overflow.');
  }

  ({String value, int next}) _readWire(Uint8List bytes, int offset, int wire) {
    if (wire == 0) {
      final v = _readVarint(bytes, offset);
      return (value: v.value.toString(), next: v.next);
    }
    if (wire == 1 || wire == 5) {
      final end = offset + (wire == 1 ? 8 : 4);
      if (end > bytes.length)
        throw const FormatException('Truncated fixed field.');
      return (
        value: 'raw hex ${_toHex(bytes.sublist(offset, end))}',
        next: end
      );
    }
    if (wire == 2) {
      final length = _readVarint(bytes, offset);
      if (length.value > BigInt.from(bytes.length - length.next))
        throw const FormatException('Truncated length field.');
      final size = length.value.toInt(), end = length.next + size;
      final slice =
          bytes.sublist(length.next, length.next + (size > 64 ? 64 : size));
      var text = '';
      if (size <= 64) {
        try {
          final decoded = utf8.decode(slice);
          if (decoded.runes.every(
              (r) => r == 9 || r == 10 || r == 13 || r >= 32 && r != 127))
            text =
                'value=${jsonEncode(decoded)} (possible UTF-8; not inferred type)';
        } catch (_) {}
      }
      return (
        value:
            'length=$size raw hex ${_toHex(slice)}${size > 64 ? '…' : ''}${text.isEmpty ? '' : ' $text'}',
        next: end
      );
    }
    throw const FormatException(
        'Unsupported wire type; groups are not interpreted.');
  }
}
