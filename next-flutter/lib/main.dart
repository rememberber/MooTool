import 'dart:io';
import 'package:flutter/material.dart';
import 'core/storage/credential_store.dart';
import 'package:flutter/services.dart';

import 'app/app_controller.dart';
import 'app/app_paths.dart';
import 'app/product.dart';
import 'app/settings.dart';
import 'core/desktop/window_policy.dart';
import 'core/update/update_trial.dart';
import 'core/update/update_maintenance.dart';
import 'design/theme.dart';
import 'design/studio.dart';
import 'features/workbench/workbench.dart';
import 'features/workbench/detached_editor.dart';

@pragma('vm:entry-point')
Future<void> detachedWindowMain() async {
  WidgetsFlutterBinding.ensureInitialized();
  final raw =
      await detachedChannel.invokeMethod<Map<Object?, Object?>>('initial');
  if (raw == null) return;
  runApp(DetachedEditorApp(initial: Map<String, Object?>.from(raw)));
}

Future<void> main(List<String> args) async {
  WidgetsFlutterBinding.ensureInitialized();
  final launch = LaunchArgs.parse(args);
  UpdateTrialClient? trial;
  try {
    trial = UpdateTrialClient.fromEnvironment();
    if (trial != null) {
      if (launch.dataDir != null) exit(4);
      // Fail before opening any profile if the helper cannot independently
      // recognize this exact signed trial.
      if (await trial.probe(painted: false) != UpdateTrialState.waiting)
        exit(4);
    }
  } catch (_) {
    exit(4);
  }
  final paths = AppPaths.resolve(override: launch.dataDir);
  final controller = AppController(paths,
      guardSingleWriter: true,
      automaticUpdateChecks: launch.dataDir == null,
      updateTrialMode: trial != null,
      credentialStore: Platform.isMacOS && launch.dataDir == null
          ? MacCredentialStore()
          : UnavailableCredentialStore());
  runApp(MooToolBoot(controller: controller, trial: trial));
}

/// Start rendering immediately while the local workspace is being validated.
/// Never expose raw filesystem paths or exception strings in the first-launch UI.
class MooToolBoot extends StatefulWidget {
  const MooToolBoot(
      {super.key, required this.controller, this.trial, this.onWorkbenchFrame});
  final AppController controller;
  final UpdateTrialClient? trial;

  /// Optional isolated acceptance callback. Production main never supplies it.
  final VoidCallback? onWorkbenchFrame;
  @override
  State<MooToolBoot> createState() => _MooToolBootState();
}

class _MooToolBootState extends State<MooToolBoot> {
  late Future<void> _load;
  bool _trialScheduled = false;
  bool _workbenchReported = false;
  @override
  void initState() {
    super.initState();
    _load = widget.controller.load();
  }

  Future<void> _acceptTrial() async {
    final trial = widget.trial!;
    final watch = Stopwatch()..start();
    try {
      // This callback follows the actual workbench frame, not merely the
      // loading screen. The native host also checks a visible Flutter view.
      while (watch.elapsed < const Duration(seconds: 20)) {
        if (await trial.nativeWindowReady()) {
          final result = await trial.probe(painted: true);
          if (result == UpdateTrialState.accepted) {
            await widget.controller.completeUpdateTrial();
            return;
          }
        }
        await Future<void>.delayed(const Duration(milliseconds: 160));
      }
    } catch (_) {}
    exit(4);
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<void>(
      future: _load,
      builder: (context, snapshot) {
        if (snapshot.connectionState == ConnectionState.done &&
            !snapshot.hasError) {
          if (widget.trial != null && !_trialScheduled) {
            _trialScheduled = true;
            WidgetsBinding.instance.addPostFrameCallback((_) {
              _acceptTrial();
            });
          }
          if (!_workbenchReported && widget.onWorkbenchFrame != null) {
            _workbenchReported = true;
            WidgetsBinding.instance.addPostFrameCallback((_) {
              if (mounted) widget.onWorkbenchFrame?.call();
            });
          }
          return MooToolApp(controller: widget.controller);
        }
        if (widget.trial != null && snapshot.hasError) {
          WidgetsBinding.instance.addPostFrameCallback((_) {
            exit(4);
          });
        }
        final recovery = snapshot.error is UpdateRecoveryRequired
            ? snapshot.error as UpdateRecoveryRequired
            : null;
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
                        recovery != null
                            ? t('需要恢复更新', 'Update recovery required',
                                '更新の復元が必要です')
                            : snapshot.hasError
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
                        recovery != null
                            ? t(
                                '检测到未完成或无法验证的更新。原资料与候选副本仍保留，不会继续写入工作区。',
                                'An interrupted or unverifiable update was found. Original and candidate copies are protected; the workspace will not be written.',
                                '未完了または確認できない更新を検出しました。元の資料と候補コピーを保護し、ワークスペースには書き込みません。')
                            : snapshot.hasError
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
                      if (recovery != null)
                        OutlinedButton(
                            onPressed: () => Clipboard.setData(
                                ClipboardData(text: recovery.detail)),
                            child: Text(t('复制恢复信息', 'Copy recovery details',
                                '復元情報をコピー'))),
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
          highContrastTheme: buildTheme(
            brightness: Brightness.light,
            uiFontSize: controller.settings.uiFontSize,
            accent: _accent(controller.settings.accentColor),
            style: controller.settings.interfaceStyle,
            highContrast: true,
          ),
          highContrastDarkTheme: buildTheme(
            brightness: Brightness.dark,
            uiFontSize: controller.settings.uiFontSize,
            accent: _accent(controller.settings.accentColor),
            style: controller.settings.interfaceStyle,
            highContrast: true,
          ),
          themeAnimationDuration: (WidgetsBinding.instance.platformDispatcher
                      .accessibilityFeatures.disableAnimations ||
                  WidgetsBinding.instance.platformDispatcher
                      .accessibilityFeatures.reduceMotion)
              ? Duration.zero
              : const Duration(milliseconds: 160),
          themeMode: switch (controller.settings.theme) {
            ThemePreference.light => ThemeMode.light,
            ThemePreference.dark => ThemeMode.dark,
            ThemePreference.system => ThemeMode.system,
          },
          home: controller.updateTrialMode
              ? _TrialWorkbench(controller: controller)
              : CallbackShortcuts(
                  bindings: {
                    const SingleActivator(LogicalKeyboardKey.keyK, meta: true):
                        () {
                      if (!controller.closePrompt) controller.openSearch();
                    },
                    const SingleActivator(LogicalKeyboardKey.keyK,
                        control: true): () {
                      if (!controller.closePrompt) controller.openSearch();
                    },
                  },
                  child: Stack(
                    children: [
                      Scaffold(
                        body: SafeArea(
                            child: ExcludeSemantics(
                                excluding: controller.updateRestartBusy ||
                                    controller.closePrompt,
                                child: ExcludeFocus(
                                    excluding: controller.updateRestartBusy ||
                                        controller.closePrompt,
                                    child: AbsorbPointer(
                                        absorbing:
                                            controller.updateRestartBusy ||
                                                controller.closePrompt,
                                        child: Workbench(
                                            controller: controller))))),
                      ),
                      if (controller.updateRestartBusy)
                        Positioned.fill(
                            child: ColoredBox(
                                color: const Color(0x66000000),
                                child: Center(
                                    child: ConstrainedBox(
                                  constraints:
                                      const BoxConstraints(maxWidth: 440),
                                  child: Material(
                                      borderRadius: BorderRadius.circular(24),
                                      elevation: 10,
                                      child: Padding(
                                          padding: const EdgeInsets.all(22),
                                          child: Column(
                                            mainAxisSize: MainAxisSize.min,
                                            crossAxisAlignment:
                                                CrossAxisAlignment.start,
                                            children: [
                                              Text(
                                                  controller.t(
                                                      'settings.updateRestartBusy'),
                                                  style: const TextStyle(
                                                      fontSize: 17,
                                                      fontWeight:
                                                          FontWeight.w600)),
                                              const SizedBox(height: 14),
                                              const LinearProgressIndicator(),
                                              const SizedBox(height: 12),
                                              Text(controller.updateNotice),
                                              const SizedBox(height: 12),
                                              OutlinedButton(
                                                  onPressed: controller
                                                          .updateRestartCommitting
                                                      ? null
                                                      : controller
                                                          .cancelUpdateRestart,
                                                  child: Text(controller
                                                      .t('common.cancel'))),
                                            ],
                                          ))),
                                )))),
                      if (controller.closePrompt)
                        Semantics(
                            scopesRoute: true,
                            explicitChildNodes: true,
                            namesRoute: true,
                            label: controller.t('settings.closeBehavior'),
                            child: FocusScope(
                                autofocus: true,
                                child: CallbackShortcuts(
                                    bindings: {
                                      const SingleActivator(
                                              LogicalKeyboardKey.escape):
                                          controller.cancelClosePrompt,
                                    },
                                    child: ColoredBox(
                                      color: const Color(0x66000000),
                                      child: Center(
                                        child: ConstrainedBox(
                                          constraints: const BoxConstraints(
                                              maxWidth: 420),
                                          child: Material(
                                            borderRadius:
                                                BorderRadius.circular(24),
                                            child: Padding(
                                              padding: const EdgeInsets.all(20),
                                              child: Column(
                                                mainAxisSize: MainAxisSize.min,
                                                crossAxisAlignment:
                                                    CrossAxisAlignment.start,
                                                children: [
                                                  Text(
                                                    controller.t(
                                                        'settings.closeBehavior'),
                                                    style: const TextStyle(
                                                      fontWeight:
                                                          FontWeight.w600,
                                                      fontSize: 16,
                                                    ),
                                                  ),
                                                  const SizedBox(height: 8),
                                                  Text(controller.t(
                                                      'settings.close.askBody')),
                                                  const SizedBox(height: 16),
                                                  Wrap(
                                                    spacing: 8,
                                                    children: [
                                                      TextButton(
                                                        autofocus: true,
                                                        onPressed: controller
                                                            .cancelClosePrompt,
                                                        child: Text(
                                                          controller.t(
                                                              'common.cancel'),
                                                        ),
                                                      ),
                                                      TextButton(
                                                        onPressed: () =>
                                                            controller
                                                                .confirmClose(
                                                          CloseDecision.hide,
                                                        ),
                                                        child: Text(
                                                          controller.t(
                                                              'settings.close.hide'),
                                                        ),
                                                      ),
                                                      FilledButton(
                                                        onPressed: () =>
                                                            controller
                                                                .confirmClose(
                                                          CloseDecision.quit,
                                                        ),
                                                        child: Text(
                                                          controller.t(
                                                              'settings.close.quit'),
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
                                    )))),
                    ],
                  ),
                ),
        );
      },
    );
  }
}

class _TrialWorkbench extends StatelessWidget {
  const _TrialWorkbench({required this.controller});
  final AppController controller;
  @override
  Widget build(BuildContext context) {
    final lang = controller.settings.language;
    return Stack(children: [
      Positioned.fill(
          child: ExcludeSemantics(
              child: ExcludeFocus(
                  child: AbsorbPointer(
                      child: Scaffold(
                          body: SafeArea(
                              child: Workbench(controller: controller))))))),
      SafeArea(
          child: Align(
              alignment: Alignment.topCenter,
              child: Material(
                  elevation: 4,
                  borderRadius: BorderRadius.circular(24),
                  child: Padding(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 24, vertical: 12),
                      child: Row(mainAxisSize: MainAxisSize.min, children: [
                        const SizedBox(
                            width: 16,
                            height: 16,
                            child: CircularProgressIndicator(strokeWidth: 2)),
                        const SizedBox(width: 12),
                        Text(studioText(
                            lang,
                            '正在验证更新后的工作区…',
                            'Verifying the updated workspace…',
                            '更新後のワークスペースを確認中…')),
                      ])))))
    ]);
  }
}

Color _accent(String value) {
  final hex = resolveAccentHex(value).substring(1);
  return Color(int.parse('FF$hex', radix: 16));
}
