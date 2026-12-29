import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'dart:ui' as ui;
import 'package:image/image.dart' as img;
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart' show FontLoader;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/app/settings.dart';
import 'package:mootool_next_flutter/design/theme.dart';
import 'package:mootool_next_flutter/core/desktop/desktop_host.dart';
import 'package:mootool_next_flutter/main.dart';
import 'package:mootool_next_flutter/features/image/image_job.dart';
import 'package:mootool_next_flutter/features/pdf/pdf_bridge.dart';
import 'package:mootool_next_flutter/features/calculator/calculator_engine.dart';
import 'package:mootool_next_flutter/features/color/color_engine.dart';
import 'package:mootool_next_flutter/features/cron/cron_engine.dart';
import 'package:mootool_next_flutter/features/local/local_job.dart';
import 'package:mootool_next_flutter/features/local/local_tool_pages.dart';
import 'package:mootool_next_flutter/features/time/time_engine.dart';

void main() {
  test('exact rational arithmetic and bounded base conversion', () {
    final c = CalculatorEngine();
    expect(c.evaluateExpression('9007199254740993+1'), '9007199254740994');
    expect(c.evaluateExpression('0.1+0.2'), '0.3');
    expect(c.evaluateExpression('1/3'), '0.333333333333333333333333');
    expect(c.evaluateExpression('1/7*7'), '1');
    expect(c.convertBase('z', 36, 10), '35');
    expect(c.convertBase('-0', 10, 16), '0');
    for (final bad in ['1/0', '${'(' * 65}1${')' * 65}', '9' * 129])
      expect(() => c.evaluateExpression(bad), throwsFormatException);
    expect(() => c.convertBase('8', 8, 2), throwsFormatException);
    expect(() => c.convertBase('1', 1, 16), throwsFormatException);
  });
  test('explicit units, overflow, DST ambiguity and fractional roundtrip', () {
    final t = TimeEngine();
    expect(t.timestampToLocal('1704067200000', 'auto', 'UTC').localTime,
        '2024-01-01 00:00:00');
    expect(
        () => t.timestampToLocal('1704067200000', 'second', 'UTC',
            strictUnit: true),
        throwsFormatException);
    expect(
        t
            .timestampToLocal('-1', 'millisecond', 'UTC', strictUnit: true)
            .localTime,
        '1969-12-31 23:59:59.999');
    expect(t.localToTimestamp('1969-12-31 23:59:59.999', 'millisecond', 'UTC'),
        '-1');
    expect(
        () => t.localToTimestamp(
            '2024-03-10 02:30:00', 'second', 'America/New_York'),
        throwsFormatException);
    expect(
        () => t.localToTimestamp(
            '2024-11-03 01:30:00', 'second', 'America/New_York'),
        throwsFormatException);
    final first = int.parse(t.localToTimestamp(
        '2024-11-03 01:30:00', 'second', 'America/New_York',
        ambiguity: 'earlier'));
    final last = int.parse(t.localToTimestamp(
        '2024-11-03 01:30:00', 'second', 'America/New_York',
        ambiguity: 'later'));
    expect(last - first, 3600);
    expect(
        () => t.timestampToLocal('999999999999999999', 'millisecond', 'UTC',
            strictUnit: true),
        throwsFormatException);
    expect(() => t.localToTimestamp('2024-01-01 00:00:00.001', 'second', 'UTC'),
        throwsFormatException);
  });
  test('Cron separates Unix OR and Quartz numeric weekdays; DST gaps and folds',
      () async {
    final c = CronEngine();
    final now = DateTime.utc(2026, 7, 17, 10);
    expect(
        c.nextCronRuns('0 0 9 ? * 1', 'UTC', count: 1, currentDate: now).first,
        contains('2026-07-19'));
    expect(
        c.nextCronRuns('0 9 20 * 1', 'UTC',
            count: 2, currentDate: now, dialect: CronDialect.unix),
        everyElement(contains('09:00:00')));
    expect(
        c
            .nextCronRuns('0 9 20 * 1', 'UTC',
                count: 2, currentDate: now, dialect: CronDialect.unix)
            .first,
        contains('2026-07-20'));
    expect(
        c
            .nextCronRuns('0 9 20 * 1', 'UTC',
                count: 2, currentDate: now, dialect: CronDialect.unix)
            .last,
        contains('2026-07-27'));
    final folds = c.nextCronRuns('30 1 * * *', 'America/New_York',
        count: 2,
        currentDate: DateTime.utc(2024, 11, 3, 0),
        dialect: CronDialect.unix);
    expect(folds.first, contains('2024-11-03 01:30:00 GMT-04:00'));
    expect(folds.last, contains('2024-11-03 01:30:00 GMT-05:00'));
    final spring = c.nextCronRuns('30 2 * * *', 'America/New_York',
        count: 1,
        currentDate: DateTime.utc(2024, 3, 10, 0),
        dialect: CronDialect.unix);
    expect(spring.single, contains('2024-03-11 02:30:00'));
    for (final bad in [
      '0 */0 * * * ?',
      '0 90 * * * ?',
      '0 0 9 1 * 2',
      '0 0 9 ? * 0',
      '0 0 9 ? * MON#2'
    ]) {
      expect(() => c.nextCronRuns(bad, 'UTC', count: 1, currentDate: now),
          throwsFormatException,
          reason: bad);
    }
    expect(
        await LocalJob().run('cron',
            {'source': '*/5 * * * *', 'dialect': 'unix', 'zone': 'UTC'}),
        contains('GMT+00:00'));
  });
  test('WCAG contrast and strict RGB/HSL preserve exact channels', () {
    final c = ColorEngine(),
        black = c.parseColor('#000'),
        white = c.parseColor('#fff');
    expect(c.contrast(black, white), closeTo(21, 1e-12));
    expect(c.contrast(c.parseColor('#777'), white), closeTo(4.48, .01));
    expect(c.bestTextColor(c.parseColor('#777')), '#000000');
    expect(c.parseColor('hsl(120, 100%, 50%)'),
        const RgbColor(r: 0, g: 255, b: 0));
    expect(c.hslString(c.parseColor('#FF0000')), 'hsl(0.0, 100.0%, 50.0%)');
    expect(() => c.parseColor('rgba(1,2,3,0.5)'), throwsFormatException);
    expect(c.tones(c.parseColor('#718F76')), hasLength(7));
  });
  test(
      'actual RSA-PSS generation and local signature verification, external interoperability',
      () async {
    final pair = jsonDecode(await LocalJob(timeout: const Duration(seconds: 60))
        .run('rsa-generate', {'bits': '2048'})) as Map;
    final pub = pair['publicPem'] as String,
        priv = pair['privatePem'] as String;
    const source = 'Synthetic MooTool signature 中文';
    final sign =
        await LocalJob().run('rsa-sign', {'source': source, 'pem': priv});
    expect(
        await LocalJob().run(
            'rsa-verify', {'source': source, 'pem': pub, 'signature': sign}),
        'VALID');
    expect(
        await LocalJob().run('rsa-verify',
            {'source': '$source!', 'pem': pub, 'signature': sign}),
        'INVALID');
    await expectLater(
        LocalJob().run('rsa-sign', {'source': source, 'pem': pub}),
        throwsFormatException);
    if (Platform.isMacOS && File('/usr/bin/openssl').existsSync()) {
      final root =
          Directory.systemTemp.createTempSync('mootool-rsa-synthetic-');
      addTearDown(() => root.deleteSync(recursive: true));
      final pubFile = File('${root.path}/pub.pem')..writeAsStringSync(pub),
          privFile = File('${root.path}/private.pem')..createSync();
      await Process.run('/bin/chmod', ['600', privFile.path]);
      privFile.writeAsStringSync(priv);
      final spki = '${root.path}/spki.pem',
          msg = File('${root.path}/message')..writeAsStringSync(source),
          sig = File('${root.path}/sig.bin')
            ..writeAsBytesSync(base64Decode(sign));
      Future<void> openssl(List<String> args) async {
        final result = await Process.run('/usr/bin/openssl', args);
        expect(result.exitCode, 0, reason: result.stderr.toString());
      }

      await openssl([
        'rsa',
        '-RSAPublicKey_in',
        '-in',
        pubFile.path,
        '-pubout',
        '-out',
        spki
      ]);
      await openssl([
        'dgst',
        '-sha256',
        '-verify',
        spki,
        '-signature',
        sig.path,
        '-sigopt',
        'rsa_padding_mode:pss',
        '-sigopt',
        'rsa_pss_saltlen:32',
        msg.path
      ]);
      await openssl([
        'dgst',
        '-sha256',
        '-sign',
        privFile.path,
        '-out',
        sig.path,
        '-sigopt',
        'rsa_padding_mode:pss',
        '-sigopt',
        'rsa_pss_saltlen:32',
        msg.path
      ]);
      expect(
          await LocalJob().run('rsa-verify', {
            'source': source,
            'pem': pub,
            'signature': base64Encode(sig.readAsBytesSync())
          }),
          'VALID');
    }
  }, timeout: const Timeout(Duration(minutes: 2)));
  test(
      'real local image palette worker samples opaque colors and skips transparency',
      () async {
    final image = img.Image(width: 96, height: 64, numChannels: 4);
    for (final p in image) {
      if (p.x < 32) {
        p.setRgba(220, 20, 40, 255);
      } else if (p.x < 64) {
        p.setRgba(20, 180, 100, 255);
      } else {
        p.setRgba(0, 0, 255, 0);
      }
    }
    final bytes = Uint8List.fromList(img.encodePng(image));
    final helper = Platform.environment['MOOTOOL_FLUTTER_PDF_TEST_HELPER'];
    Uint8List frozen = bytes;
    if (helper != null) {
      final root = Directory.systemTemp.createTempSync('mootool-palette-');
      addTearDown(() => root.deleteSync(recursive: true));
      final file = File('${root.path}/synthetic.png')..writeAsBytesSync(bytes);
      frozen = await PdfBridge(executable: helper)
          .readMedia(file.path, PdfCancellation());
      expect(file.readAsBytesSync(), bytes);
    }
    final palette =
        await ImageJob().run<List<String>>({'op': 'palette', 'bytes': frozen});
    expect(palette, containsAll(['#DC1428', '#14B464']));
    expect(palette, isNot(contains('#0000FF')));
  });
  testWidgets('real calculator keypad and color control, time conversion',
      (tester) async {
    final root = Directory.systemTemp.createTempSync('mootool-utility-ui-'),
        c = AppController(AppPaths(root));
    addTearDown(() {
      c.dispose();
      root.deleteSync(recursive: true);
    });
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(1120, 770);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.runAsync(c.load);
    c.settings.language = AppLanguage.enUS;
    Future<void> page(Widget w) async {
      await tester.pumpWidget(MaterialApp(
          theme: buildTheme(brightness: Brightness.dark, uiFontSize: 13),
          home: Scaffold(body: w)));
      await tester.pumpAndSettle();
    }

    await page(CalculatorToolPage(controller: c));
    for (final key in ['2', '+', '3', '=']) {
      await tester.tap(find.text(key).last);
      await tester.pumpAndSettle();
    }
    expect(c.localFor('calculator').right, '5');
    await page(ColorBoardToolPage(controller: c));
    final field = find.byType(TextField).first;
    await tester.enterText(field, '#ff0000');
    await tester.pump();
    await tester.tap(find.text('Apply'));
    await tester.pumpAndSettle();
    expect(c.localFor('colorBoard').left, '#FF0000');
    expect(find.text('21.00 : 1'), findsNothing);
    c.localFor('timeConvert').left = '0';
    c
        .localFor('timeConvert')
        .options
        .addAll({'unitMode': 'second', 'zone': 'UTC'});
    await page(TimeConvertToolPage(controller: c));
    await tester.tap(find.text(c.t('time.toLocal')));
    await tester.pumpAndSettle();
    expect(c.localFor('timeConvert').right, '1970-01-01 00:00:00');
    Future<void> awaitResult(bool Function() probe) async {
      for (var i = 0; i < 30; i++) {
        await tester.pump();
        if (probe()) return;
        await tester.runAsync(
            () => Future<void>.delayed(const Duration(milliseconds: 30)));
      }
      fail('Isolated widget operation did not complete');
    }

    c.localFor('regex').left = 'moo17';
    c.localFor('regex').options['pattern'] = r'(moo)(\d+)';
    await page(RegexToolPage(controller: c));
    await tester.tap(find.text('Match'));
    await awaitResult(() => c.localFor('regex').right.contains('moo17'));
    c.localFor('protobuf').tab = 'wire';
    c.localFor('protobuf').left = '0801';
    await page(ProtobufToolPage(controller: c));
    await tester.tap(find.text('Inspect wire'));
    await awaitResult(() => c.localFor('protobuf').right.contains('field=1'));
    c.localFor('cron').left = '*/5 * * * *';
    c.localFor('cron').options.addAll({'dialect': 'unix', 'zone': 'UTC'});
    await page(CronToolPage(controller: c));
    await tester.tap(find.text('Preview next runs'));
    await awaitResult(() => c.localFor('cron').right.contains('GMT+00:00'));
    await tester.pump(const Duration(milliseconds: 500));
    await tester.pumpWidget(const SizedBox.shrink());
  });
  testWidgets(
      'full utility shell: three languages, two themes, desktop and compact',
      (tester) async {
    final root = Directory.systemTemp.createTempSync('mootool-utility-shell-');
    final c = AppController(AppPaths(root), desktopHost: MemoryDesktopHost());
    addTearDown(() {
      c.dispose();
      root.deleteSync(recursive: true);
    });
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    final output = Platform.environment['MOOTOOL_UTILITY_CAPTURE_DIR'],
        sdk = Platform.environment['MOOTOOL_CAPTURE_FLUTTER_SDK'];
    await tester.runAsync(() async {
      await c.load();
      if (output == null || sdk == null || !Platform.isMacOS) return;
      for (final name in ['Roboto', 'Ahem', 'monospace']) {
        final font = FontLoader(name);
        font.addFont(
            File('/System/Library/Fonts/Supplemental/Arial Unicode.ttf')
                .readAsBytes()
                .then((b) => b.buffer.asByteData()));
        await font.load();
      }
      final icons = FontLoader('MaterialIcons');
      icons.addFont(File(
              '$sdk/bin/cache/artifacts/material_fonts/MaterialIcons-Regular.otf')
          .readAsBytes()
          .then((b) => b.buffer.asByteData()));
      await icons.load();
    });
    final key = GlobalKey();
    await tester.pumpWidget(
        RepaintBoundary(key: key, child: MooToolApp(controller: c)));
    for (final language in AppLanguage.values) {
      c.settings.language = language;
      for (final theme in [ThemePreference.dark, ThemePreference.light]) {
        c.settings.theme = theme;
        for (final width in [1440.0, 760.0]) {
          tester.view.physicalSize = Size(width, 840);
          for (final route in [
            'calculator',
            'colorBoard',
            'timeConvert',
            'cron',
            'crypto',
            'protobuf'
          ]) {
            c.openTool(route);
            final session = c.localFor(route);
            switch (route) {
              case 'calculator':
                session.left = '(12.5 + 3.75) * 8';
                session.right = '130';
              case 'colorBoard':
                session.left = '#738D76';
                session.options['foreground'] = '#000000';
              case 'timeConvert':
                session.left = '1704067200000';
                session.right = '2024-01-01 08:00:00';
                session.options.addAll(
                    {'unitMode': 'millisecond', 'zone': 'Asia/Shanghai'});
              case 'cron':
                session.left = '0 9 * * MON-FRI';
                session.options.addAll({'dialect': 'unix', 'zone': 'UTC'});
                session.right =
                    '2027-01-04 09:00:00 GMT+00:00\n2027-01-05 09:00:00 GMT+00:00';
              case 'crypto':
                session.tab = 'asymmetric';
                session.left = 'Synthetic signed message';
                session.right = 'VALID';
              case 'protobuf':
                session.tab = 'json';
                session.left = '{"name":"Moo","age":25}';
                session.right = '0a034d6f6f1019';
            }
            c.refresh();
            await tester.pumpAndSettle();
            expect(tester.takeException(), isNull,
                reason: '$language $theme $width $route');
            if (output != null && sdk != null && Platform.isMacOS)
              await tester.runAsync(() async {
                final b = key.currentContext!.findRenderObject()
                    as RenderRepaintBoundary;
                final image = await b.toImage(pixelRatio: 1),
                    data =
                        await image.toByteData(format: ui.ImageByteFormat.png);
                final file = File(
                    '$output/$route-${language.name}-${theme.name}-${width.toInt()}.png');
                await file.parent.create(recursive: true);
                await file.writeAsBytes(data!.buffer.asUint8List());
                image.dispose();
              });
          }
        }
      }
    }
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
