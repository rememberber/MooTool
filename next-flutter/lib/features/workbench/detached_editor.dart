import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../app/settings.dart';
import '../../core/editor/editor_document.dart';
import '../../design/theme.dart';
import '../../design/studio.dart';
import '../../design/widgets.dart';
import '../../design/surfaces.dart';

const detachedChannel =
    MethodChannel('com.rememberber.mootool.next.flutter/detached');

/// This engine deliberately has no AppController or access to workspace storage.
/// The main engine is the canonical writer; every edit is explicitly sequenced.
class DetachedEditorApp extends StatefulWidget {
  const DetachedEditorApp({super.key, required this.initial});
  final Map<String, Object?> initial;

  @override
  State<DetachedEditorApp> createState() => _DetachedEditorAppState();
}

class _DetachedEditorAppState extends State<DetachedEditorApp> {
  late final EditorDocument doc;
  late final AppLanguage language;
  late final ThemePreference theme;
  late final InterfaceStyle style;
  late final String id;
  Timer? _timer;
  Future<bool> _pending = Future.value(true);
  int _sequence = 0;
  int _generation = 0;
  int _accepted = 0;
  bool _ready = false, _busy = false, _failed = false, _composing = false;
  String? _notice;

  String t(String zh, String en, String ja) => studioText(language, zh, en, ja);
  Map<String, Object?> get initial => widget.initial;
  T _enum<T extends Enum>(List<T> values, String key, T fallback) =>
      values.where((x) => x.name == initial[key]).firstOrNull ?? fallback;

  @override
  void initState() {
    super.initState();
    id = initial['id'] as String;
    language = _enum(AppLanguage.values, 'language', AppLanguage.enUS);
    theme = _enum(ThemePreference.values, 'theme', ThemePreference.system);
    style = _enum(InterfaceStyle.values, 'style', InterfaceStyle.modern);
    doc = EditorDocument(
        id: id,
        text: initial['text'] as String,
        selectionStart: initial['selectionStart'] as int,
        selectionEnd: initial['selectionEnd'] as int)
      ..scrollX = (initial['scrollX'] as num?)?.toDouble() ?? 0
      ..scrollY = (initial['scrollY'] as num?)?.toDouble() ?? 0;
    detachedChannel.setMethodCallHandler((call) async {
      if (call.method == 'closeRequested') await _complete(close: true);
    });
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      try {
        final ok = await detachedChannel
            .invokeMethod<bool>('ready', {'revision': initial['revision']});
        if (mounted)
          setState(() {
            _ready = ok == true;
            _failed = !_ready;
          });
      } catch (_) {
        if (mounted) setState(() => _failed = true);
      }
    });
  }

  void _changed() {
    _generation++;
    _timer?.cancel();
    _timer = Timer(const Duration(milliseconds: 100), () {
      unawaited(_flush());
    });
  }

  Future<bool> _flush() {
    _timer?.cancel();
    final previous = _pending;
    _pending = () async {
      await previous;
      if (!_ready || !mounted) return false;
      if (_accepted == _generation) return true;
      final generation = _generation;
      final next = _sequence + 1;
      bool ok = false;
      try {
        if (utf8.encode(doc.text).length <= 2 * 1024 * 1024) {
          ok = await detachedChannel.invokeMethod<bool>('edit', {
                'sequence': next,
                'text': doc.text,
                'selectionStart': doc.selectionStart,
                'selectionEnd': doc.selectionEnd,
                'scrollX': doc.scrollX,
                'scrollY': doc.scrollY,
              }) ==
              true;
        }
      } catch (_) {}
      if (ok) {
        _sequence = next;
        _accepted = generation;
      }
      if (mounted && _failed == ok) setState(() => _failed = !ok);
      return ok;
    }();
    return _pending;
  }

  Future<void> _complete({required bool close}) async {
    if (!_ready || _busy) return;
    if (_composing) {
      setState(() => _notice = t('请先完成输入法候选文字。',
          'Finish the marked IME text first.', '入力中の文字を確定してください。'));
      return;
    }
    setState(() {
      _busy = true;
      _notice = null;
    });
    try {
      bool ok = await _flush();
      // A queued view/text notification may have arrived during the first send.
      while (ok && _accepted != _generation) {
        ok = await _flush();
      }
      if (ok) {
        ok = await detachedChannel.invokeMethod<bool>(
                close ? 'close' : 'save', {'sequence': _sequence}) ==
            true;
      }
      if (!mounted) return;
      if (ok && close)
        return; // Native host closes only after the durable acknowledgement.
      setState(() {
        _busy = false;
        _failed = !ok;
        _notice = ok
            ? t('已保存到工作区。', 'Saved to workspace.', 'ワークスペースに保存しました。')
            : t(
                '同步或保存失败。文本仍在此窗口，可复制或重试。',
                'Sync or save failed. Your text remains here; copy it or retry.',
                '同期または保存に失敗。テキストは保持され、コピーまたは再試行できます。');
      });
    } catch (_) {
      if (mounted)
        setState(() {
          _busy = false;
          _failed = true;
        });
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    detachedChannel.setMethodCallHandler(null);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final accent = Color(int.parse(
        'FF${resolveAccentHex(initial['accent'] as String? ?? 'yellow').substring(1)}',
        radix: 16));
    ThemeData makeTheme(Brightness brightness, {bool highContrast = false}) =>
        buildTheme(
            brightness: brightness,
            uiFontSize: 13,
            accent: accent,
            style: style,
            highContrast: highContrast,
            quietTextures: initial['quietTextures'] != false,
            frostedSurfaces: initial['frostedSurfaces'] != false);
    return MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: makeTheme(Brightness.light),
      darkTheme: makeTheme(Brightness.dark),
      highContrastTheme: makeTheme(Brightness.light, highContrast: true),
      highContrastDarkTheme: makeTheme(Brightness.dark, highContrast: true),
      themeAnimationDuration: (WidgetsBinding.instance.platformDispatcher
                  .accessibilityFeatures.disableAnimations ||
              WidgetsBinding.instance.platformDispatcher.accessibilityFeatures
                  .reduceMotion)
          ? Duration.zero
          : const Duration(milliseconds: 160),
      themeMode: switch (theme) {
        ThemePreference.system => ThemeMode.system,
        ThemePreference.dark => ThemeMode.dark,
        ThemePreference.light => ThemeMode.light,
      },
      home: Scaffold(
          body: SafeArea(
        child: Padding(
            padding: const EdgeInsets.all(18),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(children: [
                  const StudioMark(size: 30),
                  const SizedBox(width: 10),
                  Expanded(
                      child: Text(
                          id == 'json'
                              ? 'JSON'
                              : t('随手记', 'Quick Note', 'クイックノート'),
                          style: const TextStyle(
                              fontSize: 19, fontWeight: FontWeight.w600))),
                  CompactButton(
                      label: t('保存工作区', 'Save workspace', '保存'),
                      icon: Icons.save_outlined,
                      onPressed: _ready && !_busy
                          ? () => _complete(close: false)
                          : null),
                  const SizedBox(width: 7),
                  CompactButton(
                      label: t('归回主窗口', 'Return to main', 'メインに戻す'),
                      icon: Icons.call_merge,
                      primary: true,
                      onPressed: _ready && !_busy
                          ? () => _complete(close: true)
                          : null),
                ]),
                const SizedBox(height: 9),
                Text(
                    _notice ??
                        (_failed
                            ? t(
                                '窗口未同步，请复制文本或重试保存。',
                                'Not synced. Copy your text or retry saving.',
                                '未同期。コピーまたは保存を再試行してください。')
                            : t(
                                '独立编辑 · 主窗口保存 · 原文保留',
                                'Detached editing · saved by main window · original retained',
                                '独立編集・メインで保存・原文を保持')),
                    style: const TextStyle(fontSize: 12)),
                const SizedBox(height: 14),
                Expanded(
                    child: QuietPanel(
                        child: MooCodeEditor(
                  boundedViewport: true,
                  language: language,
                  document: doc,
                  onChanged: (_) => _changed(),
                  onViewChanged: _changed,
                  onCompositionChanged: (value) => _composing = value,
                  fontSize: (initial['fontSize'] as num?)?.toDouble() ?? 14,
                  wrap: initial['wrap'] != false,
                  readOnly: !_ready || _busy,
                  autofocus: true,
                ))),
              ],
            )),
      )),
    );
  }
}
