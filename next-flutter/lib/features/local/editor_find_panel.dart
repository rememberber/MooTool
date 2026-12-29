import 'dart:async';
import 'dart:isolate';
import 'package:flutter/material.dart';
import '../../core/editor/editor_document.dart';
import '../../core/editor/find_replace.dart';
import '../../design/studio.dart';
import '../../design/theme.dart';
import '../../design/widgets.dart';
import '../../l10n/strings.dart';
import '../../app/settings.dart';

void _searchWorker((SendPort, Map<String, Object?>) message) {
  final (port, m) = message;
  try {
    final text = m['text'] as String,
        query = m['query'] as String,
        replace = m['replace'] as String;
    final options = FindReplaceOptions.fromJson(
        Map<String, Object?>.from(m['options'] as Map));
    if (text.length > 4 * 1024 * 1024 ||
        query.length > 2048 ||
        replace.length > 256 * 1024)
      throw const FormatException('Search input exceeds limits');
    if (query.isNotEmpty && buildSearchRegExp(query, options) == null)
      throw const FormatException('Invalid search expression');
    String action = m['action'] as String;
    if (action == 'all') {
      final result = replaceAllMatches(text, query, replace, options);
      port.send({
        'text': result.content,
        'count': result.count,
        'start': 0,
        'end': 0
      });
      return;
    }
    if (action == 'current') {
      final result = replaceCurrentMatch(
          content: text,
          query: query,
          replaceWith: replace,
          options: options,
          selection: FindMatch(m['start'] as int, m['end'] as int));
      port.send({
        'text': result.content,
        'count': result.replaced ? 1 : 0,
        'start': result.match?.start ?? 0,
        'end': result.match?.end ?? 0
      });
      return;
    }
    final matches = findAllMatches(text, query, options);
    port.send({
      'matches': [
        for (final match in matches) [match.start, match.end]
      ]
    });
  } catch (error) {
    port.send({'error': error.toString()});
  }
}

class BoundedFindJob {
  final _port = ReceivePort();
  Isolate? _isolate;
  bool _cancelled = false;
  Future<Map<String, Object?>> run(Map<String, Object?> request) async {
    try {
      _isolate = await Isolate.spawn(_searchWorker, (_port.sendPort, request),
          onExit: _port.sendPort, onError: _port.sendPort);
      if (_cancelled) _isolate?.kill(priority: Isolate.immediate);
      final value = await _port.first.timeout(const Duration(seconds: 2));
      if (_cancelled) throw const FormatException('Cancelled');
      if (value is! Map) throw const FormatException('Search worker stopped');
      return Map<String, Object?>.from(value);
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

class EditorFindPanel extends StatefulWidget {
  const EditorFindPanel(
      {super.key,
      required this.document,
      required this.identity,
      required this.language,
      required this.query,
      required this.replacement,
      required this.options,
      required this.onQuery,
      required this.onReplacement,
      required this.onOptions,
      required this.onSelected,
      required this.onApplied});
  final EditorDocument document;
  final Object? identity;
  final AppLanguage language;
  final String query, replacement;
  final FindReplaceOptions options;
  final ValueChanged<String> onQuery, onReplacement;
  final ValueChanged<FindReplaceOptions> onOptions;
  final void Function(int start, int end) onSelected;
  final void Function(String value, int start, int end) onApplied;
  @override
  State<EditorFindPanel> createState() => _EditorFindPanelState();
}

class _EditorFindPanelState extends State<EditorFindPanel> {
  Timer? _timer;
  BoundedFindJob? _job;
  List<FindMatch> _matches = [];
  String? _source, _query;
  Object? _identity;
  int _revision = -1;
  String _options = '';
  String _error = '';
  bool _busy = false;
  String tr(String key) => L10n(widget.language).t(key);
  String local(String zh, String en, String ja) =>
      studioText(widget.language, zh, en, ja);
  String get optionKey =>
      '${widget.options.matchCase}:${widget.options.wholeWord}:${widget.options.regex}';
  bool get fresh =>
      _identity == widget.identity &&
      _revision == widget.document.revision &&
      _source == widget.document.text &&
      _query == widget.query &&
      _options == optionKey;
  @override
  void initState() {
    super.initState();
    _schedule();
  }

  @override
  void didUpdateWidget(covariant EditorFindPanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!fresh) _schedule();
  }

  @override
  void dispose() {
    _timer?.cancel();
    _job?.cancel();
    super.dispose();
  }

  void _schedule() {
    _timer?.cancel();
    _job?.cancel();
    _job = null;
    _matches = [];
    _error = '';
    _busy = false;
    _source = widget.document.text;
    _revision = widget.document.revision;
    _query = widget.query;
    _options = optionKey;
    _identity = widget.identity;
    if (widget.query.isEmpty) return;
    _busy = true;
    _timer = Timer(const Duration(milliseconds: 120), () => _run('find'));
  }

  Future<void> _run(String action) async {
    if (!mounted || !fresh) return;
    final source = widget.document.text,
        query = widget.query,
        replace = widget.replacement,
        selected = widget.document.selection,
        revision = widget.document.revision,
        identity = widget.identity;
    final options = optionKey;
    _job?.cancel();
    final job = BoundedFindJob();
    setState(() {
      _job = job;
      _busy = true;
      _error = '';
    });
    try {
      final result = await job.run({
        'action': action,
        'text': source,
        'query': query,
        'replace': replace,
        'options': widget.options.toJson(),
        'start': selected.start,
        'end': selected.end
      });
      if (!mounted ||
          _job != job ||
          widget.document.revision != revision ||
          widget.identity != identity ||
          widget.query != query ||
          widget.document.text != source ||
          optionKey != options) return;
      if (result['error'] != null) throw FormatException('${result['error']}');
      if (action == 'find') {
        _matches = [
          for (final row in result['matches'] as List)
            FindMatch(row[0] as int, row[1] as int)
        ];
      } else if (widget.replacement == replace && result['count'] != 0) {
        widget.onApplied(result['text'] as String, result['start'] as int,
            result['end'] as int);
      }
    } catch (e) {
      if (mounted && _job == job)
        _error = e is TimeoutException
            ? local(
                '搜索超时，请缩小范围或简化正则。',
                'Search timed out; narrow the input or simplify the regex.',
                '検索がタイムアウトしました。範囲や正規表現を簡略化してください。')
            : e.toString().replaceFirst('FormatException: ', '');
    } finally {
      if (mounted && _job == job)
        setState(() {
          _job = null;
          _busy = false;
        });
    }
  }

  void _step(bool forward) {
    if (_matches.isEmpty || !fresh || _busy) return;
    final range = widget.document.selection;
    FindMatch? match;
    if (forward) {
      for (final candidate in _matches) {
        if (candidate.start >= range.end) {
          match = candidate;
          break;
        }
      }
      match ??= _matches.first;
    } else {
      for (final candidate in _matches.reversed) {
        if (candidate.end <= range.start) {
          match = candidate;
          break;
        }
      }
      match ??= _matches.last;
    }
    widget.onSelected(match.start, match.end);
  }

  @override
  Widget build(BuildContext context) {
    final tokens = tokensOf(context);
    return Material(
        color: tokens.toolbar,
        child: Padding(
            padding: const EdgeInsets.fromLTRB(8, 4, 8, 8),
            child: Wrap(
                spacing: 8,
                runSpacing: 6,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  SizedBox(
                      width: 180,
                      child: BoundTextField(
                          key: ValueKey('find-${widget.identity}'),
                          value: widget.query,
                          autofocus: true,
                          decoration: InputDecoration(
                              isDense: true, labelText: tr('findReplace.find')),
                          onChanged: widget.onQuery)),
                  SizedBox(
                      width: 150,
                      child: BoundTextField(
                          key: ValueKey('replace-${widget.identity}'),
                          value: widget.replacement,
                          decoration: InputDecoration(
                              isDense: true,
                              labelText: tr('findReplace.replace')),
                          onChanged: widget.onReplacement)),
                  FilterChip(
                      label: Text(tr('findReplace.matchCase')),
                      selected: widget.options.matchCase,
                      onSelected: (v) => widget
                          .onOptions(widget.options.copyWith(matchCase: v))),
                  FilterChip(
                      label: Text(tr('findReplace.wholeWord')),
                      selected: widget.options.wholeWord,
                      onSelected: (v) => widget
                          .onOptions(widget.options.copyWith(wholeWord: v))),
                  FilterChip(
                      label: Text(tr('findReplace.regex')),
                      selected: widget.options.regex,
                      onSelected: (v) =>
                          widget.onOptions(widget.options.copyWith(regex: v))),
                  Text(_busy
                      ? local('搜索中…', 'Searching…', '検索中…')
                      : '${tr('findReplace.foundPrefix')} ${_matches.length}'),
                  CompactButton(
                      label: tr('findReplace.previous'),
                      onPressed: _busy || _matches.isEmpty
                          ? null
                          : () => _step(false)),
                  CompactButton(
                      label: tr('findReplace.next'),
                      onPressed:
                          _busy || _matches.isEmpty ? null : () => _step(true)),
                  CompactButton(
                      label: tr('findReplace.replace'),
                      onPressed: _busy || _matches.isEmpty
                          ? null
                          : () => _run('current')),
                  CompactButton(
                      label: tr('findReplace.replaceAll'),
                      onPressed:
                          _busy || _matches.isEmpty ? null : () => _run('all')),
                  if (_error.isNotEmpty)
                    Text(_error,
                        style: TextStyle(
                            color: Theme.of(context).colorScheme.error,
                            fontSize: 12)),
                ])));
  }
}
