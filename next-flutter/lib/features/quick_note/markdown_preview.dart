import 'dart:async';
import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data' show BytesBuilder;
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../../app/settings.dart';
import '../../design/studio.dart';

import '../../design/theme.dart';
import 'note_attachments.dart';

class MarkdownPreview extends StatefulWidget {
  const MarkdownPreview({
    super.key,
    required this.source,
    this.noteId,
    this.attachments,
    this.onOpenLink,
    this.language = AppLanguage.enUS,
  });

  final String source;
  final String? noteId;
  final NoteAttachmentStore? attachments;
  final ValueChanged<String>? onOpenLink;
  final AppLanguage language;

  @override
  State<MarkdownPreview> createState() => _MarkdownPreviewState();
}

class _MarkdownPreviewState extends State<MarkdownPreview> {
  List<_MdBlock> _parsed = const [];
  Timer? _debounce;
  int _generation = 0;
  bool _working = false, _loading = false, _failed = false;
  String l(String zh, String en, String ja) =>
      studioText(widget.language, zh, en, ja);

  @override
  void initState() {
    super.initState();
    _request();
  }

  @override
  void didUpdateWidget(covariant MarkdownPreview oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.source != oldWidget.source || widget.noteId != oldWidget.noteId)
      _request();
  }

  void _request() {
    _generation++;
    _debounce?.cancel();
    _failed = false;
    if (widget.source.length <= 64 * 1024) {
      _parsed = _parse(widget.source);
      _loading = false;
      return;
    }
    _parsed = const [];
    _loading = true;
    // A single worker at a time; during rapid typing queue only the latest
    // source. Do not allocate widgets or parse large documents on the UI thread.
    if (!_working) _debounce = Timer(const Duration(milliseconds: 100), _start);
  }

  Future<void> _start() async {
    if (!mounted || _working || !_loading) return;
    _working = true;
    final generation = _generation;
    try {
      final blocks =
          await compute(_parse, widget.source, debugLabel: "note-preview");
      if (mounted && generation == _generation) {
        setState(() {
          _parsed = blocks;
          _loading = false;
        });
      }
    } catch (_) {
      if (mounted && generation == _generation) {
        setState(() {
          _failed = true;
          _loading = false;
        });
      }
    } finally {
      _working = false;
      if (mounted && _loading)
        _debounce = Timer(const Duration(milliseconds: 100), _start);
    }
  }

  @override
  void dispose() {
    _debounce?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = tokensOf(context);
    if (_loading || _failed || _parsed.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(20),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            if (_loading)
              const SizedBox(
                  width: 22,
                  height: 22,
                  child: CircularProgressIndicator(strokeWidth: 2))
            else
              Icon(_failed ? Icons.error_outline : Icons.description_outlined,
                  size: 26, color: tokens.textSecondary),
            const SizedBox(height: 12),
            Text(
                _loading
                    ? l('正在整理预览…', 'Preparing preview…', 'プレビューを準備中…')
                    : _failed
                        ? l(
                            '预览暂不可用，原文仍完整保留。',
                            'Preview unavailable. Original text is unchanged.',
                            'プレビューを表示できません。原文は保持されています。')
                        : l('暂无可预览内容', 'Nothing to preview yet',
                            'プレビューする内容がありません'),
                textAlign: TextAlign.center,
                style: TextStyle(color: tokens.textSecondary)),
          ]),
        ),
      );
    }
    return ListView.builder(
      padding: const EdgeInsets.all(16),
      itemCount: _parsed.length,
      itemBuilder: (context, index) => Padding(
        padding: const EdgeInsets.only(bottom: 10),
        child: _block(_parsed[index], tokens),
      ),
    );
  }

  Widget _block(_MdBlock block, MooTokens tokens) {
    switch (block.type) {
      case 'literal':
        return Text(block.text, style: const TextStyle(height: 1.5));
      case 'oversized':
        return Text(
            l(
                '此处包含异常超长组合字符。原文完整保留，可在编辑器中复制。',
                'This passage contains an exceptionally long grapheme. Original text is retained and can be copied in the editor.',
                '非常に長い書記素を含みます。原文は保持され、エディターでコピーできます。'),
            style: TextStyle(color: tokens.textSecondary));
      case 'h1':
        return Text(block.text,
            style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w700));
      case 'h2':
        return Text(block.text,
            style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w600));
      case 'h3':
        return Text(block.text,
            style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600));
      case 'code':
        return DecoratedBox(
          decoration: BoxDecoration(
              color: tokens.surface, border: Border.all(color: tokens.border)),
          child: Padding(
            padding: const EdgeInsets.all(10),
            child: Text(block.text,
                style: const TextStyle(fontFamily: 'monospace', fontSize: 13)),
          ),
        );
      case 'quote':
        return DecoratedBox(
          decoration: BoxDecoration(
              border: Border(left: BorderSide(color: tokens.accent, width: 3))),
          child: Padding(
            padding: const EdgeInsets.only(left: 10),
            child:
                Text(block.text, style: TextStyle(color: tokens.textSecondary)),
          ),
        );
      case 'hr':
        return Divider(color: tokens.border);
      case 'ul':
      case 'ol':
      case 'task':
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            for (final item in block.items)
              Padding(
                padding: const EdgeInsets.only(bottom: 4),
                child: Text(item, style: const TextStyle(height: 1.45)),
              ),
          ],
        );
      case 'table':
        return LayoutBuilder(builder: (context, bounds) {
          final columns = block.rows.first.length;
          final scale = MediaQuery.textScalerOf(context).scale(13) / 13;
          // Do not squeeze many columns to character-wide stripes. The
          // table remains bounded and scrolls horizontally when necessary.
          final width =
              math.max(bounds.maxWidth, columns * 72.0 * math.max(1, scale));
          return SingleChildScrollView(
              primary: false,
              scrollDirection: Axis.horizontal,
              child: SizedBox(
                  width: width,
                  child: Table(
                    border: TableBorder.all(color: tokens.border),
                    children: [
                      for (final row in block.rows)
                        TableRow(children: [
                          for (final cell in row)
                            Padding(
                                padding: const EdgeInsets.all(6),
                                child: Text(cell,
                                    style: const TextStyle(fontSize: 13)))
                        ])
                    ],
                  )));
        });
      case 'image':
        final file = widget.noteId != null && widget.attachments != null
            ? widget.attachments!.resolve(widget.noteId!, block.text)
            : null;
        if (file != null) {
          return _BoundedAttachmentPreview(
            key: ValueKey(file.path),
            file: file,
            fallback: '![${block.alt}](${block.text})',
          );
        }
        return Text('![${block.alt}](${block.text})',
            style: TextStyle(color: tokens.textSecondary));
      default:
        return _inline(block.text, tokens);
    }
  }

  Widget _inline(String text, MooTokens tokens) {
    if (text.length > 4096)
      return Text(text, style: const TextStyle(height: 1.5));
    final spans = <InlineSpan>[];
    final expression = RegExp(
        r'`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*|\[([^\]]+)\]\(([^)]+)\)|!\[([^\]]*)\]\(([^)]+)\)');
    var index = 0;
    for (final match in expression.allMatches(text)) {
      if (match.start > index) {
        spans.add(TextSpan(text: text.substring(index, match.start)));
      }
      if (match[1] != null) {
        spans.add(TextSpan(
            text: match[1], style: const TextStyle(fontFamily: 'monospace')));
      } else if (match[2] != null) {
        spans.add(TextSpan(
            text: match[2],
            style: const TextStyle(fontWeight: FontWeight.w700)));
      } else if (match[3] != null) {
        spans.add(TextSpan(
            text: match[3],
            style: const TextStyle(fontStyle: FontStyle.italic)));
      } else if (match[4] != null) {
        spans.add(WidgetSpan(
            child: GestureDetector(
          onTap: () => widget.onOpenLink?.call(match[5]!),
          child: Text(match[4]!,
              style: TextStyle(
                  color: tokens.accent, decoration: TextDecoration.underline)),
        )));
      } else if (match[7] != null) {
        spans.add(TextSpan(text: match[6] ?? 'image'));
      }
      index = match.end;
    }
    if (index < text.length) spans.add(TextSpan(text: text.substring(index)));
    return Text.rich(TextSpan(
        style: const TextStyle(height: 1.5, fontSize: 14), children: spans));
  }
}

/// Only decode a permitted local attachment into a bounded static preview.
/// Do not let a large image dimension or animation consume the whole UI
/// process, and do not follow a path that has become a link between requests.
class _BoundedAttachmentPreview extends StatefulWidget {
  const _BoundedAttachmentPreview(
      {super.key, required this.file, required this.fallback});
  final File file;
  final String fallback;
  @override
  State<_BoundedAttachmentPreview> createState() =>
      _BoundedAttachmentPreviewState();
}

class _BoundedAttachmentPreviewState extends State<_BoundedAttachmentPreview> {
  ui.Image? _image;
  bool _loading = true;
  int _request = 0;
  @override
  void initState() {
    super.initState();
    _decode();
  }

  @override
  void didUpdateWidget(covariant _BoundedAttachmentPreview oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.file.path != widget.file.path) {
      _image?.dispose();
      _image = null;
      _loading = true;
      _decode();
    }
  }

  Future<void> _decode() async {
    final request = ++_request, file = widget.file;
    ui.ImmutableBuffer? buffer;
    ui.ImageDescriptor? descriptor;
    ui.Codec? codec;
    ui.Image? image;
    try {
      if (await FileSystemEntity.type(file.path, followLinks: false) !=
          FileSystemEntityType.file) return;
      final before = await file.stat(), expected = before.size;
      if (expected < 1 || expected > NoteAttachmentStore.maxAttachmentBytes)
        return;
      final bytes = BytesBuilder(copy: false);
      await for (final chunk in file.openRead(0, expected + 1)) {
        if (bytes.length + chunk.length > expected) return;
        bytes.add(chunk);
      }
      final after = await file.stat();
      if (bytes.length != expected ||
          after.size != expected ||
          after.modified != before.modified ||
          await FileSystemEntity.type(file.path, followLinks: false) !=
              FileSystemEntityType.file) return;
      if (!mounted || request != _request) return;
      buffer = await ui.ImmutableBuffer.fromUint8List(bytes.takeBytes());
      descriptor = await ui.ImageDescriptor.encoded(buffer);
      final w = descriptor.width, h = descriptor.height;
      // This also bounds intermediate full-frame decoders on some image types.
      if (w < 1 || h < 1 || w > 16000 || h > 16000 || w * h > 40 * 1000 * 1000)
        return;
      final scale = math.min(1.0, math.min(1200 / w, 1200 / h));
      codec = await descriptor.instantiateCodec(
          targetWidth: math.max(1, (w * scale).round()),
          targetHeight: math.max(1, (h * scale).round()));
      final frame = await codec.getNextFrame();
      image = frame.image;
      if (!mounted || request != _request) return;
      final ready = image;
      setState(() {
        _image?.dispose();
        _image = ready;
        _loading = false;
      });
      image = null; // State now owns the decoded frame.
    } catch (_) {
      // Invalid/unsupported images stay as the original Markdown reference.
    } finally {
      image?.dispose();
      codec?.dispose();
      descriptor?.dispose();
      buffer?.dispose();
      if (mounted && request == _request && _loading)
        setState(() => _loading = false);
    }
  }

  @override
  void dispose() {
    _request++;
    _image?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = tokensOf(context), image = _image;
    if (image != null)
      return Semantics(
          label: widget.fallback,
          image: true,
          child: RawImage(image: image, height: 180, fit: BoxFit.contain));
    if (_loading)
      return const SizedBox(
          height: 180,
          child: Center(
              child: SizedBox(
                  width: 20,
                  height: 20,
                  child: CircularProgressIndicator(strokeWidth: 2))));
    return Text(widget.fallback, style: TextStyle(color: t.textSecondary));
  }
}

/// Preview never executes HTML. Remove script/frame passages with a linear
/// scanner; an unterminated active passage is omitted only from the preview.
String sanitizeMarkdownSource(String source) {
  final open = RegExp(r'<(script|iframe)\b', caseSensitive: false);
  final buffer = StringBuffer();
  var at = 0;
  while (at < source.length) {
    final match = open.allMatches(source, at).firstOrNull;
    if (match == null) {
      buffer.write(source.substring(at));
      break;
    }
    buffer.write(source.substring(at, match.start));
    final close = RegExp('</${match[1]}\\s*>', caseSensitive: false)
        .allMatches(source, match.end)
        .firstOrNull;
    if (close == null) break;
    at = close.end;
  }
  return buffer.toString();
}

class _MdBlock {
  _MdBlock(this.type,
      {this.text = '',
      this.items = const [],
      this.rows = const [],
      this.alt = ''});
  final String type, text, alt;
  final List<String> items;
  final List<List<String>> rows;
}

const _previewUnits = 4096;
const _previewRows = 48;
const _maxTableColumns = 24;

/// Keep each paragraph/layout bounded. Splitting preserves complete grapheme
/// clusters; an individual pathological cluster remains in the original model.
Iterable<_MdBlock> _boundedText(String line, String type) sync* {
  if (line.length <= _previewUnits) {
    yield _MdBlock(type, text: line);
    return;
  }
  var buffer = StringBuffer();
  for (final grapheme in line.characters) {
    if (grapheme.length > _previewUnits) {
      if (buffer.isNotEmpty) yield _MdBlock(type, text: buffer.toString());
      buffer = StringBuffer();
      yield _MdBlock('oversized');
      continue;
    }
    if (buffer.length + grapheme.length > _previewUnits) {
      yield _MdBlock(type, text: buffer.toString());
      buffer = StringBuffer();
    }
    buffer.write(grapheme);
  }
  if (buffer.isNotEmpty) yield _MdBlock(type, text: buffer.toString());
}

List<_MdBlock> _parse(String source) {
  final blocks = <_MdBlock>[];
  final lines = sanitizeMarkdownSource(source).split(RegExp(r'\r?\n'));
  final heading = RegExp(r'^#{1,3} ');
  final task = RegExp(r'^[-*] \[[ xX]\] ');
  final checked = RegExp(r'^[-*] \[[xX]\] ');
  final ul = RegExp(r'^[-*] ');
  final ol = RegExp(r'^\d+\. ');
  final tableSep = RegExp(r'^\s*\|?[\s:|-]+\|');
  final image = RegExp(r'^!\[([^\]]*)\]\(([^)]+)\)$');
  var index = 0;
  void addText(String line, String type) {
    blocks.addAll(_boundedText(line, type));
  }

  void list(RegExp pattern, String type, String Function(String, int) format) {
    var rows = <String>[], units = 0, number = 1;
    void flush() {
      if (rows.isNotEmpty) blocks.add(_MdBlock(type, items: rows));
      rows = <String>[];
      units = 0;
    }

    while (index < lines.length && pattern.hasMatch(lines[index])) {
      final item = format(lines[index], number++);
      if (item.length > _previewUnits) {
        flush();
        addText(item, 'literal');
      } else {
        if (rows.length >= _previewRows ||
            units + item.length > _previewUnits * 2) flush();
        rows.add(item);
        units += item.length;
      }
      index++;
    }
    flush();
  }

  while (index < lines.length) {
    final line = lines[index];
    if (line.startsWith('```')) {
      index++;
      var buffer = StringBuffer(), rows = 0;
      void flush() {
        if (buffer.isNotEmpty || rows > 0)
          blocks.add(_MdBlock('code', text: buffer.toString()));
        buffer = StringBuffer();
        rows = 0;
      }

      while (index < lines.length && !lines[index].startsWith('```')) {
        final code = lines[index++];
        if (code.length > _previewUnits) {
          flush();
          addText(code, 'code');
          continue;
        }
        if (rows >= _previewRows ||
            buffer.length + code.length + 1 > _previewUnits) flush();
        if (rows > 0) buffer.write('\n');
        buffer.write(code);
        rows++;
      }
      flush();
      index++;
      continue;
    }
    // Avoid running inline/block regexes over an unbounded logical line.
    if (line.length > _previewUnits) {
      addText(line, 'literal');
      index++;
      continue;
    }
    if (heading.hasMatch(line)) {
      final level = line.startsWith('###')
          ? 'h3'
          : line.startsWith('##')
              ? 'h2'
              : 'h1';
      addText(line.replaceFirst(heading, ''), level);
      index++;
      continue;
    }
    if (line.trim() == '---' || line.trim() == '***') {
      blocks.add(_MdBlock('hr'));
      index++;
      continue;
    }
    if (line.startsWith('> ')) {
      addText(line.substring(2), 'quote');
      index++;
      continue;
    }
    if (task.hasMatch(line)) {
      list(
          task,
          'task',
          (item, _) =>
              '${checked.hasMatch(item) ? '☑' : '☐'} ${item.replaceFirst(task, '')}');
      continue;
    }
    if (ul.hasMatch(line)) {
      list(ul, 'ul', (item, _) => '• ${item.substring(2)}');
      continue;
    }
    if (ol.hasMatch(line)) {
      list(ol, 'ol', (item, n) => '$n. ${item.replaceFirst(ol, '')}');
      continue;
    }
    if (line.contains('|') &&
        index + 1 < lines.length &&
        lines[index + 1].length <= _previewUnits &&
        tableSep.hasMatch(lines[index + 1])) {
      final raw = <String>[line];
      index += 2;
      while (index < lines.length && lines[index].contains('|'))
        raw.add(lines[index++]);
      final rows = <List<String>>[];
      var columns = 0, invalid = false;
      for (final rawRow in raw) {
        if (rawRow.length > _previewUnits) {
          invalid = true;
          break;
        }
        var row = rawRow.trim();
        if (row.startsWith('|')) row = row.substring(1);
        if (row.endsWith('|')) row = row.substring(0, row.length - 1);
        final cells = row.split('|').map((cell) => cell.trim()).toList();
        if (cells.length > _maxTableColumns) {
          invalid = true;
          break;
        }
        if (cells.length > columns) columns = cells.length;
        rows.add(cells);
      }
      if (invalid || columns == 0) {
        for (final row in raw) addText(row, 'literal');
        continue;
      }
      var chunk = <List<String>>[], units = 0;
      void flush() {
        if (chunk.isNotEmpty) blocks.add(_MdBlock('table', rows: chunk));
        chunk = <List<String>>[];
        units = 0;
      }

      for (final row in rows) {
        final size = row.fold<int>(0, (sum, cell) => sum + cell.length);
        if (chunk.length >= _previewRows || units + size > _previewUnits * 2)
          flush();
        chunk.add(List<String>.generate(
            columns, (i) => i < row.length ? row[i] : ''));
        units += size;
      }
      flush();
      continue;
    }
    final matched = image.firstMatch(line.trim());
    if (matched != null) {
      blocks.add(_MdBlock('image', text: matched[2]!, alt: matched[1] ?? ''));
      index++;
      continue;
    }
    if (line.trim().isNotEmpty) addText(line, 'p');
    index++;
  }
  return blocks;
}
