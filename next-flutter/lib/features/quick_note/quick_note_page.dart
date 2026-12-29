import 'dart:convert';
import 'dart:io';

import 'package:file_selector/file_selector.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../app/app_controller.dart';
import '../local/editor_find_panel.dart';
import '../../core/storage/document_vault.dart';
import '../../design/theme.dart';
import '../../design/quiet_canvas.dart';
import '../../design/widgets.dart';
import '../local/vault_git_dialog.dart';
import '../../design/surfaces.dart';
import 'markdown_preview.dart';
import 'note_frontmatter.dart';
import 'quick_replace.dart';

class QuickNotePage extends StatelessWidget {
  const QuickNotePage({super.key, required this.controller});
  final AppController controller;

  @override
  Widget build(BuildContext context) {
    final session = controller.note;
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
        LogicalKeySet(LogicalKeyboardKey.meta, LogicalKeyboardKey.keyZ):
            const UndoIntent(),
        LogicalKeySet(LogicalKeyboardKey.control, LogicalKeyboardKey.keyZ):
            const UndoIntent(),
      },
      child: Actions(
        actions: {
          _FindIntent: CallbackAction<_FindIntent>(onInvoke: (_) {
            session.findOpen = !session.findOpen;
            controller.refresh();
            return null;
          }),
          _SaveIntent: CallbackAction<_SaveIntent>(onInvoke: (_) {
            controller.saveNoteDocument();
            return null;
          }),
        },
        child: LayoutBuilder(builder: (context, constraints) {
          final compact = constraints.maxWidth < 1040;
          return Column(
            children: [
              _toolbar(context, tokens, compact),
              if (session.findOpen) _findBar(tokens),
              const SizedBox(height: 8),
              Expanded(
                  child: Row(children: [
                if (!compact && session.treeOpen) ...[
                  SizedBox(
                      width: session.vaultWidth.clamp(180.0, 280.0).toDouble(),
                      child: QuietPanel(child: _vault(tokens))),
                  const SizedBox(width: 8),
                ],
                Expanded(child: _center(tokens, compact)),
                if (session.quickReplaceOpen && !compact) ...[
                  const SizedBox(width: 8),
                  SizedBox(
                      width:
                          session.replaceWidth.clamp(180.0, 240.0).toDouble(),
                      child: QuietPanel(child: _replacePane(tokens))),
                ],
              ])),
              _status(tokens),
            ],
          );
        }),
      ),
    );
  }

  Future<void> _openPane(BuildContext context, MooTokens tokens, bool compact,
      {required bool vault}) async {
    final session = controller.note;
    if (!compact) {
      if (vault) {
        session.treeOpen = !session.treeOpen;
      } else {
        session.quickReplaceOpen = !session.quickReplaceOpen;
      }
      controller.scheduleSave();
      controller.refresh();
      return;
    }
    await showDialog<void>(
      context: context,
      builder: (ctx) => Dialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
        child: SizedBox(
            width: 390,
            height: 560,
            child: Column(children: [
              Padding(
                  padding: const EdgeInsets.fromLTRB(16, 8, 8, 0),
                  child: Row(children: [
                    Expanded(
                        child: Text(
                            controller
                                .t(vault ? 'note.tree' : 'note.replacePane'),
                            style: Theme.of(ctx).textTheme.titleMedium)),
                    IconButton(
                        tooltip: controller.t('common.close'),
                        onPressed: () => Navigator.of(ctx).pop(),
                        icon: const Icon(Icons.close)),
                  ])),
              Expanded(
                  child: AnimatedBuilder(
                      animation: controller,
                      builder: (_, __) =>
                          vault ? _vault(tokens) : _replacePane(tokens))),
            ])),
      ),
    );
  }

  Future<void> _columnInsert(BuildContext context) async {
    var input = '';
    final originalId = controller.note.documentId;
    final originalRevision = controller.note.document.revision;
    final value = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(controller.t('note.columnInsert')),
        content: TextField(
            onChanged: (text) => input = text,
            autofocus: true,
            onSubmitted: (text) => Navigator.of(ctx).pop(text)),
        actions: [
          TextButton(
              onPressed: () => Navigator.of(ctx).pop(),
              child: Text(controller.t('common.cancel'))),
          FilledButton(
              onPressed: () => Navigator.of(ctx).pop(input),
              child: Text(controller.t('common.confirm'))),
        ],
      ),
    );
    if (value != null &&
        value.isNotEmpty &&
        originalId == controller.note.documentId &&
        originalRevision == controller.note.document.revision)
      controller.insertNoteColumn(value);
  }

  Widget _toolbar(BuildContext context, MooTokens tokens, bool compact) {
    final session = controller.note;
    final wrapLabel =
        controller.t(session.wrap ? 'json.action.wrap' : 'json.action.nowrap');
    final actions = <(String, IconData, String)>[
      ('wrap', Icons.wrap_text, wrapLabel),
      ('copy', Icons.copy_outlined, controller.t('json.action.copy')),
      ('import', Icons.file_open_outlined, controller.t('json.action.import')),
      ('export', Icons.save_alt, controller.t('json.action.export')),
      ('image', Icons.image_outlined, controller.t('note.image')),
      (
        'clipboardImage',
        Icons.content_paste,
        controller.t('note.clipboardImage')
      ),
      ('list', Icons.format_list_bulleted, controller.t('note.list')),
      ('column', Icons.view_column_outlined, controller.t('note.column')),
      ('columnDelete', Icons.delete_outline, controller.t('note.columnDelete')),
      ('columnInsert', Icons.add, controller.t('note.columnInsert')),
    ];
    return FrostSurface(
        radius: 16,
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
                  Text(controller.t('app.nav.quickNote'),
                      style: Theme.of(context)
                          .textTheme
                          .titleLarge
                          ?.copyWith(fontWeight: FontWeight.w700)),
                  CompactButton(
                      key: const ValueKey('note-save'),
                      label: controller.t('note.save'),
                      icon: Icons.save_outlined,
                      primary: true,
                      onPressed: controller.saveNoteDocument),
                  Container(
                    decoration: BoxDecoration(
                        color: tokens.surface,
                        borderRadius: BorderRadius.circular(30),
                        border: Border.all(color: tokens.border)),
                    padding: const EdgeInsets.all(3),
                    child: Row(mainAxisSize: MainAxisSize.min, children: [
                      for (final mode in ['editor', 'split', 'preview'])
                        Semantics(
                            selected: session.viewMode == mode,
                            child: ChoiceChip(
                                key: ValueKey('note-mode-$mode'),
                                label: Text(controller.t('note.mode.$mode')),
                                showCheckmark: false,
                                selected: session.viewMode == mode,
                                selectedColor:
                                    tokens.accent.withValues(alpha: .15),
                                backgroundColor: Colors.transparent,
                                side: BorderSide.none,
                                shape: const StadiumBorder(),
                                onSelected: (_) => _setMode(mode))),
                    ]),
                  ),
                  CompactButton(
                      key: const ValueKey('note-find'),
                      label: controller.t('json.action.find'),
                      icon: Icons.search,
                      onPressed: () {
                        session.findOpen = !session.findOpen;
                        controller.refresh();
                      }),
                  CompactButton(
                      key: const ValueKey('note-library'),
                      label: controller.t('note.tree'),
                      icon: Icons.folder_outlined,
                      onPressed: () =>
                          _openPane(context, tokens, compact, vault: true)),
                  CompactButton(
                      key: const ValueKey('note-replace'),
                      label: controller.t('note.replacePane'),
                      icon: Icons.find_replace,
                      onPressed: () =>
                          _openPane(context, tokens, compact, vault: false)),
                  PopupMenuButton<String>(
                      key: const ValueKey('note-more'),
                      tooltip: controller.t('json.action.more'),
                      icon: const Icon(Icons.more_horiz),
                      shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(16)),
                      itemBuilder: (_) => [
                            for (final action in actions)
                              PopupMenuItem(
                                  value: action.$1,
                                  child: Row(children: [
                                    Icon(action.$2, size: 17),
                                    const SizedBox(width: 10),
                                    Text(action.$3),
                                  ])),
                          ],
                      onSelected: (action) async {
                        switch (action) {
                          case 'wrap':
                            session.wrap = !session.wrap;
                            session.metadata.lineWrap = session.wrap;
                            controller.scheduleSave();
                            controller.refresh();
                          case 'copy':
                            await controller.copyNote();
                          case 'import':
                            await _importMarkdown();
                          case 'export':
                            await _exportMarkdown();
                          case 'image':
                            await _importImage();
                          case 'clipboardImage':
                            await controller.pasteNoteImageFromClipboard();
                          case 'list':
                            controller.wrapNoteLines('- ');
                          case 'column':
                            controller.markNoteColumn();
                          case 'columnDelete':
                            controller.deleteNoteColumn();
                          case 'columnInsert':
                            await _columnInsert(context);
                        }
                      }),
                ]),
          ),
        ));
  }

  void _setMode(String mode) {
    controller.note.viewMode = mode;
    controller.scheduleSave();
    controller.refresh();
  }

  Widget _findBar(tokens) {
    final session = controller.note;
    return EditorFindPanel(
        document: session.document,
        identity: session.documentId,
        language: controller.settings.language,
        query: session.findQuery,
        replacement: session.replaceText,
        options: session.findOptions,
        onQuery: (v) {
          session.findQuery = v;
          controller.scheduleSave();
          controller.refresh();
        },
        onReplacement: (v) {
          session.replaceText = v;
          controller.scheduleSave();
          controller.refresh();
        },
        onOptions: (v) {
          session.findOptions = v;
          controller.scheduleSave();
          controller.refresh();
        },
        onSelected: (start, end) {
          session.document.restoreView(start: start, end: end);
          controller.scheduleSave();
          controller.refresh();
        },
        onApplied: (value, start, end) => controller.setNoteText(value,
            selectionStart: start, selectionEnd: end));
  }

  Widget _center(MooTokens tokens, bool compact) {
    final session = controller.note;
    final editor = MooCodeEditor(
      boundedViewport: true,
      language: controller.settings.language,
      document: session.document,
      documentIdentity: session.documentId,
      onViewChanged: controller.scheduleSave,
      onCompositionChanged: (value) =>
          controller.setEditorComposing('quickNote', value),
      motif: QuietMotif.both,
      wrap: session.wrap,
      fontSize: session.metadata.fontSize.clamp(9.0, 36.0),
      fontFamily:
          session.metadata.fontName.isEmpty ? null : session.metadata.fontName,
      onChanged: (value) {
        controller.scheduleSave();
        controller.refresh();
      },
    );
    final preview = MarkdownPreview(
      source: session.document.text,
      language: controller.settings.language,
      noteId: session.documentId,
      attachments: controller.attachments,
    );
    if (session.viewMode == 'preview') return QuietPanel(child: preview);
    if (session.viewMode == 'split') {
      return LayoutBuilder(builder: (context, bounds) {
        final vertical =
            compact && (bounds.maxHeight >= 360 || bounds.maxWidth < 490);
        // A single Flex identity retains the live editor and preview state
        // when resizing crosses the horizontal/vertical split threshold.
        return Flex(
            direction: vertical ? Axis.vertical : Axis.horizontal,
            children: [
              Expanded(child: editor),
              SizedBox(width: vertical ? 0 : 8, height: vertical ? 8 : 0),
              Expanded(child: QuietPanel(child: preview)),
            ]);
      });
    }
    return editor;
  }

  Widget _vault(MooTokens tokens) {
    return Builder(builder: (context) => _vaultContent(context, tokens));
  }

  Widget _vaultContent(BuildContext context, MooTokens tokens) {
    final prefs = controller.noteVaultPrefs;
    final nodes = controller.vault.tree('quickNote',
        sort: prefs.sort,
        query: prefs.query,
        includeContent: prefs.includeContent);
    return Material(
      color: tokens.sidebar,
      child: Column(
        children: [
          Padding(
            padding: const EdgeInsets.all(8),
            child: TextField(
              decoration: InputDecoration(
                  isDense: true, hintText: controller.t('note.vault.search')),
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
                label: controller.t('note.vault.new'),
                onPressed: controller.newBlankNote),
            CompactButton(
                label: controller.t('json.vault.newFolder'),
                onPressed: () => controller.createNoteFolder()),
            CompactButton(
                label: 'Git',
                icon: Icons.account_tree_outlined,
                onPressed: () => showVaultGit(context, controller, note: true)),
          ]),
          Expanded(
            child: nodes.isEmpty
                ? Center(
                    child: Text(controller.t('note.vault.empty'),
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

  Widget _vaultRow(BuildContext context, ({VaultNode node, int depth}) row,
      MooTokens tokens) {
    final selected = controller.noteVaultPrefs.selectedEntryId == row.node.id;
    return InkWell(
      onTap: () {
        if (row.node.isFolder) {
          final expanded = controller.noteVaultPrefs.expanded;
          if (!expanded.add(row.node.id)) expanded.remove(row.node.id);
          controller.refresh();
        } else {
          controller.openNoteDocument(row.node.id);
        }
      },
      onSecondaryTapDown: (details) {
        if (!row.node.isFolder)
          _vaultMenu(context, row.node, details.globalPosition);
      },
      child: Container(
        color: selected ? tokens.accent.withValues(alpha: 0.12) : null,
        padding: EdgeInsets.fromLTRB(8.0 + row.depth * 12, 6, 8, 6),
        child: Row(children: [
          Icon(row.node.isFolder ? Icons.folder_outlined : Icons.edit_note,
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

  Future<void> _vaultMenu(
      BuildContext context, VaultNode node, Offset position) async {
    final overlay = Overlay.of(context).context.findRenderObject() as RenderBox;
    final local = overlay.globalToLocal(position);
    final choice = await showMenu<String>(
      context: context,
      position: RelativeRect.fromSize(local & const Size(1, 1), overlay.size),
      items: [
        PopupMenuItem(
            value: 'duplicate',
            child: Text(controller.t('note.vault.duplicate')))
      ],
    );
    if (choice == 'duplicate') await controller.duplicateNoteDocument(node.id);
  }

  Widget _replacePane(MooTokens tokens) {
    return Material(
      color: tokens.surface,
      child: ListView(
        padding: const EdgeInsets.all(8),
        children: [
          Text(controller.t('note.replace.title'),
              style:
                  const TextStyle(fontWeight: FontWeight.w600, fontSize: 12)),
          const SizedBox(height: 6),
          Text(controller.t('note.replace.hint'),
              style: TextStyle(color: tokens.textSecondary, fontSize: 11)),
          const SizedBox(height: 8),
          for (final action in quickReplaceActionIds)
            Padding(
              padding: const EdgeInsets.only(bottom: 4),
              child: CompactButton(
                label: quickReplaceLabels[action] ?? action,
                onPressed: () => controller.applyQuickReplace(action),
              ),
            ),
        ],
      ),
    );
  }

  Widget _status(MooTokens tokens) {
    final session = controller.note;
    final file = session.documentId == null
        ? null
        : controller.vault.documents.cast<VaultDocument?>().firstWhere(
            (item) => item!.id == session.documentId,
            orElse: () => null);
    final path = file == null
        ? controller.t('note.unsaved')
        : controller.vault.pathOf(file.id);
    final column = session.document.column;
    return Material(
      color: tokens.toolbar,
      child: SizedBox(
        height: 26,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 10),
          child: Row(children: [
            Expanded(
                child: Text(
                    [
                      path,
                      if (session.document.dirty) '•',
                      controller.t('note.mode.${session.viewMode}'),
                      if (column != null)
                        'col ${column.top}-${column.bottom}:${column.left}',
                      if (session.notice.isNotEmpty) session.notice,
                    ].join('  '),
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 11))),
          ]),
        ),
      ),
    );
  }

  Future<void> _importMarkdown() async {
    final file = await openFile(acceptedTypeGroups: [
      const XTypeGroup(label: 'Markdown', extensions: ['md', 'txt', 'markdown'])
    ]);
    if (file == null) return;
    try {
      if (await file.length() > 10 * 1024 * 1024)
        throw const FormatException('Markdown exceeds 10 MiB');
      final text = await file.readAsString();
      if (utf8.encode(text).length > 10 * 1024 * 1024)
        throw const FormatException('Markdown exceeds 10 MiB');
      controller.importNoteMarkdown(text,
          name: file.name.isEmpty ? 'imported.md' : file.name);
    } catch (error) {
      controller.note.notice = error.toString();
      controller.refresh();
    }
  }

  Future<void> _exportMarkdown() async {
    final packed = serializeNoteDocument(NoteDocument(
      metadata: controller.note.metadata,
      body: controller.note.document.text,
    ));
    final path = await getSaveLocation(suggestedName: 'note.md');
    if (path == null) return;
    final file = XFile.fromData(Uint8List.fromList(utf8.encode(packed)),
        mimeType: 'text/markdown', name: 'note.md');
    await file.saveTo(path.path);
  }

  Future<void> _importImage() async {
    final originalId = controller.note.documentId;
    final originalRevision = controller.note.document.revision;
    final file = await openFile(acceptedTypeGroups: [
      const XTypeGroup(
          label: 'Image',
          extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'])
    ]);
    if (file == null) return;
    if (originalId != controller.note.documentId ||
        originalRevision != controller.note.document.revision) {
      controller.note.notice = controller.t('note.attachmentChanged');
      controller.refresh();
      return;
    }
    await controller.importNoteImage(File(file.path));
  }
}

class _FindIntent extends Intent {
  const _FindIntent();
}

class _SaveIntent extends Intent {
  const _SaveIntent();
}
