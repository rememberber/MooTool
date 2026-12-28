import 'dart:convert';
import 'dart:typed_data';

/// Explicit, small proto3 subset. Unsupported schema constructs and unknown
/// JSON/wire fields are rejected instead of silently discarded. Never resolves
/// imports or executes protobuf plugins.
class DynamicProto {
  DynamicProto(this.messages);
  final Map<String, ProtoMessage> messages;
  static const _types = {'int32', 'int64', 'uint32', 'bool', 'string', 'bytes'};
  static const _limit = 1024 * 1024;

  static DynamicProto parse(String source) {
    if (source.length > 64 * 1024)
      throw const FormatException('Schema exceeds limit.');
    final clean = source.replaceAll(RegExp(r'/\*[\s\S]*?\*/|//[^\n]*'), ' ');
    final messages = <String, ProtoMessage>{};
    final syntax = RegExp(r'^\s*syntax\s*=\s*"proto3"\s*;');
    var remaining = clean.replaceFirst(syntax, '').trim();
    final messagePattern = RegExp(r'^message\s+([A-Za-z_]\w*)\s*\{([^{}]*)\}');
    final fieldPattern = RegExp(
        r'^(?:(repeated|optional)\s+)?([A-Za-z_]\w*)\s+([A-Za-z_]\w*)\s*=\s*(\d+)\s*;');
    while (remaining.isNotEmpty) {
      final match = messagePattern.firstMatch(remaining);
      if (match == null || messages.length >= 64)
        throw const FormatException(
            'Unsupported schema; only flat proto3 messages and scalar fields.');
      final name = match.group(1)!;
      if (messages.containsKey(name))
        throw const FormatException('Duplicate message.');
      var body = match.group(2)!.trim();
      final fields = <ProtoField>[], numbers = <int>{}, names = <String>{};
      while (body.isNotEmpty) {
        final field = fieldPattern.firstMatch(body);
        if (field == null || fields.length >= 512)
          throw const FormatException(
              'Unsupported or oversized field declaration.');
        final type = field.group(2)!,
            fieldName = field.group(3)!,
            number = int.tryParse(field.group(4)!);
        if (!_types.contains(type) ||
            number == null ||
            number < 1 ||
            number > 536870911 ||
            (number >= 19000 && number <= 19999) ||
            !numbers.add(number) ||
            !names.add(fieldName))
          throw const FormatException(
              'Unsupported type, invalid or duplicate field.');
        fields.add(ProtoField(
            repeated: field.group(1) == 'repeated',
            type: type,
            name: fieldName,
            number: number));
        body = body.substring(field.end).trim();
      }
      messages[name] = ProtoMessage(name, fields);
      remaining = remaining.substring(match.end).trim();
    }
    if (messages.isEmpty)
      throw const FormatException('No proto3 message found.');
    return DynamicProto(messages);
  }

  Uint8List encodeJson(String messageName, Map<String, Object?> json) {
    final message = messages[messageName];
    if (message == null) throw const FormatException('Unknown message.');
    if (json.keys.any((key) => !message.fields.any((f) => f.name == key)))
      throw const FormatException(
          'Unknown JSON field; conversion would lose data.');
    final builder = BytesBuilder();
    var count = 0;
    for (final field in message.fields) {
      final value = json[field.name];
      if (value == null) continue;
      if (field.repeated && value is! List)
        throw const FormatException('Repeated field requires list.');
      final values = field.repeated ? value as List : [value];
      for (final item in values) {
        if (++count > 2048)
          throw const FormatException('Field count exceeds limit.');
        _writeField(builder, field, item);
        if (builder.length > _limit)
          throw const FormatException('Protobuf exceeds 1 MiB.');
      }
    }
    return builder.toBytes();
  }

  Map<String, Object?> decode(String messageName, Uint8List bytes) {
    final message = messages[messageName];
    if (message == null) throw const FormatException('Unknown message.');
    if (bytes.length > _limit)
      throw const FormatException('Protobuf exceeds 1 MiB.');
    final fields = {for (final f in message.fields) f.number: f};
    final result = <String, Object?>{
      for (final f in message.fields) f.name: f.repeated ? <Object?>[] : null
    };
    var offset = 0, count = 0;
    while (offset < bytes.length) {
      final tag = _read(bytes, offset, bytes.length);
      offset = tag.next;
      if (tag.value > BigInt.from(0xffffffff))
        throw const FormatException('Invalid tag.');
      final number = (tag.value >> 3).toInt(),
          wire = (tag.value & BigInt.from(7)).toInt(),
          field = fields[number];
      if (field == null)
        throw const FormatException(
            'Unknown wire field; use wire inspector to avoid data loss.');
      if (++count > 2048)
        throw const FormatException('Field count exceeds limit.');
      Object? value;
      final scalar = field.type != 'string' && field.type != 'bytes';
      if (wire == 2 && scalar && field.repeated) {
        final n = _read(bytes, offset, bytes.length);
        if (n.value > BigInt.from(bytes.length - n.next))
          throw const FormatException('Truncated packed field.');
        final end = n.next + n.value.toInt();
        offset = n.next;
        while (offset < end) {
          if (++count > 2048)
            throw const FormatException('Packed values exceed limit.');
          final v = _read(bytes, offset, end);
          offset = v.next;
          (result[field.name] as List).add(_scalar(field.type, v.value));
        }
        continue;
      }
      if (wire == 0 && scalar) {
        final v = _read(bytes, offset, bytes.length);
        offset = v.next;
        value = _scalar(field.type, v.value);
      } else if (wire == 2 && !scalar) {
        final n = _read(bytes, offset, bytes.length);
        if (n.value > BigInt.from(bytes.length - n.next))
          throw const FormatException('Truncated length field.');
        offset = n.next + n.value.toInt();
        final slice = Uint8List.sublistView(bytes, n.next, offset);
        value =
            field.type == 'string' ? utf8.decode(slice) : base64.encode(slice);
      } else {
        throw const FormatException('Wire type does not match schema.');
      }
      if (field.repeated) {
        (result[field.name] as List).add(value);
      } else {
        if (result[field.name] != null)
          throw const FormatException(
              'Duplicate singular field; conversion would be lossy.');
        result[field.name] = value;
      }
    }
    return result;
  }

  Object _scalar(String type, BigInt value) {
    if (type == 'bool') {
      if (value != BigInt.zero && value != BigInt.one)
        throw const FormatException('Noncanonical boolean.');
      return value == BigInt.one;
    }
    final signed =
        value >= BigInt.one << 63 ? value - (BigInt.one << 64) : value;
    if (type == 'int64') return signed.toString();
    if (type == 'int32') {
      // A negative int32 is sign extended to a 64-bit varint.
      if (signed < BigInt.from(-2147483648) || signed > BigInt.from(2147483647))
        throw const FormatException('int32 out of range.');
      return signed.toInt();
    }
    if (value > BigInt.from(0xffffffff))
      throw const FormatException('uint32 out of range.');
    return value.toInt();
  }

  void _writeField(BytesBuilder builder, ProtoField field, Object? value) {
    final type = field.type;
    if (type == 'string' || type == 'bytes') {
      List<int> bytes;
      if (type == 'string' && value is String) {
        bytes = utf8.encode(value);
      } else if (type == 'bytes' && value is String) {
        bytes = base64.decode(value);
      } else if (type == 'bytes' &&
          value is List &&
          value.every((v) => v is int && v >= 0 && v <= 255)) {
        bytes = value.cast<int>();
      } else {
        throw const FormatException('Expected string or Base64 bytes.');
      }
      if (bytes.length > _limit - builder.length)
        throw const FormatException('Protobuf exceeds limit.');
      _write(builder, BigInt.from((field.number << 3) | 2));
      _write(builder, BigInt.from(bytes.length));
      builder.add(bytes);
      return;
    }
    BigInt? numeric;
    if (type == 'bool') {
      if (value is! bool) throw const FormatException('Expected boolean.');
      numeric = value ? BigInt.one : BigInt.zero;
    } else {
      if (value is int)
        numeric = BigInt.from(value);
      else if (value is String && value.length <= 20)
        numeric = BigInt.tryParse(value);
      if (numeric == null) throw const FormatException('Expected integer.');
      final min = type == 'uint32'
          ? BigInt.zero
          : type == 'int32'
              ? BigInt.from(-2147483648)
              : -(BigInt.one << 63);
      final max = type == 'uint32'
          ? BigInt.from(0xffffffff)
          : type == 'int32'
              ? BigInt.from(2147483647)
              : (BigInt.one << 63) - BigInt.one;
      if (numeric < min || numeric > max)
        throw const FormatException('Integer out of range.');
      if (numeric < BigInt.zero) numeric += BigInt.one << 64;
    }
    _write(builder, BigInt.from(field.number << 3));
    _write(builder, numeric);
  }
}

class ProtoMessage {
  ProtoMessage(this.name, this.fields);
  final String name;
  final List<ProtoField> fields;
}

class ProtoField {
  ProtoField(
      {required this.repeated,
      required this.type,
      required this.name,
      required this.number});
  final bool repeated;
  final String type, name;
  final int number;
}

void _write(BytesBuilder builder, BigInt value) {
  while (value > BigInt.from(127)) {
    builder.addByte((value & BigInt.from(127)).toInt() | 128);
    value >>= 7;
  }
  builder.addByte(value.toInt());
}

({BigInt value, int next}) _read(Uint8List bytes, int offset, int limit) {
  var value = BigInt.zero;
  for (var i = 0; i < 10; i++) {
    if (offset + i >= limit) throw const FormatException('Truncated varint.');
    final byte = bytes[offset + i];
    if (i == 9 && byte > 1) throw const FormatException('Varint overflow.');
    value |= BigInt.from(byte & 127) << (7 * i);
    if (byte < 128) return (value: value, next: offset + i + 1);
  }
  throw const FormatException('Varint overflow.');
}
