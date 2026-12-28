part of 'widgets.dart';

/// The whole document remains in EditorDocument; only a bounded contiguous
/// grapheme-safe segment is laid out. Segment boundaries include original
/// newline bytes and never translate line endings or reconstruct text.
class _LargeSegment {
  const _LargeSegment(this.start, this.end, this.firstLine);
  final int start, end, firstLine;
}

class _LargeSegmentIndex {
  static const maxUnits = 48 * 1024, maxLines = 400;
  static bool requiresViewport(String source) {
    if (source.length > 128 * 1024) return true;
    var lines = 1, lineStart = 0;
    for (var i = 0; i < source.length; i++) {
      if (i - lineStart >= maxUnits) return true;
      if (source.codeUnitAt(i) == 10) {
        lineStart = i + 1;
        if (++lines >= 1600) return true;
      }
    }
    return false;
  }

  _LargeSegmentIndex(String source) {
    var start = 0, at = 0, firstLine = 0, line = 0;
    // Common multi-line documents use fast newline indexes. Grapheme scanning
    // is needed only for a single unusually long logical line.
    while (at < source.length) {
      final newline = source.indexOf('\n', at);
      final end = newline < 0 ? source.length : newline + 1;
      if (at > start &&
          (end - start > maxUnits || line - firstLine >= maxLines)) {
        pages.add(_LargeSegment(start, at, firstLine));
        start = at;
        firstLine = line;
      }
      if (end - at > maxUnits) {
        var position = at;
        for (final grapheme in source.substring(at, end).characters) {
          final next = position + grapheme.length;
          if (position > start && next - start > maxUnits) {
            pages.add(_LargeSegment(start, position, firstLine));
            start = position;
            firstLine = line;
          }
          position = next;
        }
      }
      if (newline >= 0) line++;
      at = end;
    }
    pages.add(_LargeSegment(start, source.length, firstLine));
  }
  final List<_LargeSegment> pages = [];
  int atOffset(int offset) {
    var lo = 0, hi = pages.length;
    while (lo + 1 < hi) {
      final mid = (lo + hi) ~/ 2;
      if (pages[mid].start <= offset) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    return lo;
  }
}

/// Host-level intents make Command/Ctrl+A and clipboard operations act on the
/// document, not only the visible segment. Exposed for isolated native tests.
class WholeDocumentSelectIntent extends Intent {
  const WholeDocumentSelectIntent();
}

class WholeDocumentCopyIntent extends Intent {
  const WholeDocumentCopyIntent({this.cut = false});
  final bool cut;
}

class WholeDocumentPasteIntent extends Intent {
  const WholeDocumentPasteIntent();
}

class _LargeBoundaryDeleteAction extends Action<DeleteCharacterIntent> {
  _LargeBoundaryDeleteAction(this.handle);
  final bool Function(bool forward) handle;
  @override
  Object? invoke(DeleteCharacterIntent intent) {
    if (handle(intent.forward)) return null;
    return callingAction?.invoke(intent);
  }
}

class _LargeNavigateIntent extends Intent {
  const _LargeNavigateIntent(this.end, {this.extend = false});
  final bool end, extend;
}

class _LargeMovePageIntent extends Intent {
  const _LargeMovePageIntent(this.delta);
  final int delta;
}

class _LargeDocumentEditor extends StatefulWidget {
  const _LargeDocumentEditor(
      {required this.editor, this.requestInitialFocus = false});
  final MooCodeEditor editor;
  final bool requestInitialFocus;
  @override
  State<_LargeDocumentEditor> createState() => _LargeDocumentEditorState();
}

class _LargeDocumentEditorState extends State<_LargeDocumentEditor> {
  MooCodeEditor get e => widget.editor;
  EditorDocument get doc => e.document;
  late EditorDocument _doc;
  late Object? _identity;
  late _LargeSegmentIndex _index;
  late int _revision;
  late int _page;
  late String _segmentText;
  late final TextEditingController _field;
  late final FocusNode _focus;
  late final ScrollController _vertical, _horizontal;
  final _fieldKey = GlobalKey(),
      _gutterKey = GlobalKey(),
      _lineIndex = _EditorLineIndex();
  bool _syncing = false, _composing = false;
  TextSelection _lastSelection = const TextSelection.collapsed(offset: 0);
  // Keeping the large-document range explicitly avoids interpreting selection
  // of the current viewport as a global document selection.
  bool _crossPage = false;
  _LargeSegment get segment => _index.pages[_page];
  // An unbroken, pathological extended grapheme may itself exceed the bound.
  // Preserve it in the document, never feed it to a full paragraph renderer.
  bool get _oversized =>
      segment.end - segment.start > _LargeSegmentIndex.maxUnits;
  String l(String zh, String en, String ja) =>
      studioText(e.language, zh, en, ja);
  @override
  void initState() {
    super.initState();
    _doc = doc;
    _identity = e.documentIdentity;
    _revision = doc.revision;
    _index = _LargeSegmentIndex(doc.text);
    _page = _index.atOffset(doc.selectionEnd);
    _field = TextEditingController();
    _focus = FocusNode();
    _vertical = ScrollController(
        initialScrollOffset:
            doc.scrollY.isFinite ? math.max(0, doc.scrollY) : 0);
    _horizontal = ScrollController();
    _vertical.addListener(_scroll);
    _horizontal.addListener(_scroll);
    _syncField();
    _field.addListener(_onField);
    if (widget.requestInitialFocus)
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _focus.requestFocus();
      });
  }

  void _scroll() {
    if (_syncing || _composing) return;
    if (_vertical.hasClients) doc.scrollY = _vertical.offset;
    if (_horizontal.hasClients) doc.scrollX = _horizontal.offset;
    e.onViewChanged?.call();
  }

  void _syncField() {
    _syncing = true;
    _segmentText =
        _oversized ? '' : doc.text.substring(segment.start, segment.end);
    final range = doc.selection;
    _crossPage = range.start < segment.start ||
        range.end > segment.end ||
        (_oversized && !range.isCollapsed);
    _lastSelection = TextSelection(
        baseOffset:
            (doc.selectionStart - segment.start).clamp(0, _segmentText.length),
        extentOffset:
            (doc.selectionEnd - segment.start).clamp(0, _segmentText.length));
    _field.value =
        TextEditingValue(text: _segmentText, selection: _lastSelection);
    _syncing = false;
  }

  void _stopComposition() {
    if (_composing) {
      _composing = false;
      e.onCompositionChanged?.call(false);
    }
  }

  void _reindex({bool keepPage = false}) {
    _index = _LargeSegmentIndex(doc.text);
    _revision = doc.revision;
    _page = keepPage
        ? _page.clamp(0, _index.pages.length - 1)
        : _index.atOffset(doc.selectionEnd);
    _syncField();
  }

  void _reveal({bool resetScroll = false}) {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      if (resetScroll && _vertical.hasClients) {
        _syncing = true;
        _vertical.jumpTo(0);
        _syncing = false;
      }
      EditableTextState? state;
      void walk(Element child) {
        if (child is StatefulElement && child.state is EditableTextState) {
          state = child.state as EditableTextState;
          return;
        }
        child.visitChildren(walk);
      }

      _fieldKey.currentContext?.visitChildElements(walk);
      if (!_crossPage)
        state?.bringIntoView(TextPosition(offset: _lastSelection.extentOffset));
    });
  }

  @override
  void didUpdateWidget(covariant _LargeDocumentEditor oldWidget) {
    super.didUpdateWidget(oldWidget);
    final changed = !identical(_doc, doc) || _identity != e.documentIdentity;
    if (changed) {
      _stopComposition();
      _doc = doc;
      _identity = e.documentIdentity;
      _reindex();
      _reveal(resetScroll: true);
      return;
    }
    if (_revision != doc.revision) {
      _stopComposition();
      _reindex();
      _reveal();
      return;
    }
    if (_composing) return;
    final expected = TextSelection(
        baseOffset:
            (doc.selectionStart - segment.start).clamp(0, _segmentText.length),
        extentOffset:
            (doc.selectionEnd - segment.start).clamp(0, _segmentText.length));
    final cross = doc.selection.start < segment.start ||
        doc.selection.end > segment.end ||
        (_oversized && !doc.selection.isCollapsed);
    if (expected != _lastSelection || cross != _crossPage) {
      final previous = _page;
      _page = _index.atOffset(doc.selectionEnd);
      _syncField();
      _reveal(resetScroll: previous != _page);
    }
  }

  void _changed() {
    final oldPage = _page;
    _reindex();
    e.onChanged(doc.text);
    e.onViewChanged?.call();
    if (mounted) setState(() {});
    _reveal(resetScroll: oldPage != _page);
  }

  void _replaceRange(String replacement) {
    if (e.readOnly || _composing) return;
    final r = doc.selection;
    doc.apply(
        doc.text.substring(0, r.start) +
            replacement +
            doc.text.substring(r.end),
        selectionStart: r.start + replacement.length,
        selectionEnd: r.start + replacement.length);
    _changed();
  }

  void _onField() {
    if (_syncing) return;
    if (!identical(_doc, doc) || _revision != doc.revision) {
      _stopComposition();
      _reindex();
      return;
    }
    final value = _field.value;
    final composing = value.composing.isValid && !value.composing.isCollapsed;
    if (composing != _composing) {
      _composing = composing;
      e.onCompositionChanged?.call(composing);
    }
    if (composing) {
      setState(() {});
      return;
    }
    if (value.text != _segmentText) {
      if (e.readOnly || _oversized) {
        _syncField();
        return;
      }
      if (_crossPage) {
        // Flutter edited the visible intersection of a cross-page selection.
        // Preserve bytes outside the complete document range; if the platform
        // did something other than replace that intersection, fail closed.
        final lo = _lastSelection.start, hi = _lastSelection.end;
        final prefix = _segmentText.substring(0, lo),
            suffix = _segmentText.substring(hi);
        if (!value.text.startsWith(prefix) ||
            !value.text.endsWith(suffix) ||
            value.text.length < prefix.length + suffix.length) {
          _syncField();
          return;
        }
        final replacement = value.text
            .substring(prefix.length, value.text.length - suffix.length);
        _replaceRange(replacement);
        return;
      }
      final start = segment.start, end = segment.end;
      final next =
          doc.text.substring(0, start) + value.text + doc.text.substring(end);
      final selection = value.selection;
      doc.apply(next,
          selectionStart:
              start + (selection.isValid ? selection.start : value.text.length),
          selectionEnd:
              start + (selection.isValid ? selection.end : value.text.length));
      _changed();
      return;
    }
    if (!_oversized &&
        value.selection.isValid &&
        value.selection != _lastSelection) {
      _lastSelection = value.selection;
      _crossPage = false;
      doc.restoreView(
          start: segment.start + value.selection.start,
          end: segment.start + value.selection.end);
      e.onViewChanged?.call();
      setState(() {});
    }
  }

  bool _deleteAtBoundary(bool forward) {
    if (_composing) return false;
    if (e.readOnly) return true;
    final range = doc.selection;
    if (_crossPage && !range.isCollapsed) {
      _replaceRange('');
      return true;
    }
    if (!range.isCollapsed) return false;
    final offset = range.start;
    if (forward && offset == segment.end && offset < doc.text.length) {
      final size = doc.text.substring(offset).characters.first.length;
      doc.restoreView(start: offset, end: offset + size);
      _replaceRange('');
      return true;
    }
    if (!forward && offset == segment.start && offset > 0) {
      final size = doc.text.substring(0, offset).characters.last.length;
      doc.restoreView(start: offset - size, end: offset);
      _replaceRange('');
      return true;
    }
    return false;
  }

  void _globalNavigate(bool end, bool extend) {
    if (_composing) return;
    final prior = _page, target = end ? doc.text.length : 0;
    doc.restoreView(start: extend ? doc.selectionStart : target, end: target);
    _page = _index.atOffset(target);
    _syncField();
    e.onViewChanged?.call();
    setState(() {});
    _reveal(resetScroll: prior != _page);
    _focus.requestFocus();
  }

  void _move(int delta) => _showPage(_page + delta);
  void _showPage(int wanted) {
    if (_composing) return;
    final next = wanted.clamp(0, _index.pages.length - 1);
    if (next == _page) return;
    _page = next;
    doc.scrollY = 0;
    doc.scrollX = 0;
    // Navigation keeps an explicitly cross-page selection, otherwise moves the
    // caret to the new segment. A later click can select a smaller range.
    if (!_crossPage) {
      doc.restoreView(start: segment.start, end: segment.start);
    }
    _syncField();
    e.onViewChanged?.call();
    setState(() {});
    _reveal(resetScroll: true);
    _focus.requestFocus();
  }

  Future<void> _jump() async {
    if (_composing || _index.pages.length <= 1) return;
    final expected = doc,
        identity = e.documentIdentity,
        revision = doc.revision;
    final picked = await showDialog<int>(
        context: context,
        builder: (context) => _SegmentJumpDialog(
              initial: _page + 1,
              count: _index.pages.length,
              title: l('跳转到分段', 'Jump to segment', '区間へ移動'),
              cancel: l('取消', 'Cancel', 'キャンセル'),
              confirm: l('跳转', 'Jump', '移動'),
            ));
    if (mounted &&
        picked != null &&
        picked >= 1 &&
        picked <= _index.pages.length &&
        identical(expected, doc) &&
        identity == e.documentIdentity &&
        revision == doc.revision &&
        !_composing) _showPage(picked - 1);
  }

  void _selectAll() {
    if (_composing) return;
    doc.restoreView(start: 0, end: doc.text.length);
    _syncField();
    e.onViewChanged?.call();
    setState(() {});
    _focus.requestFocus();
  }

  Future<void> _clipboard({bool cut = false}) async {
    if (_composing || cut && e.readOnly) return;
    final r = doc.selection;
    if (r.isCollapsed) return;
    final expected = doc,
        identity = e.documentIdentity,
        revision = doc.revision;
    try {
      await Clipboard.setData(
          ClipboardData(text: doc.text.substring(r.start, r.end)));
    } catch (_) {
      return;
    }
    if (cut &&
        mounted &&
        identical(expected, doc) &&
        identity == e.documentIdentity &&
        revision == doc.revision &&
        doc.selection.start == r.start &&
        doc.selection.end == r.end &&
        !_composing) _replaceRange('');
  }

  Future<void> _paste() async {
    if (e.readOnly || _composing) return;
    final expected = doc,
        identity = e.documentIdentity,
        revision = doc.revision,
        r = doc.selection;
    String? value;
    try {
      value = (await Clipboard.getData(Clipboard.kTextPlain))?.text;
    } catch (_) {
      return;
    }
    if (value != null &&
        mounted &&
        identical(expected, doc) &&
        identity == e.documentIdentity &&
        revision == doc.revision &&
        doc.selection.start == r.start &&
        doc.selection.end == r.end &&
        !_composing) _replaceRange(value);
  }

  void _undo(bool redo) {
    if (_composing || e.readOnly) return;
    if (redo ? doc.redo() : doc.undo()) _changed();
  }

  @override
  void dispose() {
    _stopComposition();
    _field.removeListener(_onField);
    _vertical.removeListener(_scroll);
    _horizontal.removeListener(_scroll);
    _field.dispose();
    _focus.dispose();
    _vertical.dispose();
    _horizontal.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = tokensOf(context);
    final style = TextStyle(
        fontSize: e.fontSize,
        fontFamily: e.fontFamily ?? 'monospace',
        color: t.textPrimary,
        height: 1.5);
    final field = TextField(
      key: _fieldKey,
      controller: _field,
      focusNode: _focus,
      autofocus: e.autofocus,
      // A global range can intersect the current viewport at an empty caret.
      // An explicit tap at that same caret may not emit a controller change.
      // Collapse the model range on that gesture, rather than accidentally
      // replacing the previously selected off-screen content on typing.
      onTapAlwaysCalled: true,
      onTap: () {
        if (_crossPage &&
            !_composing &&
            _field.selection.isValid &&
            _field.selection.isCollapsed &&
            !_oversized) {
          final position = segment.start + _field.selection.extentOffset;
          doc.restoreView(start: position, end: position);
          _syncField();
          e.onViewChanged?.call();
          setState(() {});
        }
      },
      readOnly: e.readOnly,
      maxLines: null,
      expands: true,
      style: style,
      scrollController: _vertical,
      decoration: const InputDecoration(
          border: InputBorder.none,
          filled: false,
          contentPadding: EdgeInsets.fromLTRB(12, 8, 12, 8)),
      keyboardType: TextInputType.multiline,
      textAlignVertical: TextAlignVertical.top,
      smartDashesType: SmartDashesType.disabled,
      smartQuotesType: SmartQuotesType.disabled,
      contextMenuBuilder: (context, state) =>
          AdaptiveTextSelectionToolbar.buttonItems(
              anchors: state.contextMenuAnchors,
              buttonItems: [
            ContextMenuButtonItem(
                type: ContextMenuButtonType.selectAll,
                label: l('全选全文', 'Select entire document', '文書全体を選択'),
                onPressed: () {
                  state.hideToolbar();
                  _selectAll();
                }),
            ContextMenuButtonItem(
                type: ContextMenuButtonType.copy,
                onPressed: doc.selection.isCollapsed
                    ? null
                    : () {
                        state.hideToolbar();
                        _clipboard();
                      }),
            if (!e.readOnly)
              ContextMenuButtonItem(
                  type: ContextMenuButtonType.cut,
                  onPressed: doc.selection.isCollapsed
                      ? null
                      : () {
                          state.hideToolbar();
                          _clipboard(cut: true);
                        }),
            if (!e.readOnly)
              ContextMenuButtonItem(
                  type: ContextMenuButtonType.paste,
                  onPressed: () {
                    state.hideToolbar();
                    _paste();
                  }),
          ]),
    );
    final Widget editing = e.wrap
        ? field
        : LayoutBuilder(builder: (context, constraints) {
            final painter = TextPainter(
                text: TextSpan(text: _field.text, style: style),
                textDirection: Directionality.of(context),
                textScaler: MediaQuery.textScalerOf(context))
              ..layout();
            final width = math.max(constraints.maxWidth, painter.width + 32);
            painter.dispose();
            return SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                controller: _horizontal,
                child: SizedBox(
                    width: width, height: constraints.maxHeight, child: field));
          });
    return Shortcuts(
        shortcuts: {
          for (final mod in [
            LogicalKeyboardKey.meta,
            LogicalKeyboardKey.control
          ]) ...{
            LogicalKeySet(mod, LogicalKeyboardKey.keyA):
                const WholeDocumentSelectIntent(),
            LogicalKeySet(mod, LogicalKeyboardKey.keyC):
                const WholeDocumentCopyIntent(),
            LogicalKeySet(mod, LogicalKeyboardKey.keyX):
                const WholeDocumentCopyIntent(cut: true),
            LogicalKeySet(mod, LogicalKeyboardKey.keyV):
                const WholeDocumentPasteIntent(),
            LogicalKeySet(mod, LogicalKeyboardKey.keyZ): const UndoIntent(),
            LogicalKeySet(
                    mod, LogicalKeyboardKey.shift, LogicalKeyboardKey.keyZ):
                const RedoIntent(),
          },
          for (final (modifier, top, bottom) in [
            (
              LogicalKeyboardKey.control,
              LogicalKeyboardKey.home,
              LogicalKeyboardKey.end
            ),
            (
              LogicalKeyboardKey.meta,
              LogicalKeyboardKey.arrowUp,
              LogicalKeyboardKey.arrowDown
            ),
          ]) ...{
            LogicalKeySet(modifier, top): const _LargeNavigateIntent(false),
            LogicalKeySet(modifier, bottom): const _LargeNavigateIntent(true),
            LogicalKeySet(modifier, LogicalKeyboardKey.shift, top):
                const _LargeNavigateIntent(false, extend: true),
            LogicalKeySet(modifier, LogicalKeyboardKey.shift, bottom):
                const _LargeNavigateIntent(true, extend: true),
          },
          LogicalKeySet(LogicalKeyboardKey.alt, LogicalKeyboardKey.pageUp):
              const _LargeMovePageIntent(-1),
          LogicalKeySet(LogicalKeyboardKey.alt, LogicalKeyboardKey.pageDown):
              const _LargeMovePageIntent(1),
          LogicalKeySet(LogicalKeyboardKey.control, LogicalKeyboardKey.keyY):
              const RedoIntent(),
        },
        child: Actions(
            actions: {
              // EditableText's standard overridable actions also cover native
              // Edit menu and platform accessibility dispatch, not only our
              // explicit Ctrl/Cmd shortcuts.
              DeleteCharacterIntent:
                  _LargeBoundaryDeleteAction(_deleteAtBoundary),
              _LargeNavigateIntent:
                  CallbackAction<_LargeNavigateIntent>(onInvoke: (intent) {
                _globalNavigate(intent.end, intent.extend);
                return null;
              }),
              _LargeMovePageIntent:
                  CallbackAction<_LargeMovePageIntent>(onInvoke: (intent) {
                _move(intent.delta);
                return null;
              }),
              SelectAllTextIntent:
                  CallbackAction<SelectAllTextIntent>(onInvoke: (_) {
                _selectAll();
                return null;
              }),
              CopySelectionTextIntent:
                  CallbackAction<CopySelectionTextIntent>(onInvoke: (intent) {
                _clipboard(cut: intent.collapseSelection);
                return null;
              }),
              PasteTextIntent: CallbackAction<PasteTextIntent>(onInvoke: (_) {
                _paste();
                return null;
              }),
              WholeDocumentSelectIntent:
                  CallbackAction<WholeDocumentSelectIntent>(onInvoke: (_) {
                _selectAll();
                return null;
              }),
              WholeDocumentCopyIntent:
                  CallbackAction<WholeDocumentCopyIntent>(onInvoke: (intent) {
                _clipboard(cut: intent.cut);
                return null;
              }),
              WholeDocumentPasteIntent:
                  CallbackAction<WholeDocumentPasteIntent>(onInvoke: (_) {
                _paste();
                return null;
              }),
              UndoIntent: CallbackAction<UndoIntent>(onInvoke: (_) {
                _undo(false);
                return null;
              }),
              RedoIntent: CallbackAction<RedoIntent>(onInvoke: (_) {
                _undo(true);
                return null;
              }),
            },
            child: QuietPanel(
                motif: e.motif,
                child: LayoutBuilder(
                    builder: (context, bounds) => Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              ConstrainedBox(
                                  constraints: BoxConstraints(
                                      maxHeight: math.max(
                                          24.0, bounds.maxHeight * .45)),
                                  child: SingleChildScrollView(
                                      primary: false,
                                      child: Padding(
                                          padding: const EdgeInsets.symmetric(
                                              horizontal: 8, vertical: 5),
                                          child: Wrap(
                                              crossAxisAlignment:
                                                  WrapCrossAlignment.center,
                                              spacing: 5,
                                              runSpacing: 3,
                                              children: [
                                                Text(
                                                    l(
                                                        '大文档 · 分段编辑',
                                                        'Large document · segments',
                                                        '大きな文書・分割編集'),
                                                    style: TextStyle(
                                                        color: t.textSecondary,
                                                        fontSize: 11)),
                                                CompactButton(
                                                    label: '‹',
                                                    tooltip: l(
                                                        '上一段',
                                                        'Previous segment',
                                                        '前の区間'),
                                                    onPressed:
                                                        _page > 0 && !_composing
                                                            ? () => _move(-1)
                                                            : null),
                                                CompactButton(
                                                    label:
                                                        '${_page + 1} / ${_index.pages.length}',
                                                    icon: Icons.expand_more,
                                                    tooltip: l(
                                                        '跳转到分段',
                                                        'Jump to segment',
                                                        '区間へ移動'),
                                                    onPressed: !_composing &&
                                                            _index.pages
                                                                    .length >
                                                                1
                                                        ? _jump
                                                        : null),
                                                CompactButton(
                                                    label: '›',
                                                    tooltip: l('下一段',
                                                        'Next segment', '次の区間'),
                                                    onPressed: _page + 1 <
                                                                _index.pages
                                                                    .length &&
                                                            !_composing
                                                        ? () => _move(1)
                                                        : null),
                                                CompactButton(
                                                    label: l(
                                                        '全选全文',
                                                        'Select entire document',
                                                        '文書全体を選択'),
                                                    onPressed: _composing
                                                        ? null
                                                        : _selectAll),
                                                if (_crossPage) ...[
                                                  Text(
                                                      doc.selection.start ==
                                                                  0 &&
                                                              doc.selection
                                                                      .end ==
                                                                  doc.text
                                                                      .length
                                                          ? l(
                                                              '已选择全文',
                                                              'Entire document selected',
                                                              '文書全体を選択中')
                                                          : l(
                                                              '选中范围跨段',
                                                              'Selection spans segments',
                                                              '区間をまたいだ選択'),
                                                      style: TextStyle(
                                                          color: t.accent,
                                                          fontSize: 11)),
                                                  CompactButton(
                                                      label: l(
                                                          '复制选中内容',
                                                          'Copy selection',
                                                          '選択範囲をコピー'),
                                                      icon: Icons.copy,
                                                      onPressed: _composing ||
                                                              doc.selection
                                                                  .isCollapsed
                                                          ? null
                                                          : () => _clipboard()),
                                                ],
                                              ])))),
                              Expanded(
                                  child: Row(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.stretch,
                                      children: [
                                    SizedBox(
                                        width: 48,
                                        child: ColoredBox(
                                            color: t.toolbar,
                                            child: CustomPaint(
                                                key: _gutterKey,
                                                painter: _EditorGutterPainter(
                                                    controller: _field,
                                                    scroll: _vertical,
                                                    fieldKey: _fieldKey,
                                                    gutterKey: _gutterKey,
                                                    index: _lineIndex,
                                                    color: t.textSecondary,
                                                    lineOffset:
                                                        segment.firstLine)))),
                                    Expanded(
                                        child: _oversized
                                            ? Center(
                                                child: Padding(
                                                    padding:
                                                        const EdgeInsets.all(
                                                            14),
                                                    child: Text(
                                                        l(
                                                            '此段包含异常超长组合字符。原文完整保留，可复制全文或切换其它段。',
                                                            'This segment contains one exceptionally long grapheme. Original text is retained. Copy the entire document or navigate to another segment.',
                                                            '異常に長い書記素を含む区間です。原文は保持されています。文書全体のコピー、または別区間への移動ができます。'),
                                                        textAlign:
                                                            TextAlign.center)))
                                            : editing)
                                  ])),
                            ])))));
  }
}

class _SegmentJumpDialog extends StatefulWidget {
  const _SegmentJumpDialog(
      {required this.initial,
      required this.count,
      required this.title,
      required this.cancel,
      required this.confirm});
  final int initial, count;
  final String title, cancel, confirm;
  @override
  State<_SegmentJumpDialog> createState() => _SegmentJumpDialogState();
}

class _SegmentJumpDialogState extends State<_SegmentJumpDialog> {
  late final TextEditingController input;
  @override
  void initState() {
    super.initState();
    input = TextEditingController(text: '${widget.initial}');
  }

  @override
  void dispose() {
    input.dispose();
    super.dispose();
  }

  void submit() {
    final value = int.tryParse(input.text);
    if (value != null && value >= 1 && value <= widget.count)
      Navigator.pop(context, value);
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
          title: Text(widget.title),
          content: TextField(
              controller: input,
              autofocus: true,
              keyboardType: TextInputType.number,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              decoration: InputDecoration(hintText: '1–${widget.count}'),
              onChanged: (_) => setState(() {}),
              onSubmitted: (_) => submit()),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(context),
                child: Text(widget.cancel)),
            FilledButton(
                onPressed: (int.tryParse(input.text) ?? 0) >= 1 &&
                        (int.tryParse(input.text) ?? 0) <= widget.count
                    ? submit
                    : null,
                child: Text(widget.confirm))
          ]);
}
