import 'dart:convert';
import 'dart:io';
import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;
import 'package:flutter/services.dart';

const maxHostsBytes = 512 * 1024;
const maxHostsLines = 5000;

class HostCheck {
  const HostCheck(this.mappings, this.issues);
  final Map<String, Set<String>> mappings;
  final List<String> issues;
  bool get valid => issues.isEmpty;
}

HostCheck checkHosts(String source) {
  if (source.length > maxHostsBytes ||
      utf8.encode(source).length > maxHostsBytes)
    throw const FormatException('HOSTS_TOO_LARGE');
  final lines = source.split('\n');
  if (lines.length > maxHostsLines)
    throw const FormatException('HOSTS_TOO_MANY_LINES');
  final mappings = <String, Set<String>>{};
  final family = <String, Set<String>>{};
  final issues = <String>[];
  var entries = 0;
  for (var i = 0; i < lines.length; i++) {
    final line = lines[i].split('#').first.trim();
    if (line.isEmpty) continue;
    final parts = line.split(RegExp(r'\s+'));
    final ip = InternetAddress.tryParse(parts.first);
    if (ip == null || ip.address.contains('%') || parts.length < 2) {
      issues.add('Line ${i + 1}: invalid IP or missing hostname');
      continue;
    }
    for (final raw in parts.skip(1)) {
      if (++entries > 10000)
        throw const FormatException('HOSTS_TOO_MANY_ENTRIES');
      final name = raw.toLowerCase().replaceFirst(RegExp(r'\.$'), '');
      if (name.length > 253 ||
          name.isEmpty ||
          name.split('.').any((p) =>
              !RegExp(r'^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$').hasMatch(p))) {
        issues.add('Line ${i + 1}: invalid hostname');
        continue;
      }
      final key = '$name/${ip.type.name}';
      final byFamily = family.putIfAbsent(key, () => {});
      if (byFamily.isNotEmpty && !byFamily.contains(ip.address))
        issues.add('Line ${i + 1}: conflicting same-family mapping');
      byFamily.add(ip.address);
      mappings.putIfAbsent(name, () => {}).add(ip.address);
    }
  }
  return HostCheck(mappings, issues);
}

class HostsReview {
  HostsReview(this.source, this.draft, this.check, this.delta);
  final String source, draft;
  final HostCheck check;
  final String delta;
  String get sourceDigest => sha256.convert(utf8.encode(source)).toString();
  String get draftDigest => sha256.convert(utf8.encode(draft)).toString();
  bool matches(String current) => current == draft;
}

HostsReview reviewHosts(String original, String draft) {
  final before = checkHosts(original), after = checkHosts(draft);
  final lines = <String>[];
  final names = {...before.mappings.keys, ...after.mappings.keys}.toList()
    ..sort();
  for (final name in names) {
    final a = before.mappings[name] ?? {}, b = after.mappings[name] ?? {};
    for (final ip in a.difference(b)) lines.add('− $ip $name');
    for (final ip in b.difference(a)) lines.add('+ $ip $name');
    if (lines.length > 2000)
      throw const FormatException('HOSTS_DIFF_TOO_LARGE');
  }
  return HostsReview(original, draft, after,
      lines.isEmpty ? 'No mapping changes' : lines.join('\n'));
}

/// Dart fallback makes static link and changed-file checks; it is read-only
/// and does not claim to resist a malicious same-account path substitution.
Future<String> readHostFile(File file) async {
  if (await FileSystemEntity.type(file.path, followLinks: false) !=
      FileSystemEntityType.file)
    throw const FormatException('HOSTS_NOT_REGULAR');
  final before = await file.stat();
  if (before.size > maxHostsBytes)
    throw const FormatException('HOSTS_TOO_LARGE');
  final bytes = <int>[];
  await for (final chunk in file.openRead()) {
    if (bytes.length + chunk.length > maxHostsBytes ||
        bytes.length + chunk.length > before.size)
      throw const FormatException('HOSTS_CHANGED');
    bytes.addAll(chunk);
  }
  final after = await file.stat();
  if (await FileSystemEntity.type(file.path, followLinks: false) !=
          FileSystemEntityType.file ||
      after.size != before.size ||
      bytes.length != before.size ||
      after.modified != before.modified)
    throw const FormatException('HOSTS_CHANGED');
  return utf8.decode(bytes, allowMalformed: false);
}

Future<String> readSystemHosts() async {
  if (Platform.isMacOS) {
    final raw = await const MethodChannel(
            'com.rememberber.mootool.next.flutter/desktop')
        .invokeMethod<String>('readSystemHosts');
    if (raw == null || utf8.encode(raw).length > maxHostsBytes)
      throw const FormatException('HOSTS_READ_FAILED');
    return raw;
  }
  final path = Platform.isWindows
      ? '${Platform.environment['SystemRoot'] ?? r'C:\Windows'}\\System32\\drivers\\etc\\hosts'
      : '/etc/hosts';
  return readHostFile(File(path));
}

Future<void> exportHostsDraft(File file, String draft) async {
  final checked = checkHosts(draft);
  if (!checked.valid) throw const FormatException('HOSTS_INVALID');
  final parent = await file.parent.resolveSymbolicLinks();
  final destination = p.join(parent, p.basename(file.path)).toLowerCase();
  if (destination == '/private/etc/hosts' ||
      destination == '/etc/hosts' ||
      (Platform.isWindows &&
          destination.endsWith(r'\system32\drivers\etc\hosts'))) {
    throw const FormatException('SYSTEM_HOSTS_WRITE_BLOCKED');
  }
  // Exclusive creation; no system write and no replacing any existing file.
  // In particular, even selecting the actual hosts path will fail.
  await file.create(exclusive: true);
  if (!Platform.isWindows) {
    final mode = await Process.run('/bin/chmod', ['600', file.path]);
    if (mode.exitCode != 0)
      throw const FormatException('HOSTS_EXPORT_PERMISSION');
  }
  await file.writeAsString(draft, flush: true);
}
