import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:isolate';
import 'dart:typed_data';
import 'package:file_selector/file_selector.dart';
import 'package:flutter/material.dart';
import '../../app/app_controller.dart';
import '../../app/local_session.dart';
import '../../core/editor/editor_document.dart';
import '../../design/theme.dart';
import '../../design/quiet_canvas.dart';
import '../../design/surfaces.dart';
import '../../design/studio.dart';
import '../../design/widgets.dart';
import '../config/config_engine.dart';
import '../diff/diff_engine.dart';
import '../reformat/reformat_engine.dart';

/// One bounded computation in an isolated Dart VM worker; only the user's
/// explicitly chosen input text and options cross the boundary.
void textWorkbenchWorker((SendPort, Map<String, Object?>) message) {
  final (port, request) = message;
  try {
    final left = request['left'] as String, right = request['right'] as String;
    final mode = request['mode'] as String, tool = request['tool'] as String;
    String result, summary = '';
    bool apply = true;
    if (tool == 'textDiff') {
      final diff = DiffEngine().compareText(left, right, false);
      result = diff.unified;
      summary = '+${diff.added}  −${diff.removed}  ~${diff.changed}';
      apply = false;
    } else if (tool == 'reformat') {
      result =
          ReformatEngine().formatCode(left, mode, request['indent'] as int);
    } else {
      final engine = ConfigEngine();
      switch (mode) {
        case 'yamlToProperties':
          result = engine.yamlToProperties(left);
        case 'formatYaml':
          result = engine.formatYaml(left);
        case 'validateYaml':
          final check = engine.validateYaml(left);
          result = check.valid ? '' : check.message;
          summary = check.valid ? 'valid' : 'invalid';
          apply = false;
        default:
          result = engine.propertiesToYaml(left);
      }
    }
    if (result.length > 4 * 1024 * 1024)
      throw const FormatException('Output exceeds 4 Mi characters');
    port.send({'result': result, 'summary': summary, 'apply': apply});
  } catch (error) {
    port.send({'error': error.toString()});
  }
}

class TextWorkbenchJob {
  final _port = ReceivePort();
  Isolate? _isolate;
  bool _cancelled = false;
  Future<Map<String, Object?>> run(Map<String, Object?> request) async {
    try {
      _isolate = await Isolate.spawn(
          textWorkbenchWorker, (_port.sendPort, request),
          onError: _port.sendPort,
          onExit: _port.sendPort,
          errorsAreFatal: true);
      if (_cancelled) _isolate?.kill(priority: Isolate.immediate);
      final message = await _port.first.timeout(const Duration(seconds: 12));
      if (_cancelled) throw const FormatException('Cancelled');
      if (message is! Map) throw const FormatException('Text worker stopped');
      return Map<String, Object?>.from(message);
    } finally {
      _isolate?.kill(priority: Isolate.immediate);
      _port.close();
    }
  }

  void cancel() {
    if (_cancelled) return;
    _cancelled = true;
    _isolate?.kill(priority: Isolate.immediate);
    _port.sendPort.send({'error': 'Cancelled'});
  }
}

class TextWorkbench extends StatefulWidget {
  const TextWorkbench(
      {super.key, required this.controller, required this.toolId});
  final AppController controller;
  final String toolId;
  @override
  State<TextWorkbench> createState() => _TextWorkbenchState();
}

class _TextWorkbenchState extends State<TextWorkbench> {
  AppController get c => widget.controller;
  String get id => widget.toolId;
  bool get diff => id == 'textDiff';
  bool get format => id == 'reformat';
  LocalSession get session => c.localFor(id);
  EditorDocument get lhs => c.draftFor(id);
  EditorDocument get rhs => c.drafts.putIfAbsent(
      '$id:right', () => EditorDocument(id: '$id:right', text: session.right));
  final _output = EditorDocument(id: 'text-output');
  TextWorkbenchJob? _job;
  String? _source, _other, _mode, _result;
  int? _indent;
  bool _apply = false, _unified = false, _history = false;
  bool get fresh =>
      _source == session.left &&
      _other == (diff ? session.right : '') &&
      _mode == session.tab &&
      _indent == indent;
  bool get canApply =>
      _apply && fresh && _result != null && session.right == _result;
  int get indent {
    final value = int.tryParse(session.options['indent'] ?? '2');
    return [2, 4, 8].contains(value) ? value! : 2;
  }

  String tr(String zh, String en, String ja) =>
      studioText(c.settings.language, zh, en, ja);
  @override
  void dispose() {
    _job?.cancel();
    super.dispose();
  }

  void _sync(EditorDocument doc, String value) {
    if (doc.text != value) {
      doc.apply(value, recordUndo: false);
      doc.resetHistory();
    }
  }

  void _edited(bool right, String value) {
    if (right)
      session.right = value;
    else
      session.left = value;
    c.scheduleSave();
    c.refresh();
    setState(() {});
  }

  void _replace(bool right, String text) {
    final editor = right ? rhs : lhs;
    editor.apply(text, selectionStart: 0, selectionEnd: 0);
    _edited(right, text);
  }

  Future<void> _run() async {
    if (_job != null) return;
    final left = session.left,
        right = diff ? session.right : '',
        mode = session.tab,
        spaces = indent;
    final job = TextWorkbenchJob();
    setState(() {
      _job = job;
      _apply = false;
      session.notice = '';
    });
    try {
      final reply = await job.run({
        'tool': id,
        'left': left,
        'right': right,
        'mode': mode,
        'indent': spaces
      });
      if (!mounted || _job != job) return;
      if (reply['error'] != null) throw FormatException('${reply['error']}');
      if (session.left != left ||
          (diff && session.right != right) ||
          session.tab != mode ||
          indent != spaces) {
        session.notice = tr('输入已变化，已丢弃旧结果。',
            'Inputs changed; old result discarded.', '入力が変更されたため古い結果を破棄しました。');
        return;
      }
      final output = reply['result'] as String;
      _source = left;
      _other = right;
      _mode = mode;
      _indent = spaces;
      _result = output;
      _apply = reply['apply'] == true;
      if (diff) {
        session.options['unified'] = output;
        _unified = true;
      } else
        session.right = output;
      final summary = reply['summary'] as String;
      session.notice = summary == 'valid'
          ? tr('YAML 有效', 'Valid YAML', '有効な YAML')
          : summary == 'invalid'
              ? tr('YAML 校验失败', 'YAML validation failed', 'YAML 検証失敗')
              : summary;
      c.recordToolHistory(toolId: id, title: mode, input: left, output: output);
      c.scheduleSave();
      c.refresh();
    } catch (error) {
      if (mounted && _job == job)
        session.notice = error.toString().replaceFirst('FormatException: ', '');
    } finally {
      if (mounted && _job == job)
        setState(() {
          _job = null;
        });
    }
  }

  void _changeMode(String next) {
    session.tab = next;
    _apply = false;
    c.scheduleSave();
    c.refresh();
    setState(() {});
  }

  Future<void> _import(bool right) async {
    final target = right ? rhs : lhs;
    final revision = target.revision;
    final file = await openFile(acceptedTypeGroups: [
      const XTypeGroup(label: 'Text', extensions: [
        'txt',
        'json',
        'yaml',
        'yml',
        'properties',
        'xml',
        'html',
        'java',
        'conf',
        'md',
        'log'
      ])
    ]);
    if (file == null || !mounted) return;
    try {
      final bytes = BytesBuilder(copy: false);
      await for (final chunk in file.openRead()) {
        if (bytes.length + chunk.length > 2 * 1024 * 1024)
          throw const FormatException('Text file exceeds 2 MiB');
        bytes.add(chunk);
      }
      if (!mounted || revision != target.revision)
        throw const FormatException('Editor changed; import discarded');
      _replace(right, utf8.decode(bytes.takeBytes()));
    } catch (error) {
      if (mounted) setState(() => session.notice = error.toString());
    }
  }

  String get output => diff ? session.options['unified'] ?? '' : session.right;
  Future<void> _export() async {
    final frozen = output;
    final location = await getSaveLocation(
        suggestedName: diff ? 'mootool.diff' : 'mootool-result.txt');
    if (location == null || !mounted) return;
    try {
      final file = File(location.path);
      await file.create(exclusive: true);
      await file.writeAsString(frozen, flush: true);
    } catch (error) {
      if (mounted) setState(() => session.notice = error.toString());
    }
  }

  void _applyOutput() {
    if (!canApply) return;
    _replace(false, _result!);
    _apply = false;
    setState(() {});
  }

  void _clear() {
    _replace(false, '');
    if (diff)
      _replace(true, '');
    else
      session.right = '';
    session.options.remove('unified');
    _source = null;
    _result = null;
    _apply = false;
    _unified = false;
    session.notice = '';
    c.scheduleSave();
    c.refresh();
    setState(() {});
  }

  Widget _pane(String label, EditorDocument doc,
      {required bool editable, required bool right}) {
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Padding(
          padding: const EdgeInsets.fromLTRB(4, 2, 4, 6),
          child: SizedBox(
              height: 44,
              child: Row(children: [
                Expanded(
                    child: Text(label,
                        style: Theme.of(context).textTheme.labelLarge)),
                if (editable)
                  IconButton(
                      tooltip: tr('导入本地文本', 'Import local text', 'テキストを読み込む'),
                      onPressed: () => _import(right),
                      icon: const Icon(Icons.file_open_outlined, size: 18)),
              ]))),
      Expanded(
          child: MooCodeEditor(
              document: doc,
              readOnly: !editable,
              fontSize: c.settings.editorFontSize,
              motif: right ? QuietMotif.none : QuietMotif.sprig,
              onChanged: (value) {
                if (editable) _edited(right, value);
              },
              onViewChanged: c.scheduleSave)),
    ]);
  }

  Widget _patch() {
    final text = output, limit = text.length.clamp(0, 128 * 1024);
    final preview = text.substring(0, limit);
    final lines = preview.split('\n');
    final tokens = tokensOf(context);
    return QuietPanel(
        child:
            Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Padding(
          padding: const EdgeInsets.all(12),
          child: Text(tr('统一差异 · 可完整复制/另存',
              'Unified diff · copy/export full result', '統一差分・全文コピー／保存'))),
      if (limit < text.length)
        Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12),
            child: Text(tr('预览已截断', 'Preview truncated', 'プレビュー省略'),
                style: TextStyle(color: tokens.textSecondary))),
      Expanded(
          child: ListView.builder(
              itemCount: lines.length,
              itemBuilder: (_, i) {
                final line = lines[i],
                    add = line.startsWith('+'),
                    remove = line.startsWith('-');
                return ColoredBox(
                    color: add
                        ? Colors.green.withValues(alpha: .10)
                        : remove
                            ? Colors.red.withValues(alpha: .10)
                            : Colors.transparent,
                    child: Padding(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 12, vertical: 2),
                        child: SelectableText(line,
                            style: TextStyle(
                                fontFamily: 'monospace',
                                fontSize: c.settings.editorFontSize,
                                color: add
                                    ? (Theme.of(context).brightness ==
                                            Brightness.dark
                                        ? Colors.green.shade200
                                        : Colors.green.shade900)
                                    : remove
                                        ? (Theme.of(context).brightness ==
                                                Brightness.dark
                                            ? Colors.red.shade200
                                            : Colors.red.shade900)
                                        : tokens.textPrimary))));
              })),
    ]));
  }

  Widget _pill(Widget child) {
    final tokens = tokensOf(context);
    return Container(
        padding: const EdgeInsets.symmetric(horizontal: 12),
        decoration: BoxDecoration(
            color: tokens.surface,
            borderRadius: BorderRadius.circular(30),
            border: Border.all(color: tokens.border)),
        child: DropdownButtonHideUnderline(child: child));
  }

  @override
  Widget build(BuildContext context) {
    final modes = format
        ? <String, String>{
            'nginx': 'Nginx',
            'xml': 'XML',
            'html': 'HTML',
            'java': 'Java'
          }
        : <String, String>{
            'propertiesToYaml': 'Properties → YAML',
            'yamlToProperties': 'YAML → Properties',
            'formatYaml': tr('格式化 YAML', 'Format YAML', 'YAML 整形'),
            'validateYaml': tr('校验 YAML', 'Validate YAML', 'YAML 検証')
          };
    if (!diff && !modes.containsKey(session.tab))
      session.tab = modes.keys.first;
    if (diff) session.tab = 'compare';
    _sync(lhs, session.left);
    if (diff)
      _sync(rhs, session.right);
    else
      _sync(_output, session.right);
    final tokens = tokensOf(context);
    final busy = _job != null;
    return Column(children: [
      FrostSurface(
          radius: 16,
          child: Material(
              borderRadius: BorderRadius.circular(16),
              color: appearanceOf(context).frostedSurfaces
                  ? tokens.toolbar.withValues(alpha: .85)
                  : tokens.toolbar,
              child: Padding(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                  child: Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        Text(c.t('app.nav.$id'),
                            style: Theme.of(context)
                                .textTheme
                                .titleLarge
                                ?.copyWith(fontWeight: FontWeight.w700)),
                        if (!diff)
                          _pill(DropdownButton<String>(
                              isDense: true,
                              key: ValueKey('$id-mode'),
                              value: session.tab,
                              items: [
                                for (final e in modes.entries)
                                  DropdownMenuItem(
                                      value: e.key, child: Text(e.value))
                              ],
                              onChanged: busy
                                  ? null
                                  : (v) {
                                      if (v != null) _changeMode(v);
                                    })),
                        if (format)
                          _pill(DropdownButton<int>(
                              isDense: true,
                              value: indent,
                              items: [
                                for (final n in [2, 4, 8])
                                  DropdownMenuItem(
                                      value: n,
                                      child: Text(
                                          tr('$n 空格', '$n spaces', '$n 空白')))
                              ],
                              onChanged: busy
                                  ? null
                                  : (v) {
                                      if (v != null) {
                                        session.options['indent'] = '$v';
                                        _apply = false;
                                        c.scheduleSave();
                                        setState(() {});
                                      }
                                    })),
                        CompactButton(
                            key: ValueKey('$id-run'),
                            label: busy
                                ? c.t('common.cancel')
                                : (diff
                                    ? tr('比较', 'Compare', '比較')
                                    : format
                                        ? tr('格式化预览', 'Format preview',
                                            '整形プレビュー')
                                        : session.tab == 'validateYaml'
                                            ? tr('校验', 'Validate', '検証')
                                            : tr('转换预览', 'Convert preview',
                                                '変換プレビュー')),
                            primary: true,
                            icon: busy
                                ? Icons.stop_circle_outlined
                                : Icons.auto_fix_high,
                            onPressed: busy ? () => _job?.cancel() : _run),
                        if (diff)
                          CompactButton(
                              label: _unified
                                  ? tr('返回双栏', 'Side by side', '左右比較')
                                  : tr('统一差异', 'Unified diff', '統一差分'),
                              onPressed: output.isEmpty
                                  ? null
                                  : () => setState(() => _unified = !_unified)),
                        if (!diff)
                          CompactButton(
                              key: ValueKey('$id-apply'),
                              label: tr('应用到原文', 'Apply to input', '入力に適用'),
                              onPressed:
                                  canApply && !busy ? _applyOutput : null),
                        CompactButton(
                            label: c.t('json.action.copy'),
                            icon: Icons.copy_outlined,
                            onPressed: output.isEmpty
                                ? null
                                : () => c.copyText(output)),
                        PopupMenuButton<String>(
                            tooltip: c.t('json.action.more'),
                            icon: const Icon(Icons.more_horiz),
                            itemBuilder: (_) => [
                                  PopupMenuItem(
                                      value: 'export',
                                      enabled: output.isNotEmpty,
                                      child: Text(c.t('json.action.export'))),
                                  if (diff)
                                    PopupMenuItem(
                                        value: 'swap',
                                        child: Text(
                                            tr('交换左右', 'Swap sides', '左右を交換'))),
                                  PopupMenuItem(
                                      value: 'history',
                                      child: Text(c.t('json.action.history'))),
                                  PopupMenuItem(
                                      value: 'clear',
                                      enabled: !busy,
                                      child: Text(c.t('json.action.clear'))),
                                ],
                            onSelected: (action) {
                              if (action == 'export') _export();
                              if (action == 'clear') _clear();
                              if (action == 'history')
                                setState(() => _history = !_history);
                              if (action == 'swap') {
                                final left = session.left;
                                _replace(false, session.right);
                                _replace(true, left);
                                _source = null;
                                _unified = false;
                                setState(() {});
                              }
                            }),
                      ])))),
      if (busy) const LinearProgressIndicator(minHeight: 2),
      const SizedBox(height: 8),
      Expanded(child: LayoutBuilder(builder: (ctx, box) {
        if (diff && _unified && output.isNotEmpty) return _patch();
        final left = _pane(
            diff ? tr('左侧文本', 'Left text', '左テキスト') : tr('输入', 'Input', '入力'),
            lhs,
            editable: true,
            right: false);
        final right = _pane(
            diff
                ? tr('右侧文本', 'Right text', '右テキスト')
                : (fresh
                    ? tr('预览结果', 'Preview result', 'プレビュー結果')
                    : tr('结果 / 上次预览', 'Result / previous preview',
                        '結果・前回プレビュー')),
            diff ? rhs : _output,
            editable: diff,
            right: true);
        return box.maxWidth >= 820
            ? Row(children: [
                Expanded(child: left),
                const SizedBox(width: 10),
                Expanded(child: right)
              ])
            : Column(children: [
                Expanded(child: left),
                const SizedBox(height: 8),
                Expanded(child: right)
              ]);
      })),
      if (session.notice.isNotEmpty || (_result != null && !fresh))
        Padding(
            padding: const EdgeInsets.all(6),
            child: Text(
                _result != null && !fresh
                    ? tr(
                        '上次结果已过期，请重新生成。',
                        'Previous result is stale; run again.',
                        '前回の結果は古くなりました。再生成してください。')
                    : session.notice,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(color: tokens.textSecondary, fontSize: 12))),
      if (_history)
        SizedBox(
            height: 140,
            child: QuietPanel(
                child: ListView(children: [
              for (final item
                  in c.histories.where((h) => h.toolId == id).take(20))
                ListTile(
                    dense: true,
                    title: Text(item.title),
                    subtitle: Text(item.at.toLocal().toString()),
                    trailing: IconButton(
                        tooltip: c.t('json.action.copy'),
                        onPressed: () => c.copyText(item.output),
                        icon: const Icon(Icons.copy_outlined))),
            ]))),
    ]);
  }
}
