import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;
import '../../app/app_paths.dart';
import '../../app/product.dart';
import 'signed_update_service.dart';
import 'update_models.dart';

/// Private native handoff preparation. The UI must not call this until
/// independent install acceptance gates are complete, all jobs are idle,
/// detached editors are docked, and user has explicitly approved restart.
class UpdateInstallClient {
  UpdateInstallClient(this.paths, this.service);
  final AppPaths paths;
  final SignedUpdateService service;
  bool _cancelled = false;
  Process? _prepareChild;
  final Completer<void> _cancelSignal = Completer<void>();
  void cancel() {
    _cancelled = true;
    _prepareChild?.kill();
    if (!_cancelSignal.isCompleted) _cancelSignal.complete();
  }

  void _checkCancelled() {
    if (_cancelled) throw const FormatException('Restart cancelled');
  }

  Future<UpdateInstallSession> prepare(
      UpdateDownload candidate, File file, String newVersion) async {
    if (!Platform.isMacOS ||
        !service.trustedChannelConfigured ||
        candidate.packageType != 'app_zip' ||
        candidate.signedEnvelope == null) {
      throw const FormatException('Automatic update is not configured');
    }
    _checkCancelled();
    await service.revalidate(candidate, Product.version);
    _checkCancelled();
    final directory = Directory(p.dirname(file.path));
    final cacheLeaf = p.basename(directory.path);
    final cacheRoot = await paths.updatesDir.resolveSymbolicLinks();
    if (!RegExp(r'^verified-[A-Za-z0-9_-]+$').hasMatch(cacheLeaf) ||
        p.basename(file.path) != candidate.fileName ||
        FileSystemEntity.typeSync(directory.path, followLinks: false) !=
            FileSystemEntityType.directory ||
        p.dirname(await directory.resolveSymbolicLinks()) != cacheRoot) {
      throw const FormatException('Invalid verified native update cache');
    }
    final embedded = p.join(
        p.dirname(Platform.resolvedExecutable), 'mootool-flutter-pdf-helper');
    final home = Platform.environment['HOME'];
    if (home == null ||
        home.isEmpty ||
        FileSystemEntity.typeSync(embedded, followLinks: false) !=
            FileSystemEntityType.file) {
      throw const FormatException('Trusted installed helper unavailable');
    }
    final reply = await _prepare(embedded, home,
        {'envelope': candidate.signedEnvelope!, 'cache_leaf': cacheLeaf});
    final allowed = {
      'helper',
      'parent_pid',
      'nonce',
      'old_version',
      'new_version',
      'profile',
      'installed_leaf',
      'helper_sha',
      'cache_leaf'
    };
    if (reply.keys.toSet().difference(allowed).isNotEmpty ||
        allowed.difference(reply.keys.toSet()).isNotEmpty ||
        reply['parent_pid'] != pid ||
        reply['old_version'] != Product.version ||
        reply['new_version'] != newVersion ||
        reply['cache_leaf'] != cacheLeaf ||
        reply['profile'] != await paths.dataRoot.resolveSymbolicLinks()) {
      throw const FormatException('Native helper plan identity changed');
    }
    final helper = reply['helper'],
        sha = reply['helper_sha'],
        nonce = reply['nonce'],
        installed = reply['installed_leaf'];
    if (helper is! String ||
        !p.isAbsolute(helper) ||
        p.basename(helper) != 'flutter-installer-helper' ||
        sha is! String ||
        !RegExp(r'^[0-9a-f]{64}$').hasMatch(sha) ||
        nonce is! String ||
        !RegExp(r'^[0-9a-f]{64}$').hasMatch(nonce) ||
        installed is! String ||
        p.basename(installed) != installed ||
        !installed.endsWith('.app')) {
      throw const FormatException('Invalid copied native helper');
    }
    final myApp =
        Directory(p.dirname(p.dirname(p.dirname(Platform.resolvedExecutable))));
    final stage = Directory(p.dirname(helper));
    if (p.basename(myApp.path) != installed ||
        !p.basename(stage.path).startsWith('.mootool-flutter-helper-') ||
        FileSystemEntity.typeSync(stage.path, followLinks: false) !=
            FileSystemEntityType.directory ||
        FileSystemEntity.typeSync(helper, followLinks: false) !=
            FileSystemEntityType.file ||
        p.dirname(await stage.resolveSymbolicLinks()) !=
            await myApp.parent.resolveSymbolicLinks() ||
        (await stage.stat()).mode & 0x3f != 0) {
      throw const FormatException(
          'Copied helper escaped private installation staging');
    }
    final helperFile = File(helper);
    final size = await helperFile.length();
    if (size < 1 ||
        size > 64 * 1024 * 1024 ||
        (await sha256.bind(helperFile.openRead()).first).toString() != sha) {
      throw const FormatException('Copied native helper SHA-256 mismatch');
    }
    final plan = {
      for (final key in allowed.where((key) => key != 'helper'))
        key: reply[key],
      'envelope': candidate.signedEnvelope!
    };
    _checkCancelled();
    final pending = await UpdateInstallSession._start(
        helper, home, plan, nonce, _cancelSignal.future);
    if (_cancelled) {
      await pending.abort();
      throw const FormatException('Restart cancelled');
    }
    return pending;
  }

  Future<Map<String, Object?>> _prepare(
      String executable, String home, Map<String, Object?> request) async {
    final process = await Process.start(executable, ['--update-prepare-v1'],
        runInShell: false,
        includeParentEnvironment: false,
        environment: {'HOME': home, 'PATH': '/usr/bin:/bin'});
    try {
      _prepareChild = process;
      _checkCancelled();
      final bytes = BytesBuilder(copy: false);
      var oversized = false;
      final output = process.stdout.listen((chunk) {
        if (bytes.length + chunk.length > 8192) {
          oversized = true;
          process.kill();
        } else {
          bytes.add(chunk);
        }
      });
      final drained = output.asFuture<void>();
      final errors = process.stderr.drain<void>();
      process.stdin.add(utf8.encode(jsonEncode(request)));
      await process.stdin.close().timeout(const Duration(seconds: 5));
      final code = await process.exitCode.timeout(const Duration(seconds: 20));
      await Future.wait([drained, errors]).timeout(const Duration(seconds: 5));
      if (code != 0 || oversized)
        throw const FormatException('Native signed update preparation failed');
      final parsed = jsonDecode(utf8.decode(bytes.takeBytes()));
      if (parsed is! Map<String, dynamic>)
        throw const FormatException('Invalid native plan response');
      return Map<String, Object?>.from(parsed);
    } finally {
      _prepareChild = null;
      process.kill();
    }
  }
}

/// Acknowledged private helper pipe. Abort leaves old process running, and
/// closing a pipe alone never authorizes installation. Commit must be
/// followed by normal app quit, only after all app persistence has succeeded.
class UpdateInstallSession {
  UpdateInstallSession._(
      this._process, this._nonce, this._stdout, this._stderr);
  final Process _process;
  final String _nonce;
  final StreamSubscription<List<int>> _stdout;
  final Future<void> _stderr;
  bool _closed = false;

  static Future<UpdateInstallSession> _start(String helper, String home,
      Map<String, Object?> plan, String nonce, Future<void> cancelled) async {
    final raw = utf8.encode(jsonEncode(plan));
    if (raw.isEmpty || raw.length > 128 * 1024)
      throw const FormatException('Update plan exceeds bound');
    final child = await Process.start(helper, ['--update-handoff-v1'],
        runInShell: false,
        includeParentEnvironment: false,
        environment: {'HOME': home, 'PATH': '/usr/bin:/bin'});
    final ack = Completer<void>(), bytes = BytesBuilder(copy: false);
    final err = child.stderr.drain<void>();
    final out = child.stdout.listen((chunk) {
      if (ack.isCompleted) {
        if (chunk.isNotEmpty) child.kill();
        return;
      }
      if (bytes.length + chunk.length > 64) {
        ack.completeError(
            const FormatException('Invalid helper acknowledgement'));
        return;
      }
      bytes.add(chunk);
      if (bytes.length == 64) {
        if (utf8.decode(bytes.takeBytes(), allowMalformed: true) == nonce) {
          ack.complete();
        } else {
          ack.completeError(const FormatException('Helper nonce mismatch'));
        }
      }
    }, onError: (Object e) {
      if (!ack.isCompleted) ack.completeError(e);
    }, onDone: () {
      if (!ack.isCompleted)
        ack.completeError(const FormatException('Native helper exited early'));
    });
    final acknowledged = Future.any<void>([
      ack.future,
      cancelled
          .then<void>((_) => throw const FormatException("Restart cancelled"))
    ]);
    try {
      final len = ByteData(4)..setUint32(0, raw.length, Endian.big);
      child.stdin.add(ascii.encode('MFLUP001'));
      child.stdin.add(len.buffer.asUint8List());
      child.stdin.add(raw);
      await child.stdin.flush().timeout(const Duration(seconds: 5));
      await acknowledged.timeout(const Duration(seconds: 20));
      return UpdateInstallSession._(child, nonce, out, err);
    } catch (_) {
      child.kill();
      await out.cancel();
      try {
        await child.stdin.close();
      } catch (_) {}
      try {
        await child.exitCode.timeout(const Duration(seconds: 3));
      } catch (_) {}
      rethrow;
    }
  }

  Future<void> abort() async {
    if (_closed) return;
    _closed = true;
    _process.kill();
    await _stdout.cancel();
    try {
      await _process.stdin.close();
    } catch (_) {}
    try {
      await Future.wait([_process.exitCode, _stderr])
          .timeout(const Duration(seconds: 3));
    } catch (_) {}
  }

  Future<void> commitAndExitHandoff() async {
    if (_closed) throw StateError('Update session already closed');
    try {
      _process.stdin.add(ascii.encode(_nonce));
      await _process.stdin.flush().timeout(const Duration(seconds: 2));
      await _process.stdin.close().timeout(const Duration(seconds: 2));
      _closed = true;
      // Keep the native helper alive. It independently waits for actual
      // Flutter parent exit before taking its profile writer lock.
    } catch (_) {
      await abort();
      rethrow;
    }
  }
}
