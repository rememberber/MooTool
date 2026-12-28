import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart' show FontLoader;
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as img;
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/app/settings.dart';
import 'package:mootool_next_flutter/design/theme.dart';
import 'package:mootool_next_flutter/features/image/image_library.dart';
import 'package:mootool_next_flutter/features/image/image_page.dart';
import 'package:mootool_next_flutter/features/image/image_process.dart';
import 'package:mootool_next_flutter/features/image/image_tools.dart';
import 'package:mootool_next_flutter/features/image/safe_image.dart';
import 'package:mootool_next_flutter/features/pdf/pdf_bridge.dart';
import 'package:mootool_next_flutter/features/qr/qr_engine.dart';
import 'package:mootool_next_flutter/features/qr/qr_page.dart';

Uint8List _png({bool alpha = false}) {
  final i = img.Image(width: 48, height: 32, numChannels: 4);
  img.fill(i, color: img.ColorRgba8(180, 40, 90, alpha ? 60 : 255));
  return Uint8List.fromList(img.encodePng(i));
}

class FakeQr implements QrLocalService {
  @override
  bool get available => true;
  @override
  Future<String> recognize(String path, PdfCancellation cancel) async =>
      'UTF-8 (23 B)\nhttps://example.invalid';
  @override
  Future<void> save(
      String path, Uint8List bytes, PdfCancellation cancel) async {}
}

void main() {
  final helper = Platform.environment['MOOTOOL_FLUTTER_PDF_TEST_HELPER'];
  test(
      'actual Dart-to-Rust recognition, selected bytes and no-clobber image export',
      () async {
    if (helper == null) return;
    final root = Directory.systemTemp.createTempSync('flutter-qr-real-');
    addTearDown(() => root.deleteSync(recursive: true));
    final bridge = PdfBridge(executable: helper);
    for (final text in ['MooTool QR', '中文・日本語', 'https://example.invalid']) {
      final bytes = QrEngine().generatePng(text);
      final original = File('${root.path}/source.png');
      await original.writeAsBytes(bytes);
      expect(await bridge.recognizeQr(original.path, PdfCancellation()),
          contains(text));
      expect(await bridge.readMedia(original.path, PdfCancellation()), bytes);
      final out = File('${root.path}/new-${text.length}.png');
      await bridge.exportMedia(out.path, bytes, PdfCancellation());
      await expectLater(bridge.exportMedia(out.path, _png(), PdfCancellation()),
          throwsFormatException);
      expect(await out.readAsBytes(), bytes);
      expect(await original.readAsBytes(), bytes);
    }
    await expectLater(
        bridge.recognizeQr('${root.path}/missing.png', PdfCancellation()),
        throwsFormatException);
    expect(() => QrEngine().generatePng('大' * 1000), throwsFormatException);
  }, skip: helper == null ? 'Requires compiled companion' : false);
  test('native atomic image rename rejects occupied names and stale SHA',
      () async {
    if (helper == null) return;
    final root = Directory.systemTemp.createTempSync('flutter-rename-native-');
    addTearDown(() => root.deleteSync(recursive: true));
    final bridge = PdfBridge(executable: helper);
    final library =
        ImageLibrary(Directory('${root.path}/images'), companion: bridge);
    final bytes = _png(), different = _png(alpha: true);
    await library.save(name: 'original.png', bytes: bytes);
    await library.save(name: 'occupied.png', bytes: different);
    await expectLater(
        library.rename('original.png', 'occupied.png'), throwsFormatException);
    expect((await library.read('original.png')).bytes, bytes);
    expect((await library.read('occupied.png')).bytes, different);
    await expectLater(
        bridge.renameMedia('${library.directory.path}/original.png',
            '${library.directory.path}/stale.png', '0' * 64, PdfCancellation()),
        throwsFormatException);
    expect((await library.read('original.png')).bytes, bytes);
    final moved = await library.rename('original.png', 'renamed.png');
    expect(moved.bytes, bytes);
    expect(File('${library.directory.path}/original.png').existsSync(), false);
    expect((await library.read('renamed.png')).bytes, bytes);
  }, skip: helper == null ? 'Requires native helper' : false);
  test(
      'preflight rejects oversized dimensions, animated PNG, alpha loss, preserves originals',
      () async {
    final root = Directory.systemTemp.createTempSync('flutter-media-safe-');
    addTearDown(() => root.deleteSync(recursive: true));
    final companion = helper == null ? null : PdfBridge(executable: helper);
    final library =
        ImageLibrary(Directory('${root.path}/images'), companion: companion);
    final alpha = _png(alpha: true);
    expect(
        () => compressImageBytes(alpha, CompressImageOptions(format: 'jpeg')),
        throwsFormatException);
    final jpg = compressImageBytes(alpha,
        CompressImageOptions(format: 'jpeg', whiteMatte: true, scale: .5));
    expect(img.decodeJpg(jpg)!.width, 24);
    final oversize = Uint8List.fromList(alpha);
    ByteData.sublistView(oversize).setUint32(16, 8193, Endian.big);
    expect(() => boundedDecodeRaster(oversize), throwsFormatException);
    final apng = base64Decode(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACGFjVEwAAAACAAAAAPONk3AAAAAaZmNUTAAAAAAAAAABAAAAAQAAAAAAAAAAAAEACgAAWn8w0AAAAA1JREFUeJxj+M/A8B8ABQAB/4mZPR0AAAAaZmNUTAAAAAEAAAABAAAAAQAAAAAAAAAAAAEACgAAwQzaBAAAABFmZEFUAAAAAnicY2D4z/AfAAQBAf9i5+mcAAAAAElFTkSuQmCC');
    expect(() => boundedDecodeRaster(apng), throwsFormatException);
    await library.save(name: 'a.png', bytes: alpha);
    await expectLater(
        library.save(name: 'a.png', bytes: _png()), throwsA(anything));
    expect((await library.read('a.png')).bytes, alpha);
    final unique = await library.saveUnique(name: 'a.png', bytes: _png());
    expect(unique.name, isNot('a.png'));
    if (!Platform.isWindows) {
      final link = Link('${library.directory.path}/linked.png');
      await link.create('${library.directory.path}/a.png');
      expect((await library.list()).map((v) => v.name),
          isNot(contains('linked.png')));
      await expectLater(library.read('linked.png'), throwsFormatException);
    }
    final out = Directory('${root.path}/out')..createSync();
    await library.exportTo(['a.png'], out);
    await expectLater(library.exportTo(['a.png'], out), throwsA(anything));
  });
  test('image batch is prepared before any save and does not delete original',
      () async {
    final root = Directory.systemTemp.createTempSync('flutter-media-prepared-');
    final c = AppController(AppPaths(root));
    addTearDown(() {
      c.dispose();
      root.deleteSync(recursive: true);
    });
    await c.load();
    await c.imageLibrary.save(name: 'source.png', bytes: _png());
    await c.refreshImages(preferred: 'source.png');
    await c.compressSelectedImages(
        CompressImageOptions(format: 'png', scale: .5), 'overwrite');
    expect(c.imagePrepared.length, 1);
    expect((await c.imageLibrary.list()).length, 1);
    expect(img.decodePng(c.imagePrepared.first.bytes)!.width, 24);
    await c.savePreparedImages();
    expect((await c.imageLibrary.list()).length, 2);
    expect((await c.imageLibrary.read('source.png')).bytes, _png());
  });
  testWidgets(
      'QR and image workspaces: three locales, two themes, three widths',
      (tester) async {
    final root = Directory.systemTemp.createTempSync('flutter-media-matrix-');
    final c = AppController(AppPaths(root));
    final output = Platform.environment['MOOTOOL_MEDIA_CAPTURE_DIR'];
    final sdk = Platform.environment['MOOTOOL_CAPTURE_FLUTTER_SDK'];
    if (output != null && sdk != null && Platform.isMacOS) {
      await tester.runAsync(() async {
        for (final fontName in ['Roboto', 'Ahem', 'monospace']) {
          final font = FontLoader(fontName);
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
    }
    Future<void> capture(GlobalKey key, String name, double width) async {
      if (output == null || sdk == null || !Platform.isMacOS || width == 808)
        return;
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

    addTearDown(() {
      c.dispose();
      root.deleteSync(recursive: true);
    });
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    await tester.runAsync(() async {
      await c.load();
      await c.imageLibrary.save(name: 'source.png', bytes: _png());
      await c.refreshImages(preferred: 'source.png');
      await c.compressSelectedImages(
          CompressImageOptions(format: 'png', scale: .5), 'keep');
    });
    for (final lang in AppLanguage.values) {
      c.settings.language = lang;
      for (final brightness in [Brightness.light, Brightness.dark]) {
        for (final width in [1224.0, 808.0, 544.0]) {
          tester.view.physicalSize = Size(width, 720);
          final imageKey = GlobalKey(), qrKey = GlobalKey();
          await tester.pumpWidget(MaterialApp(
              theme: buildTheme(brightness: brightness, uiFontSize: 13),
              home: Scaffold(
                  body: RepaintBoundary(
                      key: imageKey, child: ImageToolPage(controller: c)))));
          await tester.pumpAndSettle();
          expect(tester.takeException(), isNull,
              reason: 'image $lang $brightness $width');
          c.imagePanel = 'compress';
          await tester.pumpWidget(MaterialApp(
              theme: buildTheme(brightness: brightness, uiFontSize: 13),
              home: Scaffold(
                  body: RepaintBoundary(
                      key: imageKey, child: ImageToolPage(controller: c)))));
          await tester.pumpAndSettle();
          expect(tester.takeException(), isNull,
              reason: 'compress $lang $brightness $width');
          await capture(imageKey,
              'image-${lang.name}-${brightness.name}-${width.toInt()}', width);
          c.imagePanel = '';
          await tester.pumpWidget(MaterialApp(
              theme: buildTheme(brightness: brightness, uiFontSize: 13),
              home: Scaffold(
                  body: RepaintBoundary(
                      key: qrKey,
                      child: QrCodeToolPage(
                          controller: c,
                          service: FakeQr(),
                          chooseImage: () async =>
                              '${root.path}/synthetic.png')))));
          await tester.pumpAndSettle();
          await tester.tap(find.byKey(const ValueKey('qr-recognize')));
          await tester.pumpAndSettle();
          expect(
              find.textContaining('https://example.invalid'), findsOneWidget);
          expect(tester.takeException(), isNull,
              reason: 'QR $lang $brightness $width');
          await capture(qrKey,
              'qr-${lang.name}-${brightness.name}-${width.toInt()}', width);
          await tester.pumpWidget(const SizedBox.shrink());
        }
      }
    }
  });
}
