import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../app/app_controller.dart';
import '../../app/settings.dart';
import '../../app/tool_registry.dart';
import '../../design/theme.dart';
import '../../design/surfaces.dart';
import '../../design/widgets.dart';
import '../hardware/hardware_page.dart';
import '../home/studio_home.dart';
import '../../design/studio.dart';
import '../host/host_page.dart';
import '../http/http_page.dart';
import '../image/image_page.dart';
import '../json/json_tool.dart';
import '../local/local_tool_pages.dart';
import '../message_board/message_board_page.dart';
import '../net/net_page.dart';
import '../pdf/pdf_page.dart';
import '../qr/qr_page.dart';
import '../quick_note/quick_note_page.dart';
import '../runtime/runtime_page.dart';
import '../settings/settings_page.dart';
import '../tools/pending_tool_page.dart';
import '../translation/translation_page.dart';
import '../variables/variables_page.dart';
import 'command_panel.dart';

class Workbench extends StatefulWidget {
  const Workbench({super.key, required this.controller});
  final AppController controller;
  @override
  State<Workbench> createState() => _WorkbenchState();
}

class _WorkbenchState extends State<Workbench> {
  AppController get controller => widget.controller;
  final Set<String> _visitedEditors = {};
  FocusNode? _preSearchFocus;
  String? _preSearchTool;
  bool _searchWasOpen = false;

  void _syncSearchFocus(bool search) {
    if (search == _searchWasOpen) return;
    _searchWasOpen = search;
    if (search) {
      _preSearchFocus = FocusManager.instance.primaryFocus;
      _preSearchTool = controller.activeToolId;
    } else {
      final node = _preSearchFocus;
      final tool = _preSearchTool;
      _preSearchFocus = null;
      _preSearchTool = null;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted &&
            !controller.searchOpen &&
            !controller.settingsOpen &&
            !controller.updateRestartBusy &&
            !controller.closePrompt &&
            tool == controller.activeToolId &&
            node?.context != null &&
            node!.canRequestFocus) node.requestFocus();
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = tokensOf(context);
    return Shortcuts(
      shortcuts: {
        LogicalKeySet(LogicalKeyboardKey.meta, LogicalKeyboardKey.keyK):
            const _SearchIntent(),
        LogicalKeySet(LogicalKeyboardKey.control, LogicalKeyboardKey.keyK):
            const _SearchIntent(),
        LogicalKeySet(LogicalKeyboardKey.meta, LogicalKeyboardKey.comma):
            const _SettingsIntent(),
        LogicalKeySet(LogicalKeyboardKey.control, LogicalKeyboardKey.comma):
            const _SettingsIntent(),
        LogicalKeySet(LogicalKeyboardKey.escape): const _EscapeIntent(),
      },
      child: Actions(
        actions: {
          _SearchIntent: CallbackAction<_SearchIntent>(
            onInvoke: (_) {
              controller.openSearch();
              return null;
            },
          ),
          _SettingsIntent: CallbackAction<_SettingsIntent>(
            onInvoke: (_) {
              controller.openSettings();
              return null;
            },
          ),
          _EscapeIntent: CallbackAction<_EscapeIntent>(
            onInvoke: (_) {
              controller.closeOverlays();
              return null;
            },
          ),
        },
        child: Column(
          children: [
            Expanded(
              child: LayoutBuilder(
                builder: (context, constraints) {
                  final compact =
                      controller.sidebarCollapsed || constraints.maxWidth < 870;
                  final settings = controller.settingsOpen &&
                      controller.storeError == null &&
                      !controller.searchOpen;
                  final search =
                      controller.searchOpen && controller.storeError == null;
                  _syncSearchFocus(search);
                  return Stack(
                    fit: StackFit.expand,
                    children: [
                      const QuietBackdrop(),
                      Offstage(
                        offstage: settings,
                        child: ExcludeSemantics(
                          excluding: settings || search,
                          child: ExcludeFocus(
                            excluding: settings || search,
                            child: Column(children: [
                              _topHeader(context, tokens),
                              Expanded(
                                  child: Row(
                                children: [
                                  if (controller.settings.showToolSidebar)
                                    _sidebar(context, tokens, compact),
                                  if (controller.settings.showToolSidebar &&
                                      controller.settings.showSidebarDivider)
                                    VerticalDivider(
                                        width: 1, color: tokens.border),
                                  Expanded(
                                      key: const ValueKey(
                                          'persistent-workspace'),
                                      child: Padding(
                                        padding: const EdgeInsets.fromLTRB(
                                            12, 10, 12, 10),
                                        child: _workspace(tokens),
                                      )),
                                ],
                              )),
                            ]),
                          ),
                        ),
                      ),
                      if (settings)
                        SettingsPage(
                          controller: controller,
                          onBack: controller.closeOverlays,
                        ),
                      if (search)
                        CommandPanel(controller: controller, iconFor: _iconFor),
                    ],
                  );
                },
              ),
            ),
            if (controller.toast.isNotEmpty)
              Material(
                color: tokens.toolbar,
                child: ListTile(
                  dense: true,
                  title: Text(controller.toast),
                  trailing: IconButton(
                    icon: const Icon(Icons.close, size: 16),
                    onPressed: () {
                      controller.toast = '';
                      controller.refresh();
                    },
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }

  Widget _topHeader(BuildContext context, MooTokens t) {
    final language = controller.settings.language;
    String local(String zh, String en, String ja) =>
        studioText(language, zh, en, ja);
    final set = <String>{
      'mootool',
      'json',
      'quickNote',
      controller.activeToolId
    };
    final hidden = controller.settings.hiddenNavigationToolIds.toSet();
    final ids = set
        .where((id) =>
            toolById.containsKey(id) &&
            (id == controller.activeToolId || !hidden.contains(id)))
        .toList();
    final frosted = appearanceOf(context).frostedSurfaces;
    return FrostSurface(
        child: Material(
      color: frosted ? t.toolbar.withValues(alpha: .81) : t.toolbar,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        child: Row(children: [
          Image.asset('assets/brand/mootool-logo.png', width: 28, height: 28),
          const SizedBox(width: 7),
          if (MediaQuery.sizeOf(context).width >= 620)
            Text('MooTool',
                style: Theme.of(context)
                    .textTheme
                    .titleMedium
                    ?.copyWith(fontWeight: FontWeight.w700)),
          const SizedBox(width: 12),
          Expanded(
              child: SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: Row(children: [
                    for (final id in ids)
                      Padding(
                          padding: const EdgeInsets.only(right: 5),
                          child: _toolPill(context, t, toolById[id]!))
                  ]))),
          const SizedBox(width: 6),
          IconButton(
              tooltip: local('工具舱 · 搜索', 'Tool deck · search', 'ツールデッキ・検索'),
              onPressed: controller.openSearch,
              icon: Icon(Icons.grid_view_rounded, color: t.accent, size: 20)),
          IconButton(
              tooltip: controller.settings.showToolSidebar
                  ? local('隐藏工具侧栏', 'Hide tool sidebar', 'ツールバーを非表示')
                  : local('显示工具侧栏', 'Show tool sidebar', 'ツールバーを表示'),
              onPressed: () {
                controller.settings.showToolSidebar =
                    !controller.settings.showToolSidebar;
                controller.scheduleSave();
                controller.refresh();
              },
              icon: Icon(Icons.view_sidebar_outlined,
                  color: controller.settings.showToolSidebar
                      ? t.accent
                      : t.textSecondary,
                  size: 20)),
          IconButton(
              tooltip: controller.t('app.nav.settings'),
              onPressed: controller.openSettings,
              icon: Icon(Icons.settings_outlined,
                  color: t.textSecondary, size: 20)),
        ]),
      ),
    ));
  }

  Widget _toolPill(BuildContext context, MooTokens t, ToolDefinition tool) {
    final active = controller.activeToolId == tool.id;
    final label = controller.t(tool.titleKey);
    final detached = controller.detachedToolIds.contains(tool.id);
    return Tooltip(
        message: label,
        child: Semantics(
            selected: active,
            button: true,
            label: label,
            child: Material(
              color: active
                  ? t.surface.withValues(alpha: .92)
                  : Colors.transparent,
              shape: StadiumBorder(
                  side: BorderSide(
                      color: active ? t.border : Colors.transparent)),
              child: InkWell(
                customBorder: const StadiumBorder(),
                onTap: () => controller.openTool(tool.id),
                onLongPress: !controller.canDetach(tool.id)
                    ? null
                    : () {
                        if (detached) {
                          controller.dockTool(tool.id);
                        } else {
                          controller.detachTool(tool.id);
                        }
                      },
                child: Padding(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                    child: Row(mainAxisSize: MainAxisSize.min, children: [
                      Icon(_iconFor(tool.icon),
                          size: 16, color: active ? t.accent : t.textSecondary),
                      const SizedBox(width: 7),
                      Text(label,
                          style: TextStyle(
                              fontSize: 12,
                              color: active ? t.textPrimary : t.textSecondary,
                              fontWeight:
                                  active ? FontWeight.w600 : FontWeight.w400)),
                      if (detached ||
                          (active && controller.canDetach(tool.id))) ...[
                        const SizedBox(width: 5),
                        InkWell(
                          customBorder: const CircleBorder(),
                          onTap: () => detached
                              ? controller.focusDetachedTool(tool.id)
                              : controller.detachTool(tool.id),
                          child: Tooltip(
                              message: detached
                                  ? controller.t('tool.detached')
                                  : controller.t('tool.detach'),
                              child: const Padding(
                                  padding: EdgeInsets.all(4),
                                  child: Icon(Icons.open_in_new, size: 13))),
                        ),
                      ],
                    ])),
              ),
            )));
  }

  Widget _sidebar(BuildContext context, MooTokens tokens, bool collapsed) {
    final width = collapsed
        ? 64.0
        : controller.settings.sidebarWidth.clamp(216.0, 260.0).toDouble();
    final hidden = controller.settings.hiddenNavigationToolIds.toSet();
    return SizedBox(
      width: width,
      child: Material(
        color: tokens.sidebar,
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(10, 17, 10, 12),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Image.asset(
                    'assets/brand/mootool-logo.png',
                    width: 28,
                    height: 28,
                  ),
                  if (!collapsed) ...[
                    const SizedBox(width: 9),
                    Expanded(
                      child: Text(
                        'MooTool',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context)
                            .textTheme
                            .titleMedium
                            ?.copyWith(fontWeight: FontWeight.w600),
                      ),
                    ),
                    IconButton(
                      tooltip: controller.t('app.nav.collapse'),
                      icon: const Icon(Icons.view_sidebar_outlined, size: 18),
                      onPressed: controller.toggleSidebar,
                    ),
                  ],
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 10),
              child: collapsed
                  ? IconButton(
                      tooltip: controller.t('app.nav.search'),
                      onPressed: controller.openSearch,
                      icon: Icon(Icons.search, color: tokens.accent),
                    )
                  : StudioAction(
                      label: controller.t('app.nav.search'),
                      icon: Icons.search,
                      onPressed: controller.openSearch,
                      detail: defaultTargetPlatform == TargetPlatform.macOS
                          ? '⌘ K'
                          : 'Ctrl + K',
                    ),
            ),
            const SizedBox(height: 10),
            _navTile(context, toolById['mootool']!, tokens, collapsed),
            const SizedBox(height: 4),
            Expanded(
              child: ListView(
                children: [
                  for (final group in controller.settings.customGroups)
                    if (group.toolIds.isNotEmpty) ...[
                      if (!collapsed &&
                          controller.settings.navigationStyle ==
                              NavigationStyle.grouped)
                        Padding(
                          padding: const EdgeInsets.fromLTRB(12, 8, 8, 4),
                          child: Text(
                            group.name,
                            style: TextStyle(
                              fontSize: 11,
                              color: tokens.textSecondary,
                            ),
                          ),
                        ),
                      for (final id in group.toolIds)
                        if (id != "mootool" &&
                            toolById.containsKey(id) &&
                            !hidden.contains(id))
                          _navTile(context, toolById[id]!, tokens, collapsed),
                    ],
                  for (final group in toolGroups) ...[
                    if (!collapsed &&
                        controller.settings.navigationStyle ==
                            NavigationStyle.grouped)
                      Padding(
                        padding: const EdgeInsets.fromLTRB(12, 10, 8, 4),
                        child: Text(
                          controller.t(group.titleKey),
                          style: TextStyle(
                            fontSize: 11,
                            color: tokens.textSecondary,
                          ),
                        ),
                      ),
                    for (final id in group.toolIds)
                      if (!hidden.contains(id))
                        _navTile(context, toolById[id]!, tokens, collapsed),
                  ],
                  if (controller.settings.showRecent &&
                      controller.recentToolIds.isNotEmpty) ...[
                    if (!collapsed)
                      Padding(
                        padding: const EdgeInsets.fromLTRB(12, 10, 8, 4),
                        child: Text(
                          controller.t('app.nav.recent'),
                          style: TextStyle(
                            fontSize: 11,
                            color: tokens.textSecondary,
                          ),
                        ),
                      ),
                    for (final id in controller.recentToolIds)
                      if (toolById.containsKey(id))
                        _navTile(context, toolById[id]!, tokens, collapsed),
                  ],
                ],
              ),
            ),
            const Divider(),
            Padding(
              padding: const EdgeInsets.all(8),
              child: Column(
                children: [
                  if (collapsed)
                    IconButton(
                      tooltip: controller.t('app.nav.settings'),
                      icon: const Icon(Icons.settings_outlined),
                      onPressed: controller.openSettings,
                    )
                  else
                    _navButton(
                      context,
                      tokens,
                      Icons.settings_outlined,
                      controller.t('app.nav.settings'),
                      controller.openSettings,
                      false,
                    ),
                  if (collapsed)
                    IconButton(
                      tooltip: controller.t('app.nav.expand'),
                      icon: const Icon(Icons.view_sidebar_outlined, size: 18),
                      onPressed: controller.sidebarCollapsed
                          ? controller.toggleSidebar
                          : null,
                    ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _navButton(
    BuildContext context,
    MooTokens tokens,
    IconData icon,
    String label,
    VoidCallback onPressed,
    bool selected, {
    bool collapsed = false,
    bool detached = false,
    VoidCallback? onLongPress,
  }) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
      child: Tooltip(
        message: label,
        child: Semantics(
          selected: selected,
          button: true,
          label: label,
          child: AnimatedContainer(
            duration: studioMotion(context),
            height: 36,
            decoration: BoxDecoration(
              color: selected
                  ? tokens.accent.withValues(alpha: .11)
                  : Colors.transparent,
              borderRadius: BorderRadius.circular(8),
            ),
            child: Material(
              color: Colors.transparent,
              borderRadius: BorderRadius.circular(8),
              child: InkWell(
                borderRadius: BorderRadius.circular(8),
                onTap: onPressed,
                onLongPress: onLongPress,
                child: Row(
                  children: [
                    AnimatedContainer(
                      duration: studioMotion(context),
                      width: 3,
                      height: 20,
                      decoration: BoxDecoration(
                        color: selected ? tokens.accent : Colors.transparent,
                        borderRadius: BorderRadius.circular(2),
                      ),
                    ),
                    if (collapsed)
                      Expanded(
                        child: Icon(
                          icon,
                          size: 19,
                          color:
                              selected ? tokens.accent : tokens.textSecondary,
                        ),
                      )
                    else ...[
                      const SizedBox(width: 9),
                      Icon(
                        icon,
                        size: 18,
                        color: selected ? tokens.accent : tokens.textSecondary,
                      ),
                      const SizedBox(width: 11),
                      Expanded(
                        child: Text(
                          label,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontWeight:
                                selected ? FontWeight.w600 : FontWeight.w400,
                            color:
                                selected ? tokens.accent : tokens.textPrimary,
                          ),
                        ),
                      ),
                      if (detached) const Icon(Icons.open_in_new, size: 12),
                      const SizedBox(width: 8),
                    ],
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _navTile(
    BuildContext context,
    ToolDefinition tool,
    MooTokens tokens,
    bool collapsed,
  ) {
    final selected =
        controller.activeToolId == tool.id && !controller.settingsOpen;
    final detached = controller.detachedToolIds.contains(tool.id);
    return _navButton(
      context,
      tokens,
      _iconFor(tool.icon),
      controller.t(tool.titleKey),
      () => controller.openTool(tool.id),
      selected,
      collapsed: collapsed || controller.settings.hideNavigationTitles,
      detached: detached,
      onLongPress: tool.id == 'mootool'
          ? null
          : () {
              if (detached) {
                controller.dockTool(tool.id);
              } else {
                controller.detachTool(tool.id);
              }
            },
    );
  }

  Widget _workspace(tokens) {
    if (controller.storeError != null) {
      return StudioEmpty(
        icon: Icons.error_outline,
        title: studioText(
          controller.settings.language,
          '工作区暂时不可用',
          'Workspace unavailable',
          'ワークスペースを開けません',
        ),
        detail: studioText(
          controller.settings.language,
          '数据未自动删除，请重试。',
          'Your data has not been automatically deleted. Please retry.',
          'データは自動削除されていません。もう一度お試しください。',
        ),
        action: CompactButton(
          label: controller.t('common.retry'),
          primary: true,
          onPressed: () => unawaited(controller.retryPersist()),
        ),
      );
    }
    final tool = toolById[controller.activeToolId] ?? toolById['mootool']!;
    Widget? overlay;
    if (controller.groupManagerOpen) {
      overlay = _groups(tokens);
    } else if (controller.detachedToolIds.contains(tool.id) &&
        tool.id != 'mootool') {
      overlay = Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(controller.t('tool.detached')),
            const SizedBox(height: 12),
            CompactButton(
                label: controller.t('tool.detached'),
                onPressed: () => controller.focusDetachedTool(tool.id)),
            const SizedBox(height: 8),
            CompactButton(
              label: controller.t('tool.dock'),
              onPressed: () => controller.dockTool(tool.id),
            ),
          ],
        ),
      );
    }
    const resident = {'quickNote', 'json'};
    if (resident.contains(tool.id)) _visitedEditors.add(tool.id);
    final active = tool.id;
    return Stack(
      fit: StackFit.expand,
      children: [
        for (final id in _visitedEditors
            .where((id) => !controller.detachedToolIds.contains(id)))
          Offstage(
            key: ValueKey('resident-$id'),
            offstage: id != active || overlay != null,
            child: ExcludeFocus(
              excluding: id != active || overlay != null,
              child: TickerMode(
                  enabled: id == active && overlay == null,
                  child: _toolPage(id)),
            ),
          ),
        if (overlay != null)
          overlay
        else if (!resident.contains(active))
          KeyedSubtree(
            key: ValueKey('active-$active'),
            child: _toolPage(active),
          ),
      ],
    );
  }

  Widget _toolPage(String id) => switch (id) {
        'mootool' => StudioHome(controller: controller, iconFor: _iconFor),
        'quickNote' => QuickNotePage(controller: controller),
        'json' => JsonToolPage(controller: controller),
        'encode' => EncodeToolPage(controller: controller),
        'calculator' => CalculatorToolPage(controller: controller),
        'timeConvert' => TimeConvertToolPage(controller: controller),
        'regex' => RegexToolPage(controller: controller),
        'cron' => CronToolPage(controller: controller),
        'uaParse' => UaParseToolPage(controller: controller),
        'ymlProperties' => ConfigConvertToolPage(controller: controller),
        'crypto' => CryptoToolPage(controller: controller),
        'colorBoard' => ColorBoardToolPage(controller: controller),
        'textDiff' => TextDiffToolPage(controller: controller),
        'qrCode' => QrCodeToolPage(controller: controller),
        'reformat' => ReformatToolPage(controller: controller),
        'protobuf' => ProtobufToolPage(controller: controller),
        'http' => HttpToolPage(controller: controller),
        'host' => HostToolPage(controller: controller),
        'net' => NetToolPage(controller: controller),
        'java' => RuntimeToolPage(controller: controller),
        'variables' => VariablesToolPage(controller: controller),
        'translation' => TranslationToolPage(controller: controller),
        'hardware' => HardwareToolPage(controller: controller),
        'messageBoard' => MessageBoardPage(controller: controller),
        'image' => ImageToolPage(controller: controller),
        'pdf' => PdfToolPage(controller: controller),
        _ => PendingToolPage(controller: controller, toolId: id),
      };

  Widget _groups(tokens) {
    return Material(
      color: tokens.workspace,
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              controller.t('groups.title'),
              style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w600),
            ),
            CompactButton(
              label: controller.t('groups.new'),
              onPressed: controller.addCustomGroup,
            ),
            if (controller.settings.customGroups.isEmpty)
              Text(controller.t('groups.empty')),
            for (final group in controller.settings.customGroups)
              ListTile(title: Text(group.name)),
          ],
        ),
      ),
    );
  }
}

IconData _iconFor(String id) => switch (id) {
      'home' => Icons.home_outlined,
      'note' => Icons.edit_note,
      'diff' => Icons.difference_outlined,
      'format' => Icons.format_paint_outlined,
      'json' => Icons.data_object,
      'runtime' => Icons.terminal,
      'config' => Icons.settings_applications_outlined,
      'proto' => Icons.account_tree_outlined,
      'env' => Icons.functions,
      'http' => Icons.language,
      'host' => Icons.dns_outlined,
      'net' => Icons.hub_outlined,
      'ua' => Icons.devices,
      'encode' => Icons.swap_horiz,
      'crypto' => Icons.lock_outline,
      'regex' => Icons.manage_search,
      'cron' => Icons.schedule,
      'qr' => Icons.qr_code,
      'time' => Icons.access_time,
      'board' => Icons.campaign_outlined,
      'translate' => Icons.translate,
      'calc' => Icons.calculate_outlined,
      'color' => Icons.palette_outlined,
      'image' => Icons.image_outlined,
      'pdf' => Icons.picture_as_pdf_outlined,
      'cpu' => Icons.memory,
      _ => Icons.extension_outlined,
    };

class _SearchIntent extends Intent {
  const _SearchIntent();
}

class _SettingsIntent extends Intent {
  const _SettingsIntent();
}

class _EscapeIntent extends Intent {
  const _EscapeIntent();
}
