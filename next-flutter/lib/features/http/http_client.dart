import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'http_models.dart';

class HttpProxyConfig {
  HttpProxyConfig(
      {this.enabled = false,
      this.host = '',
      this.port = '',
      this.username = '',
      this.password = ''});
  final bool enabled;
  final String host;
  final String port;
  final String username;
  final String password;
}

const _maxRequestBytes = 8 * 1024 * 1024;
const _maxRequestRows = 200;

bool _control(String s) => s.codeUnits.any((c) => c < 32 || c == 127);
bool _active(KeyValueEntry item) => item.enabled && item.name.trim().isNotEmpty;
final _headerName = RegExp(r"^[!#$%&'*+.^_`|~0-9A-Za-z-]+$");
const _transportHeaders = {
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'proxy-connection',
  'proxy-authorization',
  'proxy-authenticate',
  'upgrade',
  'te',
  'trailer',
  'expect',
  'accept-encoding',
  'keep-alive'
};
const _plainSafe = {
  'accept',
  'content-type',
  'accept-language',
  'user-agent',
  'cache-control'
};

bool _loopback(Uri uri) => uri.host == '127.0.0.1' || uri.host == '::1';
Uri _checkedUri(String raw) {
  final text = raw.trim();
  if (text.isEmpty || text.length > 16384 || _control(text)) {
    throw const FormatException('INVALID_URL');
  }
  final uri = Uri.tryParse(text);
  if (uri == null ||
      !['http', 'https'].contains(uri.scheme) ||
      uri.host.isEmpty ||
      uri.authority.contains('@') ||
      uri.hasFragment ||
      uri.port <= 0 ||
      uri.port > 65535) {
    throw const FormatException('INVALID_URL');
  }
  // Avoid treating a rebinding or hosts-file-modified hostname as local.
  if (uri.host.toLowerCase() == 'localhost') {
    return uri.replace(host: '127.0.0.1');
  }
  return uri;
}

String _origin(Uri uri) => uri.origin;
bool _sameOrigin(Uri a, Uri b) =>
    a.scheme == b.scheme && a.host == b.host && a.port == b.port;

class PreparedHttpRequest {
  PreparedHttpRequest._(
      this._draft,
      this.uri,
      this._proxy,
      this.timeoutMs,
      this.followSameOrigin,
      this.allowRemoteCleartext,
      this.bodyBytes,
      this._sourceFingerprint);
  final HttpRequestDraft _draft;
  final Uri uri;
  final HttpProxyConfig? _proxy;
  final int timeoutMs;
  final bool followSameOrigin;
  final bool allowRemoteCleartext;
  final int bodyBytes;
  final String _sourceFingerprint;
  String get method => _draft.method;
  String get origin => uri.origin;
  bool get remoteCleartext => uri.scheme == 'http' && !_loopback(uri);
  bool get usesProxy => _proxy != null;
  String get proxyLabel =>
      _proxy == null ? 'DIRECT' : '${_proxy.host}:${_proxy.port}';
  int get headerCount => _draft.headers.where(_active).length;
  int get cookieCount => _draft.cookies.where(_active).length;
  int get parameterCount => _draft.params.where(_active).length;
  String get path => uri.path.isEmpty ? '/' : uri.path;
  bool get hasQuery => uri.hasQuery;
  bool matchesDraft(HttpRequestDraft draft) =>
      jsonEncode(draft.toJson()) == _sourceFingerprint;
  bool matchesReview(PreparedHttpRequest other) =>
      _sourceFingerprint == other._sourceFingerprint &&
      jsonEncode(_draft.toJson()) == jsonEncode(other._draft.toJson()) &&
      uri == other.uri &&
      timeoutMs == other.timeoutMs &&
      followSameOrigin == other.followSameOrigin &&
      allowRemoteCleartext == other.allowRemoteCleartext &&
      _proxy?.host == other._proxy?.host &&
      _proxy?.port == other._proxy?.port &&
      _proxy?.username == other._proxy?.username &&
      _proxy?.password == other._proxy?.password;
}

PreparedHttpRequest prepareHttpRequest(
  HttpRequestDraft input, {
  int timeoutMs = 30000,
  HttpProxyConfig? proxy,
  bool followSameOrigin = false,
  bool allowRemoteCleartext = false,
  String? boundAuthorization,
  String? boundOrigin,
}) {
  if (!httpMethods.contains(input.method))
    throw const FormatException('INVALID_METHOD');
  if (input.url.length > 16384 ||
      input.headers.length + input.cookies.length + input.params.length >
          _maxRequestRows ||
      input.body.length > _maxRequestBytes)
    throw const FormatException('REQUEST_TOO_LARGE');
  final draft = input.copy();
  if (draft.url.contains('://') &&
      !RegExp(r'^https?://', caseSensitive: false).hasMatch(draft.url.trim())) {
    throw const FormatException('INVALID_URL');
  }
  if (draft.headers.length + draft.cookies.length + draft.params.length >
      _maxRequestRows) {
    throw const FormatException('TOO_MANY_FIELDS');
  }
  if (draft.body.length > _maxRequestBytes || draft.bodyType.length > 1024)
    throw const FormatException('REQUEST_TOO_LARGE');
  var size = 0;
  for (final row in [...draft.headers, ...draft.cookies, ...draft.params]) {
    if (row.name.length > 1024 || row.value.length > _maxRequestBytes)
      throw const FormatException('REQUEST_TOO_LARGE');
    size += utf8.encode(row.name).length + utf8.encode(row.value).length;
    if (size > _maxRequestBytes)
      throw const FormatException('REQUEST_TOO_LARGE');
  }
  final uri =
      _checkedUri(buildRequestUrl(draft.url, draft.method, draft.params));
  if (boundAuthorization != null) {
    if (uri.scheme != 'https' || boundOrigin != uri.origin)
      throw const FormatException('CREDENTIAL_ORIGIN_CHANGED');
    if (boundAuthorization.length > 65536 ||
        _control(boundAuthorization) ||
        draft.headers
            .where(_active)
            .any((h) => h.name.toLowerCase() == 'authorization'))
      throw const FormatException('CREDENTIAL_CONFLICT');
    draft.headers.add(KeyValueEntry(
        id: 'bound-authorization',
        name: 'Authorization',
        value: boundAuthorization));
  }
  for (final header in draft.headers.where(_active)) {
    final name = header.name.toLowerCase();
    if (!_headerName.hasMatch(header.name) ||
        _control(header.value) ||
        _transportHeaders.contains(name)) {
      throw const FormatException('UNSAFE_HEADER');
    }
  }
  for (final cookie in draft.cookies.where(_active)) {
    if (!_headerName.hasMatch(cookie.name) ||
        _control(cookie.value) ||
        cookie.value.contains(';') ||
        cookie.value.contains(',')) {
      throw const FormatException('UNSAFE_COOKIE');
    }
    // Cookie rows are an explicit request header, not a browser cookie jar.
    // A configured domain must match this exact destination.
    if (cookie.domain.isNotEmpty &&
        cookie.domain.toLowerCase() != uri.host.toLowerCase()) {
      throw const FormatException('COOKIE_ORIGIN_MISMATCH');
    }
    if (cookie.path.isNotEmpty &&
        !uri.path.startsWith(cookie.path) &&
        !(uri.path.isEmpty && cookie.path == '/'))
      throw const FormatException('COOKIE_PATH_MISMATCH');
  }
  final body =
      buildRequestBody(draft.method, draft.body, draft.bodyType, draft.params);
  final bodyBytes = body == null ? 0 : utf8.encode(body).length;
  if (size + bodyBytes > _maxRequestBytes)
    throw const FormatException('REQUEST_TOO_LARGE');
  if (body != null &&
      !draft.headers
          .where(_active)
          .any((h) => h.name.toLowerCase() == 'content-type')) {
    try {
      ContentType.parse(draft.body.isNotEmpty
          ? (draft.bodyType.isEmpty ? 'text/plain' : draft.bodyType)
          : 'application/x-www-form-urlencoded');
    } catch (_) {
      throw const FormatException('INVALID_CONTENT_TYPE');
    }
  }
  if (uri.scheme == 'http' && !_loopback(uri)) {
    if (!allowRemoteCleartext)
      throw const FormatException('REMOTE_CLEARTEXT_CONFIRM');
    if (draft.cookies.any(_active) ||
        draft.headers
            .where(_active)
            .any((h) => !_plainSafe.contains(h.name.toLowerCase()))) {
      throw const FormatException('CLEARTEXT_SENSITIVE_HEADERS');
    }
  }
  HttpProxyConfig? selectedProxy;
  if (proxy?.enabled == true && !_loopback(uri)) {
    if (httpFindProxy(proxy) == null)
      throw const FormatException('INVALID_PROXY');
    selectedProxy = HttpProxyConfig(
        enabled: true,
        host: proxy!.host.trim(),
        port: proxy.port,
        username: proxy.username,
        password: proxy.password);
    if (_control(selectedProxy.username) || _control(selectedProxy.password))
      throw const FormatException('INVALID_PROXY');
  }
  return PreparedHttpRequest._(
      draft,
      uri,
      selectedProxy,
      timeoutMs.clamp(1000, 120000),
      followSameOrigin && ['GET', 'HEAD'].contains(draft.method),
      allowRemoteCleartext,
      bodyBytes,
      jsonEncode(input.toJson()));
}

class _ActiveHttp {
  _ActiveHttp(this.client);
  final HttpClient client;
  final cancelled = Completer<void>();
  bool get stopped => cancelled.isCompleted;
  void cancel() {
    if (!stopped) cancelled.complete();
    client.close(force: true);
  }
}

class HttpSender {
  final Map<String, _ActiveHttp> _activeRequests = {};

  Future<HttpResponseResult> send({
    required String requestId,
    required HttpRequestDraft request,
    int timeoutMs = 30000,
    HttpProxyConfig? proxy,
    bool followSameOrigin = false,
    bool allowRemoteCleartext = false,
  }) async {
    try {
      final prepared = prepareHttpRequest(request,
          timeoutMs: timeoutMs,
          proxy: proxy,
          followSameOrigin: followSameOrigin,
          allowRemoteCleartext: allowRemoteCleartext);
      return await sendPrepared(requestId: requestId, prepared: prepared);
    } on FormatException catch (e) {
      return _error(requestId, '', 0, e.message.toString());
    }
  }

  Future<HttpResponseResult> sendPrepared(
      {required String requestId,
      required PreparedHttpRequest prepared}) async {
    final started = Stopwatch()..start();
    cancel(requestId);
    final client = HttpClient();
    final active = _ActiveHttp(client);
    _activeRequests[requestId] = active;
    final duration = Duration(milliseconds: prepared.timeoutMs);
    client.autoUncompress = true;
    client.connectionTimeout = duration;
    client.maxConnectionsPerHost = 1;
    final proxy = prepared._proxy;
    // Never use the process environment/system proxy implicitly. Explicit proxy
    // failures cannot fall back to direct transmission; literal loopback bypasses.
    client.findProxy = (_) => httpFindProxy(proxy) ?? 'DIRECT';
    if (proxy != null && proxy.username.isNotEmpty) {
      client.authenticateProxy = (host, port, scheme, realm) async {
        if (host.toLowerCase() != proxy.host.toLowerCase() ||
            port != int.parse(proxy.port) ||
            scheme.toLowerCase() != 'basic') return false;
        client.addProxyCredentials(host, port, realm ?? '',
            HttpClientBasicCredentials(proxy.username, proxy.password));
        return true;
      };
    }
    try {
      return await Future.any<HttpResponseResult>([
        _transmit(requestId, prepared, active, started).timeout(duration),
        active.cancelled.future.then((_) => _error(requestId, prepared.origin,
            started.elapsedMilliseconds, 'ABORTED')),
      ]);
    } on TimeoutException {
      active.cancel();
      return _error(
          requestId, prepared.origin, started.elapsedMilliseconds, 'TIMEOUT');
    } on FormatException catch (e) {
      final code = e.message == 'RESPONSE_TOO_LARGE'
          ? 'RESPONSE_TOO_LARGE'
          : 'INVALID_REQUEST';
      return _error(
          requestId, prepared.origin, started.elapsedMilliseconds, code);
    } catch (_) {
      return _error(requestId, prepared.origin, started.elapsedMilliseconds,
          active.stopped ? 'ABORTED' : 'NETWORK');
    } finally {
      client.close(force: true);
      if (identical(_activeRequests[requestId], active))
        _activeRequests.remove(requestId);
    }
  }

  Future<HttpResponseResult> _transmit(String id, PreparedHttpRequest prepared,
      _ActiveHttp active, Stopwatch clock) async {
    final draft = prepared._draft;
    var uri = prepared.uri;
    var hops = 0;
    while (true) {
      if (active.stopped)
        return _error(
            id, prepared.origin, clock.elapsedMilliseconds, 'ABORTED');
      final request = await active.client.openUrl(draft.method, uri);
      request.followRedirects = false;
      request.persistentConnection = false;
      for (final h in draft.headers.where(_active)) {
        request.headers.add(h.name, h.value);
      }
      final cookie = draft.cookies
          .where(_active)
          .map((c) => '${c.name}=${c.value}')
          .join('; ');
      if (cookie.isNotEmpty) request.headers.set('Cookie', cookie);
      final body = buildRequestBody(
          draft.method, draft.body, draft.bodyType, draft.params);
      if (body != null) {
        if (!draft.headers
            .where(_active)
            .any((h) => h.name.toLowerCase() == 'content-type')) {
          request.headers.contentType = ContentType.parse(draft.body.isNotEmpty
              ? (draft.bodyType.isEmpty ? 'text/plain' : draft.bodyType)
              : 'application/x-www-form-urlencoded');
        }
        final bytes = utf8.encode(body);
        request.contentLength = bytes.length;
        request.add(bytes);
      }
      final response = await request.close();
      final bytes = await _readLimited(response);
      if (prepared.followSameOrigin &&
          [301, 302, 303, 307, 308].contains(response.statusCode)) {
        final location = response.headers.value('location');
        Uri? next;
        if (location != null) {
          try {
            next = _checkedUri(uri.resolve(location).toString());
          } catch (_) {}
        }
        if (next == null || !_sameOrigin(prepared.uri, next) || hops >= 5) {
          return _error(id, prepared.origin, clock.elapsedMilliseconds,
              'REDIRECT_BLOCKED',
              status: response.statusCode);
        }
        // A scoped cookie may no longer be eligible after a path redirect;
        // refuse instead of forwarding credentials outside its reviewed path.
        if (draft.cookies
            .where(_active)
            .any((c) => c.path.isNotEmpty && !next!.path.startsWith(c.path))) {
          return _error(id, prepared.origin, clock.elapsedMilliseconds,
              'REDIRECT_BLOCKED',
              status: response.statusCode);
        }
        uri = next;
        hops++;
        continue;
      }
      return HttpResponseResult(
          requestId: id,
          ok: response.statusCode >= 200 && response.statusCode < 300,
          status: response.statusCode,
          statusText: response.reasonPhrase,
          url: _origin(uri),
          durationMs: clock.elapsedMilliseconds,
          body: _decodeBody(bytes, response.headers.contentType),
          headers: _formatHeaders(response.headers),
          cookies: response.cookies.isEmpty
              ? ''
              : '${response.cookies.length} cookie(s) · values hidden');
    }
  }

  bool cancel(String requestId) {
    final active = _activeRequests.remove(requestId);
    if (active == null) return false;
    active.cancel();
    return true;
  }

  HttpResponseResult _error(String id, String origin, int elapsed, String code,
          {int status = 0}) =>
      HttpResponseResult(
          requestId: id,
          ok: false,
          status: status,
          statusText: code,
          url: origin,
          durationMs: elapsed,
          errorCode: code);
}

String? httpFindProxy(HttpProxyConfig? proxy) {
  final proxyPort = int.tryParse(proxy?.port ?? '');
  if (proxy == null ||
      !proxy.enabled ||
      proxy.host.trim().isEmpty ||
      proxyPort == null ||
      proxyPort <= 0 ||
      proxyPort > 65535 ||
      !RegExp(r'^[A-Za-z0-9.-]+$').hasMatch(proxy.host.trim())) {
    return null;
  }
  return 'PROXY ${proxy.host.trim()}:$proxyPort';
}

String buildRequestUrl(
    String value, String method, List<KeyValueEntry> params) {
  final trimmed = value.trim();
  final normalized =
      RegExp(r'^https?://', caseSensitive: false).hasMatch(trimmed)
          ? trimmed
          : 'https://$trimmed';
  if (method != 'GET' && method != 'HEAD' && method != 'OPTIONS') {
    return normalized;
  }
  final extra = [
    for (final entry
        in params.where((item) => item.enabled && item.name.trim().isNotEmpty))
      '${Uri.encodeQueryComponent(entry.name)}=${Uri.encodeQueryComponent(entry.value)}'
  ];
  if (extra.isEmpty) return normalized;
  final separator = normalized.contains('?') ? '&' : '?';
  return '$normalized$separator${extra.join('&')}';
}

String? buildRequestBody(
    String method, String body, String bodyType, List<KeyValueEntry> params) {
  if (method == 'GET' || method == 'HEAD' || method == 'OPTIONS') return null;
  if (body.isNotEmpty) return body;
  final form = [
    for (final entry
        in params.where((item) => item.enabled && item.name.trim().isNotEmpty))
      '${Uri.encodeQueryComponent(entry.name)}=${Uri.encodeQueryComponent(entry.value)}'
  ];
  if (form.isEmpty) return null;
  return form.join('&');
}

Future<Uint8List> _readLimited(HttpClientResponse response) async {
  final declared = response.contentLength;
  if (declared > maxHttpResponseBytes) {
    throw const FormatException('RESPONSE_TOO_LARGE');
  }
  final builder = BytesBuilder(copy: false);
  await for (final chunk in response) {
    if (builder.length + chunk.length > maxHttpResponseBytes) {
      throw const FormatException('RESPONSE_TOO_LARGE');
    }
    builder.add(chunk);
  }
  return builder.takeBytes();
}

String _decodeBody(Uint8List bytes, ContentType? type) {
  final mime = type?.mimeType ?? '';
  final binary = mime.startsWith('image/') ||
      mime == 'application/octet-stream' ||
      bytes.contains(0);
  if (binary) {
    final preview = bytes
        .take(64)
        .map((b) => b.toRadixString(16).padLeft(2, '0'))
        .join(' ');
    return '[binary ${bytes.length} bytes]\n$preview';
  }
  final charset = type?.charset ?? 'utf-8';
  final text =
      charset.toLowerCase() == 'utf-8' || charset.toLowerCase() == 'utf8'
          ? utf8.decode(bytes, allowMalformed: true)
          : latin1.decode(bytes);
  return text;
}

String _formatHeaders(HttpHeaders headers) {
  final lines = <String>[];
  headers.forEach((name, values) {
    for (final value in values) {
      final lower = name.toLowerCase();
      final hidden = lower.contains('cookie') ||
          lower.contains('auth') ||
          lower.contains('token') ||
          lower.contains('secret') ||
          lower.contains('key') ||
          lower == 'location';
      lines.add('$name: ${hidden ? '[hidden]' : value}');
    }
  });
  return lines.join('\n');
}
