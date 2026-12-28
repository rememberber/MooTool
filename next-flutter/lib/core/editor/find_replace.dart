class FindReplaceOptions {
  const FindReplaceOptions(
      {this.matchCase = false, this.wholeWord = false, this.regex = false});

  final bool matchCase;
  final bool wholeWord;
  final bool regex;

  FindReplaceOptions copyWith(
          {bool? matchCase, bool? wholeWord, bool? regex}) =>
      FindReplaceOptions(
        matchCase: matchCase ?? this.matchCase,
        wholeWord: wholeWord ?? this.wholeWord,
        regex: regex ?? this.regex,
      );

  Map<String, Object?> toJson() =>
      {'matchCase': matchCase, 'wholeWord': wholeWord, 'regex': regex};

  factory FindReplaceOptions.fromJson(Map<String, Object?> json) =>
      FindReplaceOptions(
        matchCase: json['matchCase'] as bool? ?? false,
        wholeWord: json['wholeWord'] as bool? ?? false,
        regex: json['regex'] as bool? ?? false,
      );
}

class FindMatch {
  const FindMatch(this.start, this.end);
  final int start;
  final int end;
  int get length => end - start;
}

final _literalEscape = RegExp(r'[.*+?^${}()|[\]\\]');

RegExp? buildSearchRegExp(String query, FindReplaceOptions options) {
  if (query.isEmpty) return null;
  try {
    final source = options.regex
        ? query
        : query.replaceAllMapped(_literalEscape, (match) => '\\${match[0]}');
    final wrapped = options.wholeWord ? '\\b(?:$source)\\b' : source;
    return RegExp(wrapped, caseSensitive: options.matchCase, unicode: true);
  } catch (_) {
    return null;
  }
}

List<FindMatch> findAllMatches(
    String content, String query, FindReplaceOptions options) {
  final expression = buildSearchRegExp(query, options);
  if (expression == null) return const [];
  final matches = <FindMatch>[];
  for (final match in expression.allMatches(content)) {
    if (match.start == match.end) continue;
    if (matches.length >= 100000)
      throw const FormatException('Search exceeds 100,000 matches');
    matches.add(FindMatch(match.start, match.end));
  }
  return matches;
}

FindMatch? findNextMatch(
    String content, String query, FindReplaceOptions options, int fromIndex,
    {required bool forward}) {
  final matches = findAllMatches(content, query, options);
  if (matches.isEmpty) return null;
  if (forward) {
    return matches.cast<FindMatch?>().firstWhere(
        (match) => match!.start >= fromIndex,
        orElse: () => matches.first);
  }
  for (var i = matches.length - 1; i >= 0; i--) {
    if (matches[i].end <= fromIndex) return matches[i];
  }
  return matches.last;
}

String _expandRegexReplacement(String replaceWith) {
  return replaceWith.replaceAllMapped(RegExp(r'\\([nrt\\])'), (match) {
    switch (match[1]) {
      case 'n':
        return '\n';
      case 'r':
        return '\r';
      case 't':
        return '\t';
      default:
        return '\\';
    }
  });
}

class ReplaceCurrentResult {
  const ReplaceCurrentResult(
      {required this.content,
      required this.nextFrom,
      required this.replaced,
      this.match});
  final String content;
  final int nextFrom;
  final bool replaced;
  final FindMatch? match;
}

ReplaceCurrentResult replaceCurrentMatch({
  required String content,
  required String query,
  required String replaceWith,
  required FindReplaceOptions options,
  FindMatch? selection,
}) {
  if (query.isEmpty)
    return ReplaceCurrentResult(
        content: content, nextFrom: selection?.end ?? 0, replaced: false);
  final expression = buildSearchRegExp(query, options);
  if (expression == null)
    return ReplaceCurrentResult(
        content: content, nextFrom: selection?.end ?? 0, replaced: false);
  final replacement =
      options.regex ? _expandRegexReplacement(replaceWith) : replaceWith;
  final matches = expression
      .allMatches(content)
      .where((m) => m.start != m.end)
      .take(100001)
      .toList();
  if (matches.length > 100000)
    throw const FormatException('Search exceeds 100,000 matches');
  if (matches.isEmpty)
    return ReplaceCurrentResult(
        content: content, nextFrom: selection?.end ?? 0, replaced: false);
  final match = matches.cast<RegExpMatch?>().firstWhere(
      (m) =>
          selection != null &&
          m!.start == selection.start &&
          m.end == selection.end,
      orElse: () => matches.cast<RegExpMatch?>().firstWhere(
          (m) => m!.start >= (selection?.end ?? 0),
          orElse: () => matches.first))!;
  final replaced = _replacementFor(match, replacement, options.regex);
  if (content.length - match.end + match.start + replaced.length >
      8 * 1024 * 1024)
    throw const FormatException('Replacement exceeds safe text size');
  return ReplaceCurrentResult(
      content:
          '${content.substring(0, match.start)}$replaced${content.substring(match.end)}',
      nextFrom: match.start + replaced.length,
      replaced: true,
      match: FindMatch(match.start, match.start + replaced.length));
}

String _replacementFor(RegExpMatch match, String replacement, bool regex) {
  if (!regex) return replacement;
  return replacement.replaceAllMapped(
      RegExp(r'\$\$|\$\{([A-Za-z_]\w*)\}|\$(\d{1,2})'), (token) {
    if (token[0] == r'$$') return r'$';
    if (token[1] != null) {
      try {
        return match.namedGroup(token[1]!) ?? '';
      } catch (_) {
        return token[0]!;
      }
    }
    final group = int.parse(token[2]!);
    return group <= match.groupCount ? match.group(group) ?? '' : token[0]!;
  });
}

({String content, int count}) replaceAllMatches(String content, String query,
    String replaceWith, FindReplaceOptions options) {
  final expression = buildSearchRegExp(query, options);
  if (expression == null) return (content: content, count: 0);
  final replacement =
      options.regex ? _expandRegexReplacement(replaceWith) : replaceWith;
  var count = 0, last = 0;
  final output = StringBuffer();
  for (final match in expression.allMatches(content)) {
    if (match.start == match.end) continue;
    if (++count > 100000)
      throw const FormatException('Search exceeds 100,000 matches');
    final text = _replacementFor(match, replacement, options.regex);
    if (output.length +
            match.start -
            last +
            text.length +
            content.length -
            match.end >
        8 * 1024 * 1024)
      throw const FormatException('Replacement exceeds safe text size');
    output.write(content.substring(last, match.start));
    output.write(text);
    last = match.end;
  }
  output.write(content.substring(last));
  return (content: output.toString(), count: count);
}
