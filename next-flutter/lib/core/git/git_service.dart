import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:path/path.dart' as p;

class GitException implements Exception {
  GitException(this.message);
  final String message;
  @override
  String toString() => message;
}

class GitStatus {
  GitStatus(
      {required this.available,
      this.repository = false,
      this.branch = '',
      this.ahead = 0,
      this.behind = 0,
      this.changes = const [],
      this.conflicted = const [],
      this.remote = ''});
  final bool available, repository;
  final String branch, remote;
  final int ahead, behind;
  final List<String> changes, conflicted;
}

/// Local vault Git uses an explicit executable, narrow environment, no
/// hooks/filters, no interactive credentials and path-limited commits. A
/// repository must live directly in its designated vault. No auto network.
class GitService {
  String? _executable() {
    final candidates = Platform.isWindows
        ? [
            for (final key in ['ProgramFiles', 'ProgramFiles(x86)'])
              if (Platform.environment[key] != null)
                p.join(Platform.environment[key]!, 'Git', 'cmd', 'git.exe')
          ]
        : ['/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git'];
    for (final path in candidates) {
      if (File(path).existsSync()) return path;
    }
    return null;
  }

  Future<bool> available() async {
    final executable = _executable();
    if (executable == null) return false;
    try {
      return (await _run(Directory.systemTemp, ['--version'], allowFail: true))
              .exitCode ==
          0;
    } catch (_) {
      return false;
    }
  }

  Future<String> _root(Directory vault) async {
    if (await FileSystemEntity.type(vault.path, followLinks: false) !=
        FileSystemEntityType.directory)
      throw GitException('Vault is not a regular local directory');
    return p.normalize(await vault.resolveSymbolicLinks());
  }

  Future<bool> _repository(Directory vault) async {
    final root = await _root(vault);
    final git = Directory(p.join(root, '.git'));
    final type = await FileSystemEntity.type(git.path, followLinks: false);
    if (type == FileSystemEntityType.notFound) return false;
    if (type != FileSystemEntityType.directory)
      throw GitException('Linked Git worktrees are not supported');
    var entries = 0;
    Future<void> check(Directory dir, int depth) async {
      if (depth > 40) throw GitException('Git metadata nesting exceeds limits');
      await for (final item in dir.list(followLinks: false)) {
        if (++entries > 50000)
          throw GitException('Git metadata entry limit exceeded');
        final kind = await FileSystemEntity.type(item.path, followLinks: false);
        if (kind == FileSystemEntityType.directory) {
          await check(Directory(item.path), depth + 1);
        } else if (kind != FileSystemEntityType.file) {
          throw GitException('Linked or special Git metadata is not supported');
        }
      }
    }

    await check(git, 0);
    final config = File(p.join(git.path, 'config'));
    if (await FileSystemEntity.type(config.path, followLinks: false) !=
            FileSystemEntityType.file ||
        await config.length() > 128 * 1024)
      throw GitException('Invalid local Git configuration');
    // Git may execute configured filters, fsmonitor, signing programs, includes
    // or external drivers. Do not invoke an untrusted local configuration.
    final raw = await config.readAsString();
    final unsafeSection = RegExp(
        r'^\s*\[\s*(?:include(?:if)?|filter|alias|credential|gpg|diff|merge)(?:\s|["\]])',
        caseSensitive: false,
        multiLine: true);
    final unsafeKey = RegExp(
        r'^\s*(?:worktree|fsmonitor|hookspath|attributesfile|sshcommand|askpass|signingkey|gpgsign|alternates)\s*=',
        caseSensitive: false,
        multiLine: true);
    if (unsafeSection.hasMatch(raw) || unsafeKey.hasMatch(raw))
      throw GitException(
          'Repository has executable or external Git configuration; use Git directly after review');
    for (final relative in [
      'objects/info/alternates',
      'objects/info/http-alternates',
      'commondir',
      'gitdir'
    ]) {
      if (await FileSystemEntity.type(p.join(git.path, relative),
              followLinks: false) !=
          FileSystemEntityType.notFound)
        throw GitException(
            'Repository uses external object or worktree storage');
    }
    final result = await _run(vault, ['rev-parse', '--show-toplevel']);
    final top = p.normalize(result.stdout.toString().trim());
    if (top != root)
      throw GitException('Repository is not rooted in this vault');
    return true;
  }

  Future<GitStatus> status(Directory vault) async {
    if (!await available()) return GitStatus(available: false);
    if (!await _repository(vault)) return GitStatus(available: true);
    final branch = (await _run(vault, ['symbolic-ref', '--short', '-q', 'HEAD'],
            allowFail: true))
        .stdout
        .toString()
        .trim();
    final raw = (await _run(vault,
            ['status', '--porcelain=v1', '-z', '--untracked-files=normal']))
        .stdout
        .toString();
    final changes = <String>[], conflicts = <String>[];
    final parts = raw.split('\u0000');
    for (var i = 0; i < parts.length; i++) {
      final line = parts[i];
      if (line.length < 3) continue;
      final indicator = line.substring(0, 2);
      final name = line.substring(3);
      changes.add(name);
      if (['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'].contains(indicator))
        conflicts.add(name);
      if (indicator.contains('R') || indicator.contains('C'))
        i++; // previous name follows in -z mode
    }
    final remote =
        await _run(vault, ['remote', 'get-url', 'origin'], allowFail: true);
    String shown = '';
    if (remote.exitCode == 0) {
      final uri = Uri.tryParse(remote.stdout.toString().trim());
      if (uri != null && uri.scheme == 'https' && uri.host.isNotEmpty)
        shown = uri.replace(userInfo: '', query: '', fragment: '').toString();
      else
        shown = 'Unsupported remote';
    }
    return GitStatus(
        available: true,
        repository: true,
        branch: branch,
        changes: changes,
        conflicted: conflicts,
        remote: shown);
  }

  Future<void> init(Directory vault) async {
    await vault.create(recursive: true);
    await _root(vault);
    if (await _repository(vault)) return;
    await _run(vault, ['init', '--template=']);
  }

  void _assertSafeRemote(String url) {
    final uri = Uri.tryParse(url);
    if (uri == null ||
        uri.scheme != 'https' ||
        uri.host.isEmpty ||
        uri.userInfo.isNotEmpty ||
        uri.hasQuery ||
        uri.hasFragment ||
        uri.path.isEmpty ||
        url.contains(RegExp(r'[\s\x00-\x1f]')))
      throw GitException(
          'Use an HTTPS remote URL without embedded credentials');
  }

  Future<void> addRemote(Directory vault, String url) async {
    _assertSafeRemote(url);
    if (!await _repository(vault))
      throw GitException('Initialize this vault first');
    final current =
        await _run(vault, ['remote', 'get-url', 'origin'], allowFail: true);
    await _run(vault, [
      'remote',
      if (current.exitCode == 0) 'set-url' else 'add',
      'origin',
      url
    ]);
  }

  Future<void> commitAll(Directory vault, String message,
      {required List<String> paths}) async {
    if (message.trim().isEmpty || message.length > 1000)
      throw GitException('Enter a commit message up to 1,000 characters');
    if (!await _repository(vault))
      throw GitException('Initialize this vault first');
    if (paths.isEmpty || paths.length > 2000)
      throw GitException('No eligible files or too many files');
    final root = await _root(vault);
    final checked = <String>[];
    for (final path in paths.toSet()) {
      final clean = path.replaceAll('\\', '/');
      final parts = clean.split('/');
      if (p.isAbsolute(path) ||
          parts.any((part) => part.isEmpty || part == '.' || part == '..') ||
          path.contains('\u0000') ||
          parts.any((v) => v == '.git' || v.endsWith('.prev')))
        throw GitException('Invalid vault Git path');
      final full = p.joinAll([root, ...parts]);
      if (await FileSystemEntity.type(full, followLinks: false) !=
              FileSystemEntityType.file ||
          !p.isWithin(root, await File(full).resolveSymbolicLinks()))
        throw GitException('Vault Git path is not a regular contained file');
      checked.add(clean);
    }
    await _run(vault, ['add', '--', ...checked]);
    // --only avoids collecting other pre-staged files, including user files.
    await _run(vault,
        ['commit', '--only', '--no-gpg-sign', '-m', message, '--', ...checked]);
  }

  Future<void> _network(Directory vault, List<String> command) async {
    if (!await _repository(vault))
      throw GitException('Initialize this vault first');
    final remote = (await _run(vault, ['remote', 'get-url', 'origin']))
        .stdout
        .toString()
        .trim();
    _assertSafeRemote(remote);
    await _run(vault, command, timeout: const Duration(seconds: 30));
  }

  Future<void> fetch(Directory vault) => _network(vault, ['fetch', 'origin']);
  Future<void> pull(Directory vault) =>
      _network(vault, ['pull', '--ff-only', 'origin']);
  Future<void> push(Directory vault) => _network(vault, ['push', 'origin']);
  Future<void> abort(Directory vault) async {
    if (!await _repository(vault))
      throw GitException('Not a local vault repository');
    await _run(vault, ['merge', '--abort'], allowFail: true);
    await _run(vault, ['rebase', '--abort'], allowFail: true);
  }

  Future<void> _checkout(
      Directory vault, String path, List<String> action) async {
    if (!await _repository(vault) ||
        p.isAbsolute(path) ||
        p.normalize(path) != path ||
        p.split(path).contains('..')) throw GitException('Invalid vault path');
    await _run(vault, ['checkout', ...action, '--', path]);
  }

  Future<void> checkoutOurs(Directory vault, String path) =>
      _checkout(vault, path, ['--ours']);
  Future<void> checkoutTheirs(Directory vault, String path) =>
      _checkout(vault, path, ['--theirs']);
  Future<void> discard(Directory vault, String path) =>
      _checkout(vault, path, []);
  Future<List<String>> log(Directory vault) async {
    if (!await _repository(vault)) return [];
    final result = await _run(
        vault, ['log', '-n', '20', '--pretty=format:%h %s'],
        allowFail: true);
    return result.exitCode != 0
        ? []
        : [
            for (final line in result.stdout.toString().split('\n'))
              if (line.trim().isNotEmpty) line
          ];
  }

  Future<ProcessResult> _run(Directory vault, List<String> args,
      {bool allowFail = false,
      Duration timeout = const Duration(seconds: 12)}) async {
    final executable = _executable();
    if (executable == null) throw GitException('Git executable is unavailable');
    final hooks = await Directory.systemTemp.createTemp('mootool-empty-hooks-');
    Process? process;
    try {
      final empty = Platform.isWindows ? 'NUL' : '/dev/null';
      process = await Process.start(
          executable,
          [
            '-c',
            'core.hooksPath=${hooks.path}',
            '-c',
            'core.fsmonitor=false',
            '-c',
            'commit.gpgSign=false',
            '-c',
            'protocol.ext.allow=never',
            '-c',
            'protocol.file.allow=never',
            ...args
          ],
          workingDirectory: vault.path,
          includeParentEnvironment: false,
          environment: {
            'LC_ALL': 'C', 'PATH': p.dirname(executable),
            'GIT_CONFIG_NOSYSTEM': '1',
            'GIT_CONFIG_GLOBAL': empty, 'GIT_CONFIG_SYSTEM': empty,
            'GIT_CONFIG_COUNT': '0',
            'GIT_TERMINAL_PROMPT': '0', 'GIT_OPTIONAL_LOCKS': '0',
            'GIT_LITERAL_PATHSPECS': '1', 'GIT_ATTR_NOSYSTEM': '1',
            // Local commits have an honest app identity, no unrelated global config.
            'GIT_AUTHOR_NAME': 'MooTool local vault',
            'GIT_AUTHOR_EMAIL': 'mootool@local.invalid',
            'GIT_COMMITTER_NAME': 'MooTool local vault',
            'GIT_COMMITTER_EMAIL': 'mootool@local.invalid',
            if (Platform.isWindows &&
                Platform.environment['SystemRoot'] != null)
              'SystemRoot': Platform.environment['SystemRoot']!,
          });
      final child = process;
      Future<String> bounded(Stream<List<int>> stream) async {
        final output = <int>[];
        await for (final chunk in stream) {
          if (output.length + chunk.length > 1024 * 1024) {
            child.kill(ProcessSignal.sigkill);
            throw GitException('Git output limit exceeded');
          }
          output.addAll(chunk);
        }
        return utf8.decode(output, allowMalformed: true);
      }

      final values = await Future.wait<Object>(
              [bounded(child.stdout), bounded(child.stderr), child.exitCode])
          .timeout(timeout, onTimeout: () {
        child.kill(ProcessSignal.sigkill);
        throw GitException('Git operation timed out');
      });
      final result =
          ProcessResult(child.pid, values[2] as int, values[0], values[1]);
      if (!allowFail && result.exitCode != 0)
        throw GitException(result.stderr.toString().trim().isEmpty
            ? result.stdout.toString().trim()
            : result.stderr.toString().trim());
      return result;
    } finally {
      process?.kill();
      if (await hooks.exists()) await hooks.delete(recursive: true);
    }
  }
}
