import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:path/path.dart' as p;
import '../../app/app_paths.dart';

class UpdateRecoveryRequired implements Exception {
  UpdateRecoveryRequired(this.detail);
  final String detail;
  @override
  String toString() => 'Interrupted or unverifiable update; recovery required';
}

/// The native helper verifies the exact bundled parent and that its PID
/// owns both stable and compatibility fcntl locks before inspecting any
/// journal. Only call this while the default profile's writer locks are held.
class UpdateMaintenance {
  static Future<bool> applies(AppPaths paths) async {
    if (!Platform.isMacOS || !await paths.productFile.exists()) return false;
    final defaultRoot = AppPaths.defaultDataRoot();
    if (!await defaultRoot.exists()) return false;
    return await paths.dataRoot.resolveSymbolicLinks() ==
        await defaultRoot.resolveSymbolicLinks();
  }

  static Future<void> check(AppPaths paths) async {
    if (!await applies(paths)) return;
    final helper = p.join(
        p.dirname(Platform.resolvedExecutable), 'mootool-flutter-pdf-helper');
    final home = Platform.environment['HOME'];
    if (home == null ||
        home.isEmpty ||
        FileSystemEntity.typeSync(helper, followLinks: false) !=
            FileSystemEntityType.file) {
      throw UpdateRecoveryRequired(
          'Trusted native maintenance helper unavailable. Original data retained.');
    }
    Process? process;
    try {
      process = await Process.start(helper, ['--update-maintenance-v1'],
          includeParentEnvironment: false,
          runInShell: false,
          environment: {'HOME': home, 'PATH': '/usr/bin:/bin'});
      final result = BytesBuilder(copy: false);
      var oversized = false;
      final output = process.stdout.listen((chunk) {
        if (result.length + chunk.length > 8192) {
          oversized = true;
          process?.kill();
        } else {
          result.add(chunk);
        }
      }).asFuture<void>();
      final err = process.stderr.drain<void>();
      await process.stdin.close();
      final code = await process.exitCode.timeout(const Duration(seconds: 20));
      await Future.wait([output, err]).timeout(const Duration(seconds: 2));
      if (code != 0 || oversized)
        throw UpdateRecoveryRequired(
            'Native maintenance could not verify the writer locks and update journals.');
      final reply = jsonDecode(utf8.decode(result.takeBytes()));
      if (reply is! Map || reply.length != 2)
        throw UpdateRecoveryRequired('Invalid native maintenance response.');
      switch (reply['state']) {
        case 'ready':
        case 'unsupported':
          return;
        case 'recovery_required':
          throw UpdateRecoveryRequired(reply['detail'] is String
              ? reply['detail'] as String
              : 'An interrupted update retained both copies.');
        default:
          throw UpdateRecoveryRequired('Unknown native maintenance state.');
      }
    } on UpdateRecoveryRequired {
      rethrow;
    } catch (_) {
      throw UpdateRecoveryRequired(
          'Native maintenance did not finish. Original files were retained.');
    } finally {
      process?.kill();
    }
  }
}
