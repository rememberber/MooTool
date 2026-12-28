import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart';

import '../../app/app_controller.dart';
import '../../app/product.dart';
import '../../app/tool_registry.dart';
import '../../design/studio.dart';
import '../../design/theme.dart';

class StudioHome extends StatelessWidget {
  const StudioHome({
    super.key,
    required this.controller,
    required this.iconFor,
  });
  final AppController controller;
  final IconData Function(String) iconFor;
  String _t(String zh, String en, String ja) =>
      studioText(controller.settings.language, zh, en, ja);

  @override
  Widget build(BuildContext context) {
    final t = tokensOf(context);
    final recent = controller.recentToolIds
        .where(toolById.containsKey)
        .where((id) => id != 'mootool')
        .take(5)
        .toList();
    final shortcut = defaultTargetPlatform == TargetPlatform.macOS
        ? '⌘ K'
        : 'Ctrl + K';
    return LayoutBuilder(
      builder: (context, constraints) {
        final gutter = constraints.maxWidth < 680 ? 20.0 : 36.0;
        return SingleChildScrollView(
          key: const PageStorageKey('studio-home'),
          padding: EdgeInsets.fromLTRB(gutter, 26, gutter, 40),
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 1000),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      const StudioMark(size: 27),
                      const SizedBox(width: 8),
                      Text(
                        'MOOTOOL / FLUTTER',
                        style: TextStyle(
                          color: t.textSecondary,
                          fontSize: 11,
                          letterSpacing: 1.5,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      const Spacer(),
                      Text(
                        'v${Product.version}',
                        style: TextStyle(color: t.textSecondary, fontSize: 11),
                      ),
                    ],
                  ),
                  const SizedBox(height: 20),
                  Container(
                    padding: EdgeInsets.all(
                      constraints.maxWidth < 680 ? 20 : 30,
                    ),
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(18),
                      border: Border.all(color: t.border),
                      color: t.surface,
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    _t(
                                      '把繁杂变简单。',
                                      'Make the complex simple.',
                                      '複雑を、シンプルに。',
                                    ),
                                    style: Theme.of(context)
                                        .textTheme
                                        .headlineLarge
                                        ?.copyWith(
                                          fontWeight: FontWeight.w600,
                                          height: 1.23,
                                          letterSpacing: -.7,
                                        ),
                                  ),
                                  const SizedBox(height: 9),
                                  Text(
                                    _t(
                                      '你的个人工具工作台。给想法留空间，让工具专注于工作。',
                                      'Your personal toolkit. More room for ideas, less friction in the work.',
                                      'あなただけのツールスタジオ。作業を軽く、発想を自由に。',
                                    ),
                                    style: TextStyle(
                                      color: t.textSecondary,
                                      height: 1.6,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            if (constraints.maxWidth >= 540)
                              const StudioMark(size: 116),
                          ],
                        ),
                        const SizedBox(height: 24),
                        Material(
                          color: t.workspace,
                          borderRadius: BorderRadius.circular(10),
                          clipBehavior: Clip.antiAlias,
                          child: InkWell(
                            onTap: controller.openSearch,
                            child: Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 14,
                                vertical: 13,
                              ),
                              child: Row(
                                children: [
                                  Icon(Icons.search, size: 20, color: t.accent),
                                  const SizedBox(width: 10),
                                  Expanded(
                                    child: Text(
                                      controller.t('app.search.placeholder'),
                                      style: TextStyle(color: t.textSecondary),
                                    ),
                                  ),
                                  Container(
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 8,
                                      vertical: 4,
                                    ),
                                    decoration: BoxDecoration(
                                      border: Border.all(color: t.border),
                                      borderRadius: BorderRadius.circular(5),
                                    ),
                                    child: Text(
                                      shortcut,
                                      style: TextStyle(
                                        fontSize: 11,
                                        color: t.textSecondary,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 30),
                  _heading(
                    context,
                    _t('开始工作', 'Start working', '作業を始める'),
                    _t('常用入口', 'Essentials', 'よく使うツール'),
                  ),
                  const SizedBox(height: 12),
                  LayoutBuilder(
                    builder: (context, c) {
                      final columns = c.maxWidth >= 820
                          ? 3
                          : c.maxWidth >= 520
                          ? 2
                          : 1;
                      final width = (c.maxWidth - (columns - 1) * 12) / columns;
                      return Wrap(
                        spacing: 12,
                        runSpacing: 12,
                        children: [
                          for (final entry in [
                            (
                              'quickNote',
                              _t(
                                '记录思路与片段',
                                'Capture an idea or snippet',
                                'アイデアとメモを記録',
                              ),
                            ),
                            (
                              'json',
                              _t(
                                '检查、整理和转换数据',
                                'Inspect and shape data',
                                'データを確認・整形',
                              ),
                            ),
                            (
                              'http',
                              _t(
                                '构建和检查请求',
                                'Build and inspect requests',
                                'リクエストを作成・確認',
                              ),
                            ),
                          ])
                            SizedBox(
                              width: width,
                              child: StudioAction(
                                label: controller.t(
                                  toolById[entry.$1]!.titleKey,
                                ),
                                detail: entry.$2,
                                icon: iconFor(toolById[entry.$1]!.icon),
                                onPressed: () => controller.openTool(entry.$1),
                              ),
                            ),
                        ],
                      );
                    },
                  ),
                  const SizedBox(height: 28),
                  _heading(
                    context,
                    _t('继续上次', 'Pick up where you left off', '前回の続き'),
                    _t('最近使用', 'Recent tools', '最近使ったツール'),
                  ),
                  const SizedBox(height: 12),
                  if (recent.isEmpty)
                    Container(
                      padding: const EdgeInsets.all(18),
                      decoration: BoxDecoration(
                        border: Border.all(color: t.border),
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Row(
                        children: [
                          Icon(Icons.history, color: t.textSecondary, size: 20),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Text(
                              _t(
                                '还没有最近工具。打开任意工具就可以在这里继续。',
                                'No recent tools yet. Open a tool to return to it here.',
                                '履歴はまだありません。ツールを開くとここに表示されます。',
                              ),
                              style: TextStyle(
                                color: t.textSecondary,
                                height: 1.5,
                              ),
                            ),
                          ),
                        ],
                      ),
                    )
                  else
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: [
                        for (final id in recent)
                          ActionChip(
                            avatar: Icon(iconFor(toolById[id]!.icon), size: 16),
                            label: Text(controller.t(toolById[id]!.titleKey)),
                            onPressed: () => controller.openTool(id),
                          ),
                      ],
                    ),
                  const SizedBox(height: 28),
                  const Divider(),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Text(
                        _t(
                          '独立 Flutter 实验版本',
                          'Independent Flutter preview',
                          '独立した Flutter プレビュー',
                        ),
                        style: TextStyle(color: t.textSecondary, fontSize: 12),
                      ),
                      const Spacer(),
                      TextButton(
                        onPressed: () => controller.openSettings('about'),
                        child: Text(controller.t('settings.category.about')),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }

  Widget _heading(BuildContext context, String title, String subtitle) =>
      Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            title,
            style: Theme.of(context).textTheme.titleLarge
                ?.copyWith(fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 3),
          Text(
            subtitle,
            style: TextStyle(
              color: tokensOf(context).textSecondary,
              fontSize: 12,
            ),
          ),
        ],
      );
}
