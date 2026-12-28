import 'dart:io';
import 'package:flutter/material.dart';
import 'core/storage/credential_store.dart';
import 'package:flutter/services.dart';

import 'app/app_controller.dart';
import 'app/app_paths.dart';
import 'app/product.dart';
import 'app/settings.dart';
import 'core/desktop/window_policy.dart';
import 'design/theme.dart';
import 'design/studio.dart';
import 'features/workbench/workbench.dart';

Future<void> main(List<String> args) async {
  WidgetsFlutterBinding.ensureInitialized();
  final launch = LaunchArgs.parse(args);
  final paths = AppPaths.resolve(override: launch.dataDir);
  final controller = AppController(paths,
      credentialStore: Platform.isMacOS && launch.dataDir == null
          ? MacCredentialStore()
          : UnavailableCredentialStore());
  runApp(MooToolBoot(controller: controller));
}

/// Start rendering immediately while the local workspace is being validated.
/// Never expose raw filesystem paths or exception strings in the first-launch UI.
class MooToolBoot extends StatefulWidget {
  const MooToolBoot({super.key, required this.controller});
  final AppController controller;
  @override
  State<MooToolBoot> createState() => _MooToolBootState();
}

class _MooToolBootState extends State<MooToolBoot> {
  late Future<void> _load;
  @override
  void initState() {
    super.initState();
    _load = widget.controller.load();
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<void>(
      future: _load,
      builder: (context, snapshot) {
        if (snapshot.connectionState == ConnectionState.done &&
            !snapshot.hasError) {
          return MooToolApp(controller: widget.controller);
        }
        final language = widget.controller.settings.language;
        String t(String zh, String en, String ja) =>
            studioText(language, zh, en, ja);
        return MaterialApp(
          debugShowCheckedModeBanner: false,
          title: Product.displayName,
          theme: buildTheme(brightness: Brightness.light, uiFontSize: 13),
          darkTheme: buildTheme(brightness: Brightness.dark, uiFontSize: 13),
          home: Scaffold(
            body: Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 420),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Image.asset(
                        'assets/brand/mootool-logo.png',
                        width: 48,
                        height: 48,
                      ),
                      const SizedBox(height: 18),
                      const StudioMark(size: 70),
                      const SizedBox(height: 14),
                      Text(
                        snapshot.hasError
                            ? t(
                                '无法打开工作区',
                                'Unable to open workspace',
                                'ワークスペースを開けません',
                              )
                            : t(
                                '正在准备工作台',
                                'Preparing your workspace',
                                'ワークスペースを準備中',
                              ),
                        style: const TextStyle(
                          fontSize: 22,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      const SizedBox(height: 8),
                      Text(
                        snapshot.hasError
                            ? t(
                                '检查本地目录与访问权限后重试。原始数据不会自动删除。',
                                'Check the local directory and permissions, then retry. Original data is not automatically deleted.',
                                'ローカルディレクトリと権限を確認して再試行してください。元のデータは自動削除されません。',
                              )
                            : t(
                                '正在读取本地设置',
                                'Reading local settings',
                                'ローカル設定を読み込み中',
                              ),
                        textAlign: TextAlign.center,
                      ),
                      const SizedBox(height: 24),
                      if (snapshot.hasError)
                        FilledButton(
                          onPressed: () => setState(() {
                            _load = widget.controller.load();
                          }),
                          child: Text(t('重试', 'Retry', '再試行')),
                        )
                      else
                        const SizedBox(
                          width: 100,
                          child: LinearProgressIndicator(),
                        ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}

class MooToolApp extends StatelessWidget {
  const MooToolApp({super.key, required this.controller});
  final AppController controller;

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: controller,
      builder: (context, _) {
        return MaterialApp(
          title: Product.displayName,
          debugShowCheckedModeBanner: false,
          theme: buildTheme(
            brightness: Brightness.light,
            uiFontSize: controller.settings.uiFontSize,
            accent: _accent(controller.settings.accentColor),
            style: controller.settings.interfaceStyle,
            quietTextures: controller.settings.quietTextures,
            frostedSurfaces: controller.settings.frostedSurfaces,
          ),
          darkTheme: buildTheme(
            brightness: Brightness.dark,
            uiFontSize: controller.settings.uiFontSize,
            accent: _accent(controller.settings.accentColor),
            style: controller.settings.interfaceStyle,
            quietTextures: controller.settings.quietTextures,
            frostedSurfaces: controller.settings.frostedSurfaces,
          ),
          themeMode: switch (controller.settings.theme) {
            ThemePreference.light => ThemeMode.light,
            ThemePreference.dark => ThemeMode.dark,
            ThemePreference.system => ThemeMode.system,
          },
          home: CallbackShortcuts(
            bindings: {
              const SingleActivator(LogicalKeyboardKey.keyK, meta: true):
                  controller.openSearch,
              const SingleActivator(LogicalKeyboardKey.keyK, control: true):
                  controller.openSearch,
            },
            child: Stack(
              children: [
                Scaffold(
                  body: SafeArea(child: Workbench(controller: controller)),
                ),
                if (controller.closePrompt)
                  ColoredBox(
                    color: const Color(0x66000000),
                    child: Center(
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 420),
                        child: Material(
                          borderRadius: BorderRadius.circular(24),
                          child: Padding(
                            padding: const EdgeInsets.all(20),
                            child: Column(
                              mainAxisSize: MainAxisSize.min,
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  controller.t('settings.closeBehavior'),
                                  style: const TextStyle(
                                    fontWeight: FontWeight.w600,
                                    fontSize: 16,
                                  ),
                                ),
                                const SizedBox(height: 8),
                                Text(controller.t('settings.close.askBody')),
                                const SizedBox(height: 16),
                                Wrap(
                                  spacing: 8,
                                  children: [
                                    TextButton(
                                      onPressed: controller.cancelClosePrompt,
                                      child: Text(
                                        controller.t('common.cancel'),
                                      ),
                                    ),
                                    TextButton(
                                      onPressed: () => controller.confirmClose(
                                        CloseDecision.hide,
                                      ),
                                      child: Text(
                                        controller.t('settings.close.hide'),
                                      ),
                                    ),
                                    FilledButton(
                                      onPressed: () => controller.confirmClose(
                                        CloseDecision.quit,
                                      ),
                                      child: Text(
                                        controller.t('settings.close.quit'),
                                      ),
                                    ),
                                  ],
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ),
        );
      },
    );
  }
}

Color _accent(String value) {
  final hex = resolveAccentHex(value).substring(1);
  return Color(int.parse('FF$hex', radix: 16));
}
