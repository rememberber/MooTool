import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../app/app_controller.dart';
import '../../app/tool_registry.dart';
import '../../design/studio.dart';
import '../../design/theme.dart';
import '../../design/surfaces.dart';

class CommandPanel extends StatefulWidget {
  const CommandPanel({
    super.key,
    required this.controller,
    required this.iconFor,
  });
  final AppController controller;
  final IconData Function(String) iconFor;
  @override
  State<CommandPanel> createState() => _CommandPanelState();
}

class _CommandPanelState extends State<CommandPanel> {
  final _text = TextEditingController();
  final _focus = FocusNode();
  final _list = ScrollController();
  int _index = 0;
  double _rowExtent = 54;
  String _t(String zh, String en, String ja) =>
      studioText(widget.controller.settings.language, zh, en, ja);
  List<ToolDefinition> get _hits {
    final query = _text.text.trim().toLowerCase();
    final hidden = widget.controller.settings.hiddenNavigationToolIds.toSet();
    return toolRegistry
        .where(
          (tool) =>
              (query.isNotEmpty || !hidden.contains(tool.id)) &&
              (tool.matches(query) ||
                  widget.controller
                      .t(tool.titleKey)
                      .toLowerCase()
                      .contains(query)),
        )
        .toList();
  }

  @override
  void dispose() {
    _text.dispose();
    _focus.dispose();
    _list.dispose();
    super.dispose();
  }

  void _move(int delta) {
    final hits = _hits;
    if (hits.isEmpty) return;
    setState(() => _index = (_index + delta).clamp(0, hits.length - 1).toInt());
    if (_list.hasClients) {
      final offset = _index * _rowExtent;
      final current = _list.offset;
      final end = current + _list.position.viewportDimension - _rowExtent;
      if (offset < current || offset > end) {
        _list.jumpTo(
          offset.clamp(0.0, _list.position.maxScrollExtent).toDouble(),
        );
      }
    }
  }

  void _choose() {
    final hits = _hits;
    if (hits.isNotEmpty)
      widget.controller.openTool(
        hits[_index.clamp(0, hits.length - 1).toInt()].id,
      );
  }

  @override
  Widget build(BuildContext context) {
    final t = tokensOf(context);
    final hits = _hits;
    final scale = MediaQuery.textScalerOf(context).scale(14) / 14;
    _rowExtent = scale <= 1 ? 54 : 54 + 28 * (scale - 1);
    return Semantics(
        scopesRoute: true,
        explicitChildNodes: true,
        namesRoute: true,
        label: _t('工具舱', 'Tool deck', 'ツールデッキ'),
        child: Stack(
          children: [
            Positioned.fill(
              child: ModalBarrier(
                color: Colors.black.withValues(alpha: .35),
                dismissible: true,
                semanticsLabel: widget.controller.t('common.close'),
                onDismiss: widget.controller.closeOverlays,
              ),
            ),
            Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: ConstrainedBox(
                  constraints:
                      const BoxConstraints(maxWidth: 570, maxHeight: 470),
                  child: FrostSurface(
                      radius: 24,
                      sigma: 18,
                      child: Material(
                        color: appearanceOf(context).frostedSurfaces
                            ? t.surface.withValues(alpha: .88)
                            : t.surface,
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(24),
                          side: BorderSide(color: t.border),
                        ),
                        elevation: 6,
                        shadowColor: Colors.black.withValues(alpha: .25),
                        clipBehavior: Clip.antiAlias,
                        child: FocusScope(
                          autofocus: true,
                          child: CallbackShortcuts(
                            bindings: {
                              const SingleActivator(LogicalKeyboardKey.arrowUp):
                                  () => _move(-1),
                              const SingleActivator(
                                  LogicalKeyboardKey.arrowDown): () => _move(1),
                              const SingleActivator(LogicalKeyboardKey.escape):
                                  widget.controller.closeOverlays,
                            },
                            child: Column(
                              children: [
                                Padding(
                                    padding: const EdgeInsets.fromLTRB(
                                        18, 16, 18, 0),
                                    child: Row(children: [
                                      Icon(Icons.grid_view_rounded,
                                          color: t.accent, size: 24),
                                      const SizedBox(width: 10),
                                      Expanded(
                                        child: Text(
                                            _t('工具舱', 'Tool deck', 'ツールデッキ'),
                                            style: Theme.of(context)
                                                .textTheme
                                                .titleLarge
                                                ?.copyWith(
                                                    fontWeight:
                                                        FontWeight.w600)),
                                      ),
                                      if (scale < 1.5) ...[
                                        const SizedBox(width: 10),
                                        Text('MooTool',
                                            style: TextStyle(
                                                fontSize: 12,
                                                color: t.textSecondary)),
                                      ],
                                    ])),
                                Padding(
                                  padding: const EdgeInsets.all(16),
                                  child: TextField(
                                    controller: _text,
                                    focusNode: _focus,
                                    autofocus: true,
                                    decoration: InputDecoration(
                                      prefixIcon: const Icon(Icons.search),
                                      hintText: widget.controller.t(
                                        'app.search.placeholder',
                                      ),
                                      suffixIcon: IconButton(
                                        tooltip:
                                            widget.controller.t('common.close'),
                                        onPressed:
                                            widget.controller.closeOverlays,
                                        icon: const Icon(Icons.close),
                                      ),
                                    ),
                                    onChanged: (_) =>
                                        setState(() => _index = 0),
                                    onSubmitted: (_) => _choose(),
                                  ),
                                ),
                                const Divider(),
                                Expanded(
                                  child: hits.isEmpty
                                      ? StudioEmpty(
                                          icon: Icons.search_off,
                                          title: widget.controller.t(
                                            'app.search.empty',
                                          ),
                                          detail: _t(
                                            '试试工具名称、缩写或关键词。',
                                            'Try a name, abbreviation, or keyword.',
                                            '名前や略語、キーワードで検索してください。',
                                          ),
                                        )
                                      : ListView.builder(
                                          controller: _list,
                                          itemExtent: _rowExtent,
                                          itemCount: hits.length,
                                          padding: const EdgeInsets.all(8),
                                          itemBuilder: (context, i) {
                                            final tool = hits[i];
                                            final selected = i == _index;
                                            return Padding(
                                              padding:
                                                  const EdgeInsets.symmetric(
                                                vertical: 2,
                                              ),
                                              child: Semantics(
                                                selected: selected,
                                                button: true,
                                                child: Material(
                                                  color: selected
                                                      ? t.accent.withValues(
                                                          alpha: .10)
                                                      : Colors.transparent,
                                                  borderRadius:
                                                      BorderRadius.circular(12),
                                                  child: InkWell(
                                                    onTap: () => widget
                                                        .controller
                                                        .openTool(tool.id),
                                                    borderRadius:
                                                        BorderRadius.circular(
                                                      8,
                                                    ),
                                                    child: Padding(
                                                      padding: const EdgeInsets
                                                          .symmetric(
                                                        horizontal: 12,
                                                      ),
                                                      child: Row(
                                                        children: [
                                                          Icon(
                                                            widget.iconFor(
                                                                tool.icon),
                                                            color: selected
                                                                ? t.accent
                                                                : t.textSecondary,
                                                            size: 19,
                                                          ),
                                                          const SizedBox(
                                                              width: 12),
                                                          Expanded(
                                                            child: Text(
                                                              widget.controller
                                                                  .t(
                                                                tool.titleKey,
                                                              ),
                                                              style: TextStyle(
                                                                fontWeight: selected
                                                                    ? FontWeight
                                                                        .w600
                                                                    : FontWeight
                                                                        .w400,
                                                              ),
                                                            ),
                                                          ),
                                                          if (selected)
                                                            Icon(
                                                              Icons
                                                                  .keyboard_return,
                                                              size: 16,
                                                              color: t.accent,
                                                            ),
                                                        ],
                                                      ),
                                                    ),
                                                  ),
                                                ),
                                              ),
                                            );
                                          },
                                        ),
                                ),
                                const Divider(),
                                Padding(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 16,
                                    vertical: 12,
                                  ),
                                  child: Row(
                                    children: [
                                      Expanded(
                                        child: Text(
                                          _t(
                                              '↑ ↓ 选择    ↵ 打开',
                                              '↑ ↓ Select    ↵ Open',
                                              '↑ ↓ 選択    ↵ 開く'),
                                          style: TextStyle(
                                              color: t.textSecondary,
                                              fontSize: 12),
                                        ),
                                      ),
                                      const SizedBox(width: 12),
                                      Text(
                                        'Esc',
                                        style: TextStyle(
                                          color: t.textSecondary,
                                          fontSize: 12,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                      )),
                ),
              ),
            ),
          ],
        ));
  }
}
