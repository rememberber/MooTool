import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:path/path.dart' as p;

import 'runtime_tools.dart';

class RuntimeExecutionService {
  RuntimeExecutionService(this.tempRoot);
  final Directory tempRoot;
  final Map<String, Process> _active = {};
  final Set<String> _cancelled = {};
  final Set<String> _timedOut = {};
  final Set<String> _truncated = {};

  Future<List<RuntimeStatus>> detect({
    String javaPath = '',
    String groovyPath = '',
    String pythonPath = '',
    String nodePath = '',
  }) async {
    final python = pythonPath.isEmpty
        ? (Platform.isWindows ? 'python' : 'python3')
        : pythonPath;
    return [
      await _detect('java', javaPath.isEmpty ? 'java' : javaPath, ['-version']),
      await _detect(
          'groovy', groovyPath.isEmpty ? 'groovy' : groovyPath, ['--version']),
      await _detect('python', python, ['--version']),
      await _detect(
          'node', nodePath.isEmpty ? 'node' : nodePath, ['--version']),
    ];
  }

  Future<RuntimeStatus> _detect(
      String id, String command, List<String> args) async {
    try {
      final resolved = _resolveRuntime(command);
      final proc = await Process.start(resolved, args,
          runInShell: false,
          includeParentEnvironment: false,
          environment: _runtimeEnvironment(Directory.systemTemp.path));
      final outputBuffer = StringBuffer();
      int count = 0;
      Future<void> collect(Stream<List<int>> input) async {
        await for (final chunk in input) {
          count += chunk.length;
          if (count > 65536) {
            proc.kill(ProcessSignal.sigkill);
            throw const FormatException('VERSION_LIMIT');
          }
          outputBuffer.write(utf8.decode(chunk, allowMalformed: true));
        }
      }

      try {
        await Future.wait(
                [collect(proc.stdout), collect(proc.stderr), proc.exitCode])
            .timeout(const Duration(seconds: 3));
      } finally {
        proc.kill(ProcessSignal.sigkill);
      }
      final exitCode = await proc.exitCode;
      final output = outputBuffer.toString().trim().split('\n').first;
      return RuntimeStatus(
          id: id,
          available: exitCode == 0 || output.isNotEmpty,
          command: resolved,
          version: output);
    } catch (_) {
      return RuntimeStatus(id: id, available: false, command: command);
    }
  }

  Future<RuntimeExecutionResult> run({
    required String requestId,
    required String runtime,
    required String code,
    List<String> arguments = const [],
    String workingDirectory = '',
    int timeoutMs = 30000,
    String javaPath = '',
    String groovyPath = '',
    String pythonPath = '',
    String nodePath = '',
    void Function(String stream, String text)? onOutput,
  }) async {
    if (!RegExp(r'^[A-Za-z0-9_-]{8,80}$').hasMatch(requestId)) {
      throw const FormatException('Invalid runtime request id');
    }
    if (!runtimeIds.contains(runtime)) {
      throw FormatException('Unsupported runtime $runtime');
    }
    if (utf8.encode(code).length > maxRuntimeCodeBytes) {
      throw const FormatException('Code exceeds 1 MB limit');
    }
    if (arguments.length > 40 ||
        arguments
            .any((item) => item.length > 1000 || item.contains('\u0000'))) {
      throw const FormatException('Invalid runtime arguments');
    }
    await tempRoot.create(recursive: true);
    if (await FileSystemEntity.type(tempRoot.path, followLinks: false) !=
        FileSystemEntityType.directory)
      throw const FormatException('Unsafe runtime temporary root');
    final directory = await tempRoot.createTemp('run-');
    try {
      final definition = _definition(runtime, directory.path, code,
          javaPath: javaPath,
          groovyPath: groovyPath,
          pythonPath: pythonPath,
          nodePath: nodePath);
      final script = File(definition.file);
      await script.create(exclusive: true);
      if (!Platform.isWindows) {
        final mode = await Process.run('/bin/chmod', ['600', script.path]);
        if (mode.exitCode != 0)
          throw const FormatException('Cannot protect runtime script');
      }
      await script.writeAsString(code, flush: true);
      final cwd = workingDirectory.trim().isEmpty
          ? directory.path
          : Directory(workingDirectory.trim()).resolveSymbolicLinksSync();
      if (!Directory(cwd).existsSync()) {
        throw const FormatException(
            'Runtime working directory is not a directory');
      }
      final args = [...definition.args, ...arguments];
      final started = DateTime.now();
      if (_cancelled.contains(requestId)) {
        throw const FormatException('CANCELLED');
      }
      _timedOut.remove(requestId);
      _truncated.remove(requestId);
      var stdout = '';
      var stderr = '';
      var outputBytes = 0;
      final resolvedCommand = _resolveRuntime(definition.command);
      late Process process;
      process = await Process.start(
        resolvedCommand,
        args,
        workingDirectory: cwd,
        environment: _runtimeEnvironment(directory.path),
        includeParentEnvironment: false,
        runInShell: false,
      );
      _active[requestId] = process;
      if (_cancelled.contains(requestId)) await cancel(requestId);
      final timeout =
          Timer(Duration(milliseconds: timeoutMs.clamp(1000, 120000)), () {
        _timedOut.add(requestId);
        unawaited(cancel(requestId));
      });
      void append(String stream, List<int> chunk) {
        if (_truncated.contains(requestId)) return;
        final remaining = maxRuntimeOutputBytes - outputBytes;
        if (remaining <= 0) {
          _truncated.add(requestId);
          unawaited(cancel(requestId));
          return;
        }
        final used =
            chunk.length > remaining ? chunk.sublist(0, remaining) : chunk;
        final text = utf8.decode(used, allowMalformed: true);
        outputBytes += used.length;
        if (stream == 'stdout') {
          stdout += text;
        } else {
          stderr += text;
        }
        onOutput?.call(stream, text);
        if (chunk.length > remaining) {
          _truncated.add(requestId);
          unawaited(cancel(requestId));
        }
      }

      final stdoutDone = Completer<void>();
      final stderrDone = Completer<void>();
      final stdoutSub = process.stdout.listen(
          (chunk) => append('stdout', chunk),
          onDone: stdoutDone.complete,
          onError: (_) => stdoutDone.complete());
      final stderrSub = process.stderr.listen(
          (chunk) => append('stderr', chunk),
          onDone: stderrDone.complete,
          onError: (_) => stderrDone.complete());
      process.stdin.close();
      final exitCode = await process.exitCode;
      try {
        await Future.wait([stdoutDone.future, stderrDone.future])
            .timeout(const Duration(seconds: 2));
      } on TimeoutException {
        _timedOut.add(requestId);
        await stdoutSub.cancel();
        await stderrSub.cancel();
      } finally {
        timeout.cancel();
      }
      return RuntimeExecutionResult(
        requestId: requestId,
        runtime: runtime,
        command: [resolvedCommand, ...args].join(' '),
        stdout: stdout,
        stderr: stderr,
        exitCode: exitCode,
        durationMs: DateTime.now().difference(started).inMilliseconds,
        timedOut: _timedOut.contains(requestId),
        cancelled: _cancelled.contains(requestId),
        truncated: _truncated.contains(requestId),
      );
    } on ProcessException catch (error) {
      throw FormatException('Unable to start $runtime: ${error.message}');
    } finally {
      _active.remove(requestId);
      _cancelled.remove(requestId);
      _timedOut.remove(requestId);
      _truncated.remove(requestId);
      if (await directory.exists()) {
        await directory.delete(recursive: true);
      }
    }
  }

  Future<bool> cancel(String requestId) async {
    _cancelled.add(requestId);
    final process = _active.remove(requestId);
    if (process == null) return false;
    await _killProcessTree(process.pid);
    process.kill(ProcessSignal.sigterm);
    process.kill(ProcessSignal.sigkill);
    return true;
  }

  Future<void> _killProcessTree(int pid) async {
    if (Platform.isWindows) {
      await Process.run(
          '${Platform.environment['SystemRoot'] ?? r'C:\Windows'}${r'\System32\taskkill.exe'}',
          ['/T', '/F', '/PID', '$pid'],
          includeParentEnvironment: false,
          environment: {
            if (Platform.environment['SystemRoot'] != null)
              'SystemRoot': Platform.environment['SystemRoot']!
          });
      return;
    }
    final children = await Process.run('/usr/bin/pgrep', ['-P', '$pid'],
        includeParentEnvironment: false,
        environment: {'LANG': 'C', 'PATH': '/usr/bin:/bin'});
    for (final line in '${children.stdout}'.split(RegExp(r'\s+'))) {
      final child = int.tryParse(line.trim());
      if (child != null && child > 1) {
        await _killProcessTree(child);
      }
    }
    Process.killPid(pid, ProcessSignal.sigterm);
    Process.killPid(pid, ProcessSignal.sigkill);
  }

  ({String command, List<String> args, String file}) _definition(
      String runtime, String directory, String code,
      {String javaPath = '',
      String groovyPath = '',
      String pythonPath = '',
      String nodePath = ''}) {
    if (runtime == 'java') {
      final match = RegExp(
              r'\bpublic\s+(?:(?:abstract|final|sealed|non-sealed)\s+)*(?:class|record|interface|enum)\s+([A-Za-z_$][\w$]*)')
          .firstMatch(code);
      final name = match?[1] ?? 'Main';
      final file = p.join(directory, '$name.java');
      return (
        command: javaPath.isEmpty ? 'java' : javaPath,
        args: [file],
        file: file
      );
    }
    if (runtime == 'groovy') {
      final file = p.join(directory, 'main.groovy');
      return (
        command: groovyPath.isEmpty ? 'groovy' : groovyPath,
        args: [file],
        file: file
      );
    }
    if (runtime == 'python') {
      final file = p.join(directory, 'main.py');
      return (
        command: pythonPath.isEmpty
            ? (Platform.isWindows ? 'python' : 'python3')
            : pythonPath,
        args: ['-u', file],
        file: file
      );
    }
    final file = p.join(directory, 'main.mjs');
    return (
      command: nodePath.isEmpty ? 'node' : nodePath,
      args: [file],
      file: file
    );
  }

  /// Resolve a configured executable or a known runtime name to an actual
  /// absolute file before launching with the minimal environment. On Windows,
  /// Python/Java/Node commonly live outside System32. Do not forward the user's
  /// whole PATH or allow shell scripts/relative working-directory commands.
  String _resolveRuntime(String command) {
    bool executable(String candidate) {
      if (!p.isAbsolute(candidate)) return false;
      if (Platform.isWindows && p.extension(candidate).toLowerCase() != '.exe')
        return false;
      return FileSystemEntity.typeSync(candidate, followLinks: true) ==
          FileSystemEntityType.file;
    }

    if (p.isAbsolute(command)) {
      if (executable(command)) return command;
      throw const FormatException('Configured runtime executable not found');
    }
    if (!['java', 'groovy', 'python', 'python3', 'node'].contains(command)) {
      throw const FormatException(
          'Runtime executable must be an absolute path');
    }
    final separator = Platform.isWindows ? ';' : ':';
    final minimal = _runtimeEnvironment(Directory.systemTemp.path)['PATH']!;
    final userPath = Platform.environment.entries
        .where((e) => e.key.toUpperCase() == 'PATH')
        .map((e) => e.value)
        .join(separator);
    final directories = (minimal + separator + userPath)
        .split(separator)
        .take(128)
        .map((v) => v.trim())
        .where((v) => v.isNotEmpty && p.isAbsolute(v));
    final name = Platform.isWindows ? '$command.exe' : command;
    for (final directory in directories) {
      final candidate = p.join(directory, name);
      if (executable(candidate)) return candidate;
    }
    throw FormatException(
        'Runtime executable $command not found; configure its absolute path');
  }

  Map<String, String> _runtimeEnvironment(String temporary) {
    const allowed = [
      'SystemRoot',
      'WINDIR',
      'LANG',
      'LC_ALL',
      'JAVA_HOME',
      'GROOVY_HOME'
    ];
    return {
      for (final key in allowed)
        if (Platform.environment[key] != null) key: Platform.environment[key]!,
      'PATH': Platform.isWindows
          ? r'C:\Windows\System32;C:\Windows'
          : '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',
      if (Platform.isWindows) 'USERPROFILE': temporary else 'HOME': temporary,
      'TMPDIR': temporary,
      'TMP': temporary,
      'TEMP': temporary,
    };
  }
}
