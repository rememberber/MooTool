import 'dart:io';
import 'package:file_selector/file_selector.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../app/app_controller.dart';
import '../../core/editor/editor_document.dart';
import '../../design/studio.dart';
import '../../design/surfaces.dart';
import '../../design/theme.dart';
import '../../design/widgets.dart';
import 'curl_command.dart';
import 'http_client.dart';
import 'http_models.dart';

class HttpToolPage extends StatefulWidget {
  const HttpToolPage({super.key, required this.controller});
  final AppController controller;
  @override
  State<HttpToolPage> createState() => _HttpToolPageState();
}

class _HttpToolPageState extends State<HttpToolPage> {
  AppController get c => widget.controller;
  String tr(String zh, String en, String ja) =>
      studioText(c.settings.language, zh, en, ja);
  var _body = EditorDocument(id: 'http-private-body');
  var _response = EditorDocument(id: 'http-private-response');
  Object? _draftIdentity;
  final _bodyLimit = 2 * 1024 * 1024;
  final _previewLimit = 256 * 1024;
  bool _confirming = false;
  bool _showSensitive = false;
  bool _smallResponse = false;

  @override
  void dispose() {
    _body.resetHistory();
    _response.resetHistory();
    super.dispose();
  }

  void _sync() {
    final s = c.http;
    if (!identical(_draftIdentity, s.draft)) {
      _draftIdentity = s.draft;
      _body = EditorDocument(id: 'http-private-body', text: s.draft.body);
    } else if (_body.text != s.draft.body) {
      _body.apply(s.draft.body, recordUndo: false);
    }
    final full = _responseText;
    final shown = full.length <= _previewLimit
        ? full
        : '${full.substring(0, _previewLimit)}\n…';
    if (_response.text != shown) {
      _response = EditorDocument(id: 'http-private-response', text: shown);
    }
  }

  String get _responseText => switch (c.http.responseTab) {
        'headers' => c.http.response?.headers ?? '',
        'cookies' => c.http.response?.cookies ?? '',
        _ => c.http.response?.body ?? '',
      };
  String _notice(String value) => switch (value) {
        'TEMPLATE_SAVED' => tr(
            '已保存来源模板，不含路径、内容或凭据。',
            'Origin template saved without path, payload or credentials.',
            '送信元テンプレートを保存しました。パス・内容・認証情報なし。'),
        'REMOTE_CLEARTEXT_CONFIRM' => tr(
            '远程 HTTP 明文默认禁止。请先在请求选项中明确允许。',
            'Remote cleartext HTTP is blocked by default. Enable it explicitly in request options.',
            'リモート平文 HTTP は既定で禁止。リクエスト設定で明示的に許可してください。'),
        'CLEARTEXT_SENSITIVE_HEADERS' => tr(
            '远程明文不得发送认证、Cookie 或自定义头。',
            'Remote cleartext cannot send credentials, cookies or custom headers.',
            '平文では認証情報・Cookie・カスタムヘッダーを送信できません。'),
        'CREDENTIAL_ORIGIN_CHANGED' => tr(
            '认证凭据与当前来源不一致，请解除或重新选择。',
            'Credential is bound to a different origin. Clear or choose another.',
            '認証情報は別オリジンに紐づいています。解除または再選択してください。'),
        'HTTPS_ORIGIN_REQUIRED' => tr('请先输入有效 HTTPS 地址。',
            'Enter a valid HTTPS address first.', '有効な HTTPS アドレスを先に入力してください。'),
        'REVIEW_REQUIRED' => tr('请求已变更，请重新审阅。',
            'Request changed; review it again.', 'リクエストが変わりました。再確認してください。'),
        'TIMEOUT' => tr('请求超时', 'Request timed out', 'タイムアウト'),
        'ABORTED' => tr('已取消', 'Cancelled', 'キャンセルしました'),
        'NETWORK' => tr(
            '网络连接失败，请检查 TLS、代理或地址。',
            'Network failed. Check TLS, proxy or destination.',
            '接続に失敗しました。TLS・プロキシ・送信先を確認してください。'),
        'REDIRECT_BLOCKED' => tr(
            '重定向越界或超过次数限制，已阻止。',
            'Redirect blocked by origin or hop limit.',
            '送信元または回数制限によりリダイレクトを拒否しました。'),
        'RESPONSE_TOO_LARGE' => tr('响应超过 10 MiB 上限。',
            'Response exceeds 10 MiB.', 'レスポンスが10 MiBを超えています。'),
        _ => value,
      };
  Future<bool> _confirm(String title, String message, {String? action}) async =>
      await showDialog<bool>(
          context: context,
          builder: (context) => AlertDialog(
                  title: Text(title),
                  content: SelectableText(message),
                  actions: [
                    TextButton(
                        onPressed: () => Navigator.pop(context, false),
                        child: Text(tr('取消', 'Cancel', 'キャンセル'))),
                    FilledButton(
                        onPressed: () => Navigator.pop(context, true),
                        child: Text(action ?? tr('确认', 'Confirm', '確認'))),
                  ])) ??
      false;

  Future<void> _review() async {
    if (_confirming || c.http.sending) return;
    PreparedHttpRequest prepared;
    try {
      prepared = c.prepareCurrentHttp();
    } on FormatException catch (e) {
      c.http.notice = e.message.toString();
      c.refresh();
      return;
    }
    _confirming = true;
    try {
      final ok = await _confirm(
          tr('审阅请求', 'Review request', 'リクエストの確認'),
          '${prepared.method}  ${prepared.origin}\n'
          '${tr('路径', 'Path', 'パス')} · ${prepared.path.length} chars · ${prepared.hasQuery ? tr('包含查询参数', 'query included', 'クエリあり') : tr('无查询参数', 'no query', 'クエリなし')}\n'
          '${tr('请求头 / Cookie / 正文', 'Headers / cookies / body', 'ヘッダー / Cookie / 本文')} · ${prepared.headerCount} / ${prepared.cookieCount} / ${prepared.bodyBytes} B\n'
          '${tr('连接方式', 'Connection', '接続')} · ${prepared.proxyLabel}\n'
          '${tr('重定向', 'Redirects', 'リダイレクト')} · ${prepared.followSameOrigin ? tr('同源 GET/HEAD，最多 5 次', 'Same origin GET/HEAD, up to 5', '同一オリジン GET/HEAD、最大5回') : tr('不跟随', 'Disabled', '無効')}\n\n'
          '${prepared.remoteCleartext ? tr('注意：明文连接无法保护路径、正文或响应。', 'Warning: cleartext does not protect the path, body or response.', '警告：平文接続はパス・本文・応答を保護しません。') : ''}\n'
          '${tr('确认后才发送当前冻结的实际值。响应仅保留在会话中。', 'Confirm to send the frozen actual values. The response stays in this session.', '確認後に固定した実際の値を送信します。応答はセッション内のみ。')}',
          action: tr('确认发送', 'Send reviewed request', '確認して送信'));
      if (ok && mounted) await c.sendHttp(confirmed: prepared);
    } finally {
      _confirming = false;
    }
  }

  Future<void> _options() async {
    final s = c.http;
    await showDialog<void>(
        context: context,
        builder: (context) => StatefulBuilder(
            builder: (context, local) => AlertDialog(
                    title: Text(tr('请求选项', 'Request options', 'リクエスト設定')),
                    content: SizedBox(
                        width: 440,
                        child: SingleChildScrollView(
                            child: Column(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                              BoundTextField(
                                  value: '${s.timeoutMs}',
                                  decoration: InputDecoration(
                                      labelText: tr(
                                          '总超时（毫秒）',
                                          'Total timeout (ms)',
                                          '総タイムアウト (ms)')),
                                  onChanged: (value) {
                                    final n = int.tryParse(value);
                                    if (n != null && n >= 1000 && n <= 120000)
                                      s.timeoutMs = n;
                                  }),
                              const SizedBox(height: 12),
                              SwitchListTile(
                                  value: s.followSameOrigin,
                                  onChanged: (v) =>
                                      local(() => s.followSameOrigin = v),
                                  title: Text(tr(
                                      '允许同源 GET/HEAD 重定向',
                                      'Allow same-origin GET/HEAD redirects',
                                      '同一オリジン GET/HEAD のリダイレクト')),
                                  subtitle: Text(tr(
                                      '最多 5 次，不跨源、不重放 POST。',
                                      'At most five; never cross-origin or replay POST.',
                                      '最大5回。別オリジンや POST 再送なし。'))),
                              SwitchListTile(
                                  value: s.allowRemoteCleartext,
                                  onChanged: (v) =>
                                      local(() => s.allowRemoteCleartext = v),
                                  title: Text(tr(
                                      '允许远程 HTTP 明文',
                                      'Allow remote cleartext HTTP',
                                      'リモート平文 HTTP を許可')),
                                  subtitle: Text(tr(
                                      '仍需逐次确认；认证与自定义头会被阻止。',
                                      'Still requires review; credentials and custom headers are blocked.',
                                      '毎回確認が必要、認証・カスタムヘッダーは拒否。'))),
                              Text(tr(
                                  '代理由设置控制；本地回环强制直连。',
                                  'Proxy is controlled in Settings; loopback always connects directly.',
                                  'プロキシは設定で指定。ループバックは直接接続。')),
                            ]))),
                    actions: [
                      TextButton(
                          onPressed: () => Navigator.pop(context),
                          child: Text(tr('完成', 'Done', '完了')))
                    ])));
    c.refresh();
  }

  Future<void> _credential() async {
    final alias = TextEditingController(
        text: c.boundHttpAlias.isEmpty ? 'default' : c.boundHttpAlias);
    final secret = TextEditingController();
    final uri = Uri.tryParse(c.http.draft.url.trim());
    final origin = uri != null &&
            uri.scheme == 'https' &&
            uri.host.isNotEmpty &&
            !uri.authority.contains('@')
        ? uri.origin
        : '';
    if (origin.isEmpty) {
      alias.dispose();
      secret.dispose();
      c.http.notice = 'HTTPS_ORIGIN_REQUIRED';
      c.refresh();
      return;
    }
    final action = await showDialog<String>(
        context: context,
        builder: (context) => AlertDialog(
                title:
                    Text(tr('HTTPS 认证凭据', 'HTTPS authorization', 'HTTPS 認証情報')),
                content: SizedBox(
                    width: 460,
                    child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(origin,
                              style: Theme.of(context).textTheme.titleSmall),
                          const SizedBox(height: 10),
                          Text(tr(
                              '仅向这个 HTTPS 来源发送 Authorization 值。更换来源将阻止发送。别名只在此来源内有效，不会自动访问钥匙串。',
                              'Authorization is sent only to this exact HTTPS origin. Changing origin blocks sending. Alias is origin-bound; Keychain is never accessed automatically.',
                              'Authorization はこの HTTPS オリジンのみ送信。変更すると送信を拒否します。別名はオリジンに紐づき、自動で Keychain にアクセスしません。')),
                          const SizedBox(height: 12),
                          TextField(
                              controller: alias,
                              decoration: InputDecoration(
                                  labelText: tr(
                                      '凭据别名', 'Credential alias', '認証情報の別名'))),
                          const SizedBox(height: 8),
                          TextField(
                              controller: secret,
                              obscureText: true,
                              enableSuggestions: false,
                              autocorrect: false,
                              decoration: InputDecoration(
                                  labelText: tr(
                                      'Authorization 完整值（如 Bearer …）',
                                      'Full Authorization value (e.g. Bearer …)',
                                      'Authorization の値（例 Bearer …）'))),
                          const SizedBox(height: 6),
                          Wrap(spacing: 8, children: [
                            TextButton(
                                onPressed: () =>
                                    Navigator.pop(context, 'session'),
                                child: Text(
                                    tr('仅会话使用', 'Use for session', 'セッションのみ'))),
                            TextButton(
                                onPressed: c.credentials.available
                                    ? () => Navigator.pop(context, 'save')
                                    : null,
                                child: Text(tr('存入钥匙串并使用', 'Save & use',
                                    'Keychain に保存して使用'))),
                            TextButton(
                                onPressed: c.credentials.available
                                    ? () => Navigator.pop(context, 'load')
                                    : null,
                                child: Text(tr('从钥匙串读取', 'Load Keychain',
                                    'Keychain から読込'))),
                            TextButton(
                                onPressed: c.credentials.available
                                    ? () => Navigator.pop(context, 'delete')
                                    : null,
                                child: Text(
                                    tr('删除钥匙串条目', 'Delete entry', '項目を削除'))),
                          ]),
                        ])),
                actions: [
                  if (c.boundHttpAlias.isNotEmpty)
                    TextButton(
                        onPressed: () => Navigator.pop(context, 'clear'),
                        child: Text(tr('解除本会话凭据', 'Clear session credential',
                            'セッション認証情報を解除'))),
                  TextButton(
                      onPressed: () => Navigator.pop(context),
                      child: Text(tr('关闭', 'Close', '閉じる'))),
                ]));
    final name = alias.text, value = secret.text;
    alias.dispose();
    secret.dispose();
    if (!mounted || action == null) return;
    if (action == 'clear') {
      c.clearHttpCredential();
      return;
    }
    // Reject a changed destination while the dialog was open, even if another
    // desktop view edited the draft.
    final current = Uri.tryParse(c.http.draft.url.trim());
    if (current == null ||
        current.scheme != 'https' ||
        current.host.isEmpty ||
        current.authority.contains('@') ||
        current.origin != origin) {
      c.http.notice = 'IDENTITY_CHANGED';
      c.refresh();
      return;
    }
    if (action == 'session' || action == 'save') {
      await c.setHttpAuthorization(name, value, save: action == 'save');
    } else if (action == 'load') {
      await c.loadHttpAuthorization(name);
    } else if (action == 'delete' &&
        await _confirm(
            tr('删除该来源的钥匙串凭据？', 'Delete this origin credential?',
                'このオリジンの認証情報を削除しますか？'),
            '$origin · $name')) {
      final again = Uri.tryParse(c.http.draft.url.trim());
      if (again != null &&
          again.scheme == 'https' &&
          again.host.isNotEmpty &&
          !again.authority.contains('@') &&
          again.origin == origin) await c.deleteHttpAuthorization(name);
    }
  }

  Future<void> _importCurl() async {
    final text = TextEditingController();
    final value = await showDialog<String>(
        context: context,
        builder: (context) => AlertDialog(
                title: Text(c.t('http.importCurl')),
                content: SizedBox(
                    width: 520,
                    child: TextField(
                        controller: text,
                        autofocus: true,
                        maxLines: 7,
                        decoration: InputDecoration(
                            hintText: tr(
                                '粘贴单条 cURL；不会执行命令。',
                                'Paste one cURL command. Nothing is executed.',
                                '単一の cURL コマンドを貼り付け。実行しません。')))),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(context),
                      child: Text(tr('取消', 'Cancel', 'キャンセル'))),
                  FilledButton(
                      onPressed: () => Navigator.pop(context, text.text),
                      child: Text(tr('导入', 'Import', 'インポート')))
                ]));
    text.dispose();
    if (value == null || !mounted) return;
    try {
      c.clearHttpCredential();
      c.http.draft = parseCurlCommand(value);
      c.http.response = null;
      c.http.notice = '';
    } on FormatException catch (e) {
      c.http.notice = e.message.toString();
    }
    c.refresh();
  }

  Future<void> _exportCurl() async {
    final command = toCurlCommand(c.http.draft);
    if (await _confirm(
        tr('复制含实际值的 cURL？', 'Copy cURL with actual values?',
            '実際の値を含む cURL をコピーしますか？'),
        tr(
            '命令可能含手动输入的认证、Cookie、查询与正文，不导出钥匙串或代理凭据；外部终端的代理规则可能不同。剪贴板可被其他软件访问。',
            'This command may contain manually entered credentials, cookies, query values and body. Keychain and proxy credentials are not exported; your shell may use a different proxy. Other software can access the clipboard.',
            '手入力した認証情報、Cookie、クエリ、本文を含む場合があります。Keychain とプロキシ認証は含めず、シェルのプロキシは異なる場合があります。クリップボードは他ソフトから参照可能です。'),
        action: tr('复制', 'Copy', 'コピー'))) {
      await Clipboard.setData(ClipboardData(text: command));
      c.toast = c.t('json.action.copied');
      c.refresh();
    }
  }

  Future<void> _legacyExport() async {
    final frozen = c.http.legacyExport();
    if (!await _confirm(
        tr('导出旧私密数据？', 'Export frozen private data?', '旧プライベートデータをエクスポートしますか？'),
        tr(
            '文件可能包含旧密码、请求和响应。只保存到你选择的新本地文件；新备份不会包含这些内容。',
            'The file may contain old passwords, requests or responses. Save only to a new file you select; new backups exclude this content.',
            '旧パスワード、リクエスト、応答を含む可能性があります。選択した新規ファイルにのみ保存します。新しいバックアップには含まれません。')))
      return;
    final location = await getSaveLocation(
        suggestedName: 'MooTool-http-legacy-private.json');
    if (location == null) return;
    try {
      final file = File(location.path);
      await file.create(exclusive: true);
      if (!Platform.isWindows) {
        final mode = await Process.run('/bin/chmod', ['600', file.path]);
        if (mode.exitCode != 0)
          throw const FormatException('Cannot protect export');
      }
      await file.writeAsString(frozen, flush: true);
      c.http.notice = tr('已另存旧数据', 'Legacy data saved', '旧データを保存しました');
    } catch (_) {
      c.http.notice = tr(
          '不能保存：请选择新文件名。',
          'Could not save: choose a new filename.',
          '保存できません。新しいファイル名を選択してください。');
    }
    c.refresh();
  }

  Future<void> _collectionDialog() async {
    await showDialog<void>(
        context: context,
        builder: (context) => StatefulBuilder(
            builder: (context, local) => Dialog(
                child: SizedBox(
                    width: 460,
                    height: 440,
                    child: Column(children: [
                      Padding(
                          padding: const EdgeInsets.all(12),
                          child: Row(children: [
                            Expanded(
                                child: Text(
                                    tr('本地来源模板', 'Local origin templates',
                                        'ローカル送信元テンプレート'),
                                    style: Theme.of(context)
                                        .textTheme
                                        .titleMedium)),
                            IconButton(
                                onPressed: () => Navigator.pop(context),
                                icon: const Icon(Icons.close))
                          ])),
                      Expanded(
                          child: _collection(
                              onChanged: () => local(() {}),
                              onOpen: () => Navigator.pop(context))),
                    ])))));
  }

  Widget _collection({VoidCallback? onChanged, VoidCallback? onOpen}) {
    final s = c.http;
    final items = s.collection
        .where((i) =>
            s.search.isEmpty ||
            i.request.name.toLowerCase().contains(s.search.toLowerCase()) ||
            i.request.url.toLowerCase().contains(s.search.toLowerCase()))
        .toList();
    return QuietPanel(
        child: Padding(
            padding: const EdgeInsets.all(10),
            child:
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(tr('来源模板', 'Origin templates', '送信元テンプレート'),
                  style: Theme.of(context).textTheme.titleSmall),
              const SizedBox(height: 8),
              BoundTextField(
                  value: s.search,
                  decoration: InputDecoration(
                      isDense: true,
                      hintText: c.t('http.search'),
                      prefixIcon: const Icon(Icons.search, size: 16)),
                  onChanged: (v) {
                    s.search = v;
                    c.refresh();
                    onChanged?.call();
                  }),
              const SizedBox(height: 8),
              Expanded(
                  child: items.isEmpty
                      ? Center(
                          child: Text(
                              tr(
                                  '保存来源模板，快速开始下一次请求。',
                                  'Save an origin template for your next request.',
                                  '送信元テンプレートを保存して次のリクエストを開始。'),
                              style: TextStyle(
                                  color: tokensOf(context).textSecondary,
                                  fontSize: 12),
                              textAlign: TextAlign.center))
                      : ListView.separated(
                          itemCount: items.length,
                          separatorBuilder: (_, index) =>
                              const SizedBox(height: 4),
                          itemBuilder: (context, i) {
                            final item = items[i];
                            return ListTile(
                              contentPadding:
                                  const EdgeInsets.symmetric(horizontal: 8),
                              dense: true,
                              title: Text(item.request.name,
                                  overflow: TextOverflow.ellipsis),
                              subtitle: Text(item.request.url,
                                  overflow: TextOverflow.ellipsis),
                              trailing: IconButton(
                                  icon: const Icon(Icons.delete_outline,
                                      size: 16),
                                  tooltip:
                                      tr('删除模板', 'Delete template', 'テンプレート削除'),
                                  onPressed: s.sending
                                      ? null
                                      : () async {
                                          if (await _confirm(
                                              tr(
                                                  '删除此来源模板？',
                                                  'Delete this origin template?',
                                                  'この送信元テンプレートを削除しますか？'),
                                              item.request.name)) {
                                            c.deleteHttpSaved(item.request.id);
                                            onChanged?.call();
                                          }
                                        }),
                              onTap: s.sending
                                  ? null
                                  : () {
                                      c.openHttpSaved(item);
                                      onOpen?.call();
                                    },
                            );
                          })),
              if (s.hasLegacy) ...[
                const Divider(),
                Text(
                    tr(
                        '旧请求已冻结，不自动读取或发送。',
                        'Legacy requests are frozen, never opened or sent automatically.',
                        '旧リクエストは固定され、自動で開いたり送信したりしません。'),
                    style: Theme.of(context).textTheme.bodySmall),
                Wrap(spacing: 4, children: [
                  CompactButton(
                      label:
                          tr('导入安全模板', 'Import safe templates', '安全なテンプレートを取込'),
                      onPressed: () {
                        c.importLegacyHttpTemplates();
                        onChanged?.call();
                      }),
                  CompactButton(
                      label: tr('导出旧数据', 'Export legacy', '旧データを書出'),
                      onPressed: _legacyExport),
                ]),
              ],
            ])));
  }

  String _tabLabel(String tab) => switch (tab) {
        'params' => tr('参数', 'Params', 'パラメータ'),
        'headers' => tr('请求头', 'Headers', 'ヘッダー'),
        'cookies' => 'Cookies',
        _ => tr('正文', 'Body', '本文'),
      };
  Widget _chip(String label, bool selected, VoidCallback action) => ChoiceChip(
      label: Text(label),
      selected: selected,
      onSelected: (_) => action(),
      showCheckmark: false);
  Widget _pane(bool response, {bool compact = false}) {
    final s = c.http;
    final tabs = response
        ? ['body', 'headers', 'cookies']
        : ['params', 'headers', 'cookies', 'body'];
    final which = response ? s.responseTab : s.requestTab;
    return QuietPanel(
        child: Padding(
            padding: const EdgeInsets.all(12),
            child: LayoutBuilder(
                builder: (context, bounds) => Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          ConstrainedBox(
                              constraints: BoxConstraints(
                                  maxHeight: bounds.maxHeight * .48),
                              child: SingleChildScrollView(
                                  primary: false,
                                  child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        if (!compact ||
                                            (response && s.response != null))
                                          SizedBox(
                                              height: compact ? 32 : 38,
                                              child: Row(children: [
                                                Expanded(
                                                    child: Text(
                                                        response
                                                            ? tr(
                                                                '响应',
                                                                'Response',
                                                                'レスポンス')
                                                            : tr(
                                                                '请求',
                                                                'Request',
                                                                'リクエスト'),
                                                        style: Theme.of(context)
                                                            .textTheme
                                                            .titleMedium)),
                                                if (response &&
                                                    s.response != null)
                                                  Text(
                                                      '${s.response!.status} · ${s.response!.durationMs} ms',
                                                      style: TextStyle(
                                                          color:
                                                              tokensOf(context)
                                                                  .accent,
                                                          fontSize: 12)),
                                                if (response &&
                                                    _responseText.isNotEmpty)
                                                  IconButton(
                                                      icon: const Icon(
                                                          Icons.copy,
                                                          size: 16),
                                                      tooltip: tr(
                                                          '复制完整响应',
                                                          'Copy complete response',
                                                          '応答全体をコピー'),
                                                      onPressed: () async {
                                                        final frozen =
                                                            _responseText;
                                                        if (await _confirm(
                                                            tr(
                                                                '复制响应？',
                                                                'Copy response?',
                                                                'レスポンスをコピーしますか？'),
                                                            tr(
                                                                '响应可能含私人数据。',
                                                                'Response may contain private data.',
                                                                '応答に個人データが含まれる場合があります。'))) {
                                                          await Clipboard.setData(
                                                              ClipboardData(
                                                                  text:
                                                                      frozen));
                                                        }
                                                      }),
                                              ])),
                                        if (!compact ||
                                            (response && s.response != null))
                                          const SizedBox(height: 4),
                                        Wrap(
                                            spacing: 5,
                                            runSpacing: 4,
                                            children: [
                                              for (final tab in tabs)
                                                _chip(_tabLabel(tab),
                                                    which == tab, () {
                                                  if (response)
                                                    s.responseTab = tab;
                                                  else
                                                    s.requestTab = tab;
                                                  c.refresh();
                                                })
                                            ]),
                                        const SizedBox(height: 8),
                                        if (response &&
                                            _responseText.length >
                                                _previewLimit)
                                          Text(
                                              tr(
                                                  '预览仅显示前 256 Ki 字符；复制可取得完整响应。',
                                                  'Preview shows the first 256 Ki characters; copy retrieves the complete response.',
                                                  '先頭256 Ki文字を表示。コピーで全体を取得。'),
                                              style: Theme.of(context)
                                                  .textTheme
                                                  .bodySmall),
                                      ]))),
                          Expanded(
                              child: response
                                  ? (s.response == null
                                      ? Center(
                                          child: Text(
                                              s.sending
                                                  ? tr(
                                                      '正在等待响应…',
                                                      'Waiting for response…',
                                                      '応答を待っています…')
                                                  : tr(
                                                      '审阅并发送请求后查看结果。',
                                                      'Review and send a request to see the result.',
                                                      'リクエストを確認して送信すると結果を表示します。'),
                                              textAlign: TextAlign.center,
                                              style: TextStyle(
                                                  color: tokensOf(context)
                                                      .textSecondary)))
                                      : MooCodeEditor(
                                          document: _response,
                                          boundedViewport: true,
                                          previewScope: true,
                                          language: c.settings.language,
                                          readOnly: true,
                                          onChanged: (_) {},
                                          fontSize: 13,
                                          wrap: true))
                                  : IgnorePointer(
                                      ignoring: s.sending,
                                      child: _requestBody())),
                        ]))));
  }

  Widget _requestBody() {
    final s = c.http;
    if (s.requestTab == 'body')
      return Column(children: [
        BoundTextField(
            value: s.draft.bodyType,
            decoration:
                const InputDecoration(isDense: true, labelText: 'Content-Type'),
            onChanged: (v) => s.draft.bodyType = v),
        const SizedBox(height: 6),
        Expanded(
            child: MooCodeEditor(
                document: _body,
                boundedViewport: true,
                language: c.settings.language,
                onChanged: (v) {
                  if (v.length > _bodyLimit) {
                    _body.apply(s.draft.body, recordUndo: false);
                    s.notice = 'REQUEST_TOO_LARGE';
                    c.refresh();
                    return;
                  }
                  s.draft.body = v;
                },
                fontSize: 13,
                wrap: true)),
      ]);
    final rows = switch (s.requestTab) {
      'headers' => s.draft.headers,
      'cookies' => s.draft.cookies,
      _ => s.draft.params
    };
    return Column(children: [
      Align(
          alignment: Alignment.centerLeft,
          child: CompactButton(
              label: c.t('http.addRow'),
              icon: Icons.add,
              onPressed: rows.length >= 200
                  ? null
                  : () {
                      if (s.requestTab == 'cookies')
                        s.draft.cookies.add(HttpCookieEntry());
                      else
                        rows.add(KeyValueEntry());
                      c.refresh();
                    })),
      if (s.requestTab == 'headers' || s.requestTab == 'cookies')
        Align(
            alignment: Alignment.centerLeft,
            child: TextButton.icon(
                onPressed: () =>
                    setState(() => _showSensitive = !_showSensitive),
                icon: Icon(
                    _showSensitive
                        ? Icons.visibility_off_outlined
                        : Icons.visibility_outlined,
                    size: 16),
                label: Text(_showSensitive
                    ? tr('隐藏敏感值', 'Hide sensitive values', '機密値を隠す')
                    : tr('显示敏感值', 'Reveal sensitive values', '機密値を表示')))),
      Expanded(
          child: rows.isEmpty
              ? Center(
                  child: Text(
                      tr(
                          '添加键和值以构建请求',
                          'Add key/value fields to build the request',
                          'キーと値を追加してリクエストを作成'),
                      style: TextStyle(
                          fontSize: 12, color: tokensOf(context).textSecondary),
                      textAlign: TextAlign.center))
              : ListView.builder(
                  itemCount: rows.length,
                  itemBuilder: (context, index) {
                    final row = rows[index];
                    return Padding(
                        key: ObjectKey(row),
                        padding: const EdgeInsets.symmetric(vertical: 4),
                        child: Row(children: [
                          Checkbox(
                              value: row.enabled,
                              onChanged: (v) {
                                row.enabled = v ?? true;
                                c.refresh();
                              }),
                          Expanded(
                              child: BoundTextField(
                                  value: row.name,
                                  decoration: InputDecoration(
                                      isDense: true,
                                      hintText: tr('名称', 'Name', '名前')),
                                  onChanged: (v) => row.name = v)),
                          const SizedBox(width: 6),
                          Expanded(
                              child: BoundTextField(
                                  value: row.value,
                                  obscureText: !_showSensitive &&
                                      (s.requestTab == 'cookies' ||
                                          s.requestTab == 'headers'),
                                  decoration: InputDecoration(
                                      isDense: true,
                                      hintText: tr('值', 'Value', '値')),
                                  onChanged: (v) => row.value = v)),
                          IconButton(
                              icon: const Icon(Icons.close, size: 16),
                              tooltip: tr('移除', 'Remove', '削除'),
                              onPressed: () {
                                rows.removeAt(index);
                                c.refresh();
                              }),
                        ]));
                  })),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    _sync();
    final s = c.http, t = tokensOf(context);
    return LayoutBuilder(builder: (context, bounds) {
      final short = bounds.maxHeight < 470;
      return Padding(
          padding: const EdgeInsets.fromLTRB(14, 8, 14, 12),
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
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
                                    color: t.accent, size: 18),
                                const SizedBox(width: 7),
                                Expanded(
                                    child: Text(
                                        tr(
                                            '私密请求工作区 · 不记录请求和响应',
                                            'Private request workspace · no request or response history',
                                            'プライベートリクエスト · 履歴を保存しない'),
                                        style: Theme.of(context)
                                            .textTheme
                                            .bodySmall)),
                                CompactButton(
                                    label: tr('选项', 'Options', 'オプション'),
                                    icon: Icons.tune,
                                    onPressed: s.sending ? null : _options),
                                if (short)
                                  PopupMenuButton<String>(
                                    tooltip:
                                        tr('请求工具', 'Request tools', 'リクエスト操作'),
                                    icon: const Icon(Icons.more_horiz),
                                    onSelected: (action) {
                                      switch (action) {
                                        case 'new':
                                          c.newHttpDraft();
                                          break;
                                        case 'credential':
                                          _credential();
                                          break;
                                        case 'save':
                                          c.saveHttpDraft();
                                          break;
                                        case 'templates':
                                          _collectionDialog();
                                          break;
                                        case 'import':
                                          _importCurl();
                                          break;
                                        case 'export':
                                          _exportCurl();
                                          break;
                                      }
                                    },
                                    itemBuilder: (_) => [
                                      for (final (id, label) in [
                                        ('new', tr('新建', 'New', '新規')),
                                        (
                                          'credential',
                                          tr('认证凭据', 'Credential', '認証情報')
                                        ),
                                        (
                                          'save',
                                          tr('保存来源模板', 'Save origin template',
                                              '送信元テンプレート保存')
                                        ),
                                        (
                                          'templates',
                                          tr('模板库', 'Templates', 'テンプレート')
                                        ),
                                        ('import', c.t('http.importCurl')),
                                        ('export', c.t('http.exportCurl')),
                                      ])
                                        PopupMenuItem(
                                            value: id,
                                            enabled:
                                                !s.sending || id == 'templates',
                                            child: Text(label)),
                                    ],
                                  ),
                              ]),
                              const SizedBox(height: 8),
                              Row(children: [
                                SizedBox(
                                    width: 85,
                                    child: DropdownButton<String>(
                                        isExpanded: true,
                                        underline: const SizedBox.shrink(),
                                        value:
                                            httpMethods.contains(s.draft.method)
                                                ? s.draft.method
                                                : 'GET',
                                        items: [
                                          for (final method in httpMethods)
                                            DropdownMenuItem(
                                                value: method,
                                                child: Text(method))
                                        ],
                                        onChanged: s.sending
                                            ? null
                                            : (v) {
                                                if (v != null) {
                                                  s.draft.method = v;
                                                  c.refresh();
                                                }
                                              })),
                                const SizedBox(width: 6),
                                Expanded(
                                    child: IgnorePointer(
                                        ignoring: s.sending,
                                        child: BoundTextField(
                                            value: s.draft.url,
                                            decoration: InputDecoration(
                                                isDense: true,
                                                hintText:
                                                    'https://example.com'),
                                            onChanged: (v) =>
                                                s.draft.url = v))),
                                const SizedBox(width: 8),
                                CompactButton(
                                    label: s.sending
                                        ? tr('取消', 'Cancel', 'キャンセル')
                                        : tr('审阅发送', 'Review & send', '確認して送信'),
                                    icon: s.sending
                                        ? Icons.close
                                        : Icons.arrow_forward,
                                    primary: !s.sending,
                                    onPressed:
                                        s.sending ? c.cancelHttp : _review),
                              ]),
                              if (!short) const SizedBox(height: 6),
                              if (!short)
                                Wrap(spacing: 6, runSpacing: 4, children: [
                                  CompactButton(
                                      label: tr('新建', 'New', '新規'),
                                      icon: Icons.add,
                                      onPressed:
                                          s.sending ? null : c.newHttpDraft),
                                  CompactButton(
                                      label: c.boundHttpAlias.isEmpty
                                          ? tr('认证凭据', 'Credential', '認証情報')
                                          : tr('凭据已绑定', 'Credential bound',
                                              '認証情報を設定'),
                                      icon: Icons.key_outlined,
                                      onPressed:
                                          s.sending ? null : _credential),
                                  CompactButton(
                                      label: tr(
                                          '保存来源模板',
                                          'Save origin template',
                                          '送信元テンプレート保存'),
                                      icon: Icons.bookmark_border,
                                      onPressed:
                                          s.sending ? null : c.saveHttpDraft),
                                  CompactButton(
                                      label: tr('模板库', 'Templates', 'テンプレート'),
                                      icon: Icons.folder_outlined,
                                      onPressed: _collectionDialog),
                                  CompactButton(
                                      label: c.t('http.importCurl'),
                                      onPressed:
                                          s.sending ? null : _importCurl),
                                  CompactButton(
                                      label: c.t('http.exportCurl'),
                                      onPressed:
                                          s.sending ? null : _exportCurl),
                                ]),
                            ])))),
            if (s.sending)
              const Padding(
                  padding: EdgeInsets.symmetric(vertical: 5),
                  child: LinearProgressIndicator()),
            if (s.notice.isNotEmpty)
              Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Text(_notice(s.notice),
                      style: TextStyle(color: t.textSecondary, fontSize: 12),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis)),
            const SizedBox(height: 8),
            Expanded(child: LayoutBuilder(builder: (context, box) {
              final wide = box.maxWidth >= 1100 && box.maxHeight >= 340;
              final single = box.maxWidth < 800 || box.maxHeight < 350;
              final content = single
                  ? Column(children: [
                      Wrap(spacing: 8, children: [
                        _chip(tr('请求', 'Request', 'リクエスト'), !_smallResponse,
                            () => setState(() => _smallResponse = false)),
                        _chip(tr('响应', 'Response', 'レスポンス'), _smallResponse,
                            () => setState(() => _smallResponse = true)),
                      ]),
                      const SizedBox(height: 6),
                      Expanded(
                          child: _pane(_smallResponse,
                              compact: box.maxHeight < 300)),
                    ])
                  : Row(children: [
                      Expanded(child: _pane(false)),
                      const SizedBox(width: 10),
                      Expanded(child: _pane(true))
                    ]);
              return Row(children: [
                if (wide) ...[
                  SizedBox(width: 218, child: _collection()),
                  const SizedBox(width: 10)
                ],
                Expanded(child: content),
              ]);
            })),
          ]));
    });
  }
}
