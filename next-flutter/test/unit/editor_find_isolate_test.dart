import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/core/editor/find_replace.dart';
import 'package:mootool_next_flutter/features/local/editor_find_panel.dart';

void main() {
  test('regex search/replacement keeps surrounding context and capture groups',
      () {
    final result = replaceCurrentMatch(
        content: 'before prefixfoo after',
        query: r'(?<=prefix)(foo)',
        replaceWith: r'[$1]',
        options: const FindReplaceOptions(regex: true),
        selection: const FindMatch(13, 16));
    expect(result.content, 'before prefix[foo] after');
    final next = replaceAllMatches('a12 b34', r'([a-z])(\d+)', r'$2-$1-$$',
        const FindReplaceOptions(regex: true));
    expect(next.content, r'12-a-$ 34-b-$');
    expect(next.count, 2);
  });
  test('real worker scans 2200 lines and bounds pathological regex', () async {
    final body = List.generate(2200, (i) => 'line $i').join('\n');
    final result = await BoundedFindJob().run({
      'action': 'find',
      'text': body,
      'query': 'line 2199',
      'replace': '',
      'options': const FindReplaceOptions().toJson(),
      'start': 0,
      'end': 0
    });
    expect((result['matches'] as List).length, 1);
    final watch = Stopwatch()..start();
    try {
      final response = await BoundedFindJob().run({
        'action': 'find',
        'text': '${'a' * 2000}!',
        'query': r'^(a|aa)+$',
        'replace': '',
        'options': const FindReplaceOptions(regex: true).toJson(),
        'start': 0,
        'end': 0
      });
      expect(response['matches'], isEmpty);
    } on TimeoutException {/* Expected for pathological expressions. */}
    expect(watch.elapsedMilliseconds, lessThan(3200));
  });
}
