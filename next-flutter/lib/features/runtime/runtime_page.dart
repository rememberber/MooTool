import 'package:flutter/material.dart';
import '../../app/app_controller.dart';
import '../../core/editor/editor_document.dart';
import '../../design/studio.dart';
import '../../design/surfaces.dart';
import '../../design/theme.dart';
import '../../design/widgets.dart';
import 'runtime_tools.dart';

class RuntimeToolPage extends StatefulWidget {
  const RuntimeToolPage({super.key, required this.controller});
  final AppController controller;
  @override
  State<RuntimeToolPage> createState() => _RuntimeToolPageState();
}

class _RuntimeToolPageState extends State<RuntimeToolPage> {
  AppController get c => widget.controller;
  String tr(String zh, String en, String ja) =>
      studioText(c.settings.language, zh, en, ja);
  final editors = <String, EditorDocument>{};
  EditorDocument output = EditorDocument(id: 'runtime-output');
  bool confirming = false, showOutput = false;
  Future<void> review() async {
    if (confirming || c.runtime.running) return;
    final prepared = c.prepareRuntime();
    confirming = true;
    try {
      final yes = await showDialog<bool>(
          context: context,
          builder: (ctx) => AlertDialog(
                  title: Text(tr('确认执行本地代码', 'Review local code execution',
                      'ローカルコード実行を確認')),
                  content: SizedBox(
                      width: 480,
                      child: Column(
                          mainAxisSize: MainAxisSize.min,
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                                '${runtimeDisplayName(prepared.runtime)} · ${prepared.code.length} chars'),
                            Text(prepared.cwd.trim().isEmpty
                                ? tr(
                                    '目录：独立临时目录',
                                    'Directory: isolated temporary directory',
                                    'ディレクトリ：独立一時領域')
                                : prepared.cwd),
                            const SizedBox(height: 12),
                            Text(tr(
                                '运行的是你编辑的实际代码，拥有当前用户权限，不是安全沙箱。代码可能访问文件、网络或启动其他程序。默认精简进程环境、限时及输出上限；不会自动记录代码、参数或输出。',
                                'Your actual code runs with your user permissions, not in a security sandbox. It can access files, network or launch other programs. Minimal environment, time and output limits apply; code, arguments and output are not recorded automatically.',
                                '実際のコードを現在のユーザー権限で実行します。セキュリティサンドボックスではありません。ファイル・ネットワーク・他のプログラムにアクセスできます。環境・時間・出力を制限し、コード・引数・出力は自動記録しません。')),
                          ])),
                  actions: [
                    TextButton(
                        onPressed: () => Navigator.pop(ctx, false),
                        child: Text(tr('取消', 'Cancel', 'キャンセル'))),
                    FilledButton(
                        onPressed: () => Navigator.pop(ctx, true),
                        child: Text(tr('确认运行', 'Run reviewed code', '確認して実行')))
                  ]));
      if (yes == true && mounted) {
        await c.runRuntime(confirmed: prepared);
        if (mounted) setState(() => showOutput = true);
      }
    } finally {
      confirming = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = c.runtime, t = tokensOf(context), runtime = s.runtime;
    final editor = editors.putIfAbsent(
        runtime, () => EditorDocument(id: 'runtime-$runtime', text: s.code));
    if (editor.text != s.code) editor.apply(s.code, recordUndo: false);
    RuntimeStatus? status;
    for (final item in s.statuses) {
      if (item.id == runtime) status = item;
    }
    final text = [
      if (s.result != null)
        'exit=${s.result!.exitCode} · ${s.result!.durationMs} ms',
      s.stdout,
      s.stderr,
      s.notice
    ].where((v) => v.isNotEmpty).join('\n');
    final shown =
        text.length > 256 * 1024 ? text.substring(0, 256 * 1024) : text;
    if (output.text != shown)
      output = EditorDocument(id: 'runtime-output', text: shown);
    final codePane = QuietPanel(
        child: Padding(
            padding: const EdgeInsets.all(12),
            child:
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(tr('代码', 'Code', 'コード'),
                  style: Theme.of(context).textTheme.titleMedium),
              const SizedBox(height: 8),
              Expanded(
                  child: MooCodeEditor(
                      document: editor,
                      documentIdentity: runtime,
                      readOnly: s.running,
                      onChanged: (v) {
                        if (v.length <= maxRuntimeCodeBytes) {
                          s.code = v;
                        } else {
                          editor.apply(s.code, recordUndo: false);
                          c.refresh();
                        }
                      },
                      fontSize: 13,
                      wrap: true)),
            ])));
    final outputPane = QuietPanel(
        child: Padding(
            padding: const EdgeInsets.all(12),
            child:
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Expanded(
                    child: Text(tr('进程输出', 'Process output', 'プロセス出力'),
                        style: Theme.of(context).textTheme.titleMedium)),
                if (text.isNotEmpty)
                  CompactButton(
                      label: tr('复制', 'Copy', 'コピー'),
                      onPressed: () => c.copyText(text))
              ]),
              const SizedBox(height: 8),
              Expanded(
                  child: text.isEmpty
                      ? Center(
                          child: Text(
                              tr(
                                  '审阅并运行代码后查看输出。',
                                  'Review and run code to see the output.',
                                  'コードを確認・実行して出力を表示。'),
                              style: TextStyle(color: t.textSecondary)))
                      : MooCodeEditor(
                          document: output,
                          readOnly: true,
                          onChanged: (_) {},
                          fontSize: 13)),
            ])));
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
                              Icon(Icons.terminal, color: t.accent, size: 18),
                              const SizedBox(width: 6),
                              Expanded(
                                  child: Text(
                                      tr(
                                          '本地运行时 · 非沙箱 · 仅会话',
                                          'Local runtime · not sandboxed · session only',
                                          'ローカル実行 · 非サンドボックス · セッション内のみ'),
                                      style: Theme.of(context)
                                          .textTheme
                                          .bodySmall))
                            ]),
                            const SizedBox(height: 8),
                            Wrap(
                                spacing: 6,
                                runSpacing: 5,
                                crossAxisAlignment: WrapCrossAlignment.center,
                                children: [
                                  for (final tab in ['java', 'python', 'node'])
                                    ChoiceChip(
                                        label: Text(tab == 'java'
                                            ? 'Java / Groovy'
                                            : runtimeDisplayName(tab)),
                                        selected: s.tab == tab,
                                        onSelected: s.running
                                            ? null
                                            : (_) {
                                                s.tab = tab;
                                                c.refresh();
                                              },
                                        showCheckmark: false),
                                  if (s.tab == 'java')
                                    DropdownButton<String>(
                                        value: s.javaMode,
                                        items: const [
                                          DropdownMenuItem(
                                              value: 'java',
                                              child: Text('Java')),
                                          DropdownMenuItem(
                                              value: 'groovy',
                                              child: Text('Groovy'))
                                        ],
                                        onChanged: s.running
                                            ? null
                                            : (v) {
                                                if (v != null) {
                                                  s.javaMode = v;
                                                  c.refresh();
                                                }
                                              }),
                                  CompactButton(
                                      label: s.running
                                          ? tr('停止', 'Stop', '停止')
                                          : tr(
                                              '审阅执行', 'Review & run', '確認して実行'),
                                      icon: s.running
                                          ? Icons.stop
                                          : Icons.play_arrow,
                                      primary: !s.running,
                                      onPressed:
                                          s.running ? c.stopRuntime : review),
                                  CompactButton(
                                      label: c.t('runtime.format'),
                                      onPressed: s.running
                                          ? null
                                          : () {
                                              s.code = formatRuntimeSource(
                                                  s.code, runtime);
                                              c.refresh();
                                            }),
                                  CompactButton(
                                      label: c.t('runtime.detect'),
                                      onPressed:
                                          s.running ? null : c.detectRuntimes),
                                  if (status != null)
                                    Text(
                                        status.available
                                            ? status.version
                                            : tr('未检测到运行时', 'Runtime not found',
                                                '実行環境なし'),
                                        style: TextStyle(
                                            fontSize: 12,
                                            color: t.textSecondary),
                                        overflow: TextOverflow.ellipsis),
                                ]),
                            const SizedBox(height: 8),
                            IgnorePointer(
                                ignoring: s.running,
                                child: Row(children: [
                                  Expanded(
                                      child: BoundTextField(
                                          value: s.arguments[runtime] ?? '',
                                          decoration: InputDecoration(
                                              labelText:
                                                  c.t('runtime.arguments')),
                                          onChanged: (v) =>
                                              s.arguments[runtime] = v)),
                                  const SizedBox(width: 8),
                                  Expanded(
                                      child: BoundTextField(
                                          value:
                                              s.workingDirectories[runtime] ??
                                                  '',
                                          decoration: InputDecoration(
                                              labelText: tr(
                                                  '工作目录（空为临时）',
                                                  'Working directory (blank = temp)',
                                                  '作業ディレクトリ（空欄＝一時）')),
                                          onChanged: (v) =>
                                              s.workingDirectories[runtime] =
                                                  v)),
                                ])),
                          ])))),
          if (s.running) const LinearProgressIndicator(),
          const SizedBox(height: 8),
          Expanded(
              child: LayoutBuilder(
                  builder: (ctx, box) => box.maxWidth >= 820
                      ? Row(children: [
                          Expanded(child: codePane),
                          const SizedBox(width: 10),
                          Expanded(child: outputPane)
                        ])
                      : Column(children: [
                          Wrap(spacing: 6, children: [
                            ChoiceChip(
                                label: Text(tr('代码', 'Code', 'コード')),
                                selected: !showOutput,
                                onSelected: (_) =>
                                    setState(() => showOutput = false)),
                            ChoiceChip(
                                label: Text(tr('输出', 'Output', '出力')),
                                selected: showOutput,
                                onSelected: (_) =>
                                    setState(() => showOutput = true))
                          ]),
                          const SizedBox(height: 8),
                          Expanded(child: showOutput ? outputPane : codePane),
                        ]))),
        ]));
  }
}
