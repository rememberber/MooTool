import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

int ipv4ToLong(String value) {
  final parts = value.trim().split('.');
  if (parts.length != 4 ||
      parts.any((part) =>
          !RegExp(r'^\d{1,3}$').hasMatch(part) || int.parse(part) > 255)) {
    throw const FormatException('Invalid IPv4 address');
  }
  var result = 0;
  for (final part in parts) {
    result = result * 256 + int.parse(part);
  }
  return result;
}

String longToIpv4(Object value) {
  final number = value is String ? int.tryParse(value.trim()) : value as int?;
  if (number == null || number < 0 || number > 0xffffffff) {
    throw const FormatException('Invalid IPv4 number');
  }
  return [
    (number >> 24) & 0xff,
    (number >> 16) & 0xff,
    (number >> 8) & 0xff,
    number & 0xff,
  ].join('.');
}

String normalizeNetworkTarget(String value) {
  if (value.codeUnits.any((c) => c < 32 || c == 127))
    throw const FormatException('INVALID_TARGET');
  final target = value.trim().toLowerCase();
  if (target.length > 253 ||
      target.isEmpty ||
      target.startsWith('-') ||
      target.contains('%')) throw const FormatException('INVALID_TARGET');
  if (InternetAddress.tryParse(target) != null) return target;
  if (target.split('.').any(
      (p) => !RegExp(r'^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$').hasMatch(p)))
    throw const FormatException('INVALID_TARGET');
  return target;
}

String normalizeWhoisTarget(String value) {
  final target = normalizeNetworkTarget(value);
  // WHOIS is unencrypted: reject local/private names and addresses.
  if (!target.contains('.') && InternetAddress.tryParse(target) == null)
    throw const FormatException('INVALID_TARGET');
  if (target.endsWith('.local') ||
      target.endsWith('.localhost') ||
      target.endsWith('.internal') ||
      target == 'localhost') throw const FormatException('INVALID_TARGET');
  final address = InternetAddress.tryParse(target);
  if (address != null && !publicWhoisAddress(address))
    throw const FormatException('PRIVATE_TARGET');
  return target;
}

bool publicWhoisAddress(InternetAddress address) {
  if (address.isLoopback || address.isLinkLocal || address.isMulticast)
    return false;
  final b = address.rawAddress;
  if (address.type == InternetAddressType.IPv4) {
    return b[0] != 0 &&
        b[0] != 10 &&
        b[0] != 127 &&
        b[0] < 224 &&
        !(b[0] == 169 && b[1] == 254) &&
        !(b[0] == 172 && b[1] >= 16 && b[1] <= 31) &&
        !(b[0] == 192 && b[1] == 168) &&
        !(b[0] == 100 && b[1] >= 64 && b[1] <= 127) &&
        !(b[0] == 192 && b[1] == 0) &&
        !(b[0] == 198 && (b[1] == 18 || b[1] == 19));
  }
  // Only currently routable global unicast IPv6; reject mapped, ULA, local.
  return b[0] >= 0x20 && b[0] <= 0x3f;
}

String? reviewedWhoisReferral(String text) {
  final raw = RegExp(r'^(?:refer|whois):\s*(\S+)',
          multiLine: true, caseSensitive: false)
      .firstMatch(text)?[1];
  if (raw == null) return null;
  try {
    final target = normalizeWhoisTarget(raw);
    if (InternetAddress.tryParse(target) != null || target == 'whois.iana.org')
      return null;
    return target;
  } catch (_) {
    return null;
  }
}

typedef WhoisQuery = Future<String> Function(String server, String target);

/// First contact is fixed. No automatic follow of server-supplied referrals.
Future<String> queryWhois(String rawTarget, {WhoisQuery? query}) async {
  final target = normalizeWhoisTarget(rawTarget);
  return (query ?? whoisServerQuery)('whois.iana.org', target);
}

Future<String> whoisServerQuery(String server, String target) async {
  final job = NetworkJob();
  try {
    return await job.whois(server, normalizeWhoisTarget(target));
  } finally {
    job.cancel();
  }
}

class NetworkJob {
  final _cancelled = Completer<void>();
  Process? _process;
  Socket? _socket;
  ConnectionTask<Socket>? _connecting;
  bool get cancelled => _cancelled.isCompleted;
  void cancel() {
    if (!cancelled) _cancelled.complete();
    _connecting?.cancel();
    _socket?.destroy();
    _process?.kill(ProcessSignal.sigkill);
  }

  Future<T> _bounded<T>(Future<T> operation, Duration timeout) async {
    if (cancelled) throw const FormatException('ABORTED');
    try {
      return await Future.any<T>([
        operation.timeout(timeout),
        _cancelled.future.then<T>((_) => throw const FormatException('ABORTED'))
      ]);
    } on TimeoutException {
      cancel();
      throw const FormatException('TIMEOUT');
    }
  }

  Future<String> dns(String raw) async {
    final target = normalizeNetworkTarget(raw);
    final results = await _bounded(
        InternetAddress.lookup(target), const Duration(seconds: 10));
    return results.take(100).map((e) => e.address).join('\n');
  }

  Future<String> local() =>
      _bounded(localAddresses(), const Duration(seconds: 8));
  Future<String> ping(String raw) async {
    final target = normalizeNetworkTarget(raw);
    String command;
    final v6 =
        InternetAddress.tryParse(target)?.type == InternetAddressType.IPv6;
    if (Platform.isMacOS) {
      command = v6 ? '/sbin/ping6' : '/sbin/ping';
    } else if (Platform.isWindows) {
      command =
          '${Platform.environment['SystemRoot'] ?? r'C:\Windows'}${r'\System32\PING.EXE'}';
    } else {
      command =
          File('/usr/bin/ping').existsSync() ? '/usr/bin/ping' : '/bin/ping';
    }
    final args = Platform.isWindows ? ['-n', '1', target] : ['-c', '1', target];
    if (cancelled) throw const FormatException('ABORTED');
    final process = await Process.start(command, args,
        runInShell: false,
        includeParentEnvironment: false,
        environment: {
          'LANG': 'C',
          'PATH': Platform.isWindows
              ? r'C:\Windows\System32'
              : '/usr/bin:/bin:/usr/sbin:/sbin',
          if (Platform.isWindows && Platform.environment['SystemRoot'] != null)
            'SystemRoot': Platform.environment['SystemRoot']!,
        });
    _process = process;
    if (cancelled) {
      process.kill(ProcessSignal.sigkill);
      throw const FormatException('ABORTED');
    }
    final out = BytesBuilder(), err = BytesBuilder();
    int count = 0;
    Future<void> read(Stream<List<int>> stream, BytesBuilder builder) async {
      await for (final part in stream) {
        if (count + part.length > 65536) {
          cancel();
          throw const FormatException('OUTPUT_TOO_LARGE');
        }
        count += part.length;
        builder.add(part);
      }
    }

    try {
      await process.stdin.close();
      await _bounded(
          Future.wait([
            read(process.stdout, out),
            read(process.stderr, err),
            process.exitCode
          ]),
          const Duration(seconds: 10));
      final text =
          '${utf8.decode(out.takeBytes(), allowMalformed: true)}\n${utf8.decode(err.takeBytes(), allowMalformed: true)}'
              .trim();
      return text.isEmpty ? 'No reply' : text;
    } finally {
      process.kill();
      _process = null;
    }
  }

  Future<String> whois(String server, String target) async {
    final validated = normalizeWhoisTarget(server),
        query = normalizeWhoisTarget(target);
    // Connect to an explicitly resolved global address rather than re-resolve a
    // referral hostname. No access to local/private hosts after DNS rebinding.
    final results = await _bounded(
        InternetAddress.lookup(validated), const Duration(seconds: 8));
    final addresses = results.where(publicWhoisAddress).toList();
    if (addresses.isEmpty) throw const FormatException('PRIVATE_REFERRAL');
    final connection = await _bounded(
        Socket.startConnect(addresses.first, 43).then((task) {
          if (cancelled) task.cancel();
          return task;
        }),
        const Duration(seconds: 8));
    _connecting = connection;
    final socket = await _bounded(connection.socket.then((s) {
      if (cancelled) s.destroy();
      return s;
    }), const Duration(seconds: 8));
    _connecting = null;
    _socket = socket;
    if (cancelled) {
      socket.destroy();
      throw const FormatException('ABORTED');
    }
    try {
      socket.add('$query\r\n'.codeUnits);
      final buffer = BytesBuilder();
      await _bounded(() async {
        await for (final chunk in socket) {
          if (buffer.length + chunk.length > 2 * 1024 * 1024)
            throw const FormatException('RESPONSE_TOO_LARGE');
          buffer.add(chunk);
        }
      }(), const Duration(seconds: 12));
      return utf8.decode(buffer.takeBytes(), allowMalformed: true).trim();
    } finally {
      socket.destroy();
      _socket = null;
    }
  }
}

Future<String> localAddresses() async {
  final interfaces = await NetworkInterface.list(
      includeLoopback: true, type: InternetAddressType.any);
  final lines = <String>[];
  for (final iface in interfaces) {
    for (final address in iface.addresses) {
      if (lines.length >= 200) break;
      lines.add('${iface.name}\t${address.type.name}\t${address.address}');
    }
  }
  if (lines.isEmpty) throw const FormatException('No local addresses');
  return lines.join('\n');
}
