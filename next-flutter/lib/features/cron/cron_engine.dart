import '../time/time_engine.dart';
import 'package:timezone/timezone.dart' as tz;

class CronFields {
  const CronFields({
    required this.second,
    required this.minute,
    required this.hour,
    required this.day,
    required this.month,
    required this.week,
    this.year = '',
  });
  final String second;
  final String minute;
  final String hour;
  final String day;
  final String month;
  final String week;
  final String year;

  static const defaults = CronFields(
    second: '0',
    minute: '*',
    hour: '*',
    day: '*',
    month: '*',
    week: '?',
  );
}

const cronPresets = [
  ('minute', '0 * * * * ?'),
  ('hour', '0 0 * * * ?'),
  ('day', '0 0 0 * * ?'),
  ('weekdays', '0 0 9 ? * MON-FRI'),
];

enum CronDialect { unix, quartz }

const _weekNames = {
  'SUN': 0,
  'MON': 1,
  'TUE': 2,
  'WED': 3,
  'THU': 4,
  'FRI': 5,
  'SAT': 6,
};

const _monthNames = {
  'JAN': 1,
  'FEB': 2,
  'MAR': 3,
  'APR': 4,
  'MAY': 5,
  'JUN': 6,
  'JUL': 7,
  'AUG': 8,
  'SEP': 9,
  'OCT': 10,
  'NOV': 11,
  'DEC': 12,
};

class CronEngine {
  CronEngine() : _time = TimeEngine();
  final TimeEngine _time;

  String buildCron(CronFields fields) {
    final values = [
      fields.second,
      fields.minute,
      fields.hour,
      fields.day,
      fields.month,
      fields.week
    ];
    if (values.any((value) => value.trim().isEmpty)) {
      throw const FormatException('All Cron fields are required');
    }
    final withYear = [...values, fields.year.trim()];
    return withYear.where((value) => value.isNotEmpty).join(' ');
  }

  CronFields splitCron(String expression) {
    final parts = expression.trim().split(RegExp(r'\s+'));
    if (parts.length != 6 && parts.length != 7) {
      throw const FormatException('Cron requires 6 or 7 fields');
    }
    return CronFields(
      second: parts[0],
      minute: parts[1],
      hour: parts[2],
      day: parts[3],
      month: parts[4],
      week: parts[5],
      year: parts.length == 7 ? parts[6] : '',
    );
  }

  /// Preview calendar instants in the selected IANA timezone. Missing wall
  /// times are skipped, overlaps include both valid instants with offsets.
  List<String> nextCronRuns(String expression, String timeZone,
      {int count = 10,
      DateTime? currentDate,
      CronDialect dialect = CronDialect.quartz}) {
    if (expression.length > 256 || count < 1 || count > 100)
      throw const FormatException('Cron expression/count outside limits.');
    final parts = expression.trim().split(RegExp(r'\s+'));
    final quartz = dialect == CronDialect.quartz;
    final CronFields fields;
    if (quartz) {
      fields = splitCron(expression);
    } else {
      if (parts.length != 5)
        throw const FormatException(
            'Unix requires five fields: minute hour day month weekday.');
      fields = CronFields(
          second: '0',
          minute: parts[0],
          hour: parts[1],
          day: parts[2],
          month: parts[3],
          week: parts[4]);
    }
    if (quartz && (fields.day == '?') == (fields.week == '?'))
      throw const FormatException(
          'Quartz requires exactly one of day-of-month or day-of-week to be ?.');
    if (!quartz && (fields.day.contains('?') || fields.week.contains('?')))
      throw const FormatException('Unix does not support ?.');
    final seconds = _CronField.parse(fields.second, 0, 59).sorted;
    final minutes = _CronField.parse(fields.minute, 0, 59).sorted;
    final hours = _CronField.parse(fields.hour, 0, 23).sorted;
    final day = _CronField.parse(fields.day == '?' ? '*' : fields.day, 1, 31);
    final month = _CronField.parse(fields.month, 1, 12, names: _monthNames);
    final week = _CronField.parse(
        fields.week == '?' ? '*' : fields.week, quartz ? 1 : 0, 7, names: {
      for (final e in _weekNames.entries) e.key: quartz ? e.value + 1 : e.value
    });
    final years =
        _CronField.parse(fields.year.isEmpty ? '*' : fields.year, 1970, 2199);
    final loc = tz.getLocation(timeZone),
        after = (currentDate ?? DateTime.now()).millisecondsSinceEpoch;
    final offsets = loc.zones.map((z) => z.offset).toSet().toList()..sort();
    if (offsets.isEmpty)
      throw const FormatException('Timezone has no offsets.');
    final local = tz.TZDateTime.fromMillisecondsSinceEpoch(loc, after);
    // Include previous civil day for historic offset reversals; candidates
    // still must be strictly after the requested instant.
    var date = DateTime.utc(local.year, local.month, local.day)
        .subtract(const Duration(days: 1));
    if (date.year < 1970) date = DateTime.utc(1970);
    final accepted = <int>{};
    var candidates = 0;
    while (date.year <= 2199) {
      final dayMatch = day.matches(date.day), sun = date.weekday % 7;
      final weekMatch = quartz
          ? week.matches(sun + 1)
          : week.matches(sun) || (sun == 0 && week.matches(7));
      final domWildcard = fields.day.startsWith('*'),
          dowWildcard = fields.week.startsWith('*');
      final dateMatch = quartz
          ? (fields.day == '?' ? weekMatch : dayMatch)
          : (!domWildcard && !dowWildcard
              ? dayMatch || weekMatch
              : dayMatch && weekMatch);
      if (years.matches(date.year) && month.matches(date.month) && dateMatch) {
        times:
        for (final hour in hours) {
          for (final minute in minutes) {
            for (final second in seconds) {
              final wall = DateTime.utc(
                      date.year, date.month, date.day, hour, minute, second)
                  .millisecondsSinceEpoch;
              if (wall - offsets.first <= after) continue;
              if (accepted.length >= count) {
                final maxAccepted = accepted.reduce((a, b) => a > b ? a : b);
                if (wall - offsets.last > maxAccepted) break times;
              }
              if (++candidates > 1000000)
                throw const FormatException(
                    'Preview exceeds computation limit.');
              for (final offset in offsets) {
                final instant = wall - offset;
                if (instant <= after) continue;
                final actual =
                    tz.TZDateTime.fromMillisecondsSinceEpoch(loc, instant);
                if (actual.year == date.year &&
                    actual.month == date.month &&
                    actual.day == date.day &&
                    actual.hour == hour &&
                    actual.minute == minute &&
                    actual.second == second) {
                  accepted.add(instant);
                  if (accepted.length > count)
                    accepted.remove(accepted.reduce((a, b) => a > b ? a : b));
                }
              }
            }
          }
        }
      }
      date = date.add(const Duration(days: 1));
      if (accepted.length >= count &&
          date.millisecondsSinceEpoch - offsets.last >
              accepted.reduce((a, b) => a > b ? a : b)) break;
    }
    if (accepted.length < count)
      throw const FormatException('Not enough matching runs through 2199.');
    final ordered = accepted.toList()..sort();
    return [
      for (final instant in ordered)
        '${_time.formatLocalTime(instant, timeZone)} ${_offsetLabel(tz.TZDateTime.fromMillisecondsSinceEpoch(loc, instant))}'
    ];
  }

  String describeCron(String expression, String language) {
    final fields = splitCron(expression);
    final hour = fields.hour.padLeft(2, '0');
    final minute = fields.minute == '*' ? '00' : fields.minute.padLeft(2, '0');
    final clock = '$hour:$minute';
    final week = fields.week;
    if (language.startsWith('zh')) {
      if (week.contains('MON-FRI')) return '工作日 $clock';
      return '于 $clock';
    }
    if (language.startsWith('ja')) {
      if (week.contains('MON-FRI')) return '平日 $clock';
      return clock;
    }
    if (week.contains('MON-FRI')) return 'At $clock, Monday through Friday';
    return 'At $clock';
  }

  String _offsetLabel(tz.TZDateTime value) {
    final offset = value.timeZoneOffset;
    final sign = offset.isNegative ? '-' : '+';
    final abs = offset.abs();
    final hours = abs.inHours.toString().padLeft(2, '0');
    final minutes = (abs.inMinutes % 60).toString().padLeft(2, '0');
    return 'GMT$sign$hours:$minutes';
  }
}

class _CronField {
  _CronField(this.values);
  final Set<int> values;
  bool matches(int value) => values.contains(value);
  List<int> get sorted => values.toList()..sort();
  factory _CronField.parse(String expression, int min, int max,
      {Map<String, int>? names}) {
    if (expression.length > 128 || expression.isEmpty)
      throw const FormatException('Invalid field length.');
    final values = <int>{};
    int resolve(String token) {
      final result = names?[token.toUpperCase()] ?? int.tryParse(token);
      if (result == null || result < min || result > max)
        throw const FormatException(
            'Cron field outside supported range or special syntax.');
      return result;
    }

    for (final part in expression.split(',')) {
      final steps = part.split('/');
      if (steps.length > 2) throw const FormatException('Invalid step.');
      final step = steps.length == 2 ? int.tryParse(steps[1]) : 1;
      if (step == null || step < 1 || step > max - min + 1)
        throw const FormatException('Invalid or zero step.');
      final range = steps[0].split('-');
      int first, last;
      if (steps[0] == '*') {
        first = min;
        last = max;
      } else if (range.length == 2) {
        first = resolve(range[0]);
        last = resolve(range[1]);
      } else if (range.length == 1) {
        first = resolve(range[0]);
        last = steps.length == 2 ? max : first;
      } else {
        throw const FormatException('Invalid range.');
      }
      if (first > last)
        throw const FormatException('Descending ranges unsupported.');
      for (var i = first; i <= last; i += step) values.add(i);
    }
    if (values.isEmpty) throw const FormatException('Empty field.');
    return _CronField(values);
  }
}
