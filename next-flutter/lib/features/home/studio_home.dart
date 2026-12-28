import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart';
import '../../app/app_controller.dart';
import '../../app/product.dart';
import '../../app/tool_registry.dart';
import '../../design/studio.dart';
import '../../design/theme.dart';
import '../../design/surfaces.dart';
import '../../design/quiet_canvas.dart';

/// A usable tool library rather than a promotional welcome page.
class StudioHome extends StatelessWidget {
  const StudioHome(
      {super.key, required this.controller, required this.iconFor});
  final AppController controller;
  final IconData Function(String) iconFor;
  String _t(String zh, String en, String ja) =>
      studioText(controller.settings.language, zh, en, ja);

  @override
  Widget build(BuildContext context) {
    final t = tokensOf(context);
    final hidden = controller.settings.hiddenNavigationToolIds.toSet();
    final recent = controller.recentToolIds
        .where((id) =>
            id != 'mootool' && toolById.containsKey(id) && !hidden.contains(id))
        .take(5);
    final quick = <String>{...recent, 'json', 'quickNote', 'http'}
        .where((id) => !hidden.contains(id))
        .take(5)
        .toList();
    final shortcut =
        defaultTargetPlatform == TargetPlatform.macOS ? '⌘ K' : 'Ctrl + K';
    return LayoutBuilder(builder: (context, c) {
      final cols = c.maxWidth >= 1100
          ? 3
          : c.maxWidth >= 680
              ? 2
              : 1;
      const gap = 14.0;
      final gutter = c.maxWidth < 680 ? 12.0 : 24.0;
      final width = (c.maxWidth - gutter * 2 - gap * (cols - 1)) / cols;
      return SingleChildScrollView(
        key: const PageStorageKey('studio-home'),
        padding: EdgeInsets.fromLTRB(gutter, 16, gutter, 30),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Expanded(
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                  Text(_t('工具舱', 'Tool deck', 'ツールデッキ'),
                      style: Theme.of(context)
                          .textTheme
                          .headlineMedium
                          ?.copyWith(fontWeight: FontWeight.w600)),
                  const SizedBox(height: 4),
                  Text(
                      _t(
                          '选择工具，开始本地工作。',
                          'Choose a tool to start working locally.',
                          'ツールを選んでローカルで作業を開始。'),
                      style: TextStyle(color: t.textSecondary)),
                ])),
            FilledButton.icon(
                onPressed: controller.openSearch,
                icon: const Icon(Icons.search, size: 16),
                label: Text('${controller.t('app.nav.search')}  $shortcut')),
          ]),
          const SizedBox(height: 20),
          if (quick.isNotEmpty) ...[
            QuietPanel(
                motif: QuietMotif.both,
                child: Padding(
                    padding: const EdgeInsets.all(16),
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(_t('快捷入口', 'Quick access', 'クイックアクセス'),
                              style: Theme.of(context)
                                  .textTheme
                                  .titleMedium
                                  ?.copyWith(fontWeight: FontWeight.w600)),
                          const SizedBox(height: 10),
                          Wrap(spacing: 8, runSpacing: 8, children: [
                            for (final id in quick)
                              OutlinedButton.icon(
                                  onPressed: () => controller.openTool(id),
                                  icon: Icon(iconFor(toolById[id]!.icon),
                                      size: 16, color: t.accent),
                                  label: Text(
                                      controller.t(toolById[id]!.titleKey))),
                          ])
                        ]))),
            const SizedBox(height: 22),
          ],
          Text(_t('全部工具', 'All tools', 'すべてのツール'),
              style: Theme.of(context)
                  .textTheme
                  .titleLarge
                  ?.copyWith(fontWeight: FontWeight.w600)),
          const SizedBox(height: 12),
          Wrap(spacing: gap, runSpacing: gap, children: [
            for (final group in controller.settings.customGroups)
              if (group.toolIds.any((id) =>
                  toolById.containsKey(id) &&
                  id != 'mootool' &&
                  !hidden.contains(id)))
                SizedBox(
                    width: width,
                    child: _group(
                        context,
                        group.name,
                        group.toolIds.where((id) =>
                            toolById.containsKey(id) &&
                            id != 'mootool' &&
                            !hidden.contains(id)))),
            for (final group in toolGroups)
              if (group.toolIds.any((id) => !hidden.contains(id)))
                SizedBox(
                    width: width,
                    child: _group(context, controller.t(group.titleKey),
                        group.toolIds.where((id) => !hidden.contains(id)))),
          ]),
          const SizedBox(height: 18),
          Text('MooTool  ·  v${Product.version}',
              style: TextStyle(fontSize: 11, color: t.textSecondary)),
        ]),
      );
    });
  }

  Widget _group(BuildContext context, String title, Iterable<String> ids) {
    final t = tokensOf(context);
    return QuietPanel(
        child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Padding(
                    padding: const EdgeInsets.fromLTRB(6, 2, 6, 8),
                    child: Text(title,
                        style: Theme.of(context).textTheme.titleSmall?.copyWith(
                            fontWeight: FontWeight.w600,
                            color: t.textSecondary))),
                for (final id in ids)
                  Material(
                      color: Colors.transparent,
                      borderRadius: BorderRadius.circular(12),
                      child: InkWell(
                        borderRadius: BorderRadius.circular(12),
                        onTap: () => controller.openTool(id),
                        child: Padding(
                            padding: const EdgeInsets.symmetric(
                                horizontal: 8, vertical: 9),
                            child: Row(children: [
                              Icon(iconFor(toolById[id]!.icon),
                                  size: 17, color: t.accent),
                              const SizedBox(width: 10),
                              Expanded(
                                  child: Text(
                                      controller.t(toolById[id]!.titleKey))),
                              Icon(Icons.arrow_forward_ios,
                                  size: 12, color: t.textSecondary),
                            ])),
                      )),
              ],
            )));
  }
}
