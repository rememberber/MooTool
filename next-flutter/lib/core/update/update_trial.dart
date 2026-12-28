import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:path/path.dart' as p;
import 'package:flutter/services.dart';

enum UpdateTrialState { waiting, accepted }

/// Private candidate startup probe. Only the trusted embedded native helper
/// may validate the signed installation trial. There is no caller root or
/// update-file path; status is bound to the actual Flutter parent PID.
class UpdateTrialClient {
  UpdateTrialClient._(this.stage, this.token);
  final String stage, token;
  static const _desktop =
      MethodChannel('com.rememberber.mootool.next.flutter/desktop');

  static UpdateTrialClient? fromEnvironment() {
    final stage = Platform.environment['MOOTOOL_FLUTTER_UPDATE_STAGE'];
    final token = Platform.environment['MOOTOOL_FLUTTER_UPDATE_NONCE'];
    if (stage == null && token == null) return null;
    if (!Platform.isMacOS ||
        stage == null ||
        token == null ||
        !p.isAbsolute(stage) ||
        !RegExp(r'^[0-9a-f]{64}$').hasMatch(token)) {
      throw const FormatException('Invalid private update trial');
    }
    return UpdateTrialClient._(stage, token);
  }

  Future<bool> nativeWindowReady() async =>
      await _desktop.invokeMethod<bool>('updateTrialWindowReady') ?? false;

  Future<UpdateTrialState> probe({required bool painted}) async {
    final helper = p.join(
        p.dirname(Platform.resolvedExecutable), 'mootool-flutter-pdf-helper');
    if (!p.isAbsolute(helper) ||
        FileSystemEntity.typeSync(helper, followLinks: false) !=
            FileSystemEntityType.file)
      throw const FormatException('Trusted trial helper unavailable');
    final home = Platform.environment['HOME'];
    if (home == null || home.isEmpty)
      throw const FormatException('Missing user home');
    final process = await Process.start(helper, ['--update-trial-probe-v1'],
        includeParentEnvironment: false,
        runInShell: false,
        environment: {'HOME': home, 'PATH': '/usr/bin:/bin'});
    try {
      final bytes = BytesBuilder(copy: false);
      final out = process.stdout.listen((chunk) {
        if (bytes.length + chunk.length > 8192) {
          process.kill();
        } else {
          bytes.add(chunk);
        }
      });
      final drained = out.asFuture<void>();
      final errors = process.stderr.drain<void>();
      process.stdin.add(utf8.encode(
          jsonEncode({'stage': stage, 'token': token, 'painted': painted})));
      await process.stdin.close().timeout(const Duration(seconds: 3));
      final code = await process.exitCode.timeout(const Duration(seconds: 5));
      await Future.wait([drained, errors]).timeout(const Duration(seconds: 3));
      if (code != 0)
        throw const FormatException('Native update trial rejected');
      final response = jsonDecode(utf8.decode(bytes.takeBytes()));
      if (response is! Map || response.length != 1)
        throw const FormatException('Invalid trial state');
      return switch (response['state']) {
        'waiting' => UpdateTrialState.waiting,
        'accepted' => UpdateTrialState.accepted,
        _ => throw const FormatException('Invalid trial state'),
      };
    } finally {
      process.kill();
    }
  }
}
