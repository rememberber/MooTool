import 'dart:io';

import 'package:file_selector/file_selector.dart';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../app/app_controller.dart';
import '../../app/product.dart';
import '../../app/settings.dart';
import '../../core/update/update_models.dart';
import '../../design/theme.dart';
import '../../design/studio.dart';
import '../home/home_page.dart';
import '../../design/widgets.dart';

class SettingsPage extends StatelessWidget {
  const SettingsPage({
    super.key,
    required this.controller,
    required this.onBack,
  });

  final AppController controller;
  final VoidCallback onBack;

  static const categories = [
    ('general', 'settings.category.general', Icons.settings_outlined),
    ('appearance', 'settings.category.appearance', Icons.wb_sunny_outlined),
    ('layout', 'settings.category.layout', Icons.view_sidebar_outlined),
    ('editor', 'settings.category.editor', Icons.code),
    ('network', 'settings.category.network', Icons.wifi),
    ('data', 'settings.category.data', Icons.folder_outlined),
    ('vault', 'settings.category.vault', Icons.lock_outline),
    ('runtime', 'settings.category.runtime', Icons.terminal),
    ('tools', 'settings.category.tools', Icons.build_outlined),
    ('shortcuts', 'settings.category.shortcuts', Icons.keyboard_outlined),
    ('about', 'settings.category.about', Icons.info_outline),
  ];

  @override
  Widget build(BuildContext context) {
    final tokens = tokensOf(context);
    final category = controller.settingsCategory ?? 'general';
    final name = category == 'aboutProject'
        ? studioText(
            controller.settings.language,
            '关于项目',
            'About the project',
            'プロジェクトについて',
          )
        : controller.t(
            categories
                .firstWhere(
                  (item) => item.$1 == category,
                  orElse: () => categories.first,
                )
                .$2,
          );
    final selected = category == 'aboutProject' ? 'about' : category;
    return Material(
      color: tokens.workspace,
      child: LayoutBuilder(
        builder: (context, constraints) {
          final compact = constraints.maxWidth < 640;
          return Column(
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(14, 8, 22, 8),
                child: Row(
                  children: [
                    IconButton(
                      tooltip: controller.t('common.close'),
                      onPressed: onBack,
                      icon: const Icon(Icons.arrow_back, size: 20),
                    ),
                    const SizedBox(width: 8),
                    Text(
                      controller.t('app.nav.settings'),
                      style: Theme.of(context)
                          .textTheme
                          .titleLarge
                          ?.copyWith(fontWeight: FontWeight.w600),
                    ),
                    const Spacer(),
                    const StudioMark(size: 32),
                  ],
                ),
              ),
              const Divider(),
              Expanded(
                child: Row(
                  children: [
                    SizedBox(
                      width: compact ? 62 : 220,
                      child: Material(
                        color: tokens.sidebar,
                        child: ListView(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 8,
                            vertical: 12,
                          ),
                          children: [
                            for (final item in categories)
                              Tooltip(
                                message: controller.t(item.$2),
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(
                                    vertical: 2,
                                  ),
                                  child: Material(
                                    color: selected == item.$1
                                        ? tokens.accent.withValues(alpha: .12)
                                        : Colors.transparent,
                                    borderRadius: BorderRadius.circular(9),
                                    child: InkWell(
                                      borderRadius: BorderRadius.circular(9),
                                      onTap: () =>
                                          controller.openSettings(item.$1),
                                      child: Padding(
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 12,
                                          vertical: 12,
                                        ),
                                        child: Row(
                                          children: [
                                            Icon(
                                              item.$3,
                                              size: 19,
                                              color: selected == item.$1
                                                  ? tokens.accent
                                                  : tokens.textSecondary,
                                            ),
                                            if (!compact) ...[
                                              const SizedBox(width: 11),
                                              Expanded(
                                                child: Text(
                                                  controller.t(item.$2),
                                                  maxLines: 1,
                                                  overflow:
                                                      TextOverflow.ellipsis,
                                                  style: TextStyle(
                                                    color: selected == item.$1
                                                        ? tokens.accent
                                                        : tokens.textPrimary,
                                                    fontWeight:
                                                        selected == item.$1
                                                            ? FontWeight.w600
                                                            : FontWeight.w400,
                                                  ),
                                                ),
                                              ),
                                            ],
                                          ],
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                          ],
                        ),
                      ),
                    ),
                    VerticalDivider(width: 1, color: tokens.border),
                    Expanded(
                      child: category == 'aboutProject'
                          ? HomePage(l10n: controller.l10n)
                          : LayoutBuilder(
                              builder: (context, c) {
                                return ListView(
                                  key: ValueKey(category),
                                  padding: EdgeInsets.symmetric(
                                    horizontal: c.maxWidth < 620 ? 16 : 32,
                                    vertical: 28,
                                  ),
                                  children: [
                                    Align(
                                      alignment: Alignment.topCenter,
                                      child: ConstrainedBox(
                                        constraints: const BoxConstraints(
                                          maxWidth: 720,
                                        ),
                                        child: Column(
                                          crossAxisAlignment:
                                              CrossAxisAlignment.stretch,
                                          children: [
                                            Text(
                                              name,
                                              style: Theme.of(context)
                                                  .textTheme
                                                  .headlineSmall
                                                  ?.copyWith(
                                                    fontWeight: FontWeight.w600,
                                                  ),
                                            ),
                                            const SizedBox(height: 18),
                                            Material(
                                              color: tokens.surface,
                                              shape: RoundedRectangleBorder(
                                                side: BorderSide(
                                                    color: tokens.border),
                                                borderRadius:
                                                    BorderRadius.circular(14),
                                              ),
                                              clipBehavior: Clip.antiAlias,
                                              child: Padding(
                                                padding: EdgeInsets.all(
                                                    c.maxWidth < 620 ? 16 : 24),
                                                child: switch (category) {
                                                  'appearance' => _appearance(),
                                                  'layout' => _layout(),
                                                  'editor' => _editor(),
                                                  'network' =>
                                                    _network(context),
                                                  'data' => _data(context),
                                                  'vault' => _vault(),
                                                  'runtime' => _runtime(),
                                                  'tools' => _tools(),
                                                  'shortcuts' => _shortcuts(),
                                                  'about' =>
                                                    _about(context, tokens),
                                                  _ => _general(context),
                                                },
                                              ),
                                            ),
                                          ],
                                        ),
                                      ),
                                    ),
                                  ],
                                );
                              },
                            ),
                    ),
                  ],
                ),
              ),
            ],
          );
        },
      ),
    );
  }

  Widget _general(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          controller.t('settings.language'),
          style: const TextStyle(fontWeight: FontWeight.w600),
        ),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          children: [
            for (final language in AppLanguage.values)
              ChoiceChip(
                label: Text(switch (language) {
                  AppLanguage.zhCN => '中',
                  AppLanguage.enUS => 'EN',
                  AppLanguage.jaJP => '日',
                }),
                selected: controller.settings.language == language,
                onSelected: (_) => controller.setLanguage(language),
              ),
          ],
        ),
        const SizedBox(height: 16),
        Text(controller.t('settings.closeBehavior')),
        Wrap(
          spacing: 8,
          children: [
            for (final behavior in CloseBehavior.values)
              ChoiceChip(
                label: Text(controller.t('settings.close.${behavior.name}')),
                selected: controller.settings.closeBehavior == behavior,
                onSelected: (_) {
                  controller.settings.closeBehavior = behavior;
                  controller.scheduleSave();
                  controller.applyDesktopPolicy();
                  controller.refresh();
                },
              ),
          ],
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(controller.t('settings.autoCheckUpdates')),
          value: controller.settings.autoCheckUpdates,
          onChanged: (value) =>
              _set(() => controller.settings.autoCheckUpdates = value),
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(controller.t('settings.autoDownloadUpdates')),
          subtitle: Text(
            controller.t('settings.updateUnsignedHint'),
            style: const TextStyle(fontSize: 12),
          ),
          value: controller.settings.autoDownloadUpdates,
          onChanged: (value) =>
              _set(() => controller.settings.autoDownloadUpdates = value),
        ),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            FilledButton(
              onPressed: controller.trustedUpdatesConfigured
                  ? () => controller.checkForUpdates()
                  : null,
              child: Text(controller.t('settings.updateCheck')),
            ),
            OutlinedButton(
              onPressed: controller.updateResult?.download?.signed != true ||
                      !controller.trustedUpdatesConfigured
                  ? null
                  : () => controller.downloadUpdate(),
              child: Text(controller.t('settings.updateDownload')),
            ),
            if (Platform.isMacOS)
              FilledButton.tonal(
                onPressed: controller.canRestartToInstall
                    ? () async {
                        final confirmed = await showDialog<bool>(
                            context: context,
                            builder: (dialog) => AlertDialog(
                                  title: Text(
                                      controller.t('settings.updateRestart')),
                                  content: Text(controller
                                      .t('settings.updateRestartConfirm')),
                                  actions: [
                                    TextButton(
                                        onPressed: () =>
                                            Navigator.pop(dialog, false),
                                        child: Text(
                                            controller.t('common.cancel'))),
                                    FilledButton(
                                        onPressed: () =>
                                            Navigator.pop(dialog, true),
                                        child: Text(controller.t(
                                            'settings.updateRestartConfirmButton'))),
                                  ],
                                ));
                        if (confirmed == true)
                          await controller.restartToInstall();
                      }
                    : null,
                child: Text(controller.t('settings.updateRestart')),
              ),
            OutlinedButton(
              onPressed: controller.updateLocalPath == null
                  ? null
                  : () => controller.openDownloadedUpdate(),
              child: Text(controller.t('settings.updateOpen')),
            ),
            TextButton(
              onPressed: () async {
                final url = controller.updateResult?.releaseUrl;
                if (url == null || url.isEmpty) return;
                await launchUrl(
                  Uri.parse(url),
                  mode: LaunchMode.externalApplication,
                );
              },
              child: Text(controller.t('settings.updateRelease')),
            ),
          ],
        ),
        if (controller.updateNotice.isNotEmpty) ...[
          const SizedBox(height: 8),
          Text(controller.updateNotice, style: const TextStyle(fontSize: 12)),
        ],
        if (controller.updateDownloadStatus == UpdateDownloadStatus.downloading)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: LinearProgressIndicator(
              value: controller.updatePercent <= 0
                  ? null
                  : (controller.updatePercent / 100).clamp(0, 1),
            ),
          ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(controller.t('settings.startMaximized')),
          value: controller.settings.startMaximized,
          onChanged: (value) =>
              _set(() => controller.settings.startMaximized = value),
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(controller.t('settings.trayEnabled')),
          subtitle: Text(
            controller.t(
              controller.desktopCaps.tray
                  ? 'settings.trayReady'
                  : 'settings.trayPending',
            ),
            style: const TextStyle(fontSize: 12),
          ),
          value: controller.settings.trayEnabled,
          onChanged: (value) =>
              _set(() => controller.settings.trayEnabled = value),
        ),
        Text(
          controller.t('settings.hideNeedsTray'),
          style: const TextStyle(fontSize: 12),
        ),
      ],
    );
  }

  Widget _appearance() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          controller.t('settings.theme'),
          style: const TextStyle(fontWeight: FontWeight.w600),
        ),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          children: [
            for (final theme in ThemePreference.values)
              ChoiceChip(
                label: Text(controller.t('settings.theme.${theme.name}')),
                selected: controller.settings.theme == theme,
                onSelected: (_) => controller.setTheme(theme),
              ),
          ],
        ),
        const SizedBox(height: 16),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(studioText(
              controller.settings.language, '安静暗纹', 'Quiet patterns', '静かな模様')),
          subtitle: Text(studioText(controller.settings.language,
              '渐变方格与低对比度线条点缀', 'Subtle grid and line engraving', '控えめな方眼と線画')),
          value: controller.settings.quietTextures,
          onChanged: (value) =>
              _set(() => controller.settings.quietTextures = value),
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(studioText(controller.settings.language, '磨砂半透明',
              'Frosted material', 'すりガラス')),
          subtitle: Text(studioText(
              controller.settings.language,
              '仅顶栏和浮层磨砂，编辑区保持清晰',
              'Blur only chrome and overlays; editors stay readable',
              'ツールバーと浮動面のみをぼかします')),
          value: controller.settings.frostedSurfaces,
          onChanged: (value) =>
              _set(() => controller.settings.frostedSurfaces = value),
        ),
        const SizedBox(height: 16),
        Text(controller.t('settings.style')),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final style in InterfaceStyle.values)
              ChoiceChip(
                label: Text(controller.t('settings.style.${style.name}')),
                selected: controller.settings.interfaceStyle == style,
                onSelected: (_) =>
                    _set(() => controller.settings.interfaceStyle = style),
              ),
          ],
        ),
        const SizedBox(height: 16),
        Text(controller.t('settings.accentColor')),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          children: [
            for (final entry in accentColorPresets.entries)
              InkWell(
                onTap: () =>
                    _set(() => controller.settings.accentColor = entry.key),
                child: Container(
                  width: 28,
                  height: 28,
                  decoration: BoxDecoration(
                    color: Color(
                      int.parse('FF${entry.value.substring(1)}', radix: 16),
                    ),
                    shape: BoxShape.circle,
                    border: Border.all(
                      width:
                          controller.settings.accentColor == entry.key ? 3 : 1,
                    ),
                  ),
                ),
              ),
          ],
        ),
        const SizedBox(height: 16),
        Text(
          '${controller.t('settings.uiFontSize')} ${controller.settings.uiFontSize.round()}',
        ),
        Slider(
          min: 11,
          max: 18,
          divisions: 7,
          value: controller.settings.uiFontSize.clamp(11, 18),
          onChanged: (value) =>
              _set(() => controller.settings.uiFontSize = value),
        ),
      ],
    );
  }

  Widget _layout() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          controller.t('settings.navigation'),
          style: const TextStyle(fontWeight: FontWeight.w600),
        ),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          children: [
            for (final style in NavigationStyle.values)
              ChoiceChip(
                label: Text(controller.t('settings.navigation.${style.name}')),
                selected: controller.settings.navigationStyle == style,
                onSelected: (_) => controller.setNavigationStyle(style),
              ),
          ],
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(controller.t('settings.showRecent')),
          value: controller.settings.showRecent,
          onChanged: (value) =>
              _set(() => controller.settings.showRecent = value),
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(controller.t('settings.hideTitles')),
          value: controller.settings.hideNavigationTitles,
          onChanged: (value) =>
              _set(() => controller.settings.hideNavigationTitles = value),
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(controller.t('settings.compactNavigation')),
          value: controller.settings.compactNavigation,
          onChanged: (value) =>
              _set(() => controller.settings.compactNavigation = value),
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(controller.t('settings.showSidebarDivider')),
          value: controller.settings.showSidebarDivider,
          onChanged: (value) =>
              _set(() => controller.settings.showSidebarDivider = value),
        ),
      ],
    );
  }

  Widget _editor() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(controller.t('settings.softWrap')),
          value: controller.settings.softWrap,
          onChanged: (value) =>
              _set(() => controller.settings.softWrap = value),
        ),
        _field(
          'settings.jsonFont',
          controller.settings.jsonFontName,
          (value) => controller.settings.jsonFontName = value,
        ),
        _field(
          'settings.noteFont',
          controller.settings.noteFontName,
          (value) => controller.settings.noteFontName = value,
        ),
        _field(
          'settings.sqlDialect',
          controller.settings.sqlDialect,
          (value) => controller.settings.sqlDialect = value,
        ),
        Text(
          '${controller.t('settings.editorFontSize')} ${controller.settings.editorFontSize.round()}',
        ),
        Slider(
          min: 11,
          max: 22,
          divisions: 11,
          value: controller.settings.editorFontSize.clamp(11, 22),
          onChanged: (value) =>
              _set(() => controller.settings.editorFontSize = value),
        ),
      ],
    );
  }

  Widget _network(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(controller.t('settings.proxyEnabled')),
          value: controller.settings.proxyEnabled,
          onChanged: (value) =>
              _set(() => controller.settings.proxyEnabled = value),
        ),
        _field(
          'settings.proxyHost',
          controller.settings.proxyHost,
          (value) => controller
              .changeProxyIdentity(() => controller.settings.proxyHost = value),
        ),
        _field(
          'settings.proxyPort',
          controller.settings.proxyPort,
          (value) => controller
              .changeProxyIdentity(() => controller.settings.proxyPort = value),
        ),
        _field(
          'settings.proxyUsername',
          controller.settings.proxyUsername,
          (value) => controller.changeProxyIdentity(
              () => controller.settings.proxyUsername = value),
        ),
        _field(
          'settings.proxyPassword',
          controller.currentProxyPassword,
          controller.setSessionProxyPassword,
          obscure: true,
        ),
        Text(
            studioText(
                controller.settings.language,
                '密码仅供此会话使用，按代理主机、端口、用户名绑定。修改身份会清空密码。macOS 可明确存入独立 Keychain，不自动读取；其他平台仅会话使用。',
                'Password is session-only, bound to proxy host, port and username; changing identity clears it. On macOS you can explicitly save to Keychain, with no automatic loading; other platforms remain session-only.',
                'パスワードはプロキシのホスト・ポート・ユーザー名に紐づくセッション内のみ。変更すると消去します。macOS のみ明示的に Keychain へ保存でき、自動読み込みはしません。'),
            style: Theme.of(context).textTheme.bodySmall),
        const SizedBox(height: 8),
        Wrap(spacing: 8, runSpacing: 4, children: [
          CompactButton(
              label: studioText(controller.settings.language, '保存到钥匙串',
                  'Save to Keychain', 'Keychain に保存'),
              onPressed: controller.credentials.available
                  ? controller.saveProxyCredential
                  : null),
          CompactButton(
              label: studioText(controller.settings.language, '从钥匙串读取',
                  'Load from Keychain', 'Keychain から読込'),
              onPressed: controller.credentials.available
                  ? controller.loadProxyCredential
                  : null),
          CompactButton(
              label: studioText(controller.settings.language, '删除钥匙串密码',
                  'Delete Keychain entry', 'Keychain から削除'),
              onPressed: controller.credentials.available
                  ? () async {
                      final confirmed = await showDialog<bool>(
                          context: context,
                          builder: (context) => AlertDialog(
                                  title: Text(studioText(
                                      controller.settings.language,
                                      '删除当前代理的凭据？',
                                      'Delete current proxy credential?',
                                      '現在のプロキシ認証情報を削除しますか？')),
                                  actions: [
                                    TextButton(
                                        onPressed: () =>
                                            Navigator.pop(context, false),
                                        child: Text(studioText(
                                            controller.settings.language,
                                            '取消',
                                            'Cancel',
                                            'キャンセル'))),
                                    FilledButton(
                                        onPressed: () =>
                                            Navigator.pop(context, true),
                                        child: Text(studioText(
                                            controller.settings.language,
                                            '删除',
                                            'Delete',
                                            '削除')))
                                  ]));
                      if (confirmed == true)
                        await controller.deleteProxyCredential();
                    }
                  : null),
        ]),
        if (controller.legacyCredentialsPresent)
          Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(
                  studioText(
                      controller.settings.language,
                      '检测到旧凭据文件，已保留原数据但不会自动加载。请在本机旧数据或 migrations 目录中恢复，并为当前代理明确重新输入密码。',
                      'Legacy credentials were retained, not loaded. Recover them from local legacy data or the migrations directory and explicitly re-enter the password for the current proxy.',
                      '旧認証情報は保持され、自動読込はしません。ローカル旧データまたは migrations フォルダーから復元し、現在のプロキシのパスワードを明示的に入力してください。'),
                  style: Theme.of(context).textTheme.bodySmall)),
        if (controller.credentialNotice.isNotEmpty)
          Text(controller.credentialNotice,
              style: Theme.of(context).textTheme.bodySmall),
        _field(
          'settings.httpTimeout',
          '${controller.settings.httpTimeoutMs}',
          (value) => controller.settings.httpTimeoutMs =
              int.tryParse(value) ?? controller.settings.httpTimeoutMs,
        ),
        _field(
          'settings.translationTimeout',
          '${controller.settings.translationTimeoutMs}',
          (value) => controller.settings.translationTimeoutMs =
              int.tryParse(value) ?? controller.settings.translationTimeoutMs,
        ),
      ],
    );
  }

  Widget _data(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(controller.t('settings.dataPath')),
        SelectableText(
          controller.paths.dataRoot.path,
          style: const TextStyle(fontFamily: 'monospace', fontSize: 12),
        ),
        const SizedBox(height: 12),
        Wrap(
          spacing: 8,
          children: [
            CompactButton(
              label: controller.t('settings.backup'),
              onPressed:
                  controller.dataOperationBusy ? null : controller.createBackup,
            ),
            CompactButton(
              label: controller.t('settings.restore'),
              onPressed: controller.dataOperationBusy
                  ? null
                  : () async {
                      final directory = await getDirectoryPath();
                      if (directory == null || !context.mounted) return;
                      final confirmed = await showDialog<bool>(
                          context: context,
                          builder: (ctx) => AlertDialog(
                                title: Text(controller.t('settings.restore')),
                                content: Text(
                                    controller.t('settings.restoreConfirm')),
                                actions: [
                                  TextButton(
                                      onPressed: () =>
                                          Navigator.of(ctx).pop(false),
                                      child:
                                          Text(controller.t('common.cancel'))),
                                  FilledButton(
                                      onPressed: () =>
                                          Navigator.of(ctx).pop(true),
                                      child:
                                          Text(controller.t('common.confirm'))),
                                ],
                              ));
                      if (confirmed == true)
                        await controller.restoreBackup(Directory(directory));
                    },
            ),
          ],
        ),
        if (controller.hasPrivateLegacy) ...[
          const SizedBox(height: 10),
          Text(studioText(
              controller.settings.language,
              '旧私密工具内容已冻结，不自动打开或备份。',
              'Old private tool data is frozen, not automatically opened or backed up.',
              '旧プライベートツールのデータは固定され、自動で開いたりバックアップしたりしません。')),
          CompactButton(
              label: studioText(controller.settings.language, '另存旧工具会话',
                  'Export old private sessions', '旧セッションを書出'),
              onPressed: () async {
                final frozen = controller.exportPrivateLegacy();
                final ok = await showDialog<bool>(
                    context: context,
                    builder: (ctx) => AlertDialog(
                            title: Text(studioText(
                                controller.settings.language,
                                '另存含隐私的旧会话？',
                                'Export old private sessions?',
                                '旧プライベートセッションを書き出しますか？')),
                            content: Text(studioText(
                                controller.settings.language,
                                '可能含旧代码、请求、翻译、诊断或变量值。仅另存明确选择的新本地文件。',
                                'May contain old code, translation, diagnostics or variable values. Saves only to a new local file you choose.',
                                '旧コード・翻訳・診断・変数値を含む可能性があります。選んだ新規ローカルファイルにのみ保存します。')),
                            actions: [
                              TextButton(
                                  onPressed: () => Navigator.pop(ctx, false),
                                  child: Text(controller.t('common.cancel'))),
                              FilledButton(
                                  onPressed: () => Navigator.pop(ctx, true),
                                  child: Text(controller.t('common.confirm')))
                            ]));
                if (ok != true || !context.mounted) return;
                final selected = await getSaveLocation(
                    suggestedName: 'MooTool-private-legacy.json');
                if (selected == null) return;
                try {
                  final file = File(selected.path);
                  await file.create(exclusive: true);
                  if (!Platform.isWindows) {
                    final mode =
                        await Process.run('/bin/chmod', ['600', file.path]);
                    if (mode.exitCode != 0)
                      throw const FormatException('Permission failed');
                  }
                  await file.writeAsString(frozen, flush: true);
                  controller.dataNotice = studioText(
                      controller.settings.language,
                      '已保存新副本',
                      'New copy saved',
                      '新規コピーを保存');
                } catch (_) {
                  controller.dataNotice = studioText(
                      controller.settings.language,
                      '请选择新文件名',
                      'Choose a new filename',
                      '新しいファイル名を選択');
                }
                controller.refresh();
              }),
        ],
        if (controller.lastBackupPath != null)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: SelectableText(
              controller.lastBackupPath!,
              style: const TextStyle(fontSize: 12),
            ),
          ),
        if (controller.dataOperationBusy)
          const LinearProgressIndicator(minHeight: 2),
        if (controller.lastRecoveryPath != null)
          Padding(
              padding: const EdgeInsets.only(top: 8),
              child: SelectableText(
                  '${controller.t('settings.restoreRecovery')}\n${controller.lastRecoveryPath}',
                  style: const TextStyle(fontSize: 12))),
        if (controller.dataNotice.isNotEmpty)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Text(controller.dataNotice),
          ),
      ],
    );
  }

  Widget _vault() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _field(
          'settings.gitRemote',
          controller.settings.gitRemote,
          (value) => controller.settings.gitRemote = value,
        ),
        _field(
          'settings.gitUser',
          controller.settings.gitUser,
          (value) => controller.settings.gitUser = value,
        ),
        Text(studioText(
            controller.settings.language,
            '远程 Git 未启用，不需要保存访问令牌。',
            'Remote Git is disabled; no access token is needed or stored.',
            'リモート Git は無効です。アクセストークンの保存は不要です。')),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(controller.t('settings.gitAutoCommit')),
          value: controller.settings.gitAutoCommit,
          subtitle: Text(studioText(controller.settings.language, '当前仅支持显式本地提交',
              'Explicit local commits only for now', '現在は明示的なローカルコミットのみ')),
          onChanged: null,
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(controller.t('settings.gitAutoPull')),
          value: controller.settings.gitAutoPull,
          subtitle: Text(studioText(
              controller.settings.language,
              '远程自动拉取等待可信凭据与同步机制',
              'Remote automation is pending credential and sync verification',
              'リモート自動取得は今後の検証待ち')),
          onChanged: null,
        ),
      ],
    );
  }

  Widget _runtime() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _field(
          'settings.javaPath',
          controller.settings.javaPath,
          (value) => controller.settings.javaPath = value,
        ),
        _field(
          'settings.groovyPath',
          controller.settings.groovyPath,
          (value) => controller.settings.groovyPath = value,
        ),
        _field(
          'settings.pythonPath',
          controller.settings.pythonPath,
          (value) => controller.settings.pythonPath = value,
        ),
        _field(
          'settings.nodePath',
          controller.settings.nodePath,
          (value) => controller.settings.nodePath = value,
        ),
        CompactButton(
          label: controller.t('runtime.detect'),
          onPressed: () => controller.detectRuntimes(),
        ),
      ],
    );
  }

  Widget _tools() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _field(
          'settings.qrSize',
          '${controller.settings.qrSize}',
          (value) => controller.settings.qrSize =
              int.tryParse(value) ?? controller.settings.qrSize,
        ),
        _field(
          'settings.qrLevel',
          controller.settings.qrLevel,
          (value) => controller.settings.qrLevel = value,
        ),
        _field(
          'settings.randomLength',
          '${controller.settings.randomLength}',
          (value) => controller.settings.randomLength =
              int.tryParse(value) ?? controller.settings.randomLength,
        ),
        _field(
          'settings.exportDirectory',
          controller.settings.exportDirectory,
          (value) => controller.settings.exportDirectory = value,
        ),
        _field(
          'settings.defaultTranslator',
          controller.settings.defaultTranslator,
          (value) => controller.settings.defaultTranslator = value,
        ),
      ],
    );
  }

  Widget _shortcuts() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(controller.t('settings.shortcutSearch')),
        const SizedBox(height: 8),
        const Text('⌘/Ctrl + K'),
        const SizedBox(height: 16),
        Text(controller.t('settings.shortcutSettings')),
        const SizedBox(height: 8),
        const Text('⌘/Ctrl + ,'),
        const SizedBox(height: 16),
        Text(
          controller.t('settings.shortcutHelp'),
          style: const TextStyle(fontSize: 12),
        ),
      ],
    );
  }

  Widget _about(BuildContext context, tokens) {
    final executable = File(Platform.resolvedExecutable);
    final nativeNotices = File(Platform.isMacOS
        ? '${executable.parent.parent.path}/Resources/pdf-helper-licenses/TRANSITIVE-NOTICES.txt'
        : '${executable.parent.path}/pdf-helper-licenses/TRANSITIVE-NOTICES.txt');
    String local(String zh, String en, String ja) =>
        studioText(controller.settings.language, zh, en, ja);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Image.asset('assets/brand/mootool-logo.png', width: 52, height: 52),
        const SizedBox(height: 12),
        Text(
          Product.displayName,
          style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w600),
        ),
        Text('v${Product.version}+${Product.buildNumber}'),
        const SizedBox(height: 12),
        Text(controller.t('settings.about.independent')),
        TextButton.icon(
          onPressed: () => controller.openSettings('aboutProject'),
          icon: const Icon(Icons.info_outline, size: 18),
          label: Text(
            studioText(
              controller.settings.language,
              '项目介绍、贡献者与赞助',
              'Project, contributors and sponsorship',
              'プロジェクト・貢献者・支援',
            ),
          ),
        ),
        TextButton.icon(
          onPressed: () => showLicensePage(
              context: context,
              applicationName: Product.displayName,
              applicationVersion: Product.version),
          icon: const Icon(Icons.article_outlined, size: 18),
          label: Text(local(
              '开源许可（Flutter 与 Dart）',
              'Open-source licenses (Flutter and Dart)',
              'オープンソースライセンス（Flutter・Dart）')),
        ),
        TextButton.icon(
          onPressed: nativeNotices.existsSync()
              ? () async {
                  var opened = false;
                  try {
                    opened = await launchUrl(Uri.file(nativeNotices.path),
                        mode: LaunchMode.externalApplication);
                  } catch (_) {}
                  if (!opened && context.mounted)
                    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
                        content: Text(local(
                            '无法打开本地许可文本',
                            'Could not open the local notices',
                            'ローカル通知を開けません'))));
                }
              : null,
          icon: const Icon(Icons.description_outlined, size: 18),
          label: Text(local('本地助手第三方许可', 'Native helper third-party notices',
              'ネイティブ補助の第三者ライセンス')),
        ),
        Text(
          Product.applicationId,
          style: TextStyle(color: tokens.textSecondary, fontSize: 12),
        ),
        const SizedBox(height: 12),
        Text(controller.t('settings.updateUnsignedHint')),
        if (controller.updateNotice.isNotEmpty) ...[
          const SizedBox(height: 8),
          Text(controller.updateNotice, style: const TextStyle(fontSize: 12)),
        ],
        const SizedBox(height: 12),
        FilledButton(
          onPressed: controller.trustedUpdatesConfigured
              ? () => controller.checkForUpdates()
              : null,
          child: Text(controller.t('settings.updateCheck')),
        ),
      ],
    );
  }

  Widget _field(
    String labelKey,
    String value,
    ValueChanged<String> onChanged, {
    bool obscure = false,
  }) {
    final label =
        labelKey.startsWith('settings.') || labelKey.startsWith('runtime.')
            ? controller.t(labelKey)
            : labelKey;
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: BoundTextField(
        obscureText: obscure,
        value: value,
        decoration: InputDecoration(isDense: true, labelText: label),
        onChanged: (next) {
          onChanged(next);
          controller.scheduleSave();
        },
      ),
    );
  }

  void _set(VoidCallback action) {
    action();
    controller.scheduleSave();
    controller.applyDesktopPolicy();
    controller.refresh();
  }
}
