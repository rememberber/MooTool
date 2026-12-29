import 'dart:async';
import 'dart:isolate';
import '../crypto/crypto_engine.dart';
import '../crypto/rsa_engine.dart';
import '../regex/regex_engine.dart';
import '../protobuf/protobuf_engine.dart';
import '../cron/cron_engine.dart';

/// CPU-bound private work with a frozen request. The owning widget can cancel,
/// or discard a result after changing tools. No platform plugins or I/O here.
void _worker((SendPort, String, Map<String, String>) request) {
  final (port, op, args) = request;
  String arg(String key, [String fallback = '']) => args[key] ?? fallback;
  try {
    final engine = CryptoEngine();
    final options = RegexOptions(
        global: arg('global', 'true') == 'true',
        ignoreCase: arg('ignoreCase') == 'true',
        multiline: arg('multiline') == 'true',
        dotAll: arg('dotAll') == 'true');
    final regex = RegexEngine(), proto = ProtobufEngine();
    final output = switch (op) {
      'match' => regex
          .matchRegex(arg('pattern'), arg('source'), options)
          .map((h) => '${h.index}: ${h.value} ${h.groups}')
          .join('\n'),
      'replace' => regex.replaceRegex(
          arg('pattern'), arg('source'), arg('replacement'), options),
      'encrypt' => arg('algorithm') == 'AES-GCM'
          ? engine.encryptAuthenticated(arg('source'), arg('key'))
          : engine.symmetricEncrypt(
              arg('algorithm'), arg('source'), arg('key')),
      'decrypt' => arg('algorithm') == 'AES-GCM'
          ? engine.decryptAuthenticated(arg('source'), arg('key'))
          : engine.symmetricDecrypt(
              arg('algorithm'), arg('source'), arg('key')),
      'digest' => engine.digestText(arg('algorithm'), arg('source')),
      'encode' => engine.encodeBase(arg('algorithm'), arg('source')),
      'decode' => engine.decodeBase(arg('algorithm'), arg('source')),
      'random' => switch (arg('algorithm')) {
          'UUID' => engine.randomUuid(),
          'digits' => engine.randomDigits(int.parse(arg('length', '24'))),
          'string' => engine.randomString(int.parse(arg('length', '24'))),
          _ => engine.randomPassword(int.parse(arg('length', '24')))
        },
      'rsa-generate' =>
        RsaToolEngine().generate(int.parse(arg('bits', '2048'))),
      'rsa-sign' => RsaToolEngine().sign(arg('source'), arg('pem')),
      'rsa-verify' =>
        RsaToolEngine().verify(arg('source'), arg('pem'), arg('signature'))
            ? 'VALID'
            : 'INVALID',
      'wire' => proto.decodeWire(arg('source'), arg('format', 'Hex')),
      'proto-encode' => proto.jsonToProtobuf(
          arg('schema'), arg('message'), arg('source'), arg('format', 'Hex')),
      'proto-decode' => proto.protobufToJson(
          arg('schema'), arg('message'), arg('source'), arg('format', 'Hex')),
      'proto-convert' => proto.convertBinary(
          arg('source'), arg('format', 'Hex'), arg('to', 'Base64')),
      'cron' => CronEngine()
          .nextCronRuns(arg('source'), arg('zone', 'UTC'),
              count: 10,
              dialect: arg('dialect') == 'unix'
                  ? CronDialect.unix
                  : CronDialect.quartz)
          .join('\n'),
      _ => throw const FormatException('Unknown local operation.'),
    };
    if (output.length > 2 * 1024 * 1024)
      throw const FormatException('Result exceeds limit.');
    port.send((true, output));
  } catch (error) {
    // Do not echo user-provided input/key in implementation errors.
    final raw = error is FormatException
        ? error.message.toString()
        : 'Local processing failed.';
    port.send((false, raw.length > 200 ? raw.substring(0, 200) : raw));
  }
}

class LocalJob {
  LocalJob({this.timeout = const Duration(seconds: 12)});
  final Duration timeout;
  final ReceivePort _port = ReceivePort();
  Isolate? _isolate;
  bool _cancelled = false, _finished = false;
  Future<String> run(String operation, Map<String, String> args) async {
    try {
      if (args.values.any((v) => v.length > 2 * 1024 * 1024))
        throw const FormatException('Local input exceeds limit.');
      _isolate = await Isolate.spawn(
          _worker, (_port.sendPort, operation, Map<String, String>.of(args)),
          onError: _port.sendPort,
          onExit: _port.sendPort,
          errorsAreFatal: true);
      if (_cancelled) _isolate!.kill(priority: Isolate.immediate);
      final reply = await _port.first.timeout(timeout);
      if (_cancelled) throw const FormatException('Cancelled.');
      if (reply is! (bool, String))
        throw const FormatException('Worker stopped.');
      if (!reply.$1) throw FormatException(reply.$2);
      return reply.$2;
    } on TimeoutException {
      throw const FormatException(
          'Operation timed out; input or expression is too expensive.');
    } finally {
      _finished = true;
      _isolate?.kill(priority: Isolate.immediate);
      _port.close();
    }
  }

  void cancel() {
    if (_finished || _cancelled) return;
    _cancelled = true;
    _isolate?.kill(priority: Isolate.immediate);
    _port.sendPort.send(null);
  }
}
