// Dedicated local benchmark. Never part of the production entrypoint.
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/main.dart' as product;

Future<void> main(List<String> args) async {
  final watch = Stopwatch()..start();
  WidgetsFlutterBinding.ensureInitialized();
  final requested = LaunchArgs.parse(args).dataDir;
  if (requested == null || !Platform.isMacOS) exit(2);
  final profile = Directory(requested);
  final canonical = profile.resolveSymbolicLinksSync();
  if (!canonical.startsWith('/private/tmp/mootool-flutter-startup.') ||
      !File('$canonical/fixture-marker').existsSync()) exit(2);
  final c =
      AppController(AppPaths(Directory(canonical)), guardSingleWriter: true);
  var sent = false;
  runApp(product.MooToolBoot(
      controller: c,
      onWorkbenchFrame: () async {
        if (sent) return;
        sent = true;
        final dartPaint = watch.elapsedMicroseconds;
        final native =
            const MethodChannel('com.rememberber.mootool.next.flutter/desktop');
        final deadline = watch.elapsed + const Duration(seconds: 10);
        while (watch.elapsed < deadline) {
          if (await native.invokeMethod<bool>('updateTrialWindowReady') ==
              true) {
            final result = {
              'pid': pid,
              'dartPaintUs': dartPaint,
              'nativeVisibleUs': watch.elapsedMicroseconds
            };
            await File('$canonical/ready.json')
                .writeAsString(jsonEncode(result), flush: true);
            return;
          }
          await Future<void>.delayed(const Duration(milliseconds: 16));
        }
        exit(3);
      }));
}
