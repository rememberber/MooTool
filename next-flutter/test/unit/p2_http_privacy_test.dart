import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/core/storage/snapshot_backup.dart';
import 'package:mootool_next_flutter/core/storage/credential_store.dart';
import 'package:mootool_next_flutter/features/http/curl_command.dart';
import 'package:mootool_next_flutter/features/http/http_client.dart';
import 'package:mootool_next_flutter/features/http/http_models.dart';

void main() {
  test(
      'prepare blocks transport injection and cleartext, snapshots actual values',
      () {
    for (final url in [
      'ftp://example.invalid',
      'https://user:pass@example.invalid',
      'https://example.invalid/#secret',
      'http://example.invalid'
    ]) {
      expect(() => prepareHttpRequest(HttpRequestDraft(url: url)),
          throwsFormatException);
    }
    expect(
        () => prepareHttpRequest(
            HttpRequestDraft(url: 'http://example.invalid', headers: [
              KeyValueEntry(name: 'Authorization', value: 'secret')
            ]),
            allowRemoteCleartext: true),
        throwsFormatException);
    expect(
        () => prepareHttpRequest(HttpRequestDraft(
                url: 'https://example.invalid',
                headers: [
                  KeyValueEntry(name: 'Host', value: 'elsewhere.invalid')
                ])),
        throwsFormatException);
    expect(
        () => prepareHttpRequest(HttpRequestDraft(
                url: 'https://example.invalid',
                headers: [
                  KeyValueEntry(name: 'X-Test', value: 'line\r\nHost:bad')
                ])),
        throwsFormatException);
    expect(
        () => prepareHttpRequest(
            HttpRequestDraft(url: 'https://example.invalid'),
            proxy: HttpProxyConfig(
                enabled: true, host: 'host; DIRECT', port: '8888')),
        throwsFormatException);
    final draft = HttpRequestDraft(
        method: 'POST',
        url: 'http://localhost:1234/path?q=private',
        body: 'synthetic-secret');
    final prepared = prepareHttpRequest(draft,
        proxy: HttpProxyConfig(enabled: true, host: 'bad host', port: 'bad'));
    expect(prepared.origin, 'http://127.0.0.1:1234');
    expect(prepared.usesProxy, false);
    expect(prepared.bodyBytes, 16);
    draft.body = 'changed';
    expect(prepared.matchesDraft(draft), false);
    expect(() => parseCurlCommand("curl https://example.invalid --insecure"),
        throwsFormatException);
    expect(
        () => parseCurlCommand("curl https://example.invalid -d @private.txt"),
        throwsFormatException);
    expect(() => parseCurlCommand("curl https://example.invalid; echo hi"),
        throwsFormatException);
  });
  test(
      'redirects default off; same origin explicitly; cross-origin and POST replay blocked',
      () async {
    final second = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    final first = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => first.close(force: true));
    addTearDown(() => second.close(force: true));
    var cross = 0, finalHits = 0, postFinal = 0;
    second.listen((r) async {
      cross++;
      await r.response.close();
    });
    first.listen((r) async {
      if (r.uri.path == '/same' || r.uri.path == '/post') {
        if (r.method == 'POST') await r.drain<void>();
        r.response.statusCode = 307;
        r.response.headers.set('location', '/final');
      } else if (r.uri.path == '/cross') {
        r.response.statusCode = 302;
        r.response.headers
            .set('location', 'http://127.0.0.1:${second.port}/recv');
      } else {
        finalHits++;
        if (r.method == 'POST') postFinal++;
        r.response.headers.set('Set-Cookie', 'sid=synthetic-private; HttpOnly');
        r.response.headers.set('X-Auth-Token', 'response-token');
        r.response.write(r.headers.value('authorization') ?? 'none');
      }
      await r.response.close();
    });
    final sender = HttpSender(), base = 'http://127.0.0.1:${first.port}';
    HttpRequestDraft request(String path, {String method = 'GET'}) =>
        HttpRequestDraft(url: '$base/$path', method: method, headers: [
          KeyValueEntry(name: 'Authorization', value: 'Bearer synthetic')
        ]);
    final off = await sender.send(requestId: 'off', request: request('same'));
    expect(off.status, 307);
    expect(finalHits, 0);
    expect(off.headers, contains('[hidden]'));
    final on = await sender.send(
        requestId: 'same', request: request('same'), followSameOrigin: true);
    expect(on.status, 200);
    expect(on.body, 'Bearer synthetic');
    expect(finalHits, 1);
    expect(on.headers, isNot(contains('response-token')));
    expect(on.cookies, isNot(contains('synthetic-private')));
    final blocked = await sender.send(
        requestId: 'cross', request: request('cross'), followSameOrigin: true);
    expect(blocked.errorCode, 'REDIRECT_BLOCKED');
    expect(cross, 0);
    final post = await sender.send(
        requestId: 'post',
        request: request('post', method: 'POST'),
        followSameOrigin: true);
    expect(post.status, 307);
    expect(postFinal, 0);
  });
  test(
      'total deadline covers streamed body and cancellation closes the active connection',
      () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    final started = Completer<void>();
    server.listen((r) async {
      r.response.bufferOutput = false;
      r.response.write('part');
      await r.response.flush();
      if (!started.isCompleted) started.complete();
      try {
        await Future<void>.delayed(const Duration(seconds: 3));
        await r.response.close();
      } catch (_) {}
    });
    final sender = HttpSender(),
        draft = HttpRequestDraft(url: 'http://127.0.0.1:${server.port}');
    final sw = Stopwatch()..start();
    final timed = await sender.send(
        requestId: 'slow-body', request: draft, timeoutMs: 1000);
    expect(timed.errorCode, 'TIMEOUT');
    expect(sw.elapsedMilliseconds, lessThan(2200));
    final pending =
        sender.send(requestId: 'cancel', request: draft, timeoutMs: 10000);
    await Future<void>.delayed(const Duration(milliseconds: 50));
    expect(sender.cancel('cancel'), true);
    expect((await pending).errorCode, 'ABORTED');
  });
  test(
      'self-signed TLS is rejected before receiving a synthetic authorization header',
      () async {
    final ctx = SecurityContext()
      ..useCertificateChain('test/fixtures/http-tls/cert.pem')
      ..usePrivateKey('test/fixtures/http-tls/test-key.pem');
    final server =
        await HttpServer.bindSecure(InternetAddress.loopbackIPv4, 0, ctx);
    addTearDown(() => server.close(force: true));
    var hits = 0;
    server.listen((r) {
      hits++;
      r.response.close();
    }, onError: (_) {});
    final response = await HttpSender().send(
        requestId: 'tls',
        request: HttpRequestDraft(
            url: 'https://127.0.0.1:${server.port}/',
            headers: [
              KeyValueEntry(name: 'Authorization', value: 'Bearer synthetic')
            ]));
    expect(response.ok, false);
    expect(response.errorCode, 'NETWORK');
    expect(hits, 0);
  });
  test(
      'legacy HTTP data stays frozen, new secrets not persisted or backed up; explicit preview required',
      () async {
    final root =
        Directory.systemTemp.createTempSync('mootool-flutter-http-privacy-');
    final paths = AppPaths(root), c = AppController(paths);
    addTearDown(() {
      c.dispose();
      root.deleteSync(recursive: true);
    });
    await c.load();
    final legacy = {
      'draft': HttpRequestDraft(
              url: 'https://example.invalid/old?token=old-draft-secret',
              body: 'OLD_BODY')
          .toJson(),
      'collection': [
        SavedHttpRequest(
                request: HttpRequestDraft(
                    url: 'https://example.invalid/secret?token=OLD_COLLECT'),
                responseBody: 'OLD_RESPONSE')
            .toJson()
      ]
    };
    await paths.workspaceFile.writeAsString(jsonEncode({
      'http': legacy,
      'histories': [
        {
          'id': 'old',
          'toolId': 'http',
          'title': 'OLD_HISTORY',
          'input': 'private',
          'output': 'SECRET'
        }
      ]
    }));
    // Hydrate a separate isolated controller from the old workspace.
    final recovered = AppController(paths);
    addTearDown(recovered.dispose);
    await recovered.load();
    expect(recovered.http.draft.url, '');
    expect(recovered.http.response, isNull);
    expect(recovered.http.collection, isEmpty);
    expect(recovered.http.hasLegacy, true);
    expect(recovered.http.legacyExport(), contains('OLD_RESPONSE'));
    expect(recovered.histories.where((h) => h.toolId == 'http'), isEmpty);
    recovered.importLegacyHttpTemplates();
    expect(recovered.http.collection.single.request.url,
        'https://example.invalid');
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    var hits = 0;
    server.listen((r) async {
      hits++;
      await r.drain<void>();
      r.response.write('NEW_RESPONSE_SECRET');
      await r.response.close();
    });
    recovered.http.draft = HttpRequestDraft(
        url: 'http://127.0.0.1:${server.port}/private?secret=NEW_QUERY',
        method: 'POST',
        body: 'NEW_BODY',
        headers: [KeyValueEntry(name: 'Authorization', value: 'NEW_AUTH')]);
    await recovered.sendHttp();
    expect(hits, 0);
    final stale = recovered.prepareCurrentHttp();
    recovered.http.draft.body = 'NEW_MODIFIED';
    await recovered.sendHttp(confirmed: stale);
    expect(hits, 0);
    final prepared = recovered.prepareCurrentHttp();
    await recovered.sendHttp(confirmed: prepared);
    expect(hits, 1);
    expect(recovered.http.response?.body, 'NEW_RESPONSE_SECRET');
    recovered.saveHttpDraft();
    await recovered.persist();
    final saved = await paths.workspaceFile.readAsString();
    for (final secret in [
      'NEW_QUERY',
      'NEW_BODY',
      'NEW_MODIFIED',
      'NEW_AUTH',
      'NEW_RESPONSE_SECRET',
      '/private'
    ]) expect(saved, isNot(contains(secret)));
    expect(saved, contains('OLD_RESPONSE'));
    expect(saved, contains('OLD_HISTORY'));
    final backup = await SnapshotBackup.create(paths);
    final backed = await File('${backup.path}/workspace.json').readAsString();
    for (final secret in [
      'OLD_RESPONSE',
      'OLD_HISTORY',
      'OLD_COLLECT',
      'old-draft-secret'
    ]) expect(backed, isNot(contains(secret)));
    expect(backed, contains('https://example.invalid'));
  });
  test(
      'credential store accesses only explicitly bound proxy and HTTPS identities',
      () async {
    final root = Directory.systemTemp.createTempSync('mootool-credentials-');
    final paths = AppPaths(root),
        store = MemoryCredentialStore(),
        c = AppController(paths, credentialStore: store);
    addTearDown(() {
      c.dispose();
      root.deleteSync(recursive: true);
    });
    await c.load();
    await paths.secretsFile.writeAsString('{"proxyPassword":"OLD_PLAINTEXT"}');
    c.changeProxyIdentity(() {
      c.settings.proxyHost = 'proxy.invalid';
      c.settings.proxyPort = '8080';
      c.settings.proxyUsername = 'synthetic';
    });
    c.setSessionProxyPassword('synthetic-proxy-secret');
    await c.saveProxyCredential();
    expect(
        await store
            .read(proxyCredentialAccount('proxy.invalid', '8080', 'synthetic')),
        'synthetic-proxy-secret');
    c.changeProxyIdentity(() => c.settings.proxyHost = 'other.invalid');
    expect(c.currentProxyPassword, isEmpty);
    await c.loadProxyCredential();
    expect(c.currentProxyPassword, isEmpty);
    c.changeProxyIdentity(() => c.settings.proxyHost = 'proxy.invalid');
    await c.loadProxyCredential();
    expect(c.currentProxyPassword, 'synthetic-proxy-secret');
    c.http.draft.url = 'https://example.invalid/private';
    await c.setHttpAuthorization('test', 'Bearer synthetic-origin', save: true);
    final review = c.prepareCurrentHttp();
    expect(review.headerCount, 1);
    expect(review.matchesReview(c.prepareCurrentHttp()), true);
    c.http.draft.url = 'https://other.invalid/private';
    expect(c.prepareCurrentHttp, throwsFormatException);
    await c.sendHttp(confirmed: review);
    expect(c.http.notice, 'REVIEW_REQUIRED');
    await c.loadHttpAuthorization('test');
    expect(c.boundHttpOrigin, 'https://example.invalid');
    c.clearHttpCredential();
    c.http.draft.url = 'http://127.0.0.1:1234';
    expect(c.prepareCurrentHttp().headerCount, 0);
    c.http.draft.url = 'https://example.invalid/other';
    await c.loadHttpAuthorization('test');
    expect(c.prepareCurrentHttp().headerCount, 1);
    await c.persist();
    expect(await paths.secretsFile.readAsString(),
        '{"proxyPassword":"OLD_PLAINTEXT"}');
    expect(await paths.settingsFile.readAsString(),
        isNot(contains('synthetic-proxy-secret')));
    expect(await paths.workspaceFile.readAsString(),
        isNot(contains('synthetic-origin')));
    await c.deleteHttpAuthorization('test');
    expect(c.boundHttpAlias, isEmpty);
    expect(
        await store.read(originCredentialAccount(
            Uri.parse('https://example.invalid'), 'test')),
        isNull);
  });
}
