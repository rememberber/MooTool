import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart' show FontLoader;
import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/app/settings.dart';
import 'package:mootool_next_flutter/design/theme.dart';
import 'package:mootool_next_flutter/features/pdf/pdf_bridge.dart';
import 'package:mootool_next_flutter/features/pdf/pdf_page.dart';
import 'package:mootool_next_flutter/core/storage/snapshot_backup.dart';

Uint8List syntheticPdf(String title) {
  final image = Uint8List(750 * 500 * 3);
  var seed = 12345;
  for (var i = 0; i < image.length; i++) {
    seed = (seed * 1664525 + 1013904223) & 0xffffffff;
    image[i] = seed >> 24;
  }
  final contents = ascii.encode(
      'BT /F1 24 Tf 30 650 Td ($title) Tj ET\nq 500 0 0 350 30 30 cm /Photo Do Q\n0 0 100 100 re S');
  final builder = BytesBuilder(copy: false);
  final offsets = <int>[0];
  void text(String value) => builder.add(ascii.encode(value));
  void object(int index, String dictionary, [List<int>? stream]) {
    offsets.add(builder.length);
    text('$index 0 obj\n$dictionary');
    if (stream != null) {
      text('\nstream\n');
      builder.add(stream);
      text('\nendstream');
    }
    text('\nendobj\n');
  }

  text('%PDF-1.4\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  object(3,
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> /XObject << /Photo 5 0 R >> >> /Contents 6 0 R >>');
  object(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  object(
      5,
      '<< /Type /XObject /Subtype /Image /Width 750 /Height 500 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${image.length} >>',
      image);
  object(6, '<< /Length ${contents.length} >>', contents);
  final xref = builder.length;
  text('xref\n0 7\n0000000000 65535 f \n');
  for (final offset in offsets.skip(1)) {
    text('${offset.toString().padLeft(10, '0')} 00000 n \n');
  }
  text('trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n$xref\n%%EOF\n');
  return builder.takeBytes();
}

class FakePdfEngine implements PdfEngine {
  final requests = <PdfCompressionRequest>[];
  final organized = <List<PdfSource>>[];
  final exports = <String>[];
  bool delay = false;
  @override
  bool get available => true;
  PdfPrepared fake({int? target, int pages = 1}) => PdfPrepared(
      data: Uint8List(213000),
      originalSize: 1250000,
      pages: pages,
      attempts: target == null ? 1 : 2,
      optimizedImages: 1,
      resizedImages: 1,
      quality: 80,
      dpi: 180,
      target: target);
  @override
  Future<PdfPrepared> compress(PdfSource source, PdfCompressionRequest request,
      PdfCancellation cancel) async {
    requests.add(request);
    if (delay) {
      final result = Completer<PdfPrepared>();
      cancel.attach(() {
        if (!result.isCompleted) result.completeError(const PdfCancelled());
      });
      return result.future;
    }
    return fake(target: request.targetBytes);
  }

  @override
  Future<PdfPrepared> organize(
      List<PdfSource> sources, PdfCancellation cancel) async {
    organized.add(sources);
    return fake(pages: sources.length);
  }

  @override
  Future<void> export(
      String path, Uint8List bytes, PdfCancellation cancel) async {
    exports.add(path);
  }
}

void main() {
  final helper = Platform.environment['MOOTOOL_FLUTTER_PDF_TEST_HELPER'];
  test(
      'actual Dart bridge to Rust isolated worker; source and output protected',
      () async {
    if (helper == null) return;
    final root = Directory.systemTemp.createTempSync('flutter-pdf-actual-');
    addTearDown(() => root.deleteSync(recursive: true));
    final a = syntheticPdf('synthetic A'), b = syntheticPdf('synthetic B');
    final file = File('${root.path}/a.pdf')..writeAsBytesSync(a);
    final other = File('${root.path}/b.pdf')..writeAsBytesSync(b);
    final engine = PdfBridge(executable: helper);
    expect(engine.available, true);
    final request =
        PdfCompressionRequest(quality: 95, dpi: 300, targetBytes: 560000);
    final reduced =
        await engine.compress(PdfSource(file.path), request, PdfCancellation());
    expect(reduced.reduced, true);
    expect(reduced.targetMet, true);
    expect(reduced.pages, 1);
    expect(reduced.data.length, lessThanOrEqualTo(560000));
    final output = File('${root.path}/new.pdf');
    await engine.export(output.path, reduced.data, PdfCancellation());
    expect(await output.readAsBytes(), reduced.data);
    final merged = await engine.organize(
        [PdfSource(other.path, ranges: '1'), PdfSource(file.path, ranges: '1')],
        PdfCancellation());
    expect(merged.pages, 2);
    await expectLater(
        engine.export(output.path, merged.data, PdfCancellation()),
        throwsFormatException);
    expect(await output.readAsBytes(), reduced.data);
    expect(await file.readAsBytes(), a);
    final cancel = PdfCancellation();
    final operation = engine.compress(PdfSource(file.path), request, cancel);
    cancel.cancel();
    await expectLater(operation, throwsA(isA<PdfCancelled>()));
  }, skip: helper == null ? 'Requires compiled local helper' : false);

  test('old PDF state is not included in new backups', () async {
    final root = Directory.systemTemp.createTempSync('flutter-pdf-legacy-');
    final c = AppController(AppPaths(root));
    addTearDown(() {
      c.dispose();
      root.deleteSync(recursive: true);
    });
    await c.load();
    await c.paths.workspaceFile.writeAsString(jsonEncode({
      'pdf': {
        'splitRows': [
          {'path': '/private/synthetic-legacy.pdf'}
        ]
      }
    }));
    await c.load();
    expect(c.exportPrivateLegacy(), contains('synthetic-legacy.pdf'));
    await c.persist();
    final backup = await SnapshotBackup.create(c.paths);
    expect(await File('${backup.path}/workspace.json').readAsString(),
        isNot(contains('synthetic-legacy.pdf')));
  });

  testWidgets('PDF target compression, batch export, frozen result and cancel',
      (tester) async {
    tester.view.physicalSize = const Size(1100, 780);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final root = Directory.systemTemp.createTempSync('flutter-pdf-ui-');
    final c = AppController(AppPaths(root));
    addTearDown(() {
      c.dispose();
      root.deleteSync(recursive: true);
    });
    final fake = FakePdfEngine();
    await tester.pumpWidget(MaterialApp(
        theme: buildTheme(brightness: Brightness.dark, uiFontSize: 13),
        home: Scaffold(
            body: PdfToolPage(
                controller: c,
                engine: fake,
                chooseSources: () async =>
                    ['${root.path}/a.pdf', '${root.path}/b.pdf'],
                chooseFolder: () async => root.path,
                chooseOutput: (name) async => '${root.path}/$name'))));
    await tester.tap(find.byKey(const ValueKey('pdf-pick')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('pdf-profile-target')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('pdf-prepare')));
    await tester.pumpAndSettle();
    expect(fake.requests.length, 2);
    expect(fake.requests.first.targetBytes, 5000000);
    await tester.tap(find.byKey(const ValueKey('pdf-export-all')));
    await tester.pumpAndSettle();
    expect(fake.exports.length, 2);
    await tester.tap(find.byKey(const ValueKey('pdf-mode-organize')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('pdf-prepare')));
    await tester.pumpAndSettle();
    expect(fake.organized.single.length, 2);
    await tester.tap(find.byKey(const ValueKey('pdf-mode-compress')));
    await tester.pumpAndSettle();
    fake.delay = true;
    await tester.tap(find.byKey(const ValueKey('pdf-prepare')));
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('pdf-cancel')));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('pdf-cancel')), findsNothing);
    expect(tester.takeException(), isNull);
  });
  testWidgets(
      'PDF three modes x locale x theme x viewport; populated and empty',
      (tester) async {
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    final root = Directory.systemTemp.createTempSync('flutter-pdf-matrix-');
    final c = AppController(AppPaths(root));
    addTearDown(() {
      c.dispose();
      root.deleteSync(recursive: true);
    });
    final output = Platform.environment['MOOTOOL_PDF_CAPTURE_DIR'];
    final sdk = Platform.environment['MOOTOOL_CAPTURE_FLUTTER_SDK'];
    if (output != null && sdk != null && Platform.isMacOS) {
      await tester.runAsync(() async {
        for (final family in ['Roboto', 'Ahem', 'monospace']) {
          final font = FontLoader(family);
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
    for (final lang in AppLanguage.values) {
      c.settings.language = lang;
      for (final brightness in [Brightness.light, Brightness.dark]) {
        for (final width in [1224.0, 808.0, 544.0]) {
          tester.view.physicalSize = Size(width, 760);
          await tester.pumpWidget(const SizedBox.shrink());
          final boundary = GlobalKey();
          final engine = FakePdfEngine();
          await tester.pumpWidget(MaterialApp(
              theme: buildTheme(brightness: brightness, uiFontSize: 13),
              home: Scaffold(
                  body: RepaintBoundary(
                      key: boundary,
                      child: PdfToolPage(
                          controller: c,
                          engine: engine,
                          chooseSources: () async => [
                                '${root.path}/sample-a.pdf',
                                '${root.path}/sample-b.pdf'
                              ])))));
          await tester.pumpAndSettle();
          expect(tester.takeException(), isNull,
              reason: 'empty $lang $brightness $width');
          await tester.tap(find.byKey(const ValueKey('pdf-pick')));
          await tester.pumpAndSettle();
          for (final mode in ['compress', 'organize', 'split']) {
            await tester.tap(find.byKey(ValueKey('pdf-mode-$mode')));
            await tester.pumpAndSettle();
            await tester.tap(find.byKey(const ValueKey('pdf-prepare')));
            await tester.pumpAndSettle();
            expect(tester.takeException(), isNull,
                reason: '$lang $brightness $width $mode');
            if (output != null &&
                sdk != null &&
                Platform.isMacOS &&
                (width == 1224.0 || width == 544.0)) {
              await tester.runAsync(() async {
                final box = boundary.currentContext!.findRenderObject()
                    as RenderRepaintBoundary;
                final image = await box.toImage(pixelRatio: 1);
                final bytes =
                    await image.toByteData(format: ui.ImageByteFormat.png);
                final target = File(
                    '$output/pdf-$mode-${lang.name}-${brightness.name}-${width.toInt()}.png');
                await target.parent.create(recursive: true);
                await target.writeAsBytes(bytes!.buffer.asUint8List());
                image.dispose();
              });
            }
          }
        }
      }
    }
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
