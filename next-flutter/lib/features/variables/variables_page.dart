import 'package:flutter/material.dart';
import '../../app/app_controller.dart';
import '../../design/studio.dart';
import '../../design/surfaces.dart';
import '../../design/theme.dart';
import '../../design/widgets.dart';
import 'environment_store.dart';

class VariablesToolPage extends StatefulWidget {
  const VariablesToolPage({super.key, required this.controller});
  final AppController controller;
  @override
  State<VariablesToolPage> createState() => _VariablesToolPageState();
}

class _VariablesToolPageState extends State<VariablesToolPage> {
  AppController get c => widget.controller;
  String tr(String zh, String en, String ja) =>
      studioText(c.settings.language, zh, en, ja);
  String tab = 'process', query = '', key = '', value = '', notice = '';
  String? revealedKey, revealedValue;
  bool busy = false;
  int generation = 0;
  List<EnvironmentEntry> get entries => switch (tab) {
        'runtime' => c.environmentRuntime,
        'user' => c.environmentUser,
        _ => c.environmentProcess
      };
  List<EnvironmentEntry> get visible => entries
      .where((e) => e.key.toLowerCase().contains(query.toLowerCase()))
      .toList();
  Future<bool> confirm(String title, String message) async =>
      await showDialog<bool>(
          context: context,
          builder: (ctx) =>
              AlertDialog(title: Text(title), content: Text(message), actions: [
                TextButton(
                    onPressed: () => Navigator.pop(ctx, false),
                    child: Text(tr('取消', 'Cancel', 'キャンセル'))),
                FilledButton(
                    onPressed: () => Navigator.pop(ctx, true),
                    child: Text(tr('确认', 'Confirm', '確認')))
              ])) ??
      false;
  Future<void> refresh() async {
    final token = ++generation;
    setState(() {
      busy = true;
      revealedKey = null;
      revealedValue = null;
    });
    try {
      await c.refreshEnvironment();
    } catch (_) {
      if (mounted && token == generation)
        setState(() => notice = tr('读取失败', 'Read failed', '読み込み失敗'));
    } finally {
      if (mounted && token == generation) setState(() => busy = false);
    }
  }

  Future<void> reveal(EnvironmentEntry e) async {
    final oldTab = tab, token = ++generation;
    if (!await confirm(tr('显示单项变量值？', 'Reveal one variable?', '単一の変数を表示しますか？'),
        '${e.key}\n${tr('可能含令牌或密码，只在当前会话显示。', 'May contain credentials; displayed only in this session.', '認証情報を含む場合があります。セッション内のみ表示。')}'))
      return;
    try {
      final result = await c.revealEnvironmentValue(e.scope, e.key);
      if (mounted && token == generation && oldTab == tab)
        setState(() {
          revealedKey = e.key;
          revealedValue = result;
        });
    } catch (_) {
      if (mounted) setState(() => notice = 'READ_FAILED');
    }
  }

  Future<void> save() async {
    if (!await confirm(
        tr('保存为本应用变量？', 'Save an app-local variable?', 'アプリ内変数として保存しますか？'),
        tr(
            '普通本地变量写入受保护的本地 JSON，不是密码库；请勿保存密码和令牌。不会修改系统环境。',
            'Ordinary values are stored in private local JSON, not a password vault. Do not store passwords or tokens. System environment is never modified.',
            '通常の値は非公開ローカル JSON に保存します。パスワード・トークンを保存しないでください。システム環境は変更されません。')))
      return;
    c.editUserVariable(key, value);
    try {
      await c.saveUserVariable();
      if (mounted)
        setState(() {
          key = '';
          value = '';
          notice = '';
        });
    } catch (_) {
      if (mounted)
        setState(() => notice =
            tr('变量无效或保存失败', 'Invalid variable or save failed', '変数が無効または保存失敗'));
    }
  }

  @override
  void dispose() {
    generation++;
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = tokensOf(context);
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
                            Text(
                                tr(
                                    '环境变量 · 默认只展示名称 · 单项显式揭示',
                                    'Environment variables · names only · reveal individually',
                                    '環境変数 · 既定は名前のみ · 個別に表示'),
                                style: Theme.of(context).textTheme.bodySmall),
                            const SizedBox(height: 8),
                            Wrap(spacing: 6, runSpacing: 4, children: [
                              for (final k in ['process', 'runtime', 'user'])
                                ChoiceChip(
                                    label: Text(c.t('variables.tab.$k')),
                                    selected: tab == k,
                                    onSelected: (_) => setState(() {
                                          generation++;
                                          tab = k;
                                          revealedKey = null;
                                          revealedValue = null;
                                          query = '';
                                        })),
                              CompactButton(
                                  label: tr('读取名称', 'Read names', '名前を読込'),
                                  primary: true,
                                  onPressed: busy ? null : refresh),
                              CompactButton(
                                  label: tr('复制名称', 'Copy names', '名前をコピー'),
                                  onPressed: () => c.copyText(
                                      visible.map((e) => e.key).join('\n'))),
                            ]),
                            const SizedBox(height: 8),
                            BoundTextField(
                                value: query,
                                decoration: InputDecoration(
                                    prefixIcon:
                                        const Icon(Icons.search, size: 16),
                                    hintText: tr(
                                        '按名称筛选', 'Filter by name', '名前で絞り込み')),
                                onChanged: (v) => setState(() {
                                      query = v;
                                      revealedKey = null;
                                      revealedValue = null;
                                    })),
                            if (tab == 'user') ...[
                              const SizedBox(height: 8),
                              Text(
                                  tr(
                                      '应用变量：明确保存到本地 JSON，不修改系统，不建议存放密码。',
                                      'App-local values: explicitly saved to local JSON, never system settings; not for passwords.',
                                      'アプリ内変数：明示的にローカル JSON へ保存。システム変更なし。パスワード非推奨。'),
                                  style: Theme.of(context).textTheme.bodySmall),
                              const SizedBox(height: 6),
                              Row(children: [
                                Expanded(
                                    child: BoundTextField(
                                        value: key,
                                        onChanged: (v) => key = v,
                                        decoration: InputDecoration(
                                            hintText: tr('名称', 'Name', '名前')))),
                                const SizedBox(width: 8),
                                Expanded(
                                    child: BoundTextField(
                                        value: value,
                                        onChanged: (v) => value = v,
                                        obscureText: true,
                                        decoration: InputDecoration(
                                            hintText: tr('值', 'Value', '値')))),
                                CompactButton(
                                    label: tr('保存', 'Save', '保存'),
                                    onPressed: save),
                              ]),
                            ],
                          ])))),
          if (busy) const LinearProgressIndicator(),
          if (notice.isNotEmpty)
            Text(notice, style: TextStyle(color: t.textSecondary)),
          const SizedBox(height: 8),
          Expanded(
              child: QuietPanel(
                  child: visible.isEmpty
                      ? Center(
                          child: Text(
                              tr('读取后查看变量名称。', 'Read names to view variables.',
                                  '変数名の読み取り後に表示。'),
                              style: TextStyle(color: t.textSecondary)))
                      : ListView.builder(
                          itemCount: visible.length,
                          itemBuilder: (context, index) {
                            final e = visible[index];
                            final shown = revealedKey == e.key;
                            return ListTile(
                                key: ValueKey('${e.scope}:${e.key}'),
                                dense: true,
                                title: Text(e.key,
                                    style: const TextStyle(
                                        fontFamily: 'monospace', fontSize: 13)),
                                subtitle: Text(
                                    shown
                                        ? (revealedValue ?? '—')
                                        : tr('已隐藏', 'Hidden', '非表示'),
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis),
                                trailing: Wrap(children: [
                                  IconButton(
                                      icon: Icon(
                                          shown
                                              ? Icons.visibility_off_outlined
                                              : Icons.visibility_outlined,
                                          size: 18),
                                      onPressed: shown
                                          ? () => setState(() {
                                                revealedKey = null;
                                                revealedValue = null;
                                              })
                                          : () => reveal(e)),
                                  if (shown && revealedValue != null)
                                    IconButton(
                                        icon: const Icon(Icons.copy, size: 18),
                                        onPressed: () async {
                                          final frozen = revealedValue!;
                                          if (await confirm(
                                                  tr(
                                                      '复制该敏感值？',
                                                      'Copy this sensitive value?',
                                                      'この機密値をコピーしますか？'),
                                                  e.key) &&
                                              mounted) c.copyText(frozen);
                                        }),
                                  if (tab == 'user')
                                    IconButton(
                                        icon: const Icon(Icons.delete_outline,
                                            size: 18),
                                        onPressed: () async {
                                          if (await confirm(
                                              tr(
                                                  '删除本地应用变量？',
                                                  'Delete app-local variable?',
                                                  'アプリ内変数を削除しますか？'),
                                              e.key)) {
                                            await c.deleteUserVariable(e.key);
                                            if (mounted)
                                              setState(
                                                  () => revealedKey = null);
                                          }
                                        }),
                                ]));
                          }))),
        ]));
  }
}
