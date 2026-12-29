import 'package:flutter/material.dart';
import '../../app/app_controller.dart';
import '../../core/git/git_service.dart';
import '../../design/studio.dart';

Future<void> showVaultGit(BuildContext context, AppController controller,
        {required bool note}) =>
    showDialog<void>(
        context: context,
        builder: (_) => VaultGitDialog(controller: controller, note: note));

class VaultGitDialog extends StatefulWidget {
  const VaultGitDialog(
      {super.key, required this.controller, required this.note});
  final AppController controller;
  final bool note;
  @override
  State<VaultGitDialog> createState() => _VaultGitDialogState();
}

class _VaultGitDialogState extends State<VaultGitDialog> {
  bool busy = false;
  GitStatus? status;
  List<String> commits = [];
  String error = '', message = '';
  AppController get c => widget.controller;
  String tr(String zh, String en, String ja) =>
      studioText(c.settings.language, zh, en, ja);
  @override
  void initState() {
    super.initState();
    _run();
  }

  Future<void> _run([Future<void> Function()? action]) async {
    if (busy) return;
    setState(() {
      busy = true;
      error = '';
    });
    try {
      if (action != null) await action();
      final current =
          widget.note ? await c.noteGitStatus() : await c.jsonGitStatus();
      final history = current.repository
          ? await c.git
              .log(widget.note ? c.paths.noteVaultDir : c.paths.jsonVaultDir)
          : <String>[];
      if (mounted)
        setState(() {
          status = current;
          commits = history;
        });
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final repo = status;
    return PopScope(
        canPop: !busy,
        child: AlertDialog(
          title:
              Text(tr('本地 Git · 文档库', 'Local Git · Library', 'ローカル Git・ライブラリ')),
          content: SizedBox(
              width: 500,
              height: 420,
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(tr(
                        '仅明确提交应用所属文件，不执行自动拉取、推送或 Git hooks。外部修改的文件不会被静默覆盖。',
                        'Commits only app-owned files on request. No automatic pull, push or hooks; external edits are never silently overwritten.',
                        '明示したアプリ所有ファイルのみコミット。自動 pull / push / hooks は実行せず、外部変更を上書きしません。')),
                    const SizedBox(height: 8),
                    if (busy) const LinearProgressIndicator(minHeight: 2),
                    if (error.isNotEmpty)
                      Text(error,
                          style: TextStyle(
                              color: Theme.of(context).colorScheme.error)),
                    if (repo != null && !repo.available)
                      Text(tr('未检测到 Git', 'Git not available', 'Git が見つかりません')),
                    if (repo != null && repo.available && !repo.repository)
                      FilledButton(
                          onPressed: busy
                              ? null
                              : () => _run(
                                  widget.note ? c.initNoteGit : c.initJsonGit),
                          child: Text(tr('初始化本地仓库',
                              'Initialize local repository', 'ローカルリポジトリを初期化'))),
                    if (repo?.repository == true) ...[
                      Text(
                          '${tr('分支', 'Branch', 'ブランチ')}: ${repo!.branch} · ${repo.changes.length} ${tr('处变化', 'changes', '件の変更')}'),
                      const SizedBox(height: 8),
                      TextField(
                          onChanged: (v) => message = v,
                          decoration: InputDecoration(
                              labelText:
                                  tr('提交说明', 'Commit message', 'コミットメッセージ'))),
                      FilledButton(
                          onPressed: busy
                              ? null
                              : () => _run(() async {
                                    if (message.trim().isEmpty)
                                      throw GitException(tr(
                                          '请输入提交说明',
                                          'Enter a commit message',
                                          'コミットメッセージを入力'));
                                    if (widget.note)
                                      await c.commitNoteGit(message);
                                    else
                                      await c.commitJsonGit(message);
                                  }),
                          child: Text(tr('提交本地文档', 'Commit local documents',
                              'ローカル文書をコミット'))),
                      Expanded(
                          child: ListView(children: [
                        for (final change in repo.changes.take(60))
                          Text(change,
                              style: const TextStyle(
                                  fontFamily: 'monospace', fontSize: 11)),
                        const Divider(),
                        for (final commit in commits)
                          Text(commit,
                              style: const TextStyle(
                                  fontFamily: 'monospace', fontSize: 11)),
                      ])),
                    ] else
                      const Spacer(),
                  ])),
          actions: [
            TextButton(
                onPressed: busy ? null : () => _run(),
                child: Text(tr('刷新', 'Refresh', '更新'))),
            TextButton(
                onPressed: busy ? null : () => Navigator.pop(context),
                child: Text(c.t('common.close'))),
          ],
        ));
  }
}
