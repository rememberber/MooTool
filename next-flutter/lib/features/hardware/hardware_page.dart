import 'package:flutter/material.dart';
import '../../app/app_controller.dart';
import '../../design/studio.dart';
import '../../design/surfaces.dart';
import '../../design/theme.dart';
import '../../design/widgets.dart';
import 'system_info.dart';

class HardwareToolPage extends StatefulWidget {
  const HardwareToolPage({super.key, required this.controller});
  final AppController controller;
  @override
  State<HardwareToolPage> createState() => _HardwareToolPageState();
}

class _HardwareToolPageState extends State<HardwareToolPage> {
  AppController get c => widget.controller;
  String tr(String zh, String en, String ja) =>
      studioText(c.settings.language, zh, en, ja);
  String tab = 'system';
  bool identities = false;
  @override
  Widget build(BuildContext context) {
    final snapshot = c.hardwareSnapshot,
        t = tokensOf(context),
        groups = snapshot?.sections[tab] ?? <HardwareGroup>[];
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
                                    '系统诊断 · 仅在明确读取后显示 · 不写历史',
                                    'System diagnostics · explicit read only · no history',
                                    'システム診断 · 明示した読み取りのみ · 履歴なし'),
                                style: Theme.of(context).textTheme.bodySmall),
                            const SizedBox(height: 8),
                            Wrap(
                                spacing: 6,
                                runSpacing: 5,
                                crossAxisAlignment: WrapCrossAlignment.center,
                                children: [
                                  for (final key in [
                                    'system',
                                    'cpu',
                                    'memory',
                                    'storage',
                                    'network'
                                  ])
                                    ChoiceChip(
                                        label: Text(c.t('hardware.tab.$key')),
                                        selected: tab == key,
                                        onSelected: (_) =>
                                            setState(() => tab = key)),
                                  CompactButton(
                                      label:
                                          tr('读取摘要', 'Read summary', '概要を読込'),
                                      primary: true,
                                      icon: Icons.refresh,
                                      onPressed: c.hardwareBusy
                                          ? null
                                          : () => {
                                                setState(
                                                    () => identities = false),
                                                c.refreshHardware()
                                              }),
                                  CompactButton(
                                      label: tr(
                                          '显示本机标识',
                                          'Reveal local identifiers',
                                          'ローカル識別情報を表示'),
                                      onPressed: c.hardwareBusy
                                          ? null
                                          : () async {
                                              final yes = await showDialog<
                                                      bool>(
                                                  context: context,
                                                  builder: (ctx) => AlertDialog(
                                                          title: Text(tr(
                                                              '读取主机名、地址和路径？',
                                                              'Read hostname, addresses and path?',
                                                              'ホスト名・アドレス・パスを読み取りますか？')),
                                                          content: Text(tr(
                                                              '信息仅保留在会话，不发送服务器。',
                                                              'Information remains in this session, without server transmission.',
                                                              '情報はセッション内に保持し、サーバー送信しません。')),
                                                          actions: [
                                                            TextButton(
                                                                onPressed: () =>
                                                                    Navigator.pop(
                                                                        ctx,
                                                                        false),
                                                                child: Text(tr(
                                                                    '取消',
                                                                    'Cancel',
                                                                    'キャンセル'))),
                                                            FilledButton(
                                                                onPressed: () =>
                                                                    Navigator.pop(
                                                                        ctx,
                                                                        true),
                                                                child: Text(tr(
                                                                    '读取',
                                                                    'Read',
                                                                    '読込')))
                                                          ]));
                                              if (yes == true && mounted) {
                                                setState(
                                                    () => identities = true);
                                                await c.refreshHardware(
                                                    includeIdentities: true);
                                              }
                                            }),
                                  CompactButton(
                                      label: tr('清空', 'Clear', '消去'),
                                      onPressed: () {
                                        setState(() => identities = false);
                                        c.clearHardware();
                                      }),
                                  if (snapshot != null)
                                    CompactButton(
                                        label: tr('复制当前组', 'Copy current group',
                                            '現在のグループをコピー'),
                                        onPressed: () async {
                                          final frozen = groups
                                              .map((g) =>
                                                  '${g.title}\n${g.items.map((i) => '${i.label}: ${i.value}').join('\n')}')
                                              .join('\n\n');
                                          final yes = await showDialog<bool>(
                                              context: context,
                                              builder: (ctx) => AlertDialog(
                                                      title: Text(tr(
                                                          '复制诊断？',
                                                          'Copy diagnostic?',
                                                          '診断をコピーしますか？')),
                                                      content: Text(tr(
                                                          '可能包含本机标识。',
                                                          'May include local identifiers.',
                                                          'ローカル識別情報を含む場合があります。')),
                                                      actions: [
                                                        TextButton(
                                                            onPressed: () =>
                                                                Navigator.pop(
                                                                    ctx, false),
                                                            child: Text(tr(
                                                                '取消',
                                                                'Cancel',
                                                                'キャンセル'))),
                                                        FilledButton(
                                                            onPressed: () =>
                                                                Navigator.pop(
                                                                    ctx, true),
                                                            child: Text(tr('复制',
                                                                'Copy', 'コピー')))
                                                      ]));
                                          if (yes == true && mounted)
                                            c.copyText(frozen);
                                        }),
                                ]),
                          ])))),
          if (c.hardwareBusy) const LinearProgressIndicator(),
          const SizedBox(height: 8),
          Expanded(
              child: QuietPanel(
                  child: snapshot == null
                      ? Center(
                          child: Text(
                              c.hardwareBusy
                                  ? tr('正在读取…', 'Reading…', '読み込み中…')
                                  : tr(
                                      '明确读取后查看系统摘要。',
                                      'Read explicitly to view system summary.',
                                      '明示的に読み込んでシステム概要を表示。'),
                              style: TextStyle(color: t.textSecondary)))
                      : ListView(padding: const EdgeInsets.all(16), children: [
                          for (final group in groups) ...[
                            Text(group.title,
                                style: Theme.of(context).textTheme.titleMedium),
                            const SizedBox(height: 8),
                            for (final item in group.items)
                              ListTile(
                                  dense: true,
                                  title: Text(item.label),
                                  subtitle: SelectableText(item.value,
                                      style: const TextStyle(
                                          fontFamily: 'monospace',
                                          fontSize: 12))),
                            const Divider(),
                          ],
                          if (identities)
                            Text(
                                tr(
                                    '本机标识仅当前会话',
                                    'Local identifiers visible for this session',
                                    'ローカル識別情報はセッション内のみ'),
                                style: Theme.of(context).textTheme.bodySmall),
                        ]))),
        ]));
  }
}
