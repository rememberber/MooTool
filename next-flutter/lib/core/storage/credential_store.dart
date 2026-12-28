import 'dart:convert';
import 'dart:io';
import 'package:crypto/crypto.dart';
import 'package:flutter/services.dart';

/// System credentials are accessed only from an explicit user action. Test
/// profiles inject a memory implementation; other platforms are session-only.
abstract interface class CredentialStore {
  bool get available;
  Future<void> write(String account, String secret);
  Future<String?> read(String account);
  Future<void> delete(String account);
}

class UnavailableCredentialStore implements CredentialStore {
  @override
  bool get available => false;
  @override
  Future<void> write(String account, String secret) async =>
      throw const FormatException('System credential store unavailable');
  @override
  Future<String?> read(String account) async =>
      throw const FormatException('System credential store unavailable');
  @override
  Future<void> delete(String account) async =>
      throw const FormatException('System credential store unavailable');
}

class MacCredentialStore implements CredentialStore {
  static const _channel =
      MethodChannel('com.rememberber.mootool.next.flutter/desktop');
  @override
  bool get available => Platform.isMacOS;
  @override
  Future<void> write(String account, String secret) async {
    final ok = await _channel.invokeMethod<bool>(
        'credentialWrite', {'account': account, 'secret': secret});
    if (ok != true) throw const FormatException('Keychain write failed');
  }

  @override
  Future<String?> read(String account) =>
      _channel.invokeMethod<String>('credentialRead', {'account': account});
  @override
  Future<void> delete(String account) async {
    final ok = await _channel
        .invokeMethod<bool>('credentialDelete', {'account': account});
    if (ok != true) throw const FormatException('Keychain delete failed');
  }
}

class MemoryCredentialStore implements CredentialStore {
  final _values = <String, String>{};
  @override
  bool get available => true;
  @override
  Future<void> write(String account, String secret) async {
    _values[account] = secret;
  }

  @override
  Future<String?> read(String account) async => _values[account];
  @override
  Future<void> delete(String account) async {
    _values.remove(account);
  }
}

String _account(String name, List<Object> parts) =>
    '$name-${sha256.convert(utf8.encode(jsonEncode(parts)))}';
String proxyCredentialAccount(String host, String port, String user) {
  final hostname = host.trim().toLowerCase(), p = int.tryParse(port);
  if (!RegExp(r'^[a-z0-9.-]+$').hasMatch(hostname) ||
      p == null ||
      p < 1 ||
      p > 65535 ||
      user.isEmpty ||
      user.length > 256 ||
      user.codeUnits.any((c) => c < 32 || c == 127))
    throw const FormatException('Invalid proxy identity');
  return _account('proxy', [hostname, p, user]);
}

String originCredentialAccount(Uri uri, String alias) {
  if (uri.scheme != 'https' ||
      uri.host.isEmpty ||
      uri.authority.contains('@') ||
      uri.port < 1 ||
      uri.port > 65535 ||
      !RegExp(r'^[A-Za-z0-9._-]{1,64}$').hasMatch(alias)) {
    throw const FormatException('HTTPS origin and simple alias required');
  }
  return _account(
      'origin', [uri.scheme, uri.host.toLowerCase(), uri.port, alias]);
}
