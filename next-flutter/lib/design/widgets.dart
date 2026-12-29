import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';

import '../core/editor/editor_document.dart';
import '../app/settings.dart';
import 'studio.dart';
import 'theme.dart';
import 'quiet_canvas.dart';
import 'surfaces.dart';

part 'large_document_editor.dart';

class MooCodeEditor extends StatefulWidget {
  const MooCodeEditor({
    super.key,
    required this.document,
    required this.onChanged,
    this.onViewChanged,
    this.onCompositionChanged,
    this.documentIdentity,
    this.readOnly = false,
    this.wrap = true,
    this.fontSize = 14,
    this.fontFamily,
    this.autofocus = false,
    this.motif = QuietMotif.none,
    this.boundedViewport = false,
    this.previewScope = false,
    this.language = AppLanguage.enUS,
  });

  final EditorDocument document;
  final ValueChanged<String> onChanged;
  final VoidCallback? onViewChanged;
  final ValueChanged<bool>? onCompositionChanged;
  final Object? documentIdentity;
  final bool readOnly;
  final bool wrap;
  final double fontSize;
  final String? fontFamily;
  final bool autofocus;
  final QuietMotif motif;
  final bool boundedViewport;
  // The model may contain a bounded response preview rather than a full file.
  final bool previewScope;
  final AppLanguage language;

  @override
  State<MooCodeEditor> createState() => _MooCodeEditorState();
}

class _MooCodeEditorState extends State<MooCodeEditor> {
  late final TextEditingController _controller;
  late final FocusNode _focus;
  late final ScrollController _vertical, _horizontal;
  final _fieldKey = GlobalKey(), _gutterKey = GlobalKey();
  final _lineIndex = _EditorLineIndex();
  bool _syncing = false;
  bool _compositionActive = false;
  late int _revision;
  String? _measuredText;
  TextStyle? _measuredStyle;
  TextScaler? _measuredScaler;
  double _measuredWidth = 0;
  EditorDocument? _largeDocument;
  Object? _largeIdentity;
  int _largeRevision = -1;
  bool _largeMode = false;
  bool _useLargeViewport() {
    if (!widget.boundedViewport) return false;
    if (!identical(_largeDocument, widget.document) ||
        _largeIdentity != widget.documentIdentity) {
      _largeDocument = widget.document;
      _largeIdentity = widget.documentIdentity;
      _largeRevision = -1;
      _largeMode = false;
    }
    if (_largeRevision != widget.document.revision) {
      _largeRevision = widget.document.revision;
      // Do not switch back to full layout mid-keystroke when a large file is
      // shortened. Document identity changes reset the decision.
      _largeMode = _largeMode ||
          _LargeSegmentIndex.requiresViewport(widget.document.text);
    }
    return _largeMode;
  }

  bool get _hasComposition =>
      _controller.value.composing.isValid &&
      !_controller.value.composing.isCollapsed;

  @override
  void initState() {
    super.initState();
    _revision = widget.document.revision;
    _controller = TextEditingController(text: widget.document.text)
      ..selection = TextSelection(
        baseOffset: widget.document.selectionStart
            .clamp(0, widget.document.text.length),
        extentOffset:
            widget.document.selectionEnd.clamp(0, widget.document.text.length),
      );
    _focus = FocusNode();
    _vertical = ScrollController(
        initialScrollOffset: _safeOffset(widget.document.scrollY));
    _horizontal = ScrollController(
        initialScrollOffset: _safeOffset(widget.document.scrollX));
    _vertical.addListener(_recordScroll);
    _horizontal.addListener(_recordScroll);
    _controller.addListener(_onController);
  }

  double _safeOffset(double offset) =>
      offset.isFinite ? math.max(0, offset) : 0;

  @override
  void didUpdateWidget(covariant MooCodeEditor oldWidget) {
    super.didUpdateWidget(oldWidget);
    final changedDocument = oldWidget.document != widget.document ||
        oldWidget.documentIdentity != widget.documentIdentity;
    // A pending marked range belongs to the original revision. A document
    // switch or explicit external transformation must not commit stale text.
    if (_hasComposition &&
        !changedDocument &&
        _revision == widget.document.revision) return;
    final selectionChanged =
        widget.document.selectionStart != _controller.selection.start ||
            widget.document.selectionEnd != _controller.selection.end;
    if (changedDocument ||
        widget.document.text != _controller.text ||
        selectionChanged) {
      _syncFromDocument();
    }
    if (selectionChanged && !changedDocument) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        EditableTextState? state;
        void find(Element child) {
          if (child is StatefulElement && child.state is EditableTextState) {
            state = child.state as EditableTextState;
            return;
          }
          child.visitChildren(find);
        }

        _fieldKey.currentContext?.visitChildElements(find);
        state?.bringIntoView(TextPosition(
            offset: widget.document.selectionEnd
                .clamp(0, widget.document.text.length)));
      });
    }
    if (changedDocument || oldWidget.wrap != widget.wrap) {
      final x = widget.document.scrollX, y = widget.document.scrollY;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        _syncing = true;
        if (_vertical.hasClients)
          _vertical.jumpTo(
              _safeOffset(y).clamp(0, _vertical.position.maxScrollExtent));
        if (_horizontal.hasClients)
          _horizontal.jumpTo(
              _safeOffset(x).clamp(0, _horizontal.position.maxScrollExtent));
        _syncing = false;
      });
    }
  }

  void _recordScroll() {
    if (_syncing || _compositionActive) return;
    if (_vertical.hasClients) widget.document.scrollY = _vertical.offset;
    if (!widget.wrap && _horizontal.hasClients)
      widget.document.scrollX = _horizontal.offset;
    widget.onViewChanged?.call();
  }

  void _onController() {
    if (_syncing) return;
    final wasComposing = _compositionActive;
    _compositionActive = _hasComposition;
    if (wasComposing != _compositionActive)
      widget.onCompositionChanged?.call(_compositionActive);
    // Flutter's marked text is an IME preview, not a committed edit. Do not
    // write autosave/undo/history or publish a changing selection until commit.
    if (_compositionActive) {
      setState(() {});
      return;
    }
    final selection = _controller.selection;
    if (_controller.text != widget.document.text) {
      widget.document.apply(_controller.text,
          selectionStart: selection.start,
          selectionEnd: selection.end,
          recordUndo: true);
      _revision = widget.document.revision;
      widget.onChanged(_controller.text);
      setState(() {});
    } else if (selection.isValid) {
      widget.document.restoreView(start: selection.start, end: selection.end);
      widget.onViewChanged?.call();
      setState(() {});
    }
  }

  @override
  void dispose() {
    if (_compositionActive) widget.onCompositionChanged?.call(false);
    _controller.removeListener(_onController);
    _vertical.removeListener(_recordScroll);
    _horizontal.removeListener(_recordScroll);
    _vertical.dispose();
    _horizontal.dispose();
    _controller.dispose();
    _focus.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (_useLargeViewport())
      return _LargeDocumentEditor(
          editor: widget, requestInitialFocus: _focus.hasFocus);
    final tokens = tokensOf(context);
    return Shortcuts(
      shortcuts: {
        LogicalKeySet(LogicalKeyboardKey.meta, LogicalKeyboardKey.keyZ):
            const UndoIntent(),
        LogicalKeySet(LogicalKeyboardKey.control, LogicalKeyboardKey.keyZ):
            const UndoIntent(),
        LogicalKeySet(LogicalKeyboardKey.meta, LogicalKeyboardKey.shift,
            LogicalKeyboardKey.keyZ): const RedoIntent(),
        LogicalKeySet(LogicalKeyboardKey.control, LogicalKeyboardKey.keyY):
            const RedoIntent(),
      },
      child: Actions(
        actions: {
          UndoIntent: CallbackAction<UndoIntent>(onInvoke: (_) {
            if (_hasComposition || widget.readOnly) return null;
            widget.document.undo();
            _syncFromDocument();
            widget.onChanged(widget.document.text);
            return null;
          }),
          RedoIntent: CallbackAction<RedoIntent>(onInvoke: (_) {
            if (_hasComposition || widget.readOnly) return null;
            widget.document.redo();
            _syncFromDocument();
            widget.onChanged(widget.document.text);
            return null;
          }),
        },
        child: QuietPanel(
          motif: widget.motif,
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              SizedBox(
                  width: 48,
                  child: ColoredBox(
                    color: tokens.toolbar,
                    child: CustomPaint(
                      key: _gutterKey,
                      painter: _EditorGutterPainter(
                        controller: _controller,
                        scroll: _vertical,
                        fieldKey: _fieldKey,
                        gutterKey: _gutterKey,
                        index: _lineIndex,
                        color: tokens.textSecondary,
                      ),
                    ),
                  )),
              Expanded(child: _editorField(tokens)),
            ],
          ),
        ),
      ),
    );
  }

  Widget _editorField(MooTokens tokens) {
    final style = TextStyle(
        fontFamily: widget.fontFamily ?? 'monospace',
        fontSize: widget.fontSize,
        fontWeight: FontWeight.w400,
        height: 1.5,
        color: tokens.textPrimary);
    final field = TextField(
      key: _fieldKey,
      controller: _controller,
      scrollController: _vertical,
      focusNode: _focus,
      autofocus: widget.autofocus,
      readOnly: widget.readOnly,
      maxLines: null,
      expands: true,
      style: style,
      decoration: const InputDecoration(
          border: InputBorder.none,
          filled: false,
          contentPadding: EdgeInsets.fromLTRB(12, 8, 12, 8),
          isCollapsed: false),
      keyboardType: TextInputType.multiline,
      textAlignVertical: TextAlignVertical.top,
      smartDashesType: SmartDashesType.disabled,
      smartQuotesType: SmartQuotesType.disabled,
    );
    if (widget.wrap) return field;
    return LayoutBuilder(builder: (context, constraints) {
      // Actual glyph metrics, not a character-count estimate: CJK, emoji,
      // proportional fonts and ligatures can be much wider than ASCII.
      final scaler = MediaQuery.textScalerOf(context);
      if (_measuredText != _controller.text ||
          style != _measuredStyle ||
          scaler != _measuredScaler) {
        final painter = TextPainter(
            text: TextSpan(text: _controller.text, style: style),
            textDirection: Directionality.of(context),
            textScaler: scaler)
          ..layout();
        _measuredWidth = painter.width + 32;
        painter.dispose();
        _measuredText = _controller.text;
        _measuredStyle = style;
        _measuredScaler = scaler;
      }
      final width = math.max(constraints.maxWidth, _measuredWidth);
      return SingleChildScrollView(
        controller: _horizontal,
        scrollDirection: Axis.horizontal,
        child:
            SizedBox(width: width, height: constraints.maxHeight, child: field),
      );
    });
  }

  void _syncFromDocument() {
    _syncing = true;
    _revision = widget.document.revision;
    _compositionActive = false;
    _controller.value = TextEditingValue(
      text: widget.document.text,
      selection: TextSelection(
        baseOffset: widget.document.selectionStart
            .clamp(0, widget.document.text.length)
            .toInt(),
        extentOffset: widget.document.selectionEnd
            .clamp(0, widget.document.text.length)
            .toInt(),
      ),
    );
    _syncing = false;
  }
}

class _EditorLineIndex {
  String? _text;
  List<int> _starts = const [0];
  List<int> starts(String text) {
    if (_text != text) {
      _text = text;
      _starts = [0, for (final match in '\n'.allMatches(text)) match.end];
    }
    return _starts;
  }
}

/// Numbers attach to the actual RenderEditable caret geometry. Wrapped visual
/// continuation rows are unnumbered; scrolling does not create an independent
/// list or rely on an assumed fixed font height.
class _EditorGutterPainter extends CustomPainter {
  _EditorGutterPainter(
      {required this.controller,
      required ScrollController scroll,
      required this.fieldKey,
      required this.gutterKey,
      required this.index,
      required this.color,
      this.lineOffset = 0})
      : super(repaint: Listenable.merge([controller, scroll]));
  final TextEditingController controller;
  final GlobalKey fieldKey, gutterKey;
  final _EditorLineIndex index;
  final Color color;
  final int lineOffset;
  RenderEditable? _editable(RenderObject? object) {
    if (object is RenderEditable) return object;
    RenderEditable? result;
    object?.visitChildren((child) {
      result ??= _editable(child);
    });
    return result;
  }

  @override
  void paint(Canvas canvas, Size size) {
    final editable = _editable(fieldKey.currentContext?.findRenderObject());
    final gutter = gutterKey.currentContext?.findRenderObject();
    if (editable == null ||
        !editable.hasSize ||
        gutter is! RenderBox ||
        !gutter.hasSize) return;
    final starts = index.starts(controller.text);
    final dy = gutter.globalToLocal(editable.localToGlobal(Offset.zero)).dy;
    double center(int i) =>
        editable
            .getLocalRectForCaret(TextPosition(offset: starts[i]))
            .center
            .dy +
        dy;
    // Locate first visible logical line by binary search, then draw only what
    // actually intersects the gutter. Handles mixed widths and soft wraps.
    int lo = 0, hi = starts.length;
    while (lo < hi) {
      final mid = (lo + hi) ~/ 2;
      if (center(mid) < -14) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    canvas.save();
    canvas.clipRect(Offset.zero & size);
    for (var i = lo; i < starts.length; i++) {
      final y = center(i);
      if (y > size.height + 14) break;
      final label = TextPainter(
          text: TextSpan(
              text: '${lineOffset + i + 1}',
              style: TextStyle(
                  fontSize: 11, color: color, fontFamily: 'monospace')),
          textDirection: TextDirection.ltr)
        ..layout();
      label.paint(
          canvas, Offset(size.width - label.width - 8, y - label.height / 2));
      label.dispose();
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(covariant _EditorGutterPainter oldDelegate) =>
      true; // Parent width or text style may change the actual caret geometry.
}

class UndoIntent extends Intent {
  const UndoIntent();
}

class RedoIntent extends Intent {
  const RedoIntent();
}

/// Controlled single-line input without allocating a new controller on each
/// notification. External changes are synchronized only when necessary.
class BoundTextField extends StatefulWidget {
  const BoundTextField(
      {super.key,
      required this.value,
      required this.onChanged,
      this.decoration = const InputDecoration(),
      this.autofocus = false,
      this.obscureText = false,
      this.maxLength,
      this.inputFormatters,
      this.maxLines = 1});
  final String value;
  final ValueChanged<String> onChanged;
  final InputDecoration decoration;
  final bool autofocus;
  final bool obscureText;
  final int? maxLength;
  final List<TextInputFormatter>? inputFormatters;
  final int maxLines;
  @override
  State<BoundTextField> createState() => _BoundTextFieldState();
}

class _BoundTextFieldState extends State<BoundTextField> {
  late final TextEditingController _controller;
  @override
  void initState() {
    super.initState();
    _controller = TextEditingController(text: widget.value);
  }

  @override
  void didUpdateWidget(covariant BoundTextField oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.value != _controller.text) {
      final selection = _controller.selection;
      _controller.value = TextEditingValue(
          text: widget.value,
          selection: TextSelection(
              baseOffset: selection.baseOffset.clamp(0, widget.value.length),
              extentOffset:
                  selection.extentOffset.clamp(0, widget.value.length)));
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => TextField(
      controller: _controller,
      decoration: widget.decoration,
      autofocus: widget.autofocus,
      obscureText: widget.obscureText,
      maxLines: widget.obscureText ? 1 : widget.maxLines,
      maxLength: widget.maxLength,
      inputFormatters: widget.inputFormatters,
      enableSuggestions: !widget.obscureText,
      autocorrect: !widget.obscureText,
      onChanged: widget.onChanged);
}

class CompactButton extends StatelessWidget {
  const CompactButton(
      {super.key,
      required this.label,
      this.icon,
      this.primary = false,
      this.onPressed,
      this.tooltip});

  final String label;
  final IconData? icon;
  final bool primary;
  final VoidCallback? onPressed;
  final String? tooltip;

  @override
  Widget build(BuildContext context) {
    final tokens = tokensOf(context);
    final child = ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 32, minWidth: 32),
      child: TextButton(
        onPressed: onPressed,
        style: TextButton.styleFrom(
          backgroundColor: primary
              ? tokens.actionFill
              : Color.alphaBlend(
                  tokens.textPrimary.withValues(alpha: .045), tokens.workspace),
          foregroundColor: primary ? tokens.onActionFill : tokens.textPrimary,
          padding: const EdgeInsets.symmetric(horizontal: 10),
          minimumSize: const Size(32, 32),
          shape: StadiumBorder(
              side: BorderSide(
                  color: primary
                      ? tokens.actionFill
                      : tokens.border.withValues(alpha: .75))),
        ),
        child: FittedBox(
          fit: BoxFit.scaleDown,
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            if (icon != null) ...[
              Icon(icon, size: 14),
              const SizedBox(width: 6)
            ],
            Text(label, style: const TextStyle(fontSize: 12)),
          ]),
        ),
      ),
    );
    return tooltip == null ? child : Tooltip(message: tooltip!, child: child);
  }
}
