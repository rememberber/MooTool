import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:path/path.dart' as p;
import 'package:crypto/crypto.dart';

import '../../app/app_paths.dart';
import '../../app/product.dart';
import '../../features/json/json_engine.dart';
import '../storage/atomic_file.dart';
import 'package_names.dart';
import 'semver.dart';
import 'update_models.dart';
import 'update_service.dart';

/// Independent owner-authorized Flutter Ed25519 public trust root.
/// The private signing key is never bundled, committed or used by CI.
const flutterUpdateRootHex =
    'bd6efe3039332b987431f891363fad99bfe8bd4717c1edb27dd58fb4a3218d0c';
const flutterSignedFeed =
    'https://github.com/rememberber/MooTool/releases/download/next-flutter-updater/signed-release.json';
const _releaseBase = 'https://github.com/rememberber/MooTool/releases/';
const maxSignedMetadata = 64 * 1024;
const maxSignedAsset = 256 * 1024 * 1024;

typedef SignatureVerifier = Future<bool> Function(
    Uint8List root, Uint8List sig, Uint8List bytes);

Uint8List _hex(String value, int count) {
  if (value.length != count * 2 || !RegExp(r'^[0-9a-f]+$').hasMatch(value)) {
    throw const FormatException('Invalid signature encoding');
  }
  return Uint8List.fromList(List.generate(
      count, (i) => int.parse(value.substring(i * 2, i * 2 + 2), radix: 16)));
}

Map<String, Object?> _object(Object? value, Set<String> keys) {
  if (value is! Map<String, dynamic> ||
      value.keys.toSet().difference(keys).isNotEmpty ||
      keys.difference(value.keys.toSet()).isNotEmpty) {
    throw const FormatException('Unexpected signed metadata schema');
  }
  return Map<String, Object?>.from(value);
}

String _version(Object? value) {
  if (value is! String ||
      value.length > 32 ||
      !RegExp(r'^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$')
          .hasMatch(value) ||
      value.split('.').any((x) => int.parse(x) > 0xffffffff)) {
    throw const FormatException('Invalid stable version');
  }
  return value;
}

String _name(String version, String platform, String arch, String kind) {
  const slug = PackageNames.productSlug;
  if (platform == 'darwin' &&
      ['arm64', 'x64'].contains(arch) &&
      kind == 'app_zip') return '$slug-$version-mac-$arch.zip';
  if (platform == 'darwin' && ['arm64', 'x64'].contains(arch) && kind == 'dmg')
    return '$slug-$version-mac-$arch.dmg';
  if (platform == 'win32' && arch == 'x64' && kind == 'portable')
    return '$slug-$version-win-x64-portable.zip';
  if (platform == 'win32' && arch == 'x64' && kind == 'nsis')
    return '$slug-$version-win-x64-setup.exe';
  if (platform == 'linux' && arch == 'x64' && kind == 'appimage')
    return '$slug-$version-linux-x64.AppImage';
  if (platform == 'linux' && arch == 'x64' && kind == 'deb')
    return '$slug-$version-linux-x64.deb';
  throw const FormatException('Unsupported signed asset identity');
}

Future<bool> nativeVerifyEd25519(Uint8List root, Uint8List sig, Uint8List bytes,
    {String? testExecutable}) async {
  if (root.length != 32 ||
      sig.length != 64 ||
      bytes.isEmpty ||
      bytes.length > maxSignedMetadata ~/ 2) return false;
  final executable = testExecutable ??
      p.join(
          p.dirname(Platform.resolvedExecutable),
          Platform.isWindows
              ? 'mootool-flutter-pdf-helper.exe'
              : 'mootool-flutter-pdf-helper');
  if (!p.isAbsolute(executable) ||
      FileSystemEntity.typeSync(executable, followLinks: false) !=
          FileSystemEntityType.file) return false;
  Process? process;
  try {
    process = await Process.start(executable, ['--verify-ed25519-v2'],
        includeParentEnvironment: false,
        environment: {
          if (Platform.isWindows && Platform.environment['SystemRoot'] != null)
            'SystemRoot': Platform.environment['SystemRoot']!,
        },
        runInShell: false);
    final out = process.stdout.fold<List<int>>(<int>[], (acc, chunk) {
      if (acc.length + chunk.length > 64) {
        throw const FormatException('Invalid signature worker reply');
      }
      return acc..addAll(chunk);
    });
    final err = process.stderr.drain<void>();
    final wait =
        Future.wait<Object?>([out, err, process.exitCode], eagerError: true);
    unawaited(wait.then<void>((_) {}, onError: (Object _) {}));
    final length = ByteData(4)..setUint32(0, bytes.length, Endian.big);
    final frame = Uint8List(100 + bytes.length)
      ..setRange(0, 32, root)
      ..setRange(32, 96, sig)
      ..setRange(96, 100, length.buffer.asUint8List())
      ..setRange(100, 100 + bytes.length, bytes);
    // Await the exact SHA-256 of the successfully verified frame, not merely
    // process exit, and keep stdin open until the one-shot verdict.
    process.stdin.add(frame);
    await process.stdin.flush().timeout(const Duration(seconds: 15));
    final reply = await wait.timeout(const Duration(seconds: 15));
    return reply[2] == 0 &&
        ascii.decode(reply[0] as List<int>) == sha256.convert(frame).toString();
  } catch (_) {
    return false;
  } finally {
    if (process != null) {
      try {
        await process.stdin.close().timeout(const Duration(seconds: 2));
      } catch (_) {}
      process.kill();
    }
  }
}

bool officialAssetUri(Uri url) =>
    url.scheme == 'https' &&
    !url.hasPort &&
    url.userInfo.isEmpty &&
    !url.hasFragment &&
    url.host == 'github.com' &&
    url.path
        .startsWith('/rememberber/MooTool/releases/download/next-flutter-') &&
    url.query.isEmpty;
bool officialAssetRedirect(Uri url) =>
    url.scheme == 'https' &&
    !url.hasPort &&
    url.userInfo.isEmpty &&
    !url.hasFragment &&
    ['release-assets.githubusercontent.com', 'objects.githubusercontent.com']
        .contains(url.host);

Future<UpdateTextResponse> fetchSignedEnvelope(Uri uri) async {
  if (uri.toString() != flutterSignedFeed)
    throw const FormatException('Unapproved update feed');
  final client = HttpClient()..connectionTimeout = const Duration(seconds: 10);
  final watch = Stopwatch()..start();
  try {
    for (var hop = 0; hop <= 3; hop++) {
      if (watch.elapsed > const Duration(seconds: 30))
        throw const FormatException('Update check deadline exceeded');
      final request =
          await client.getUrl(uri).timeout(const Duration(seconds: 10));
      request.followRedirects = false;
      request.headers.set(HttpHeaders.acceptHeader, 'application/json');
      request.headers.set(HttpHeaders.userAgentHeader, 'MooTool-Next-Flutter');
      final response =
          await request.close().timeout(const Duration(seconds: 10));
      if (response.isRedirect) {
        final location = response.headers.value(HttpHeaders.locationHeader);
        if (location == null || hop == 3)
          throw const FormatException('Invalid update redirect');
        uri = uri.resolve(location);
        if (!officialAssetRedirect(uri))
          throw const FormatException('Unapproved update redirect');
        continue;
      }
      if (response.statusCode != 200)
        return UpdateTextResponse(statusCode: response.statusCode, body: '');
      if (response.contentLength > maxSignedMetadata)
        throw const FormatException('Update metadata too large');
      final bytes = BytesBuilder(copy: false);
      await for (final chunk in response.timeout(const Duration(seconds: 10))) {
        if (bytes.length + chunk.length > maxSignedMetadata ||
            watch.elapsed > const Duration(seconds: 30))
          throw const FormatException('Update metadata bounds exceeded');
        bytes.add(chunk);
      }
      return UpdateTextResponse(
          statusCode: 200, body: utf8.decode(bytes.takeBytes()));
    }
    throw const FormatException('Too many update redirects');
  } finally {
    client.close(force: true);
  }
}

class SignedUpdateService extends UpdateService {
  SignedUpdateService(AppPaths paths)
      : this._(paths, flutterUpdateRootHex, detectUpdateIdentity(),
            fetchSignedEnvelope, nativeVerifyEd25519, DateTime.now);

  /// Test fixtures only. Product entrypoint never accepts external roots.
  SignedUpdateService.forTesting(AppPaths paths,
      {required String rootHex,
      required UpdateClientIdentity identity,
      required UpdateTextFetcher fetcher,
      required SignatureVerifier verifier,
      required DateTime Function() now})
      : this._(paths, rootHex, identity, fetcher, verifier, now);
  SignedUpdateService._(
      this.paths,
      this._rootHex,
      UpdateClientIdentity identity,
      UpdateTextFetcher fetcher,
      this._verifier,
      this._now)
      : super(feedUrl: flutterSignedFeed, identity: identity, fetcher: fetcher);
  final AppPaths paths;
  final String _rootHex;
  final SignatureVerifier _verifier;
  final DateTime Function() _now;
  @override
  bool get trustedChannelConfigured {
    try {
      return _hex(_rootHex, 32).any((byte) => byte != 0) &&
          identity.productId == Product.id;
    } catch (_) {
      return false;
    }
  }

  Future<String?> _highest() async {
    final file = File(p.join(paths.dataRoot.path, '.trusted-update-highwater'));
    // Check current and previous independently: never roll back because a newer record is malformed.
    String? highest;
    for (final candidate in [file, File('${file.path}.prev')]) {
      final kind =
          await FileSystemEntity.type(candidate.path, followLinks: false);
      if (kind == FileSystemEntityType.notFound) continue;
      if (kind != FileSystemEntityType.file || await candidate.length() > 128)
        throw const FormatException('Unsafe update version record');
      final value = _version((await candidate.readAsString()).trim());
      if (highest == null || compareVersions(value, highest) > 0)
        highest = value;
    }
    return highest;
  }

  @override
  Future<UpdateCheckResult> check(String currentVersion) async {
    if (!trustedChannelConfigured)
      throw const FormatException(
          'Independent Flutter update trust root is not configured');
    final response = await fetcher(Uri.parse(flutterSignedFeed));
    if (!response.ok)
      throw const FormatException('Invalid signed update response');
    return _verifyEnvelope(response.body, currentVersion, remember: true);
  }

  /// Revalidate original signed bytes, current trust, expiry and on-disk
  /// monotonic floor immediately before downloading or opening a package.
  /// A stale or caller-modified descriptor is never sufficient authorization.
  Future<void> revalidate(
      UpdateDownload candidate, String currentVersion) async {
    final raw = candidate.signedEnvelope;
    if (!candidate.signed || raw == null)
      throw const FormatException('Missing signed update envelope');
    final checked = await _verifyEnvelope(raw, currentVersion, remember: false);
    final selected = checked.download;
    if (selected == null ||
        candidate.fileName != selected.fileName ||
        candidate.packageType != selected.packageType ||
        candidate.url != selected.url ||
        candidate.size != selected.size ||
        candidate.sha512 != selected.sha512 ||
        candidate.expiresAt != selected.expiresAt) {
      throw const FormatException(
          'Signed package descriptor no longer matches trusted release');
    }
  }

  Future<UpdateCheckResult> _verifyEnvelope(String body, String currentVersion,
      {required bool remember}) async {
    if (!trustedChannelConfigured)
      throw const FormatException(
          'Independent Flutter update trust root is not configured');
    final current = _version(currentVersion), highest = await _highest();
    if (utf8.encode(body).length > maxSignedMetadata ||
        findDuplicateJsonKeys(body).isNotEmpty) {
      throw const FormatException('Invalid signed update envelope');
    }
    final envelope = _object(jsonDecode(body), {'payload', 'signature'});
    final payload = envelope['payload'], signature = envelope['signature'];
    if (payload is! String || signature is! String)
      throw const FormatException('Invalid signature envelope');
    final raw = base64Decode(payload);
    if (raw.isEmpty ||
        raw.length > maxSignedMetadata ~/ 2 ||
        base64Encode(raw) != payload ||
        !await _verifier(_hex(_rootHex, 32), _hex(signature, 64), raw))
      throw const FormatException('Update signature rejected');
    final text = utf8.decode(raw);
    if (findDuplicateJsonKeys(text).isNotEmpty)
      throw const FormatException('Duplicate signed metadata keys');
    final m = _object(jsonDecode(text), {
      'schema',
      'product',
      'channel',
      'version',
      'issued_at',
      'expires_at',
      'assets',
      'notes'
    });
    final version = _version(m['version']);
    final now = _now().toUtc();
    final seconds = now.millisecondsSinceEpoch ~/ 1000;
    final issued = m['issued_at'],
        expires = m['expires_at'],
        notes = m['notes'];
    if (m['schema'] != 1 ||
        m['product'] != Product.id ||
        m['channel'] != 'stable' ||
        issued is! int ||
        expires is! int ||
        issued <= 0 ||
        issued > seconds + 300 ||
        expires <= seconds ||
        expires <= issued ||
        expires - issued > 366 * 86400 ||
        notes is! String ||
        utf8.encode(notes).length > 8192 ||
        compareVersions(version, current) < 0 ||
        highest != null && compareVersions(version, highest) < 0)
      throw const FormatException(
          'Signed update identity, lifetime or rollback check failed');
    final assets = m['assets'];
    if (assets is! List || assets.isEmpty || assets.length > 8)
      throw const FormatException('Invalid signed assets');
    final ids = <String>{};
    UpdateDownload? selected;
    int rank = -1;
    final arch = PackageNames.normalizeArchitecture(identity.architecture);
    for (final item in assets) {
      final a =
          _object(item, {'platform', 'arch', 'kind', 'name', 'size', 'sha512'});
      final platform = a['platform'],
          architecture = a['arch'],
          kind = a['kind'],
          name = a['name'],
          size = a['size'],
          digest = a['sha512'];
      if (platform is! String ||
          architecture is! String ||
          kind is! String ||
          name is! String ||
          size is! int ||
          size < 1 ||
          size > maxSignedAsset ||
          digest is! String ||
          digest.length != 88 ||
          base64Decode(digest).length != 64 ||
          base64Encode(base64Decode(digest)) != digest ||
          name != _name(version, platform, architecture, kind) ||
          !ids.add('$platform/$architecture/$kind'))
        throw const FormatException('Invalid signed asset identity');
      if (platform == identity.platform && architecture == arch) {
        final priority =
            ['app_zip', 'portable', 'appimage'].contains(kind) ? 2 : 1;
        if (priority > rank) {
          rank = priority;
          selected = UpdateDownload(
              fileName: name,
              packageType: kind,
              url: '${_releaseBase}download/next-flutter-v$version/$name',
              sha512: digest,
              size: size,
              signed: true,
              expiresAt: DateTime.fromMillisecondsSinceEpoch(expires * 1000,
                  isUtc: true),
              signedEnvelope: body);
        }
      }
    }
    if (selected == null)
      throw const FormatException('No signed package for this platform');
    if (remember &&
        (highest == null || compareVersions(version, highest) > 0)) {
      await writeAtomicFile(
          File(p.join(paths.dataRoot.path, '.trusted-update-highwater')),
          version);
    }
    final available = compareVersions(version, current) > 0;
    return UpdateCheckResult(
        status:
            available ? UpdateCheckStatus.available : UpdateCheckStatus.latest,
        productId: Product.id,
        productName: Product.displayName,
        currentVersion: current,
        latestVersion: version,
        releaseUrl: '${_releaseBase}tag/next-flutter-v$version',
        releaseNotes: notes,
        platform: identity.platform,
        architecture: arch,
        checkedAt: now,
        download: available ? selected : null);
  }
}
