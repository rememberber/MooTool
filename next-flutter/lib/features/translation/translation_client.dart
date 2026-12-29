import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import '../http/http_client.dart';
import 'dart:io';

const translationLanguageCodes = [
  'auto',
  'zh-CN',
  'en',
  'yue',
  'wyw',
  'jp',
  'kor',
  'fra',
  'spa',
  'th',
  'ara',
  'ru',
  'pt',
  'de',
  'it',
  'el',
  'nl',
  'pl',
  'bul',
  'est',
  'dan',
  'fin',
  'cs',
  'rom',
  'slo',
  'swe',
  'hu',
  'cht',
  'vie',
];

class TranslationResult {
  TranslationResult(
      {required this.requestId,
      required this.text,
      required this.provider,
      this.fallbackUsed = false});
  final String requestId;
  final String text;
  final String provider;
  final bool fallbackUsed;
}

class TranslationSession {
  String source = '';
  String target = '';
  String sourceLang = 'auto';
  String targetLang = 'zh-CN';
  String provider = 'google';
  String notice = '';
  bool translating = false;
  String requestId = '';
  final List<Map<String, String>> history = [];

  Map<String, Object?>? _legacy;
  bool get hasLegacy => _legacy != null;
  String exportLegacy() =>
      const JsonEncoder.withIndent('  ').convert(_legacy ?? {});
  Map<String, Object?> toJson({bool includeLegacy = true}) => {
        'privacySchema': 2,
        'sourceLang': sourceLang,
        'targetLang': targetLang,
        'provider': 'google',
        if (includeLegacy && _legacy != null) 'frozenLegacy': _legacy,
      };
  void restore(Map<String, Object?> json) {
    source = '';
    target = '';
    history.clear();
    notice = '';
    translating = false;
    requestId = '';
    sourceLang = translationLanguageCodes.contains(json['sourceLang'])
        ? json['sourceLang'] as String
        : 'auto';
    targetLang = translationLanguageCodes.contains(json['targetLang']) &&
            json['targetLang'] != 'auto'
        ? json['targetLang'] as String
        : 'zh-CN';
    provider = 'google';
    _legacy = json['privacySchema'] == 2
        ? (json['frozenLegacy'] is Map
            ? Map<String, Object?>.from(json['frozenLegacy'] as Map)
            : null)
        : json.isNotEmpty
            ? Map<String, Object?>.from(jsonDecode(jsonEncode(json)) as Map)
            : null;
  }
}

class PreparedTranslation {
  PreparedTranslation(
      {required this.text,
      required this.sourceLang,
      required this.targetLang,
      required this.timeoutMs,
      this.proxy}) {
    if (text.trim().isEmpty ||
        text.length > 20000 ||
        utf8.encode(text).length > 64000 ||
        !translationLanguageCodes.contains(sourceLang) ||
        !translationLanguageCodes.contains(targetLang) ||
        targetLang == 'auto')
      throw const FormatException('INVALID_TRANSLATION');
    if (proxy?.enabled == true && httpFindProxy(proxy) == null)
      throw const FormatException('INVALID_PROXY');
  }
  final String text, sourceLang, targetLang;
  final int timeoutMs;
  final HttpProxyConfig? proxy;
  String get route =>
      proxy?.enabled == true ? '${proxy!.host}:${proxy!.port}' : 'DIRECT';
  bool matches(PreparedTranslation other) =>
      text == other.text &&
      sourceLang == other.sourceLang &&
      targetLang == other.targetLang &&
      timeoutMs == other.timeoutMs &&
      route == other.route &&
      proxy?.username == other.proxy?.username &&
      proxy?.password == other.proxy?.password;
}

List<String> splitTranslationText(String text, int maxLength) {
  if (maxLength < 2)
    throw const FormatException('Invalid translation chunk size');
  if (text.length <= maxLength) return [text];
  final chunks = <String>[];
  var offset = 0;
  while (offset < text.length) {
    var end = (offset + maxLength).clamp(0, text.length);
    if (end < text.length) {
      final minimum = offset + (maxLength ~/ 2);
      for (var cursor = end; cursor > minimum; cursor -= 1) {
        if (RegExp(r'[\s.!?。！？,，;；:：]').hasMatch(text[cursor - 1])) {
          end = cursor;
          break;
        }
      }
      if (end > 0 &&
          end < text.length &&
          text.codeUnitAt(end - 1) >= 0xD800 &&
          text.codeUnitAt(end - 1) <= 0xDBFF &&
          text.codeUnitAt(end) >= 0xDC00 &&
          text.codeUnitAt(end) <= 0xDFFF) {
        end -= 1;
      }
    }
    chunks.add(text.substring(offset, end));
    offset = end;
  }
  return chunks;
}

String googleLanguage(String code) {
  const mapped = {
    'wyw': 'lzh',
    'jp': 'ja',
    'kor': 'ko',
    'fra': 'fr',
    'spa': 'es',
    'ara': 'ar',
    'bul': 'bg',
    'est': 'et',
    'dan': 'da',
    'fin': 'fi',
    'rom': 'ro',
    'slo': 'sl',
    'swe': 'sv',
    'cht': 'zh-TW',
    'vie': 'vi',
  };
  if (code.isEmpty) return 'auto';
  return mapped[code] ?? code;
}

class _TranslationJob {
  final client = HttpClient();
  final cancelled = Completer<void>();
  void cancel() {
    if (!cancelled.isCompleted) cancelled.complete();
    client.close(force: true);
  }
}

class TranslationClient {
  TranslationClient({this.fetch});
  final Future<String> Function(Uri uri, int timeoutMs)? fetch;
  final Map<String, _TranslationJob> _active = {};
  void cancel(String requestId) => _active.remove(requestId)?.cancel();
  Future<TranslationResult> translate(
      {required String requestId,
      required String text,
      required String sourceLang,
      required String targetLang,
      int timeoutMs = 10000,
      HttpProxyConfig? proxy}) async {
    final prepared = PreparedTranslation(
        text: text,
        sourceLang: sourceLang,
        targetLang: targetLang,
        timeoutMs: timeoutMs,
        proxy: proxy);
    cancel(requestId);
    final job = _TranslationJob();
    _active[requestId] = job;
    final duration =
        Duration(milliseconds: prepared.timeoutMs.clamp(1000, 120000));
    job.client.connectionTimeout = duration;
    job.client.findProxy = (_) => httpFindProxy(prepared.proxy) ?? 'DIRECT';
    final p = prepared.proxy;
    if (p?.enabled == true && p!.username.isNotEmpty) {
      job.client.authenticateProxy = (host, port, scheme, realm) async {
        if (host.toLowerCase() != p.host.trim().toLowerCase() ||
            port != int.parse(p.port) ||
            scheme.toLowerCase() != 'basic') return false;
        job.client.addProxyCredentials(host, port, realm ?? '',
            HttpClientBasicCredentials(p.username, p.password));
        return true;
      };
    }
    Future<TranslationResult> run() async {
      final parts = <String>[];
      var total = 0;
      for (final chunk in splitTranslationText(prepared.text, 1800)) {
        if (job.cancelled.isCompleted) throw const FormatException('ABORTED');
        final uri =
            Uri.https('translate.googleapis.com', '/translate_a/single', {
          'client': 'gtx',
          'sl': googleLanguage(prepared.sourceLang),
          'tl': googleLanguage(prepared.targetLang),
          'dt': 't',
          'q': chunk
        });
        final body = await (fetch != null
            ? fetch!(uri, timeoutMs)
            : _defaultFetch(job.client, uri));
        if (job.cancelled.isCompleted) throw const FormatException('ABORTED');
        if (body.length > 1024 * 1024)
          throw const FormatException('RESPONSE_TOO_LARGE');
        final decoded = jsonDecode(body);
        if (decoded is! List || decoded.isEmpty || decoded.first is! List)
          throw const FormatException('INVALID_TRANSLATION_RESPONSE');
        final translated = [
          for (final part in decoded.first as List)
            if (part is List && part.isNotEmpty && part.first is String)
              part.first as String
        ].join();
        total += translated.length;
        if (translated.isEmpty || total > 100000)
          throw const FormatException('INVALID_TRANSLATION_RESPONSE');
        parts.add(translated);
      }
      return TranslationResult(
          requestId: requestId, text: parts.join(), provider: 'google');
    }

    try {
      return await Future.any<TranslationResult>([
        run().timeout(duration),
        job.cancelled.future.then<TranslationResult>(
            (_) => throw const FormatException('ABORTED')),
      ]);
    } on TimeoutException {
      job.cancel();
      throw const FormatException('TIMEOUT');
    } on FormatException {
      rethrow;
    } catch (_) {
      throw const FormatException('TRANSLATION_NETWORK_FAILED');
    } finally {
      job.client.close(force: true);
      if (identical(_active[requestId], job)) _active.remove(requestId);
    }
  }

  Future<String> _defaultFetch(HttpClient client, Uri uri) async {
    final request = await client.getUrl(uri);
    request.followRedirects = false;
    request.headers.set('user-agent', 'MooTool Next Flutter');
    final response = await request.close();
    if (response.statusCode < 200 || response.statusCode >= 300)
      throw const FormatException('TRANSLATION_HTTP_FAILED');
    final buffer = BytesBuilder();
    await for (final chunk in response) {
      if (buffer.length + chunk.length > 1024 * 1024)
        throw const FormatException('RESPONSE_TOO_LARGE');
      buffer.add(chunk);
    }
    return utf8.decode(buffer.takeBytes());
  }
}
