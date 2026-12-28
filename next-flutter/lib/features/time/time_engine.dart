import 'package:timezone/data/latest.dart' as tzdata;
import 'package:timezone/timezone.dart' as tz;

typedef TimestampUnit = String;

class TimeConvertResult {
  TimeConvertResult(
      {required this.localTime,
      required this.unit,
      required this.milliseconds});
  final String localTime;
  final String unit;
  final int milliseconds;
}

const commonTimezones = [
  'UTC',
  'Asia/Shanghai',
  'Asia/Tokyo',
  'Asia/Seoul',
  'Asia/Singapore',
  'Asia/Hong_Kong',
  'Asia/Kolkata',
  'Asia/Dubai',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'Europe/Moscow',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Australia/Sydney',
  'Pacific/Auckland',
];

const quickTimezones = [
  ('UTC', 'UTC'),
  ('+8', 'Asia/Shanghai'),
  ('+9', 'Asia/Tokyo'),
  ('-5', 'America/New_York'),
  ('-8', 'America/Los_Angeles'),
  ('+1', 'Europe/Paris'),
  ('+3', 'Europe/Moscow'),
];

class TimeEngine {
  TimeEngine() {
    _ensureTimezones();
  }

  static var _initialized = false;
  static void _ensureTimezones() {
    if (_initialized) return;
    tzdata.initializeTimeZones();
    _initialized = true;
  }

  /// strictUnit is used by the new UI; legacy callers keep the historical
  /// long timestamp detection. New "auto" is shown separately.
  TimeConvertResult timestampToLocal(String input, String unit, String zone,
      {bool strictUnit = false}) {
    final normalized = input.trim();
    if (normalized.length > 18 ||
        !RegExp(r'^-?\d+$').hasMatch(normalized) ||
        !['second', 'millisecond', 'auto'].contains(unit))
      throw const FormatException('Invalid timestamp or unit.');
    final detectedUnit = unit == 'auto' ||
            !strictUnit && normalized.replaceAll('-', '').length >= 13
        ? (normalized.replaceAll('-', '').length >= 13
            ? 'millisecond'
            : 'second')
        : unit;
    final raw = BigInt.parse(normalized);
    final value = detectedUnit == 'second' ? raw * BigInt.from(1000) : raw;
    if (value < BigInt.from(-62135596800000) ||
        value > BigInt.from(253402300799999))
      throw const FormatException('Timestamp must be within years 0001–9999.');
    final milliseconds = value.toInt(),
        dateTime = _fromMillis(milliseconds, zone);
    if (dateTime.year < 1 || dateTime.year > 9999)
      throw const FormatException('Local date out of range.');
    return TimeConvertResult(
        localTime: _formatLocal(dateTime),
        unit: detectedUnit,
        milliseconds: milliseconds);
  }

  String localToTimestamp(String input, String unit, String zone,
      {String ambiguity = 'reject'}) {
    final trimmed = input.trim();
    if (!['second', 'millisecond'].contains(unit) ||
        !['reject', 'earlier', 'later'].contains(ambiguity))
      throw const FormatException(
          'Choose seconds or milliseconds for reverse conversion.');
    final match = RegExp(
            r'^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})(?:\.(\d{3}))?$')
        .firstMatch(trimmed);
    if (match == null)
      throw const FormatException(
          'Invalid local time; use YYYY-MM-DD HH:mm:ss[.SSS].');
    final year = int.parse(match.group(1)!),
        month = int.parse(match.group(2)!),
        day = int.parse(match.group(3)!),
        hour = int.parse(match.group(4)!),
        minute = int.parse(match.group(5)!),
        second = int.parse(match.group(6)!),
        ms = int.tryParse(match.group(7) ?? '') ?? 0;
    final wall = DateTime.utc(year, month, day, hour, minute, second, ms);
    if (year < 1 ||
        wall.year != year ||
        wall.month != month ||
        wall.day != day ||
        wall.hour != hour ||
        wall.minute != minute ||
        wall.second != second)
      throw const FormatException('Invalid calendar date.');
    if (unit == 'second' && ms != 0)
      throw const FormatException(
          'Milliseconds would be lost; choose millisecond unit.');
    final location = tz.getLocation(zone);
    // Enumerate distinct historical offsets and round-trip each possible
    // instant; unlike TZDateTime's default constructor, no hidden DST choice.
    final candidates = <int>{};
    for (final offset in location.zones.map((z) => z.offset).toSet()) {
      final candidate = wall.millisecondsSinceEpoch - offset;
      final value =
          tz.TZDateTime.fromMillisecondsSinceEpoch(location, candidate);
      if (value.year == year &&
          value.month == month &&
          value.day == day &&
          value.hour == hour &&
          value.minute == minute &&
          value.second == second &&
          value.millisecond == ms) candidates.add(candidate);
    }
    final sorted = candidates.toList()..sort();
    if (sorted.isEmpty)
      throw const FormatException(
          'Local time does not exist in this zone (DST or offset transition).');
    if (sorted.length > 1 && ambiguity == 'reject')
      throw const FormatException(
          'Ambiguous local time. Choose earlier or later occurrence.');
    final millis = ambiguity == 'later' ? sorted.last : sorted.first;
    if (millis < -62135596800000 || millis > 253402300799999)
      throw const FormatException('Timestamp outside supported range.');
    return unit == 'second' ? '${millis ~/ 1000}' : '$millis';
  }

  String formatLocalTime(int milliseconds, String zone) {
    return _formatLocal(_fromMillis(milliseconds, zone));
  }

  String formatTimezoneLabel(String zone, [int? now]) {
    final dateTime =
        _fromMillis(now ?? DateTime.now().millisecondsSinceEpoch, zone);
    return '$zone (GMT${_formatOffset(dateTime.timeZoneOffset)})';
  }

  tz.TZDateTime _fromMillis(int milliseconds, String zone) {
    return tz.TZDateTime.fromMillisecondsSinceEpoch(
        tz.getLocation(zone), milliseconds);
  }

  String _formatLocal(tz.TZDateTime dateTime) {
    String pad(int value) => value.toString().padLeft(2, '0');
    final base =
        '${dateTime.year.toString().padLeft(4, '0')}-${pad(dateTime.month)}-${pad(dateTime.day)} ${pad(dateTime.hour)}:${pad(dateTime.minute)}:${pad(dateTime.second)}';
    return dateTime.millisecond == 0
        ? base
        : '$base.${dateTime.millisecond.toString().padLeft(3, '0')}';
  }

  String _formatOffset(Duration offset) {
    final sign = offset.isNegative ? '-' : '+';
    final abs = offset.abs();
    final hours = abs.inHours.toString().padLeft(2, '0');
    final minutes = (abs.inMinutes % 60).toString().padLeft(2, '0');
    return '$sign$hours:$minutes';
  }
}
