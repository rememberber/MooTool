import 'dart:convert';
import 'http_models.dart';

/// New templates contain the exact origin and method only, never request
/// path/query, body, cookie, credential/headers or response contents. Legacy
/// data remains frozen for explicit local recovery, not a sendable draft.
class HttpSession {
  HttpSession() : draft = emptyDraft();
  HttpRequestDraft draft;
  HttpResponseResult? response;
  final List<SavedHttpRequest> collection = [];
  Map<String, Object?>? _legacy;
  List<Object?> _legacyHistory = [];
  String search = '';
  String requestTab = 'params';
  String responseTab = 'body';
  bool sending = false;
  bool historyOpen = false;
  bool curlOpen = false;
  bool followSameOrigin = false;
  bool allowRemoteCleartext = false;
  String curlText = '';
  String notice = '';
  String activeRequestId = '';
  int timeoutMs = 30000;
  double collectionWidth = 240;

  static HttpRequestDraft emptyDraft() => HttpRequestDraft(name: 'Untitled');
  bool get hasLegacy => _legacy != null || _legacyHistory.isNotEmpty;
  int get legacyCount =>
      (_legacy?['collection'] is List
          ? (_legacy!['collection'] as List).length
          : 0) +
      _legacyHistory.length;
  void preserveLegacyHistory(Iterable<Object?> entries) {
    _legacyHistory.addAll(entries.map((v) => jsonDecode(jsonEncode(v))));
  }

  /// Explicit migration creates new safe templates, retaining the legacy
  /// bytes until a separate explicit forget action. Never materialize its
  /// request/response payload in the current tools or normal history views.
  int importLegacyTemplates() {
    final entries = _legacy?['collection'];
    if (entries is! List) return 0;
    int count = 0;
    for (final entry in entries.take(200)) {
      if (collection.length >= 200) break;
      if (entry is! Map || entry['request'] is! Map) continue;
      try {
        final old = HttpRequestDraft.fromJson(
            Map<String, Object?>.from(entry['request'] as Map));
        final clean = safeTemplate(old);
        if (collection.any((c) =>
            c.request.url == clean.url && c.request.method == clean.method))
          continue;
        clean.id =
            'legacy-template-${DateTime.now().microsecondsSinceEpoch}-$count';
        collection.add(SavedHttpRequest(request: clean));
        count++;
      } catch (_) {/* retain original invalid legacy entry unchanged */}
    }
    return count;
  }

  String legacyExport() => const JsonEncoder.withIndent('  ').convert({
        'http': _legacy,
        'history': _legacyHistory,
      });

  void forgetLegacy() {
    _legacy = null;
    _legacyHistory = [];
  }

  static HttpRequestDraft safeTemplate(HttpRequestDraft draft) {
    final uri = Uri.tryParse(draft.url.trim());
    if (uri == null ||
        !['https', 'http'].contains(uri.scheme) ||
        uri.host.isEmpty ||
        uri.authority.contains('@') ||
        uri.port <= 0 ||
        uri.port > 65535 ||
        !httpMethods.contains(draft.method)) {
      throw const FormatException('Invalid template origin');
    }
    // Generated name itself is non-sensitive; no user-supplied raw path or
    // arbitrary header name/value survives the default template save.
    final origin = uri.origin;
    return HttpRequestDraft(
        id: draft.id,
        name: '${draft.method} ${uri.host}',
        method: draft.method,
        url: origin);
  }

  Map<String, Object?> toJson({bool includeLegacy = true}) => {
        'privacySchema': 2,
        'collection': [
          for (final item in collection.take(200))
            SavedHttpRequest(
                    request: safeTemplate(item.request),
                    created: item.created,
                    modified: item.modified)
                .toJson()
        ],
        'requestTab': requestTab,
        'responseTab': responseTab,
        'timeoutMs': timeoutMs,
        'collectionWidth': collectionWidth,
        if (includeLegacy && _legacy != null) 'frozenLegacy': _legacy,
        if (includeLegacy && _legacyHistory.isNotEmpty)
          'frozenLegacyHistory': _legacyHistory,
      };

  void restore(Map<String, Object?> json) {
    draft = emptyDraft();
    response = null;
    search = '';
    notice = '';
    sending = false;
    activeRequestId = '';
    curlText = '';
    curlOpen = false;
    historyOpen = false;
    followSameOrigin = false;
    allowRemoteCleartext = false;
    collection.clear();
    _legacy = null;
    _legacyHistory = [];
    if (json['privacySchema'] == 2) {
      for (final item in (json['collection'] as List? ?? const []).take(200)) {
        try {
          final saved =
              SavedHttpRequest.fromJson(Map<String, Object?>.from(item as Map));
          collection.add(SavedHttpRequest(
              request: safeTemplate(saved.request),
              created: saved.created,
              modified: saved.modified));
        } catch (_) {/* never materialize unsafe collection data */}
      }
      if (json['frozenLegacy'] is Map)
        _legacy = Map<String, Object?>.from(json['frozenLegacy'] as Map);
      if (json['frozenLegacyHistory'] is List)
        _legacyHistory =
            List<Object?>.from(json['frozenLegacyHistory'] as List);
    } else if (json.isNotEmpty) {
      _legacy = Map<String, Object?>.from(jsonDecode(jsonEncode(json)) as Map);
      // Only retain original data; user explicitly imports origin-only templates.
    }
    requestTab =
        ['params', 'headers', 'cookies', 'body'].contains(json['requestTab'])
            ? json['requestTab'] as String
            : 'params';
    responseTab = ['body', 'headers', 'cookies'].contains(json['responseTab'])
        ? json['responseTab'] as String
        : 'body';
    timeoutMs = (json['timeoutMs'] as int? ?? 30000).clamp(1000, 120000);
    collectionWidth =
        ((json['collectionWidth'] as num?)?.toDouble() ?? 240).clamp(180, 320);
  }
}

HttpRequestDraft emptyDraft() => HttpSession.emptyDraft();
