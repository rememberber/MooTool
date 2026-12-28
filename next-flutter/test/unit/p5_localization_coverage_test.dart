import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/app/settings.dart';
import 'package:mootool_next_flutter/l10n/strings.dart';

void main() {
  test(
      'all canonical Flutter strings are localized directly and placeholders match',
      () {
    for (final language in AppLanguage.values) {
      final l = L10n(language);
      expect(l.keys.length, greaterThanOrEqualTo(470));
      expect(l.missingLocalKeys, isEmpty,
          reason: '$language direct locale coverage');
      expect(l.placeholderMismatches, isEmpty,
          reason: '$language placeholder compatibility');
    }
    expect(L10n(AppLanguage.enUS).t('json.vault.searchContent'),
        'Search contents');
    expect(L10n(AppLanguage.jaJP).t('json.vault.searchContent'), '本文を検索');
    expect(L10n(AppLanguage.jaJP).t('groups.defaultName', {'number': '42'}),
        '新規グループ 42');
  });
}
