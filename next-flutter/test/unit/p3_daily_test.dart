import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart' show FontLoader;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/app/settings.dart';
import 'package:mootool_next_flutter/core/storage/snapshot_backup.dart';
import 'package:mootool_next_flutter/design/theme.dart';
import 'package:mootool_next_flutter/features/local/local_job.dart';
import 'package:mootool_next_flutter/features/local/local_tool_pages.dart';
import 'package:mootool_next_flutter/features/regex/regex_engine.dart';
import 'package:mootool_next_flutter/features/protobuf/protobuf_engine.dart';

void main() {
  test(
      'actual local job regex matching, named replacements, cancellation and deadline',
      () async {
    final values = await LocalJob()
        .run('match', {'pattern': r'(moo)(\d+)', 'source': 'moo1 moo22'});
    expect(values, contains('5: moo22'));
    expect(
        RegexEngine().replaceRegex(r'(?<animal>cat)(\d+)', 'cat1 cat2',
            r'${animal}-$2-$$', const RegexOptions()),
        r'cat-1-$ cat-2-$');
    expect(
        () => RegexEngine().replaceRegex(
            r'(a+)', 'a' * 200000, r'$1$1$1', const RegexOptions()),
        throwsFormatException);
    final bad = {'pattern': r'^(a+)+$', 'source': 'a' * 40000 + '!'};
    await expectLater(
        LocalJob(timeout: const Duration(milliseconds: 100)).run('match', bad),
        throwsFormatException);
    final job = LocalJob(), future = job.run('match', bad);
    job.cancel();
    await expectLater(future, throwsFormatException);
    expect(await LocalJob().run('match', {'pattern': 'a', 'source': 'a'}),
        contains('0: a'));
  });
  test(
      'AES-GCM authenticated local envelope, random salt and nonce, wrong key and tamper',
      () async {
    const passphrase = 'synthetic strong passphrase';
    const source = 'MooTool 中文 日本語';
    Future<String> encrypt() =>
        LocalJob(timeout: const Duration(seconds: 25)).run('encrypt',
            {'algorithm': 'AES-GCM', 'source': source, 'key': passphrase});
    Future<String> decrypt(String envelope, String key) =>
        LocalJob(timeout: const Duration(seconds: 25)).run('decrypt',
            {'algorithm': 'AES-GCM', 'source': envelope, 'key': key});
    final first = await encrypt(), second = await encrypt();
    expect(first, startsWith('MooTool-GCM1:'));
    expect(first, isNot(second));
    expect(await decrypt(first, passphrase), source);
    // Independent macOS CommonCrypto PBKDF2 + CryptoKit AES.GCM vector,
    // synthetic fixed salt 0...15 / nonce 16...27 for interoperability only.
    const vector =
        'MooTool-GCM1:AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaG6j4dAZg3mw73uE0Tj9TLAL8jHXsdKG63qtYShu8/V7YUnOCdKwjHEA=';
    expect(await decrypt(vector, passphrase), source);

    await expectLater(
        decrypt(first, 'incorrect passphrase'), throwsFormatException);
    final bytes = base64Decode(first.split(':').last);
    bytes[bytes.length - 1] ^= 1;
    await expectLater(
        decrypt('MooTool-GCM1:${base64Encode(bytes)}', passphrase),
        throwsFormatException);
    await expectLater(decrypt('504a3eb1fee7af3af9561f37a6f12fa8', passphrase),
        throwsFormatException);
  }, timeout: const Timeout(Duration(minutes: 2)));
  test(
      'sensitive legacy preserved but hidden, new sessions and backup exclude private input',
      () async {
    final root = Directory.systemTemp.createTempSync('flutter-daily-private-');
    final paths = AppPaths(root), c = AppController(paths);
    addTearDown(() {
      c.dispose();
      root.deleteSync(recursive: true);
    });
    await paths.ensure();
    await paths.workspaceFile.writeAsString(jsonEncode({
      'locals': {
        'regex': {'left': 'old-source-secret'},
        'crypto': {
          'options': {'key': 'old-key-secret'}
        },
        'protobuf': {'right': 'old-wire-secret'}
      },
      'favorites': [
        {
          'id': 'old',
          'toolId': 'regex',
          'name': 'example',
          'value': 'old-favorite-source'
        }
      ],
    }));
    await c.load();
    expect(c.localFor('crypto').options, isEmpty);
    expect(c.localFor('regex').left, isEmpty);
    expect(c.favorites, isEmpty);
    expect(c.hasPrivateLegacy, true);
    c.openTool('crypto');
    c.localFor('crypto').options['key'] = 'new-key-secret';
    c.localFor('crypto').right = 'new-cipher-secret';
    c.openTool('regex');
    expect(c.localFor('crypto').options, isEmpty);
    c.localFor('regex').left = 'new-regex-secret';
    c.addFavorite('regex', '[a-z]+', '[a-z]+');
    await c.persist();
    final saved = await paths.workspaceFile.readAsString();
    expect(saved, contains('old-key-secret'));
    expect(saved, isNot(contains('new-key-secret')));
    expect(saved, isNot(contains('new-regex-secret')));
    final snapshot = await SnapshotBackup.create(paths);
    final backed = await File('${snapshot.path}/workspace.json').readAsString();
    for (final s in [
      'old-source-secret',
      'old-key-secret',
      'old-wire-secret',
      'old-favorite-source',
      'new-key-secret',
      'new-regex-secret',
      'new-cipher-secret'
    ]) expect(backed, isNot(contains(s)));
    expect(backed, contains('[a-z]+'));
  });
  test(
      'strict wire inspector and schema conversion preserve signed/full-width values',
      () async {
    final engine = ProtobufEngine();
    expect(
        await LocalJob()
            .run('wire', {'source': '08ffffffffffffffffff01', 'format': 'Hex'}),
        contains('18446744073709551615'));
    for (final bad in [
      '00',
      '0a07ff',
      '0901',
      '0b',
      '088080808080808080808002',
      '08',
      'ffffffffffffffffff01'
    ]) {
      expect(() => engine.decodeWire(bad, 'Hex'), throwsFormatException,
          reason: bad);
    }
    const schema =
        'syntax="proto3"; message M { int32 value = 1; int64 wide = 2; bytes data = 3; repeated uint32 items = 4; }';
    final encoded = engine.jsonToProtobuf(
        schema,
        'M',
        '{"value":-2,"wide":"9223372036854775807","data":"AAH/","items":[1,4294967295]}',
        'Hex');
    expect(jsonDecode(engine.protobufToJson(schema, 'M', encoded, 'Hex')), {
      'value': -2,
      'wide': '9223372036854775807',
      'data': 'AAH/',
      'items': [1, 4294967295]
    });
    expect(
        jsonDecode(
            engine.protobufToJson(schema, 'M', '2203010203', 'Hex'))['items'],
        [1, 2, 3]);
    expect(() => engine.protobufToJson(schema, 'M', '2801', 'Hex'),
        throwsFormatException);
    expect(() => engine.jsonToProtobuf(schema, 'M', '{"unknown":1}', 'Hex'),
        throwsFormatException);
    expect(
        () => engine.jsonToProtobuf(
            'message M { map<string,string> v=1; }', 'M', '{}', 'Hex'),
        throwsFormatException);
  });
  testWidgets(
      'daily tools have no layout overflow on three widths and languages',
      (tester) async {
    final root = Directory.systemTemp.createTempSync('flutter-daily-layout-');
    final c = AppController(AppPaths(root));
    addTearDown(() {
      c.dispose();
      root.deleteSync(recursive: true);
    });
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    final output = Platform.environment['MOOTOOL_DAILY_CAPTURE_DIR'],
        sdk = Platform.environment['MOOTOOL_CAPTURE_FLUTTER_SDK'];
    if (output != null && sdk != null && Platform.isMacOS) {
      await tester.runAsync(() async {
        for (final name in ['Roboto', 'Ahem', 'monospace']) {
          final loader = FontLoader(name);
          loader.addFont(
              File('/System/Library/Fonts/Supplemental/Arial Unicode.ttf')
                  .readAsBytes()
                  .then((v) => v.buffer.asByteData()));
          await loader.load();
        }
        final icons = FontLoader('MaterialIcons');
        icons.addFont(File(
                '$sdk/bin/cache/artifacts/material_fonts/MaterialIcons-Regular.otf')
            .readAsBytes()
            .then((v) => v.buffer.asByteData()));
        await icons.load();
      });
    }
    Future<void> capture(GlobalKey key, String name) async {
      if (output == null || sdk == null || !Platform.isMacOS) return;
      await tester.runAsync(() async {
        final boundary =
            key.currentContext!.findRenderObject() as RenderRepaintBoundary;
        final image = await boundary.toImage(pixelRatio: 1);
        final png = await image.toByteData(format: ui.ImageByteFormat.png);
        final file = File('$output/$name.png');
        await file.parent.create(recursive: true);
        await file.writeAsBytes(png!.buffer.asUint8List());
        image.dispose();
      });
    }

    await tester.runAsync(c.load);
    for (final lang in AppLanguage.values) {
      c.settings.language = lang;
      for (final brightness in [Brightness.dark, Brightness.light]) {
        for (final width in [1224.0, 808.0, 544.0]) {
          tester.view.physicalSize = Size(width, 596);
          for (final (id, page) in [
            ('regex', RegexToolPage(controller: c)),
            ('crypto', CryptoToolPage(controller: c)),
            ('encode', EncodeToolPage(controller: c)),
            ('calculator', CalculatorToolPage(controller: c)),
            ('timeConvert', TimeConvertToolPage(controller: c)),
            ('cron', CronToolPage(controller: c)),
            ('colorBoard', ColorBoardToolPage(controller: c)),
            ('protobuf', ProtobufToolPage(controller: c)),
            ('uaParse', UaParseToolPage(controller: c))
          ]) {
            if (id == 'regex') {
              c.localFor(id).left = 'moo1 moo22';
              c.localFor(id).right = '0: moo1 [moo, 1]\n5: moo22 [moo, 22]';
            }
            if (id == 'crypto') {
              c.localFor(id).left = 'Synthetic local document';
              c.localFor(id).right = 'MooTool-GCM1: example preview';
            }
            if (id == 'protobuf') {
              c.localFor(id).tab = 'wire';
              c.localFor(id).left = '080112034d6f6f';
              c.localFor(id).right =
                  'field=1 wire=0 offset=0 value=1\nfield=2 wire=2 offset=2 length=3 raw hex 4d6f6f';
            }
            final key = GlobalKey();
            await tester.pumpWidget(MaterialApp(
                theme: buildTheme(brightness: brightness, uiFontSize: 13),
                home: Scaffold(body: RepaintBoundary(key: key, child: page))));
            await tester.pumpAndSettle();
            expect(tester.takeException(), isNull,
                reason: '$id $lang $brightness $width');
            if (['regex', 'crypto', 'protobuf'].contains(id) && width != 808)
              await capture(
                  key, '$id-${lang.name}-${brightness.name}-${width.toInt()}');
            await tester.pumpWidget(const SizedBox.shrink());
          }
        }
      }
    }
  });
}
