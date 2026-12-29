import 'package:flutter/material.dart';

import '../../app/app_controller.dart';
import '../../design/theme.dart';
import '../../design/surfaces.dart';
import '../../design/widgets.dart';

class IoWorkspace extends StatelessWidget {
  const IoWorkspace({
    super.key,
    required this.controller,
    required this.toolId,
    required this.leftLabel,
    required this.rightLabel,
    required this.actions,
    this.tabs = const [],
    this.onClear,
    this.headerActions,
    this.privateSession = false,
    this.busy = false,
    this.onCancel,
  });

  final AppController controller;
  final String toolId;
  final String leftLabel;
  final String rightLabel;
  final List<Widget> actions;
  final List<(String id, String label)> tabs;
  final VoidCallback? onClear;
  final List<Widget>? headerActions;
  final bool privateSession, busy;
  final VoidCallback? onCancel;

  @override
  Widget build(BuildContext context) {
    final tokens = tokensOf(context);
    final session = controller.localFor(toolId);
    final header = FrostSurface(
      radius: 16,
      child: Padding(
        padding: const EdgeInsets.all(8),
        child: SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Row(children: [
            for (final tab in tabs)
              Padding(
                padding: const EdgeInsets.only(right: 5),
                child: CompactButton(
                    label: tab.$2,
                    primary: session.tab == tab.$1,
                    onPressed: busy
                        ? null
                        : () => controller.setLocalTab(toolId, tab.$1)),
              ),
            if (tabs.isNotEmpty) const SizedBox(width: 6),
            ...?headerActions,
            if (!privateSession) ...[
              CompactButton(
                  label: controller.t('json.action.history'),
                  icon: Icons.history,
                  onPressed: () {
                    session.historyOpen = !session.historyOpen;
                    controller.refresh();
                  }),
              const SizedBox(width: 6),
            ],
            CompactButton(
                label: controller.t('json.action.copy'),
                icon: Icons.copy,
                onPressed: session.right.isEmpty || busy
                    ? null
                    : () => controller.copyText(session.right)),
            const SizedBox(width: 6),
            CompactButton(
                label: controller.t('json.action.clear'),
                icon: Icons.clear,
                onPressed: busy
                    ? null
                    : onClear ??
                        () {
                          session.left = '';
                          session.right = '';
                          session.notice = '';
                          if (privateSession) {
                            session.options.clear();
                            session.pairs.clear();
                          }
                          controller.scheduleSave();
                          controller.refresh();
                        }),
            if (busy && onCancel != null) ...[
              const SizedBox(width: 6),
              CompactButton(label: '×', tooltip: 'Cancel', onPressed: onCancel),
            ],
          ]),
        ),
      ),
    );
    Widget pane(bool left) => IoTextPane(
          key: ValueKey('$toolId-${left ? 'source' : 'result'}'),
          label: left ? leftLabel : rightLabel,
          value: left ? session.left : session.right,
          fontSize: controller.settings.editorFontSize,
          enabled: !busy,
          onChanged: (value) {
            if (left) {
              session.left = value;
            } else {
              session.right = value;
            }
            controller.scheduleSave();
          },
        );
    var primary = false;
    final controls = [
      for (final action in actions)
        if (action is ToolActionButton)
          ToolActionButton(
              label: action.label,
              icon: action.icon,
              primary: !primary && (primary = true),
              onPressed: busy ? null : action.onPressed)
        else
          action,
    ];
    return Material(
      color: tokens.workspace,
      child: Stack(children: [
        const Positioned.fill(child: QuietBackdrop()),
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 8, 12, 12),
          child: Column(children: [
            Align(alignment: Alignment.centerLeft, child: header),
            if (busy)
              const Padding(
                  padding: EdgeInsets.symmetric(vertical: 4),
                  child: LinearProgressIndicator(minHeight: 2)),
            if (session.notice.isNotEmpty)
              Padding(
                  padding: const EdgeInsets.fromLTRB(12, 6, 12, 6),
                  child: Align(
                      alignment: Alignment.centerLeft,
                      child: Text(session.notice,
                          maxLines: 3,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                              color: tokens.textSecondary, fontSize: 12)))),
            Expanded(child: LayoutBuilder(builder: (context, constraints) {
              final narrow =
                  constraints.maxWidth < 690 || constraints.maxHeight < 300;
              if (narrow) {
                return Column(children: [
                  SizedBox(
                      height: 76,
                      child: QuietPanel(
                          radius: 16,
                          child: Padding(
                              padding: const EdgeInsets.symmetric(
                                  horizontal: 8, vertical: 9),
                              child: _ToolStrip(
                                  child: Row(children: [
                                for (final action in controls)
                                  Padding(
                                      padding: const EdgeInsets.only(right: 8),
                                      child: SizedBox(
                                          width: action is ToolActionButton
                                              ? 118
                                              : 172,
                                          child: SingleChildScrollView(
                                              child: IgnorePointer(
                                                  ignoring: busy,
                                                  child: action))))
                              ]))))),
                  const SizedBox(height: 8),
                  Expanded(child: pane(true)),
                  const SizedBox(height: 8),
                  Expanded(child: pane(false)),
                ]);
              }
              return Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Expanded(child: pane(true)),
                    const SizedBox(width: 10),
                    SizedBox(
                        width: 192,
                        child: QuietPanel(
                            radius: 16,
                            child: SingleChildScrollView(
                                padding: const EdgeInsets.all(10),
                                child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.stretch,
                                    children: [
                                      for (final action in controls)
                                        Padding(
                                            padding: const EdgeInsets.only(
                                                bottom: 8),
                                            child: IgnorePointer(
                                                ignoring: busy, child: action))
                                    ])))),
                    const SizedBox(width: 10),
                    Expanded(child: pane(false)),
                  ]);
            })),
            if (!privateSession && session.historyOpen) _history(tokens),
          ]),
        ),
      ]),
    );
  }

  Widget _history(MooTokens tokens) {
    final items = [
      for (final item in controller.histories)
        if (item.toolId == toolId) item
    ];
    return SizedBox(
      height: 160,
      child: Material(
        color: tokens.surface,
        child: ListView(
          children: [
            if (items.isEmpty)
              ListTile(
                  dense: true, title: Text(controller.t('tool.history.empty'))),
            for (final item in items)
              ListTile(
                dense: true,
                title: Text(item.title),
                subtitle: Text(item.at.toIso8601String()),
                onTap: () => controller.restoreHistory(item),
              ),
          ],
        ),
      ),
    );
  }
}

class IoTextPane extends StatefulWidget {
  const IoTextPane({
    super.key,
    required this.label,
    required this.value,
    required this.onChanged,
    this.fontSize = 14,
    this.enabled = true,
  });

  final String label;
  final String value;
  final ValueChanged<String> onChanged;
  final double fontSize;
  final bool enabled;

  @override
  State<IoTextPane> createState() => _IoTextPaneState();
}

class _IoTextPaneState extends State<IoTextPane> {
  late final TextEditingController _controller;

  @override
  void initState() {
    super.initState();
    _controller = TextEditingController(text: widget.value);
  }

  @override
  void didUpdateWidget(covariant IoTextPane oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.value != _controller.text &&
        !_controller.value.composing.isValid) {
      _controller.value = TextEditingValue(
        text: widget.value,
        selection: TextSelection.collapsed(
            offset: widget.value.length.clamp(0, widget.value.length)),
      );
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = tokensOf(context);
    return QuietPanel(
      radius: 16,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 4),
            child: Text(widget.label,
                style: TextStyle(fontSize: 12, color: tokens.textSecondary)),
          ),
          Expanded(
            child: TextField(
              controller: _controller,
              enabled: widget.enabled,
              maxLines: null,
              expands: true,
              textAlignVertical: TextAlignVertical.top,
              style:
                  TextStyle(fontFamily: 'monospace', fontSize: widget.fontSize),
              decoration: const InputDecoration(
                  border: InputBorder.none,
                  enabledBorder: InputBorder.none,
                  focusedBorder: InputBorder.none,
                  disabledBorder: InputBorder.none,
                  filled: false,
                  contentPadding: EdgeInsets.all(12)),
              onChanged: widget.onChanged,
            ),
          ),
        ],
      ),
    );
  }
}

class ToolActionButton extends StatelessWidget {
  const ToolActionButton(
      {super.key,
      required this.label,
      required this.onPressed,
      this.icon,
      this.primary = true});
  final String label;
  final VoidCallback? onPressed;
  final IconData? icon;
  final bool primary;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: double.infinity,
      child: CompactButton(
          label: label, icon: icon, onPressed: onPressed, primary: primary),
    );
  }
}

class _ToolStrip extends StatefulWidget {
  const _ToolStrip({required this.child});
  final Widget child;
  @override
  State<_ToolStrip> createState() => _ToolStripState();
}

class _ToolStripState extends State<_ToolStrip> {
  final scroll = ScrollController();
  @override
  void dispose() {
    scroll.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scrollbar(
      controller: scroll,
      thumbVisibility: true,
      thickness: 3,
      child: SingleChildScrollView(
          controller: scroll,
          scrollDirection: Axis.horizontal,
          child: widget.child));
}
