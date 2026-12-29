import 'dart:convert';
import 'package:yaml/yaml.dart';

class YamlValidation {
  const YamlValidation({required this.valid, required this.message});
  final bool valid;
  final String message;
}

class ConfigEngine {
  int _allocated = 0;
  void _check(String source) {
    if (source.length > 512 * 1024)
      throw const FormatException(
          'Configuration input exceeds 512 Ki characters');
    _allocated = 0;
  }

  void _budget(int amount) {
    _allocated += amount;
    if (_allocated > 50000)
      throw const FormatException(
          'Configuration structure exceeds 50,000 entries');
  }

  Object? _safeYaml(String source) {
    _check(source);
    // Conservative parser boundary: no aliases, anchors or custom tags
    // because flattening expansion can be cyclic or exponentially large.
    if (RegExp(r'(^|[\s\[\{,])(?:[&*!][^\s,\]\}]+)', multiLine: true)
        .hasMatch(source))
      throw const FormatException(
          'YAML aliases, anchors and custom tags are not supported by this local converter');
    for (final line in source.split('\n')) {
      if (line.length > 16384 ||
          line.length - line.trimLeft().length > 256 ||
          RegExp(r'(?:(?:-\s+|[\[\{]\s*)){65}').hasMatch(line))
        throw const FormatException(
            'YAML nesting or line length exceeds safe limit');
    }
    return _toPlain(loadYaml(source));
  }

  String propertiesToYaml(String source) {
    _check(source);
    final root = <String, Object?>{};
    for (final rawLine in source.split(RegExp(r'\r?\n'))) {
      final line = rawLine.trim();
      if (line.isEmpty || line.startsWith('#') || line.startsWith('!')) {
        continue;
      }
      final separator = _findSeparator(rawLine);
      final key =
          (separator < 0 ? rawLine : rawLine.substring(0, separator)).trim();
      final value =
          (separator < 0 ? '' : rawLine.substring(separator + 1)).trim();
      final tokens = _tokenizePath(key);
      if (tokens.isEmpty || tokens.length > 64)
        throw const FormatException('Property path exceeds 64 levels');
      _budget(tokens.length);
      _assignPath(root, tokens, _decodeProperty(value));
    }
    return _emitYaml(root, indentSize: 4);
  }

  String yamlToProperties(String source) {
    final value = _safeYaml(source);
    if (value == null || value is! Map) {
      throw const FormatException('YAML root must be an object');
    }
    final lines = <String>[];
    _flattenYaml(value, '', lines);
    return lines.join('\n');
  }

  String formatYaml(String source) {
    final value = _safeYaml(source);
    return _emitYaml(value, indentSize: 2, preserveStrings: true);
  }

  YamlValidation validateYaml(String source) {
    try {
      _safeYaml(source);
      return const YamlValidation(valid: true, message: '');
    } catch (error) {
      return YamlValidation(valid: false, message: '$error');
    }
  }

  int _findSeparator(String line) {
    var escaped = false;
    for (var index = 0; index < line.length; index++) {
      if (!escaped && (line[index] == '=' || line[index] == ':')) return index;
      escaped = !escaped && line[index] == r'\';
      if (line[index] != r'\') escaped = false;
    }
    return -1;
  }

  List<Object> _tokenizePath(String key) {
    final tokens = <Object>[];
    for (final part in key.split('.')) {
      if (!RegExp(r'^[^\[\]]+(?:\[\d+\])*$').hasMatch(part))
        throw const FormatException('Invalid or ambiguous property path');
      final expression = RegExp(r'([^\[\]]+)|\[(\d+)\]');
      for (final match in expression.allMatches(part)) {
        if (match.group(2) == null) {
          tokens.add(match.group(1)!);
        } else {
          tokens.add(int.parse(match.group(2)!));
        }
      }
    }
    return tokens;
  }

  void _assignPath(
      Map<String, Object?> root, List<Object> tokens, String value) {
    Object current = root;
    for (var index = 0; index < tokens.length; index++) {
      final token = tokens[index];
      final last = index == tokens.length - 1;
      if (last) {
        if (current is List && token is int) {
          _ensureListLength(current, token);
          if (current[token] != null)
            throw const FormatException('Duplicate property path');
          current[token] = value;
        } else if (current is Map && token is String) {
          if (current.containsKey(token))
            throw const FormatException('Duplicate property path');
          current[token] = value;
        } else {
          throw const FormatException('Conflicting property path');
        }
        return;
      }
      final nextIsArray = tokens[index + 1] is int;
      if (current is List && token is int) {
        _ensureListLength(current, token);
        current[token] ??= nextIsArray ? <Object?>[] : <String, Object?>{};
        current = current[token] as Object;
      } else if (current is Map && token is String) {
        current[token] ??= nextIsArray ? <Object?>[] : <String, Object?>{};
        current = current[token] as Object;
      } else {
        throw const FormatException('Conflicting property path');
      }
    }
  }

  void _ensureListLength(List<Object?> list, int index) {
    if (index > 10000)
      throw const FormatException('Property array index exceeds 10,000');
    _budget((index + 1 - list.length).clamp(0, 10001));
    while (list.length <= index) {
      list.add(null);
    }
  }

  void _flattenYaml(Object? value, String prefix, List<String> lines) {
    if (value is List) {
      if (value.every((item) =>
          item == null ||
          item is! Map &&
              item is! List &&
              !_propertyValue(item).contains(','))) {
        lines.add('$prefix=${value.map(_propertyValue).join(',')}');
      } else {
        for (var index = 0; index < value.length; index++) {
          _flattenYaml(value[index], '$prefix[$index]', lines);
        }
      }
    } else if (value is Map) {
      for (final entry in value.entries) {
        final key = '${entry.key}';
        if (key.isEmpty || RegExp(r'[.\[\]=:\r\n]').hasMatch(key))
          throw const FormatException(
              'Ambiguous YAML key cannot be represented as dotted Properties');
        final next = prefix.isEmpty ? key : '$prefix.$key';
        _flattenYaml(entry.value, next, lines);
      }
    } else {
      lines.add('$prefix=${_propertyValue(value)}');
    }
  }

  String _propertyValue(Object? value) {
    return '${value ?? ' '}'.replaceAll(r'\', r'\\').replaceAll('\n', r'\n');
  }

  String _decodeProperty(String value) {
    return value
        .replaceAllMapped(RegExp(r'\\u([\da-fA-F]{4})'), (match) {
          return String.fromCharCode(int.parse(match.group(1)!, radix: 16));
        })
        .replaceAll(r'\n', '\n')
        .replaceAll(r'\t', '\t')
        .replaceAllMapped(RegExp(r'\\([:= ])'), (match) => match.group(1)!);
  }

  Object? _toPlain(Object? value, [int depth = 0]) {
    if (depth > 64)
      throw const FormatException('YAML nesting exceeds 64 levels');
    _budget(1);
    if (value is YamlMap) {
      final result = <String, Object?>{};
      for (final entry in value.entries) {
        if (entry.key is! String)
          throw const FormatException('YAML object keys must be strings');
        result[entry.key as String] = _toPlain(entry.value, depth + 1);
      }
      return result;
    }
    if (value is YamlList)
      return [for (final item in value) _toPlain(item, depth + 1)];
    if (value is double && !value.isFinite)
      throw const FormatException('Non-finite YAML numbers unsupported');
    return value;
  }

  String _emitYaml(Object? value,
      {required int indentSize, bool preserveStrings = false}) {
    final buffer = StringBuffer();
    _writeYaml(buffer, value, 0, indentSize, true, preserveStrings);
    return buffer.toString();
  }

  void _writeYaml(StringBuffer buffer, Object? value, int depth, int indentSize,
      bool isRoot, bool preserveStrings) {
    final indent = ' ' * (depth * indentSize);
    if (value is Map) {
      if (value.isEmpty) {
        buffer.writeln('$indent{}');
        return;
      }
      var first = true;
      for (final entry in value.entries) {
        if (!first || !isRoot) {
          if (!first) {
            // keep newline from previous
          }
        }
        first = false;
        final key = '${entry.key}';
        final safe = RegExp(r'^[A-Za-z_][A-Za-z0-9_-]*$').hasMatch(key) &&
            !['null', 'true', 'false', 'yes', 'no', 'on', 'off']
                .contains(key.toLowerCase());
        buffer.write('$indent${safe ? key : jsonEncode(key)}:');
        final child = entry.value;
        if (child is Map || child is List) {
          buffer.writeln();
          _writeYaml(
              buffer, child, depth + 1, indentSize, false, preserveStrings);
        } else {
          buffer.writeln(' ${_scalar(child, preserveStrings)}');
        }
      }
    } else if (value is List) {
      if (value.isEmpty) {
        buffer.writeln('$indent[]');
        return;
      }
      for (final item in value) {
        if (item is Map || item is List) {
          buffer.writeln('$indent-');
          _writeYaml(
              buffer, item, depth + 1, indentSize, false, preserveStrings);
        } else {
          buffer.writeln('$indent- ${_scalar(item, preserveStrings)}');
        }
      }
    } else {
      buffer
          .writeln('${isRoot ? '' : indent}${_scalar(value, preserveStrings)}');
    }
  }

  String _scalar(Object? value, bool preserveStrings) {
    if (value == null) return 'null';
    if (value is! String) return '$value';
    if (preserveStrings) return jsonEncode(value);
    // Properties historically infer simple numeric/boolean scalars; quote
    // ambiguous, special and empty strings rather than emitting invalid YAML.
    final plain = RegExp(r'^[A-Za-z0-9_][A-Za-z0-9_ .-]*$').hasMatch(value) &&
        value.trim() == value &&
        !RegExp(r'^0\d+$').hasMatch(value) &&
        !['null', 'Null', 'NULL', '~', 'yes', 'no', 'on', 'off']
            .contains(value);
    return plain ? value : jsonEncode(value);
  }
}
