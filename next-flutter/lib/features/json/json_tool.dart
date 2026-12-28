import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:file_selector/file_selector.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../app/app_controller.dart';
import '../../core/editor/find_replace.dart';
import '../../core/storage/document_vault.dart';
import '../../design/theme.dart';
import '../../design/quiet_canvas.dart';
import '../../design/surfaces.dart';
import '../../design/studio.dart';
import '../../design/widgets.dart';
import 'json_engine.dart';

class JsonToolPage extends StatelessWidget {
  const JsonToolPage({super.key, required this.controller});
  final AppController controller;

  @override
  Widget build(BuildContext context) {
    final session = controller.json;
    final tokens = tokensOf(context);
    return Shortcuts(
      shortcuts: {
        LogicalKeySet(LogicalKeyboardKey.meta, LogicalKeyboardKey.keyF):
            const _FindIntent(),
        LogicalKeySet(LogicalKeyboardKey.control, LogicalKeyboardKey.keyF):
            const _FindIntent(),
        LogicalKeySet(LogicalKeyboardKey.meta, LogicalKeyboardKey.keyS):
            const _SaveIntent(),
        LogicalKeySet(LogicalKeyboardKey.control, LogicalKeyboardKey.keyS):
            const _SaveIntent(),
        LogicalKeySet(LogicalKeyboardKey.meta, LogicalKeyboardKey.shift,
            LogicalKeyboardKey.keyF): const _FormatIntent(),
        LogicalKeySet(LogicalKeyboardKey.meta, LogicalKeyboardKey.enter):
            const _FormatIntent(),
        LogicalKeySet(LogicalKeyboardKey.control, LogicalKeyboardKey.enter):
            const _FormatIntent(),
      },
      child: Actions(
        actions: {
          _FindIntent: CallbackAction<_FindIntent>(onInvoke: (_) {
            session.findOpen = !session.findOpen;
            controller.refresh();
            return null;
          }),
          _SaveIntent: CallbackAction<_SaveIntent>(onInvoke: (_) {
            controller.saveJsonDocument();
            return null;
          }),
          _FormatIntent: CallbackAction<_FormatIntent>(onInvoke: (_) {
            controller.previewJson();
            return null;
          }),
        },
        child: LayoutBuilder(builder: (context, box) {
          final compact = box.maxWidth < 1030;
          return Column(
            children: [
              _toolbar(context, tokens, compact),
              if (session.findOpen) _findBar(tokens),
              Expanded(
                child: LayoutBuilder(builder: (context, c) {
                  final result = session.outputBody.isNotEmpty ||
                      controller.canApplyJsonPreview;
                  final showVault = session.vaultOpen && c.maxWidth >= 850;
                  final showInspector =
                      session.inspectorOpen && !result && c.maxWidth >= 1030;
                  final editor = MooCodeEditor(
                    key: const ValueKey('json-source-editor'),
                    document: session.document,
                    documentIdentity: session.documentId,
                    onViewChanged: controller.scheduleSave,
                    motif: QuietMotif.sprig,
                    wrap: session.wrap,
                    fontSize: controller.settings.editorFontSize,
                    onChanged: (value) {
                      session.notice =
                          controller.jsonEngine.validate(value).message;
                      controller.scheduleSave();
                      controller.refresh();
                    },
                  );
                  return Row(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        if (showVault) ...[
                          SizedBox(
                              width: session.vaultWidth
                                  .clamp(180.0, 260.0)
                                  .toDouble(),
                              child:
                                  QuietPanel(child: _vault(tokens, compact))),
                          const SizedBox(width: 10),
                        ],
                        Expanded(
                            child: LayoutBuilder(builder: (context, inner) {
                          if (!result) return editor;
                          return inner.maxWidth >= 700
                              ? Row(children: [
                                  Expanded(child: editor),
                                  const SizedBox(width: 12),
                                  Expanded(child: _output(tokens))
                                ])
                              : Column(children: [
                                  Expanded(child: editor),
                                  const SizedBox(height: 10),
                                  Expanded(child: _output(tokens))
                                ]);
                        })),
                        if (showInspector) ...[
                          const SizedBox(width: 10),
                          SizedBox(
                              width: session.inspectorWidth
                                  .clamp(240.0, 320.0)
                                  .toDouble(),
                              child: QuietPanel(child: _inspector(tokens))),
                        ],
                      ]);
                }),
              ),
              _status(tokens),
              if (session.pathPickerOpen) _pathPicker(tokens),
              if (session.historyOpen) _history(context, tokens),
            ],
          );
        }),
      ),
    );
  }

  Widget _toolbar(BuildContext context, tokens, bool compact) {
    final session = controller.json;
    final language = controller.settings.language;
    String local(String zh, String en, String ja) =>
        studioText(language, zh, en, ja);
    void pane(bool vault) {
      if (compact || (!vault && session.outputBody.isNotEmpty)) {
        showDialog<void>(
            context: context,
            builder: (ctx) => Dialog(
                  shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(24)),
                  child: SizedBox(
                      width: 380,
                      height: 540,
                      child: Column(children: [
                        Padding(
                            padding: const EdgeInsets.fromLTRB(16, 8, 8, 0),
                            child: Row(children: [
                              Expanded(
                                  child: Text(
                                      vault
                                          ? local('文档库', 'Library', 'ライブラリ')
                                          : local('检查器', 'Inspector', 'インスペクタ'),
                                      style:
                                          Theme.of(ctx).textTheme.titleMedium)),
                              IconButton(
                                  tooltip: controller.t('common.close'),
                                  onPressed: () => Navigator.of(ctx).pop(),
                                  icon: const Icon(Icons.close)),
                            ])),
                        Expanded(
                            child: AnimatedBuilder(
                                animation: controller,
                                builder: (_, __) => vault
                                    ? _vault(tokens, true)
                                    : _inspector(tokens))),
                      ])),
                ));
      } else {
        if (vault) {
          session.vaultOpen = !session.vaultOpen;
        } else {
          session.inspectorOpen = !session.inspectorOpen;
        }
        controller.scheduleSave();
        controller.refresh();
      }
    }

    return FrostSurface(
        child: Material(
      color: appearanceOf(context).frostedSurfaces
          ? tokens.toolbar.withValues(alpha: .85)
          : tokens.toolbar,
      borderRadius: BorderRadius.circular(16),
      child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
          child: Wrap(
            spacing: 8,
            runSpacing: 8,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Text('JSON',
                  style: Theme.of(context)
                      .textTheme
                      .titleLarge
                      ?.copyWith(fontWeight: FontWeight.w700)),
              const SizedBox(width: 8),
              CompactButton(
                  label: controller.t('json.action.format'),
                  icon: Icons.auto_fix_high,
                  primary: !controller.canApplyJsonPreview,
                  onPressed: () => controller.previewJson()),
              CompactButton(
                  label: controller.t('json.action.compress'),
                  icon: Icons.compress,
                  onPressed: () => controller.previewJson(compact: true)),
              CompactButton(
                  label: controller.t('json.action.find'),
                  icon: Icons.search,
                  onPressed: () {
                    session.findOpen = !session.findOpen;
                    controller.refresh();
                  }),
              CompactButton(
                  label: local('文档库', 'Library', 'ライブラリ'),
                  icon: Icons.folder_outlined,
                  onPressed: () => pane(true)),
              CompactButton(
                  label: local('检查器', 'Inspector', 'インスペクタ'),
                  icon: Icons.view_sidebar_outlined,
                  onPressed: () => pane(false)),
              PopupMenuButton<String>(
                tooltip: controller.t('json.action.more'),
                shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(16)),
                icon: const Icon(Icons.more_horiz),
                onSelected: (action) {
                  switch (action) {
                    case 'copy':
                      controller.copyJson();
                      break;
                    case 'import':
                      _import();
                      break;
                    case 'export':
                      _export();
                      break;
                    case 'history':
                      session.historyOpen = !session.historyOpen;
                      controller.refresh();
                      break;
                    case 'wrap':
                      session.wrap = !session.wrap;
                      controller.scheduleSave();
                      controller.refresh();
                      break;
                    case 'clear':
                      controller.clearJson();
                      controller.clearJsonPreview();
                      break;
                  }
                },
                itemBuilder: (_) => [
                  for (final item in [
                    ('copy', controller.t('json.action.copy')),
                    ('import', controller.t('json.action.import')),
                    ('export', controller.t('json.action.export')),
                    ('history', controller.t('json.action.history')),
                    (
                      'wrap',
                      controller.t(session.wrap
                          ? 'json.action.wrap'
                          : 'json.action.nowrap')
                    ),
                    ('clear', controller.t('json.action.clear')),
                  ])
                    PopupMenuItem(value: item.$1, child: Text(item.$2)),
                ],
              ),
            ],
          )),
    ));
  }

  Widget _findBar(tokens) {
    final session = controller.json;
    final matches = findAllMatches(
        session.document.text, session.findQuery, session.findOptions);
    return Material(
      color: tokens.toolbar,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(8, 0, 8, 8),
        child: Wrap(
            spacing: 8,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              SizedBox(
                width: 180,
                child: BoundTextField(
                  key: ValueKey('json-find-${session.documentId}'),
                  value: session.findQuery,
                  decoration: InputDecoration(
                      isDense: true,
                      labelText: controller.t('findReplace.find')),
                  onChanged: (value) {
                    session.findQuery = value;
                    controller.refresh();
                  },
                ),
              ),
              SizedBox(
                width: 160,
                child: BoundTextField(
                  key: ValueKey('json-replace-${session.documentId}'),
                  value: session.replaceText,
                  decoration: InputDecoration(
                      isDense: true,
                      labelText: controller.t('findReplace.replace')),
                  onChanged: (value) => session.replaceText = value,
                ),
              ),
              FilterChip(
                  label: Text(controller.t('findReplace.matchCase')),
                  selected: session.findOptions.matchCase,
                  onSelected: (value) {
                    session.findOptions =
                        session.findOptions.copyWith(matchCase: value);
                    controller.refresh();
                  }),
              FilterChip(
                  label: Text(controller.t('findReplace.wholeWord')),
                  selected: session.findOptions.wholeWord,
                  onSelected: (value) {
                    session.findOptions =
                        session.findOptions.copyWith(wholeWord: value);
                    controller.refresh();
                  }),
              FilterChip(
                  label: Text(controller.t('findReplace.regex')),
                  selected: session.findOptions.regex,
                  onSelected: (value) {
                    session.findOptions =
                        session.findOptions.copyWith(regex: value);
                    controller.refresh();
                  }),
              Text(
                  '${controller.t('findReplace.foundPrefix')} ${matches.length}'),
              CompactButton(
                  label: controller.t('findReplace.next'),
                  onPressed: () {
                    final match = findNextMatch(
                        session.document.text,
                        session.findQuery,
                        session.findOptions,
                        session.document.selectionEnd,
                        forward: true);
                    if (match != null)
                      session.document
                          .restoreView(start: match.start, end: match.end);
                    controller.refresh();
                  }),
              CompactButton(
                  label: controller.t('findReplace.replace'),
                  onPressed: () {
                    final range = session.document.selection;
                    final result = replaceCurrentMatch(
                        content: session.document.text,
                        query: session.findQuery,
                        replaceWith: session.replaceText,
                        options: session.findOptions,
                        selection: FindMatch(range.start, range.end));
                    if (result.replaced)
                      controller.setJsonText(result.content,
                          selectionStart: result.match?.start,
                          selectionEnd: result.match?.end);
                  }),
              CompactButton(
                  label: controller.t('findReplace.replaceAll'),
                  onPressed: () {
                    final result = replaceAllMatches(
                        session.document.text,
                        session.findQuery,
                        session.replaceText,
                        session.findOptions);
                    controller.setJsonText(result.content);
                  }),
            ]),
      ),
    );
  }

  Widget _vault(tokens, bool compact) =>
      Builder(builder: (context) => _vaultContent(context, tokens));
  Widget _vaultContent(BuildContext context, tokens) {
    final prefs = controller.jsonVaultPrefs;
    final nodes = controller.vault.tree('json',
        sort: prefs.sort,
        query: prefs.query,
        includeContent: prefs.includeContent);
    return Material(
      color: tokens.sidebar,
      child: Column(
        children: [
          Padding(
            padding: const EdgeInsets.all(8),
            child: BoundTextField(
              value: prefs.query,
              decoration: InputDecoration(
                  isDense: true, hintText: controller.t('json.vault.search')),
              onChanged: (value) {
                prefs.query = value;
                controller.refresh();
              },
            ),
          ),
          CheckboxListTile(
            dense: true,
            title: Text(controller.t('json.vault.searchContent')),
            value: prefs.includeContent,
            onChanged: (value) {
              prefs.includeContent = value ?? true;
              controller.refresh();
            },
          ),
          Wrap(spacing: 4, children: [
            CompactButton(
                label: controller.t('json.vault.new'),
                onPressed: () => controller.newBlankJson()),
            CompactButton(
                label: controller.t('json.vault.newFolder'),
                onPressed: () => _nameDialog(context, null)),
            CompactButton(
                label: controller.t('json.vault.save'),
                onPressed: controller.saveJsonDocument),
          ]),
          Expanded(
            child: nodes.isEmpty
                ? Center(
                    child: Text(controller.t('json.vault.empty'),
                        style: TextStyle(
                            color: tokens.textSecondary, fontSize: 12)))
                : ListView(children: [
                    for (final node in _flatten(nodes, 0, prefs.expanded))
                      _vaultRow(context, node, tokens)
                  ]),
          ),
        ],
      ),
    );
  }

  List<({VaultNode node, int depth})> _flatten(
      List<VaultNode> nodes, int depth, Set<String> expanded) {
    final rows = <({VaultNode node, int depth})>[];
    for (final node in nodes) {
      rows.add((node: node, depth: depth));
      if (node.isFolder && expanded.contains(node.id)) {
        rows.addAll(_flatten(node.children, depth + 1, expanded));
      }
    }
    return rows;
  }

  Widget _vaultRow(
      BuildContext context, ({VaultNode node, int depth}) row, tokens) {
    final selected = controller.jsonVaultPrefs.selectedEntryId == row.node.id;
    return InkWell(
      onTap: () {
        if (row.node.isFolder) {
          final expanded = controller.jsonVaultPrefs.expanded;
          if (!expanded.add(row.node.id)) expanded.remove(row.node.id);
          controller.refresh();
        } else {
          controller.openJsonDocument(row.node.id);
        }
      },
      onSecondaryTapDown: (details) =>
          _vaultMenu(context, row.node, details.globalPosition),
      child: Container(
        color: selected ? tokens.accent.withValues(alpha: 0.12) : null,
        padding: EdgeInsets.fromLTRB(8.0 + row.depth * 12, 6, 8, 6),
        child: Row(children: [
          Icon(row.node.isFolder ? Icons.folder_outlined : Icons.data_object,
              size: 14, color: tokens.textSecondary),
          const SizedBox(width: 6),
          Expanded(
              child: Text(row.node.title,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 12))),
        ]),
      ),
    );
  }

  Future<void> _nameDialog(BuildContext context, VaultNode? node) async {
    var name = node?.title ?? '';
    final value = await showDialog<String>(
        context: context,
        builder: (ctx) => AlertDialog(
              title: Text(controller
                  .t(node == null ? 'json.vault.newFolder' : 'common.rename')),
              content: TextFormField(
                  initialValue: name,
                  autofocus: true,
                  onChanged: (v) => name = v,
                  onFieldSubmitted: (v) => Navigator.of(ctx).pop(v)),
              actions: [
                TextButton(
                    onPressed: () => Navigator.of(ctx).pop(),
                    child: Text(controller.t('common.cancel'))),
                FilledButton(
                    onPressed: () => Navigator.of(ctx).pop(name),
                    child: Text(controller.t('common.confirm')))
              ],
            ));
    if (value == null) return;
    try {
      if (node == null) {
        controller.createJsonFolder(name: DocumentVault.validName(value));
      } else {
        controller.renameVaultEntry(node.id, value);
      }
    } catch (error) {
      controller.json.notice = error.toString();
      controller.refresh();
    }
  }

  Future<void> _vaultMenu(
      BuildContext context, VaultNode node, Offset position) async {
    final overlay = Overlay.of(context).context.findRenderObject() as RenderBox;
    final point = overlay.globalToLocal(position);
    final choice = await showMenu<String>(
        context: context,
        position: RelativeRect.fromSize(point & const Size(1, 1), overlay.size),
        items: [
          if (node.isFolder)
            PopupMenuItem(
                value: 'new', child: Text(controller.t('json.vault.new'))),
          if (!node.isFolder)
            PopupMenuItem(
                value: 'duplicate',
                child: Text(controller.t('json.vault.duplicate'))),
          PopupMenuItem(
              value: 'rename', child: Text(controller.t('common.rename'))),
        ]);
    if (!context.mounted) return;
    try {
      if (choice == 'new') {
        controller.newBlankJson(parent: node.id);
      } else if (choice == 'duplicate') {
        if (controller.json.documentId == node.id)
          controller.saveJsonDocument();
        controller.duplicateVaultEntry(node.id);
      } else if (choice == 'rename') {
        await _nameDialog(context, node);
      }
    } catch (error) {
      controller.json.notice = error.toString();
      controller.refresh();
    }
  }

  Widget _inspector(tokens) =>
      Builder(builder: (context) => _inspectorContent(context, tokens));
  Widget _inspectorContent(BuildContext context, tokens) {
    final session = controller.json;
    final options = session.formatOptions;
    return Material(
      color: tokens.surface,
      child: ListView(
        padding: const EdgeInsets.all(12),
        children: [
          Text(controller.t('json.panel.jsonPath'),
              style: const TextStyle(fontWeight: FontWeight.w600)),
          BoundTextField(
              key: ValueKey('json-path-${session.documentId}'),
              value: session.jsonPath,
              decoration: InputDecoration(
                  hintText: controller.t('json.path.placeholder')),
              onChanged: (value) {
                session.jsonPath = value;
                controller.scheduleSave();
              }),
          Wrap(spacing: 6, children: [
            CompactButton(
                label: controller.t('json.path.query'),
                primary: true,
                onPressed: controller.queryJsonPath),
            CompactButton(
                label: controller.t('json.path.pick'),
                onPressed: () {
                  session.pathPickerOpen = true;
                  controller.refresh();
                }),
          ]),
          const SizedBox(height: 16),
          Text(controller.t('json.panel.format'),
              style: const TextStyle(fontWeight: FontWeight.w600)),
          DropdownButton<int>(
            value: options.spaces,
            items: const [
              DropdownMenuItem(value: 2, child: Text('2')),
              DropdownMenuItem(value: 4, child: Text('4'))
            ],
            onChanged: (value) {
              controller.updateJsonFormatOptions(
                  options.copyWith(spaces: value ?? 2));
            },
          ),
          CheckboxListTile(
              dense: true,
              title: Text(controller.t('json.format.sortKeys')),
              value: options.sortKeys,
              onChanged: (value) {
                controller
                    .updateJsonFormatOptions(options.copyWith(sortKeys: value));
              }),
          CheckboxListTile(
              dense: true,
              title: Text(controller.t('json.format.ignoreCase')),
              value: options.ignoreCase,
              onChanged: (value) {
                controller.updateJsonFormatOptions(
                    options.copyWith(ignoreCase: value));
              }),
          CheckboxListTile(
              dense: true,
              title: Text(controller.t('json.format.duplicateKeys')),
              value: options.checkDuplicateKeys,
              onChanged: (value) {
                controller.updateJsonFormatOptions(
                    options.copyWith(checkDuplicateKeys: value));
              }),
          CompactButton(
              label: controller.t('json.format.apply'),
              primary: true,
              onPressed: () => controller.previewJson(advanced: true)),
          const SizedBox(height: 16),
          Text(controller.t('json.panel.convert'),
              style: const TextStyle(fontWeight: FontWeight.w600)),
          Wrap(spacing: 6, runSpacing: 6, children: [
            CompactButton(
                label: controller.t('json.action.jsonToXml'),
                onPressed: () => controller.convertJson(
                    controller.t('json.action.jsonToXml'),
                    controller.jsonEngine.jsonToXml)),
            CompactButton(
                label: controller.t('json.action.xmlToJson'),
                onPressed: () => _promptConvert(
                    context,
                    controller.t('json.action.xmlToJson'),
                    controller.jsonEngine.xmlToJson)),
            CompactButton(
                label: controller.t('json.action.beanToJson'),
                onPressed: () => _promptConvert(
                    context,
                    controller.t('json.action.beanToJson'),
                    controller.jsonEngine.javaBeanToJson)),
            CompactButton(
                label: controller.t('json.action.jsonToBean'),
                onPressed: () => controller.convertJson(
                    controller.t('json.action.jsonToBean'),
                    (input) => controller.jsonEngine.jsonToJavaBean(input,
                        rootClassName: session.className))),
            CompactButton(
                label: controller.t('json.action.swap'),
                onPressed: () => controller.convertJson(
                    controller.t('json.action.swap'),
                    controller.jsonEngine.swapKeysAndValues)),
            CompactButton(
                label: controller.t('json.action.escape'),
                onPressed: () => controller.previewJsonTransformation(
                    controller.t('json.action.escape'),
                    controller.jsonEngine.escapeJsonString)),
            CompactButton(
                label: controller.t('json.action.unescape'),
                onPressed: () => controller.previewJsonTransformation(
                    controller.t('json.action.unescape'),
                    controller.jsonEngine.unescapeJsonString)),
            CompactButton(
                label: controller.t('json.action.escapeText'),
                onPressed: () => controller.previewJsonTransformation(
                    controller.t('json.action.escapeText'),
                    controller.jsonEngine.escapeJavaString)),
            CompactButton(
                label: controller.t('json.action.unescapeText'),
                onPressed: () => controller.previewJsonTransformation(
                    controller.t('json.action.unescapeText'),
                    controller.jsonEngine.unescapeJsonText)),
          ]),
          BoundTextField(
              key: ValueKey('json-class-${session.documentId}'),
              value: session.className,
              decoration: InputDecoration(
                  labelText: controller.t('json.dialog.className')),
              onChanged: (value) {
                session.className = value;
                controller.scheduleSave();
              }),
          const SizedBox(height: 16),
        ],
      ),
    );
  }

  Widget _status(tokens) {
    final status =
        controller.jsonEngine.validate(controller.json.document.text);
    return Material(
      color: tokens.toolbar,
      child: SizedBox(
        height: 26,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 10),
          child: Row(children: [
            Icon(
                status.kind == 'error'
                    ? Icons.error_outline
                    : Icons.check_circle_outline,
                size: 14,
                color: status.kind == 'error' ? Colors.red : tokens.accent),
            const SizedBox(width: 6),
            Expanded(
                child: Text(
                    controller.json.notice.isEmpty
                        ? status.message
                        : controller.json.notice,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 11))),
            Text(controller.json.document.dirty ? '•' : '',
                style: TextStyle(color: tokens.textSecondary)),
          ]),
        ),
      ),
    );
  }

  Widget _output(tokens) {
    final session = controller.json;
    final language = controller.settings.language;
    String local(String zh, String en, String ja) =>
        studioText(language, zh, en, ja);
    return QuietPanel(
        motif: QuietMotif.moth,
        child:
            Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              child: Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    Text(session.outputTitle,
                        style: const TextStyle(fontWeight: FontWeight.w600)),
                    CompactButton(
                        label: local('复制结果', 'Copy result', '結果をコピー'),
                        icon: Icons.copy_outlined,
                        onPressed: () => Clipboard.setData(
                            ClipboardData(text: session.outputBody))),
                    if (session.previewSource != null ||
                        controller.canApplyJsonPreview)
                      CompactButton(
                          label: local('应用到原文', 'Apply to input', '入力に適用'),
                          icon: Icons.check,
                          primary: true,
                          onPressed: controller.canApplyJsonPreview
                              ? controller.applyJsonPreview
                              : null),
                    IconButton(
                        tooltip: controller.t('common.close'),
                        icon: const Icon(Icons.close, size: 16),
                        onPressed: controller.clearJsonPreview),
                  ])),
          const Divider(),
          Expanded(
              child: SingleChildScrollView(
                  padding: const EdgeInsets.all(14),
                  child: SelectableText.rich(
                      _outputSyntax(tokens, session.outputBody),
                      style: TextStyle(
                          fontFamily: 'monospace',
                          fontSize: controller.settings.editorFontSize,
                          height: 1.5,
                          color: tokens.textPrimary)))),
          Padding(
              padding: const EdgeInsets.all(10),
              child: Text(
                  local('输出预览 · 原文保持不变', 'Result preview · input unchanged',
                      '結果プレビュー · 入力は変更されません'),
                  style: TextStyle(fontSize: 11, color: tokens.textSecondary))),
        ]));
  }

  TextSpan _outputSyntax(MooTokens tokens, String value) {
    final session = controller.json;
    if (value.length > 64 * 1024 ||
        (session.outputTitle != controller.t('json.action.format') &&
            session.outputTitle != controller.t('json.action.compress'))) {
      return TextSpan(text: value);
    }
    final dark = tokens.surface.computeLuminance() < .45;
    final pattern =
        RegExp(r'"(?:\\.|[^"\\])*"|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?');
    final spans = <TextSpan>[];
    var start = 0;
    for (final match in pattern.allMatches(value)) {
      if (spans.length > 8_000) return TextSpan(text: value);
      if (match.start > start)
        spans.add(TextSpan(text: value.substring(start, match.start)));
      final token = match.group(0)!;
      var cursor = match.end;
      while (cursor < value.length &&
          const [9, 10, 13, 32].contains(value.codeUnitAt(cursor))) {
        cursor++;
      }
      final key = token.startsWith('"') &&
          cursor < value.length &&
          value[cursor] == ':';
      final color = key
          ? (dark ? const Color(0xFFCBD8EE) : const Color(0xFF284D70))
          : token.startsWith('"')
              ? (dark ? const Color(0xFFB6DDA9) : const Color(0xFF376340))
              : tokens.accent;
      spans.add(TextSpan(text: token, style: TextStyle(color: color)));
      start = match.end;
    }
    if (start < value.length) spans.add(TextSpan(text: value.substring(start)));
    return TextSpan(children: spans);
  }

  Widget _pathPicker(tokens) {
    List<JsonPathEntry> entries = const [];
    try {
      entries = controller.jsonPath.list(controller.json.document.text);
    } catch (_) {}
    return Material(
      color: tokens.surface,
      child: SizedBox(
        height: 220,
        child: ListView(
          children: [
            for (final entry in entries)
              ListTile(
                dense: true,
                contentPadding:
                    EdgeInsets.only(left: 12.0 + entry.depth * 12, right: 12),
                title: Text(entry.label,
                    style:
                        const TextStyle(fontFamily: 'monospace', fontSize: 12)),
                subtitle:
                    Text(entry.path, style: const TextStyle(fontSize: 10)),
                onTap: () => controller.applyJsonPath(entry.path),
              ),
          ],
        ),
      ),
    );
  }

  Widget _history(BuildContext context, tokens) {
    final items = controller.histories.where((item) => item.toolId == 'json');
    return Material(
      child: SizedBox(
        height: 160,
        child: ListView(
          children: [
            for (final item in items)
              ListTile(
                dense: true,
                title: Text(item.title),
                subtitle: Text(item.at.toLocal().toString()),
                onTap: () async {
                  final id = controller.json.documentId,
                      revision = controller.json.document.revision;
                  final yes = await showDialog<bool>(
                      context: context,
                      builder: (ctx) => AlertDialog(
                              title: Text(controller.t('json.history.restore')),
                              content: SelectableText(item.input.length > 1024
                                  ? '${item.input.substring(0, 1024)}…'
                                  : item.input),
                              actions: [
                                TextButton(
                                    onPressed: () =>
                                        Navigator.of(ctx).pop(false),
                                    child: Text(controller.t('common.cancel'))),
                                FilledButton(
                                    onPressed: () =>
                                        Navigator.of(ctx).pop(true),
                                    child: Text(controller.t('common.confirm')))
                              ]));
                  if (yes == true &&
                      id == controller.json.documentId &&
                      revision == controller.json.document.revision)
                    controller.restoreHistory(item);
                },
              ),
          ],
        ),
      ),
    );
  }

  Future<void> _import() async {
    final id = controller.json.documentId,
        revision = controller.json.document.revision;
    final file = await openFile(acceptedTypeGroups: [
      const XTypeGroup(label: 'JSON', extensions: ['json', 'txt'])
    ]);
    if (file == null) return;
    try {
      final bytes = BytesBuilder(copy: false);
      await for (final chunk in file.openRead()) {
        if (bytes.length + chunk.length > 10 * 1024 * 1024)
          throw const FormatException('JSON exceeds 10 MiB');
        bytes.add(chunk);
      }
      if (id != controller.json.documentId ||
          revision != controller.json.document.revision)
        throw const FormatException(
            'Source editor changed while selecting file');
      controller.setJsonText(utf8.decode(bytes.takeBytes()));
    } catch (error) {
      controller.json.notice = error.toString();
      controller.refresh();
    }
  }

  Future<void> _export() async {
    final text = controller.json.document.text;
    final path = await getSaveLocation(suggestedName: 'mootool.json');
    if (path == null) return;
    try {
      final output = File(path.path);
      await output.create(exclusive: true);
      await output.writeAsString(text, flush: true);
    } catch (error) {
      controller.json.notice = error.toString();
      controller.refresh();
    }
  }

  Future<void> _promptConvert(BuildContext context, String title,
      String Function(String input) convert) async {
    final id = controller.json.documentId,
        revision = controller.json.document.revision;
    var value = '';
    final source = await showDialog<String>(
        context: context,
        builder: (ctx) => AlertDialog(
              title: Text(title),
              content: SizedBox(
                  width: 560,
                  child: TextFormField(
                      autofocus: true,
                      maxLines: 10,
                      decoration: InputDecoration(
                          hintText: controller.t('tool.io.input')),
                      onChanged: (text) => value = text)),
              actions: [
                TextButton(
                    onPressed: () => Navigator.of(ctx).pop(),
                    child: Text(controller.t('common.cancel'))),
                FilledButton(
                    onPressed: () => Navigator.of(ctx).pop(value),
                    child: Text(controller.t('common.confirm'))),
              ],
            ));
    if (source == null) return;
    if (id != controller.json.documentId ||
        revision != controller.json.document.revision) {
      controller.json.notice = 'Source editor changed before conversion';
      controller.refresh();
      return;
    }
    if (source.length > 10 * 1024 * 1024) {
      controller.json.notice = 'Conversion input exceeds 10 MiB';
      controller.refresh();
      return;
    }
    controller.convertJson(title, convert, source: source);
  }
}

class _FindIntent extends Intent {
  const _FindIntent();
}

class _SaveIntent extends Intent {
  const _SaveIntent();
}

class _FormatIntent extends Intent {
  const _FormatIntent();
}
