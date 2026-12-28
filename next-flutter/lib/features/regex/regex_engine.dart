class RegexOptions {
  const RegexOptions({
    this.global = true,
    this.ignoreCase = false,
    this.multiline = false,
    this.dotAll = false,
  });
  final bool global;
  final bool ignoreCase;
  final bool multiline;
  final bool dotAll;
}

class RegexMatchHit {
  const RegexMatchHit(
      {required this.index, required this.value, required this.groups});
  final int index;
  final String value;
  final List<String> groups;
}

const commonRegexes = [
  ('phone', r'1[3-9]\d{9}'),
  ('email', r'^[a-zA-Z0-9_-]+@[a-zA-Z0-9_-]+(\.[a-zA-Z0-9_-]+)+$'),
  (
    'domain',
    r'^((http:\/\/)|(https:\/\/))?([a-zA-Z0-9]([a-zA-Z0-9\-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,6}(\/)'
  ),
  (
    'ipv4',
    r'((?:(?:25[0-5]|2[0-4]\d|[01]?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d?\d))'
  ),
  ('account', r'^[a-zA-Z][a-zA-Z0-9_]{4,15}$'),
  ('htmlId', r'(?<=id=")[\s\S]*?(?=")'),
  ('color', r'#([a-fA-F0-9]{6})'),
  ('jpg', r'''http[s:]{1,2}//[^\s'"<>]*?.jpg'''),
  ('magnet', r'magnet:\?xt=urn:btih:[0-9a-fA-F]{40,}'),
  ('chinese', r'^[\u4e00-\u9fa5]{0,}$'),
  ('alnum', r'^[A-Za-z0-9]+$'),
  ('len3to20', r'^.{3,20}$'),
  ('letters26', r'^[A-Za-z]+$'),
  ('wordUnderscore', r'^\w+$'),
  ('cnEnNum', r'^[\u4E00-\u9FA5A-Za-z0-9_]+$'),
  ('noSpecial', r'''[^%&',;=?$\x22]+'''),
  ('integer', r'^-?[1-9]\d*$'),
  ('positiveInt', r'^[1-9]\d*$'),
  ('negativeInt', r'^-[1-9]\d*$'),
  ('nonNegativeInt', r'^(?:[1-9]\d*|0)$'),
  ('float', r'^-?([1-9]\d*\.\d*|0\.\d*[1-9]\d*|0?\.0+|0)$'),
];

class RegexEngine {
  List<RegexMatchHit> matchRegex(
      String pattern, String source, RegexOptions options) {
    if (pattern.isEmpty ||
        pattern.length > 4096 ||
        source.length > 256 * 1024) {
      throw const FormatException(
          'Pattern limit 4096; input limit 256 Ki characters.');
    }
    final expression = RegExp(
      pattern,
      caseSensitive: !options.ignoreCase,
      multiLine: options.multiline,
      dotAll: options.dotAll,
    );
    if (!options.global) {
      final match = expression.firstMatch(source);
      return match == null ? const [] : [_hit(match)];
    }
    final hits = <RegexMatchHit>[];
    var size = 0;
    for (final match in expression.allMatches(source)) {
      final hit = _hit(match);
      size +=
          hit.value.length + hit.groups.fold<int>(0, (n, g) => n + g.length);
      if (hits.length >= 2048 || size > 512 * 1024)
        throw const FormatException(
            'Result limit reached (2048 matches or 512 Ki characters).');
      hits.add(hit);
    }
    return hits;
  }

  String replaceRegex(
      String pattern, String source, String replacement, RegexOptions options) {
    if (pattern.isEmpty ||
        pattern.length > 4096 ||
        source.length > 256 * 1024 ||
        replacement.length > 4096)
      throw const FormatException(
          'Pattern/replacement limit 4096; input limit 256 Ki characters.');
    final exp = RegExp(pattern,
        caseSensitive: !options.ignoreCase,
        multiLine: options.multiline,
        dotAll: options.dotAll);
    final result = StringBuffer();
    var cursor = 0, count = 0;
    for (final match in exp.allMatches(source)) {
      if (++count > 2048 || match.groupCount > 128)
        throw const FormatException('Replacement match limit reached.');
      result.write(source.substring(cursor, match.start));
      var prior = 0;
      void append(String text) {
        if (result.length + text.length > 512 * 1024)
          throw const FormatException('Replacement output exceeds limit.');
        result.write(text);
      }

      for (final token
          in RegExp(r'\$\$|\$([0-9]{1,2})|\$\{([a-zA-Z_][a-zA-Z_0-9]*)\}')
              .allMatches(replacement)) {
        append(replacement.substring(prior, token.start));
        String value;
        if (token.group(0) == r'$$') {
          value = r'$';
        } else if (token.group(1) != null) {
          final index = int.parse(token.group(1)!);
          if (index > match.groupCount)
            throw const FormatException('Unknown numbered capture.');
          value = match.group(index) ?? '';
        } else {
          final name = token.group(2)!;
          if (!match.groupNames.contains(name))
            throw const FormatException('Unknown named capture.');
          value = match.namedGroup(name) ?? '';
        }
        append(value);
        prior = token.end;
      }
      append(replacement.substring(prior));
      cursor = match.end;
      if (!options.global) break;
    }
    if (result.length + source.length - cursor > 512 * 1024)
      throw const FormatException('Replacement output exceeds limit.');
    result.write(source.substring(cursor));
    return result.toString();
  }

  RegexMatchHit _hit(RegExpMatch match) {
    if (match.groupCount > 128)
      throw const FormatException('Maximum 128 capture groups.');
    final value = match.group(0) ?? '';
    final groups = <String>[];
    var size = value.length;
    for (var i = 1; i <= match.groupCount; i++) {
      final group = match.group(i) ?? '';
      size += group.length;
      if (size > 512 * 1024)
        throw const FormatException('Capture output exceeds limit.');
      groups.add(group);
    }
    return RegexMatchHit(index: match.start, value: value, groups: groups);
  }
}
