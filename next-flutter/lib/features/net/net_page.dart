import 'package:flutter/material.dart';
import '../../app/app_controller.dart';
import '../../core/editor/editor_document.dart';
import '../../design/studio.dart';
import '../../design/surfaces.dart';
import '../../design/theme.dart';
import '../../design/widgets.dart';
import 'net_engine.dart';

class NetToolPage extends StatefulWidget {
  const NetToolPage({super.key, required this.controller});
  final AppController controller;
  @override
  State<NetToolPage> createState() => _NetToolPageState();
}

class _NetToolPageState extends State<NetToolPage> {
  String mode = 'ipv4', target = '', notice = '', referTarget = '';
  String? referral;
  EditorDocument output = EditorDocument(id: 'private-net-result');
  NetworkJob? job;
  bool reviewing = false;
  int generation = 0;
  AppController get c => widget.controller;
  String tr(String zh, String en, String ja) =>
      studioText(c.settings.language, zh, en, ja);
  Future<bool> confirm(String title, String message) async =>
      await showDialog<bool>(
          context: context,
          builder: (ctx) => AlertDialog(
                  title: Text(title),
                  content: SelectableText(message),
                  actions: [
                    TextButton(
                        onPressed: () => Navigator.pop(ctx, false),
                        child: Text(tr('取消', 'Cancel', 'キャンセル'))),
                    FilledButton(
                        onPressed: () => Navigator.pop(ctx, true),
                        child:
                            Text(tr('确认执行', 'Run reviewed action', '確認して実行')))
                  ])) ??
      false;
  void clear() {
    job?.cancel();
    generation++;
    setState(() {
      job = null;
      target = '';
      output = EditorDocument(id: 'net-empty');
      referral = null;
      notice = '';
    });
  }

  @override
  void dispose() {
    generation++;
    job?.cancel();
    super.dispose();
  }

  Future<void> run({String? server}) =>
      widget.controller.updateProtectedJob(() => _run(server: server));
  Future<void> _run({String? server}) async {
    if (job != null || reviewing) return;
    final selected = mode, raw = target;
    if (selected == 'ipv4') {
      try {
        final result =
            raw.trim().contains('.') ? '${ipv4ToLong(raw)}' : longToIpv4(raw);
        setState(() {
          output = EditorDocument(id: 'net-result', text: result);
          notice = '';
        });
      } catch (_) {
        setState(() => notice =
            tr('无效 IPv4 或数值。', 'Invalid IPv4 or number.', '無効な IPv4 または数値。'));
      }
      return;
    }
    final String checked;
    try {
      checked = selected == 'local'
          ? ''
          : selected == 'whois'
              ? normalizeWhoisTarget(raw)
              : normalizeNetworkTarget(raw);
    } catch (_) {
      setState(() => notice =
          tr('目标无效或不允许。', 'Invalid or disallowed target.', '無効または禁止された送信先。'));
      return;
    }
    if (server != null && (server != referral || checked != referTarget))
      return;
    reviewing = true;
    bool accepted = false;
    try {
      final destination = switch (selected) {
        'whois' => '${server ?? 'whois.iana.org'}:43 (WHOIS)',
        'lookup' => tr('系统 DNS 解析器', 'System DNS resolver', 'システム DNS リゾルバー'),
        'ping' => checked,
        _ => tr(
            '仅本机网络接口', 'Local network interfaces only', 'ローカルネットワークインターフェースのみ'),
      };
      accepted = await confirm(
          tr('审阅诊断', 'Review diagnostic', '診断を確認'),
          '$destination\n${checked.isEmpty ? '' : '$checked\n'}'
          '${selected == 'whois' ? tr('WHOIS 是明文协议；查询会发送给指定服务器。不会自动追随推荐服务器。', 'WHOIS is plaintext; the query is sent to the specified server. Referrals are never followed automatically.', 'WHOIS は平文です。指定したサーバーに送信し、紹介先へ自動転送しません。') : selected == 'local' ? tr('显示本机 IP 和接口名称，仅在当前会话。', 'Show local IPs and interface names, session-only.', 'ローカル IP・インターフェース名をセッション内のみ表示。') : tr('将向系统解析器或目标发送诊断请求。取消不能撤回已经发出的请求。', 'A diagnostic request may reach the resolver or target. Cancellation cannot recall requests already sent.', 'リゾルバー・送信先に診断を送信します。送信済みリクエストは取り消せません。')}');
    } finally {
      reviewing = false;
    }
    if (!accepted || !mounted || mode != selected || target != raw) return;
    final task = NetworkJob(), token = ++generation;
    setState(() {
      job = task;
      notice = '';
      output = EditorDocument(id: 'net-result');
      referral = null;
    });
    try {
      final result = switch (selected) {
        'lookup' => await task.dns(checked),
        'ping' => await task.ping(checked),
        'whois' => await task.whois(server ?? 'whois.iana.org', checked),
        _ => await task.local(),
      };
      if (!mounted || generation != token || selected != mode || raw != target)
        return;
      setState(() {
        output = EditorDocument(
            id: 'net-result',
            text: result.length <= 256 * 1024
                ? result
                : result.substring(0, 256 * 1024));
        if (result.length > 256 * 1024)
          notice = tr('预览已截断', 'Preview truncated', 'プレビューを省略');
        if (selected == 'whois' && server == null) {
          referral = reviewedWhoisReferral(result);
          referTarget = checked;
        }
      });
    } catch (e) {
      if (mounted && generation == token)
        setState(() => notice = e is FormatException
            ? e.message.toString()
            : tr('诊断失败', 'Diagnostic failed', '診断失敗'));
    } finally {
      if (mounted && generation == token) setState(() => job = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = tokensOf(context);
    final modes = [
      ('ipv4', tr('IPv4 转换', 'IPv4 conversion', 'IPv4 変換')),
      ('lookup', 'DNS'),
      ('ping', 'Ping'),
      ('whois', 'WHOIS'),
      ('local', tr('本地接口', 'Local interfaces', 'ローカル IF'))
    ];
    return Padding(
        padding: const EdgeInsets.fromLTRB(14, 8, 14, 12),
        child:
            Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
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
                                          '网络诊断 · 明确目的地 · 不保存结果',
                                          'Network diagnostics · explicit destination · session only',
                                          'ネットワーク診断 · 明示した送信先 · セッション内のみ'),
                                      style: Theme.of(context)
                                          .textTheme
                                          .bodySmall))
                            ]),
                            const SizedBox(height: 8),
                            Wrap(spacing: 6, runSpacing: 4, children: [
                              for (final item in modes)
                                ChoiceChip(
                                    label: Text(item.$2),
                                    selected: mode == item.$1,
                                    onSelected: job != null
                                        ? null
                                        : (_) {
                                            clear();
                                            setState(() => mode = item.$1);
                                          },
                                    showCheckmark: false),
                            ]),
                            const SizedBox(height: 8),
                            Row(children: [
                              Expanded(
                                  child: mode == 'local'
                                      ? Text(tr(
                                          '只读本机网络接口，不发送请求。',
                                          'Read local interface information without sending a request.',
                                          'ローカル IF の読み取りのみ、リクエストを送信しません。'))
                                      : IgnorePointer(
                                          ignoring: job != null,
                                          child: BoundTextField(
                                              value: target,
                                              onChanged: (v) {
                                                target = v;
                                                referral = null;
                                              },
                                              decoration: InputDecoration(
                                                  hintText: mode == 'ipv4'
                                                      ? '192.0.2.1 / 3221225985'
                                                      : 'example.invalid')))),
                              const SizedBox(width: 8),
                              CompactButton(
                                  label: job != null
                                      ? tr('取消', 'Cancel', 'キャンセル')
                                      : mode == 'ipv4'
                                          ? tr('转换', 'Convert', '変換')
                                          : tr(
                                              '审阅执行', 'Review & run', '確認して実行'),
                                  primary: job == null,
                                  icon: job == null
                                      ? Icons.play_arrow
                                      : Icons.close,
                                  onPressed: job != null
                                      ? () {
                                          job?.cancel();
                                          generation++;
                                          setState(() {
                                            job = null;
                                            notice = tr('已取消等待',
                                                'Cancelled wait', '待機をキャンセル');
                                          });
                                        }
                                      : () => run()),
                              CompactButton(
                                  label: tr('清空', 'Clear', '消去'),
                                  onPressed: clear),
                            ]),
                          ])))),
          if (job != null) const LinearProgressIndicator(),
          if (notice.isNotEmpty)
            Padding(
                padding: const EdgeInsets.all(8),
                child: Text(notice, style: TextStyle(color: t.textSecondary))),
          const SizedBox(height: 8),
          Expanded(
              child: QuietPanel(
                  child: Padding(
                      padding: const EdgeInsets.all(12),
                      child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(children: [
                              Expanded(
                                  child: Text(
                                      tr('诊断结果', 'Diagnostic result', '診断結果'),
                                      style: Theme.of(context)
                                          .textTheme
                                          .titleMedium)),
                              if (output.text.isNotEmpty)
                                CompactButton(
                                    label: tr('复制', 'Copy', 'コピー'),
                                    icon: Icons.copy,
                                    onPressed: () async {
                                      final frozen = output.text;
                                      if (await confirm(
                                              tr(
                                                  '复制诊断结果？',
                                                  'Copy diagnostic result?',
                                                  '診断結果をコピーしますか？'),
                                              tr(
                                                  '可能含本机网络信息。',
                                                  'May include local network details.',
                                                  'ローカルネットワーク情報を含む場合があります。')) &&
                                          mounted) c.copyText(frozen);
                                    })
                            ]),
                            if (referral != null)
                              Padding(
                                  padding:
                                      const EdgeInsets.symmetric(vertical: 6),
                                  child: Wrap(spacing: 8, children: [
                                    Text(tr('IANA 推荐服务器：', 'IANA referral:',
                                            'IANA 紹介先：') +
                                        referral!),
                                    CompactButton(
                                        label: tr(
                                            '审阅后询问推荐服务器',
                                            'Review referral query',
                                            '紹介先への照会を確認'),
                                        onPressed: () => run(server: referral)),
                                  ])),
                            const SizedBox(height: 8),
                            Expanded(
                                child: output.text.isEmpty
                                    ? Center(
                                        child: Text(
                                            tr(
                                                '选择诊断并审阅后查看结果。',
                                                'Select and review a diagnostic to see results.',
                                                '診断を選択し、確認後に結果を表示。'),
                                            style: TextStyle(
                                                color: t.textSecondary)))
                                    : MooCodeEditor(
                                        document: output,
                                        readOnly: true,
                                        onChanged: (_) {},
                                        fontSize: 13,
                                        wrap: true)),
                          ])))),
        ]));
  }
}
