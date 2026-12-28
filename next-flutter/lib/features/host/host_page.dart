import 'dart:io';
import 'package:file_selector/file_selector.dart';
import 'package:flutter/material.dart';
import '../../app/app_controller.dart';
import '../../core/editor/editor_document.dart';
import '../../design/studio.dart';
import '../../design/surfaces.dart';
import '../../design/theme.dart';
import '../../design/widgets.dart';
import 'host_review.dart';
import 'host_session.dart';

class HostToolPage extends StatefulWidget {
  const HostToolPage(
      {super.key, required this.controller, this.readSystem = readSystemHosts});
  final AppController controller;
  final Future<String> Function() readSystem;
  @override
  State<HostToolPage> createState() => _HostToolPageState();
}

class _HostToolPageState extends State<HostToolPage> {
  AppController get c => widget.controller;
  String tr(String zh, String en, String ja) =>
      studioText(c.settings.language, zh, en, ja);
  EditorDocument? editor;
  String? activeId;
  String? original;
  HostsReview? review;
  String notice = '';
  bool busy = false, showOriginal = false;
  int generation = 0;
  bool get currentReview =>
      review?.matches(c.host.selected?.content ?? '') == true;
  void sync() {
    final profile = c.host.selected;
    if (profile?.id != activeId || editor == null) {
      activeId = profile?.id;
      editor = EditorDocument(
          id: activeId ?? 'host-empty', text: profile?.content ?? '');
      review = null;
      notice = '';
    } else if (profile != null && editor!.text != profile.content) {
      editor!.apply(profile.content, recordUndo: false);
      review = null;
    }
  }

  Future<bool> confirm(String title, String description) async =>
      await showDialog<bool>(
          context: context,
          builder: (ctx) => AlertDialog(
                  title: Text(title),
                  content: Text(description),
                  actions: [
                    TextButton(
                        onPressed: () => Navigator.pop(ctx, false),
                        child: Text(tr('取消', 'Cancel', 'キャンセル'))),
                    FilledButton(
                        onPressed: () => Navigator.pop(ctx, true),
                        child: Text(tr('确认', 'Confirm', '確認')))
                  ])) ??
      false;
  Future<void> readOriginal({bool system = true}) => widget.controller
      .updateProtectedJob(() => readOriginalImpl(system: system));
  Future<void> readOriginalImpl({bool system = true}) async {
    if (busy) return;
    final token = ++generation;
    setState(() => busy = true);
    try {
      final String value;
      if (system) {
        value = await widget.readSystem();
      } else {
        final file = await openFile(
            acceptedTypeGroups: [const XTypeGroup(label: 'Hosts')]);
        if (file == null) return;
        value = await readHostFile(File(file.path));
      }
      if (!mounted || token != generation) return;
      setState(() {
        original = value;
        review = null;
        showOriginal = true;
        notice = tr(
            '已只读载入，未修改草稿或系统文件。',
            'Loaded read-only; draft and system file unchanged.',
            '読み取り専用で読み込み。下書きとシステムファイルは未変更です。');
      });
    } catch (_) {
      if (mounted && token == generation)
        setState(() => notice = tr('读取失败，未修改任何文件。',
            'Read failed; no file changed.', '読み込み失敗。ファイルの変更なし。'));
    } finally {
      if (mounted && token == generation) setState(() => busy = false);
    }
  }

  void prepare() {
    final current = c.host.selected;
    if (current == null) return;
    try {
      final result = reviewHosts(original ?? '', current.content);
      setState(() {
        review = result;
        showOriginal = false;
        notice = result.check.valid
            ? tr(
                '已检查映射，另存不会修改系统。',
                'Mappings reviewed; export never modifies system hosts.',
                'マッピング確認済み。保存してもシステム hosts は変更されません。')
            : tr('发现无效或冲突映射。', 'Invalid or conflicting mappings.',
                '無効または競合するマッピングがあります。');
      });
    } catch (_) {
      setState(() => notice = tr('内容或差异超过检查上限。',
          'Content or diff exceeds review bounds.', '内容または差分が検査上限を超えています。'));
    }
  }

  Future<void> saveReview() =>
      widget.controller.updateProtectedJob(() => saveReviewImpl());
  Future<void> saveReviewImpl() async {
    final frozen = review;
    if (frozen == null || !frozen.check.valid || !currentReview) return;
    final location =
        await getSaveLocation(suggestedName: 'MooTool-hosts-draft.txt');
    if (location == null || !mounted) return;
    try {
      await exportHostsDraft(File(location.path), frozen.draft);
      if (mounted)
        setState(() => notice =
            tr('已另存已审阅的副本。', 'Reviewed copy saved.', '確認済みコピーを保存しました。'));
    } catch (_) {
      if (mounted)
        setState(() => notice = tr(
            '不能保存，请选择新文件名。',
            'Could not save; choose a new filename.',
            '保存できません。新規ファイル名を選択してください。'));
    }
  }

  void choose(HostProfile item) {
    c.host.selectedId = item.id;
    c.refresh();
    setState(() {
      activeId = null;
      review = null;
    });
  }

  Widget list({VoidCallback? close}) {
    return QuietPanel(
        child:
            Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Padding(
          padding: const EdgeInsets.all(10),
          child: Text(tr('本地方案', 'Local profiles', 'ローカルプロファイル'),
              style: Theme.of(context).textTheme.titleSmall)),
      Expanded(
          child: c.host.profiles.isEmpty
              ? Center(child: Text(tr('尚无方案', 'No profiles', 'プロファイルなし')))
              : ListView(children: [
                  for (final item in c.host.profiles)
                    ListTile(
                        dense: true,
                        selected: item.id == c.host.selectedId,
                        title: Text(item.name, overflow: TextOverflow.ellipsis),
                        onTap: () {
                          choose(item);
                          close?.call();
                        })
                ])),
    ]));
  }

  @override
  void dispose() {
    generation++;
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    sync();
    final p = c.host.selected, t = tokensOf(context);
    return Padding(
        padding: const EdgeInsets.fromLTRB(14, 8, 14, 12),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          FrostSurface(
              radius: 18,
              child: QuietPanel(
                  radius: 18,
                  child: Padding(
                      padding: const EdgeInsets.all(12),
                      child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(children: [
                              Icon(Icons.shield_outlined,
                                  size: 18, color: t.accent),
                              const SizedBox(width: 6),
                              Expanded(
                                  child: Text(
                                      tr(
                                          'Hosts 仅审阅与另存 · 不提权，不直接更改系统',
                                          'Hosts review and export only · no elevation or system changes',
                                          'Hosts 確認・別名保存のみ · 権限昇格・システム変更なし'),
                                      style: Theme.of(context)
                                          .textTheme
                                          .bodySmall))
                            ]),
                            const SizedBox(height: 8),
                            Wrap(spacing: 6, runSpacing: 6, children: [
                              CompactButton(
                                  label: tr('新建方案', 'New profile', '新規プロファイル'),
                                  icon: Icons.add,
                                  onPressed: busy
                                      ? null
                                      : () {
                                          c.createHostProfile();
                                          setState(() => activeId = null);
                                        }),
                              CompactButton(
                                  label: tr('方案库', 'Profiles', 'プロファイル'),
                                  icon: Icons.folder_outlined,
                                  onPressed: () async {
                                    await showDialog<void>(
                                        context: context,
                                        builder: (ctx) => Dialog(
                                            child: SizedBox(
                                                width: 380,
                                                height: 420,
                                                child: list(
                                                    close: () =>
                                                        Navigator.pop(ctx)))));
                                  }),
                              CompactButton(
                                  label: tr('保存方案', 'Save profile', 'プロファイル保存'),
                                  onPressed:
                                      p == null ? null : c.saveHostProfile),
                              CompactButton(
                                  label: tr('只读系统 Hosts', 'Read system hosts',
                                      'システム hosts を読込'),
                                  icon: Icons.visibility_outlined,
                                  onPressed:
                                      busy ? null : () => readOriginal()),
                              CompactButton(
                                  label: tr('打开本地基准', 'Open local baseline',
                                      'ローカル基準を開く'),
                                  onPressed: busy
                                      ? null
                                      : () => readOriginal(system: false)),
                              CompactButton(
                                  label:
                                      tr('审阅映射', 'Review mappings', 'マッピング確認'),
                                  primary: true,
                                  icon: Icons.check_circle_outline,
                                  onPressed:
                                      p == null || busy ? null : prepare),
                              CompactButton(
                                  label: tr('另存已审阅副本', 'Save reviewed copy',
                                      '確認済みコピーを保存'),
                                  onPressed: review?.check.valid == true &&
                                          currentReview
                                      ? saveReview
                                      : null),
                              if (p != null)
                                CompactButton(
                                    label: tr(
                                        '删除方案', 'Delete profile', 'プロファイル削除'),
                                    onPressed: () async {
                                      final id = p.id;
                                      if (await confirm(
                                              tr(
                                                  '删除这个本地方案？',
                                                  'Delete this local profile?',
                                                  'このローカルプロファイルを削除しますか？'),
                                              p.name) &&
                                          c.host.selectedId == id) {
                                        c.deleteHostProfile();
                                        setState(() => activeId = null);
                                      }
                                    }),
                            ]),
                          ])))),
          if (busy) const LinearProgressIndicator(),
          if (notice.isNotEmpty)
            Padding(
                padding: const EdgeInsets.symmetric(vertical: 6),
                child: Text(notice,
                    style: TextStyle(fontSize: 12, color: t.textSecondary))),
          const SizedBox(height: 8),
          Expanded(child: LayoutBuilder(builder: (context, bounds) {
            final wide = bounds.maxWidth >= 1050;
            final draftPane = QuietPanel(
                child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(tr('方案草稿', 'Profile draft', 'プロファイル下書き'),
                              style: Theme.of(context).textTheme.titleMedium),
                          if (p != null) ...[
                            const SizedBox(height: 8),
                            BoundTextField(
                                value: p.name,
                                decoration: InputDecoration(
                                    labelText:
                                        tr('方案名称', 'Profile name', '名称')),
                                onChanged: (v) => p.name = v)
                          ],
                          const SizedBox(height: 8),
                          Expanded(
                              child: p == null
                                  ? Center(
                                      child: Text(tr(
                                          '新建或选择一个本地方案。',
                                          'Create or choose a local profile.',
                                          'ローカルプロファイルを作成または選択。')))
                                  : MooCodeEditor(
                                      document: editor!,
                                      documentIdentity: p.id,
                                      onChanged: (value) {
                                        if (value.length > maxHostsBytes) {
                                          editor!.apply(p.content,
                                              recordUndo: false);
                                          setState(
                                              () => notice = 'HOSTS_TOO_LARGE');
                                          return;
                                        }
                                        p.content = value;
                                        if (review != null)
                                          setState(() => review = null);
                                      },
                                      wrap: true,
                                      fontSize: 13)),
                        ])));
            final right = QuietPanel(
                child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(children: [
                            Expanded(
                                child: Text(tr('审阅结果', 'Review', '確認結果'),
                                    style: Theme.of(context)
                                        .textTheme
                                        .titleMedium)),
                            if (original != null)
                              ChoiceChip(
                                  label: Text(tr('原始', 'Original', '原本')),
                                  selected: showOriginal,
                                  onSelected: (_) => setState(
                                      () => showOriginal = !showOriginal)),
                          ]),
                          const SizedBox(height: 8),
                          Expanded(
                              child: SingleChildScrollView(
                                  child: SelectableText(
                                      showOriginal && original != null
                                          ? original!
                                          : review != null
                                              ? 'SHA-256: ${review!.draftDigest}\n\n${review!.check.issues.join('\n')}\n${review!.delta}'
                                              : tr(
                                                  '审阅草稿后查看冲突及映射变化。',
                                                  'Review a draft to view conflicts and mapping changes.',
                                                  '下書きを確認して競合・マッピングの変更を表示。'),
                                      style: const TextStyle(
                                          fontFamily: 'monospace',
                                          fontSize: 13)))),
                        ])));
            if (bounds.maxWidth < 770)
              return Column(children: [
                Expanded(child: draftPane),
                const SizedBox(height: 8),
                Expanded(child: right)
              ]);
            return Row(children: [
              if (wide) ...[
                SizedBox(width: 200, child: list()),
                const SizedBox(width: 10)
              ],
              Expanded(child: draftPane),
              const SizedBox(width: 10),
              Expanded(child: right)
            ]);
          })),
        ]));
  }
}
