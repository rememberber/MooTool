import 'dart:convert' show JsonEncoder, jsonDecode;
import 'package:flutter/material.dart';

import '../../app/app_controller.dart';
import '../../design/widgets.dart';
import '../cron/cron_engine.dart';
import '../encode/encode_engine.dart';
import '../regex/regex_engine.dart';
import '../../app/local_session.dart';
import '../../design/studio.dart';
import 'local_job.dart';
import '../time/time_engine.dart';
import '../ua/ua_engine.dart';
import 'io_workspace.dart';
export 'utility_pages.dart';
import 'text_workbench.dart';

class EncodeToolPage extends StatelessWidget {
  const EncodeToolPage({super.key, required this.controller});
  final AppController controller;

  @override
  Widget build(BuildContext context) {
    final session = controller.localFor('encode');
    if (session.tab.isEmpty) session.tab = 'unicode';
    final engine = EncodeEngine();
    return IoWorkspace(
      controller: controller,
      toolId: 'encode',
      leftLabel: controller.t('tool.io.input'),
      rightLabel: controller.t('tool.io.output'),
      tabs: [
        ('unicode', controller.t('encode.tab.unicode')),
        ('url', controller.t('encode.tab.url')),
        ('hex', controller.t('encode.tab.hex')),
        ('ascii', controller.t('encode.tab.ascii')),
      ],
      actions: [
        ToolActionButton(
            label: controller.t('encode.forward'),
            icon: Icons.arrow_forward,
            onPressed: () => _convert(engine, true)),
        ToolActionButton(
            label: controller.t('encode.reverse'),
            icon: Icons.arrow_back,
            onPressed: () => _convert(engine, false)),
        if (session.tab == 'url')
          _option(session, 'charset', ['utf-8', 'gb2312']),
        if (session.tab == 'ascii')
          _option(session, 'asciiFormat', ['decimal', 'hex']),
      ],
    );
  }

  Widget _option(session, String key, List<String> values) {
    final current = session.options[key] ?? values.first;
    return DropdownButton<String>(
      value: values.contains(current) ? current : values.first,
      isExpanded: true,
      items: [
        for (final value in values)
          DropdownMenuItem(
              value: value,
              child: Text(value, style: const TextStyle(fontSize: 12)))
      ],
      onChanged: (value) {
        if (value == null) return;
        session.options[key] = value;
        controller.refresh();
      },
    );
  }

  void _convert(EncodeEngine engine, bool forward) {
    controller.runLocal('encode', (session) {
      final input = forward ? session.left : session.right;
      final output = switch (session.tab) {
        'url' => forward
            ? engine.urlEncode(
                input,
                session.options['charset'] == 'gb2312'
                    ? UrlCharset.gb2312
                    : UrlCharset.utf8)
            : engine.urlDecode(
                input,
                session.options['charset'] == 'gb2312'
                    ? UrlCharset.gb2312
                    : UrlCharset.utf8),
        'hex' => forward ? engine.textToHex(input) : engine.hexToText(input),
        'ascii' => forward
            ? engine.textToAscii(
                input,
                session.options['asciiFormat'] == 'hex'
                    ? AsciiFormat.hex
                    : AsciiFormat.decimal)
            : engine.asciiToText(input),
        _ => forward ? engine.toUnicode(input) : engine.fromUnicode(input),
      };
      if (forward) {
        session.right = output;
      } else {
        session.left = output;
      }
      controller.recordToolHistory(
          toolId: 'encode', title: session.tab, input: input, output: output);
    });
  }
}

class TimeConvertToolPage extends StatefulWidget {
  const TimeConvertToolPage({super.key, required this.controller});
  final AppController controller;
  @override
  State<TimeConvertToolPage> createState() => _TimeConvertState();
}

class _TimeConvertState extends _PrivateJobState<TimeConvertToolPage> {
  @override
  AppController get controller => widget.controller;
  @override
  String get toolId => 'timeConvert';
  final engine = TimeEngine();
  String get zone => session.options['zone'] ?? 'Asia/Shanghai';
  String get unit => session.options['unitMode'] ?? 'auto';
  void convert(String op) {
    controller.runLocal(toolId, (s) {
      if (op == 'now') {
        final now = DateTime.now().millisecondsSinceEpoch;
        final actual = unit == 'millisecond' ? 'millisecond' : 'second';
        final value = actual == 'second' ? now ~/ 1000 : now;
        s.left = value.toString();
        s.right = engine
            .timestampToLocal(s.left, actual, zone, strictUnit: true)
            .localTime;
        s.options['detectedUnit'] = actual;
      } else if (op == 'toLocal') {
        final result =
            engine.timestampToLocal(s.left, unit, zone, strictUnit: true);
        s.right = result.localTime;
        s.options['detectedUnit'] = result.unit;
        s.options['instant'] = result.milliseconds.toString();
      } else {
        if (unit == 'auto')
          throw const FormatException(
              'Select seconds or milliseconds explicitly before converting local time.');
        s.left = engine.localToTimestamp(s.right, unit, zone,
            ambiguity: s.options['ambiguity'] ?? 'reject');
        s.options['detectedUnit'] = unit;
      }
    });
    setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    if (!commonTimezones.contains(zone))
      session.options['zone'] = 'Asia/Shanghai';
    return IoWorkspace(
        controller: controller,
        toolId: toolId,
        leftLabel: tr('Unix 时间戳', 'Unix timestamp', 'Unix タイムスタンプ'),
        rightLabel: tr('本地日期时间', 'Local date and time', 'ローカル日時'),
        actions: [
          option(tr('时区', 'Timezone', 'タイムゾーン'), 'zone',
              [for (final z in commonTimezones) (z, z)], 'Asia/Shanghai'),
          option(
              tr('单位', 'Unit', '単位'),
              'unitMode',
              [
                ('auto', tr('自动识别', 'Auto detect', '自動判別')),
                ('second', tr('秒', 'Seconds', '秒')),
                ('millisecond', tr('毫秒', 'Milliseconds', 'ミリ秒'))
              ],
              'auto'),
          ToolActionButton(
              label: controller.t('time.toLocal'),
              icon: Icons.arrow_forward,
              onPressed: () => convert('toLocal')),
          ToolActionButton(
              label: controller.t('time.toTimestamp'),
              icon: Icons.arrow_back,
              onPressed: () => convert('toTimestamp')),
          ToolActionButton(
              label: controller.t('time.now'),
              icon: Icons.schedule,
              onPressed: () => convert('now')),
          option(
              tr('夏令时重叠', 'DST overlap', '夏時間の重複'),
              'ambiguity',
              [
                ('reject', tr('先拒绝并提醒', 'Reject and ask', '拒否して通知')),
                ('earlier', tr('较早的一次', 'Earlier occurrence', '早い方')),
                ('later', tr('较晚的一次', 'Later occurrence', '遅い方'))
              ],
              'reject'),
          info(engine.formatTimezoneLabel(
              zone, int.tryParse(session.options['instant'] ?? ''))),
          info(tr(
              '反向转换须选明确单位。不存在的本地时间会拒绝，重复时间需选择发生次序。',
              'Select a unit for reverse conversion. Missing local times are rejected; repeated times require an explicit occurrence.',
              '逆変換には単位を指定。存在しない日時は拒否し、重複時刻は発生順を選択。')),
        ]);
  }
}

abstract class _PrivateJobState<T extends StatefulWidget> extends State<T> {
  AppController get controller;
  String get toolId;
  LocalSession get session => controller.localFor(toolId);
  LocalJob? job;
  bool get busy => job != null;
  String tr(String zh, String en, String ja) =>
      studioText(controller.settings.language, zh, en, ja);
  Future<void> runJob(String operation, Map<String, String> args,
          {bool toLeft = false,
          Duration timeout = const Duration(seconds: 12)}) =>
      controller.updateProtectedJob(
          () => _runJob(operation, args, toLeft: toLeft, timeout: timeout));
  Future<void> _runJob(String operation, Map<String, String> args,
      {required bool toLeft, required Duration timeout}) async {
    if (busy) return;
    final frozen = session, worker = LocalJob(timeout: timeout);
    setState(() {
      job = worker;
      frozen.notice = '';
    });
    try {
      final result = await worker.run(operation, args);
      if (mounted && identical(job, worker) && identical(session, frozen)) {
        if (toLeft) {
          frozen.left = result;
        } else {
          frozen.right = result;
        }
      }
    } catch (error) {
      if (mounted && identical(job, worker) && identical(session, frozen))
        frozen.notice = error.toString().replaceFirst('FormatException: ', '');
    } finally {
      if (mounted && identical(job, worker)) setState(() => job = null);
    }
  }

  void cancel() {
    job?.cancel();
  }

  @override
  void dispose() {
    cancel();
    super.dispose();
  }

  Widget option(
      String name, String key, List<(String, String)> items, String fallback) {
    session.options.putIfAbsent(key, () => fallback);
    final value = session.options[key];
    return InputDecorator(
        decoration: InputDecoration(labelText: name, isDense: true),
        child: DropdownButtonHideUnderline(
            child: DropdownButton<String>(
          isDense: true,
          isExpanded: true,
          value: items.any((p) => p.$1 == value) ? value : fallback,
          items: [
            for (final item in items)
              DropdownMenuItem(
                  value: item.$1,
                  child: Text(item.$2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 12)))
          ],
          onChanged: busy
              ? null
              : (v) {
                  if (v != null) setState(() => session.options[key] = v);
                },
        )));
  }

  Widget field(String key, String label,
      {String fallback = '', bool secret = false}) {
    session.options.putIfAbsent(key, () => fallback);
    return BoundTextField(
        key: ValueKey('$toolId-$key'),
        value: session.options[key]!,
        obscureText: secret,
        decoration: InputDecoration(labelText: label, isDense: true),
        onChanged: (v) {
          session.options[key] = v;
        });
  }

  Widget info(String text) =>
      Text(text, style: Theme.of(context).textTheme.bodySmall);
}

class RegexToolPage extends StatefulWidget {
  const RegexToolPage({super.key, required this.controller});
  final AppController controller;
  @override
  State<RegexToolPage> createState() => _RegexToolPageState();
}

class _RegexToolPageState extends _PrivateJobState<RegexToolPage> {
  @override
  AppController get controller => widget.controller;
  @override
  String get toolId => 'regex';
  void run(String operation) =>
      runJob(operation, {...session.options, 'source': session.left},
          timeout: const Duration(seconds: 3));
  Widget flag(String key, String label, {bool initial = false}) {
    session.options.putIfAbsent(key, () => initial ? 'true' : 'false');
    return FilterChip(
        label: Text(label),
        selected: session.options[key] == 'true',
        onSelected: busy
            ? null
            : (value) => setState(
                () => session.options[key] = value ? 'true' : 'false'));
  }

  @override
  Widget build(BuildContext context) {
    return IoWorkspace(
        controller: controller,
        toolId: toolId,
        leftLabel: tr('测试文本', 'Test text', 'テスト文字列'),
        rightLabel: tr('结果预览', 'Result preview', '結果プレビュー'),
        privateSession: true,
        busy: busy,
        onCancel: cancel,
        headerActions: [
          CompactButton(
              label: tr('收藏表达式', 'Save pattern', '式を保存'),
              icon: Icons.star_border,
              onPressed: busy
                  ? null
                  : () {
                      final pattern = session.options['pattern'] ?? '';
                      if (pattern.isNotEmpty)
                        controller.addFavorite('regex', pattern, pattern);
                    })
        ],
        actions: [
          field('pattern', tr('表达式', 'Pattern', '正規表現'),
              fallback: r'(moo)(\d+)'),
          ToolActionButton(
              label: tr('匹配', 'Match', '照合'),
              icon: Icons.search,
              onPressed: () => run('match')),
          field('replacement', tr('替换模板', 'Replacement', '置換文字列'),
              fallback: r'$1'),
          ToolActionButton(
              label: tr('预览替换', 'Preview replace', '置換プレビュー'),
              icon: Icons.find_replace,
              onPressed: () => run('replace')),
          Wrap(spacing: 4, runSpacing: 4, children: [
            flag('global', 'g', initial: true),
            flag('ignoreCase', 'i'),
            flag('multiline', 'm'),
            flag('dotAll', 's')
          ]),
          option(
              tr('常用表达式', 'Examples', 'サンプル'),
              'example',
              [
                ('', tr('选择示例', 'Choose example', '選択')),
                for (final preset in commonRegexes) (preset.$2, preset.$1)
              ],
              ''),
          CompactButton(
              label: tr('应用示例', 'Apply example', 'サンプルを使用'),
              onPressed: busy
                  ? null
                  : () {
                      final value = session.options['example'];
                      if (value != null && value.isNotEmpty)
                        setState(() => session.options['pattern'] = value);
                    }),
          info(tr(
              '本地会话 · 3 秒超时，最多 2048 个结果；收藏仅保存表达式。',
              'Local session · 3 s deadline, up to 2048 hits. Saving a pattern never stores source text.',
              'ローカルセッション・3 秒、最大 2048 件。保存は式のみ。')),
        ]);
  }
}

class CronToolPage extends StatefulWidget {
  const CronToolPage({super.key, required this.controller});
  final AppController controller;
  @override
  State<CronToolPage> createState() => _CronToolPageState();
}

class _CronToolPageState extends _PrivateJobState<CronToolPage> {
  @override
  AppController get controller => widget.controller;
  @override
  String get toolId => 'cron';
  Future<void> calculate() async {
    await runJob(
        'cron',
        {
          'source': session.left,
          'zone': session.options['zone'] ?? 'Asia/Shanghai',
          'dialect': session.options['dialect'] ?? 'quartz'
        },
        timeout: const Duration(seconds: 5));
    if (mounted) controller.scheduleSave();
  }

  @override
  Widget build(BuildContext context) {
    final unix = session.options['dialect'] == 'unix';
    if (!commonTimezones.contains(session.options['zone']))
      session.options['zone'] = 'Asia/Shanghai';
    return IoWorkspace(
        controller: controller,
        toolId: toolId,
        leftLabel: tr('Cron 表达式', 'Cron expression', 'Cron 式'),
        rightLabel: tr('接下来 10 次', 'Next 10 occurrences', '次の10回'),
        busy: busy,
        onCancel: cancel,
        headerActions: [
          CompactButton(
              label: controller.t('tool.favorite'),
              onPressed: busy
                  ? null
                  : () => controller.addFavorite(
                      toolId, session.left, session.left))
        ],
        actions: [
          option(tr('方言', 'Dialect', '方言'), 'dialect',
              [('quartz', 'Quartz · 6/7'), ('unix', 'Unix · 5')], 'quartz'),
          option(tr('时区', 'Timezone', 'タイムゾーン'), 'zone',
              [for (final z in commonTimezones) (z, z)], 'Asia/Shanghai'),
          ToolActionButton(
              label: tr('预览未来执行时间', 'Preview next runs', '次の実行を確認'),
              icon: Icons.schedule,
              onPressed: calculate),
          for (final preset in (unix
              ? const [
                  ('minute', '* * * * *'),
                  ('hour', '0 * * * *'),
                  ('day', '0 0 * * *'),
                  ('weekdays', '0 9 * * MON-FRI')
                ]
              : cronPresets))
            CompactButton(
                label: switch (preset.$1) {
                  'minute' => tr('每分钟', 'Every minute', '毎分'),
                  'hour' => tr('每小时', 'Every hour', '毎時'),
                  'day' => tr('每天', 'Every day', '毎日'),
                  _ => tr('工作日', 'Weekdays', '平日')
                },
                onPressed: busy
                    ? null
                    : () => setState(() => session.left = preset.$2)),
          info(unix
              ? tr(
                  '分 时 日 月 星期。日与星期都限定时使用 OR，星期日 0 或 7。',
                  'Minute hour day month weekday. Restricted day and weekday match by OR; Sunday 0 or 7.',
                  '分 時 日 月 曜日。両方指定は OR、日曜は 0 または 7。')
              : tr(
                  '秒 分 时 日 月 星期 [年]。日和星期必须一项为 ?；星期日=1。暂不支持 L/W/#。',
                  'Second minute hour day month weekday [year]. Exactly one day field must be ?. Sunday=1. L/W/# not supported.',
                  '秒 分 時 日 月 曜日 [年]。日・曜日の一方は ?。日曜=1。L/W/# 非対応。')),
          info(tr(
              '只预览，不创建任务。DST 缺失时间跳过，重叠时间显示两次并带偏移。',
              'Preview only; no jobs scheduled. DST gaps skipped, overlaps show both offsets.',
              'プレビューのみ。DST の欠落は省略し重複は両方のオフセットを表示。')),
        ]);
  }
}

class UaParseToolPage extends StatelessWidget {
  const UaParseToolPage({super.key, required this.controller});
  final AppController controller;

  @override
  Widget build(BuildContext context) {
    final engine = UaEngine();
    return IoWorkspace(
      controller: controller,
      toolId: 'uaParse',
      leftLabel: 'User-Agent',
      rightLabel: controller.t('tool.io.output'),
      actions: [
        ToolActionButton(
            label: controller.t('ua.parse'),
            onPressed: () => controller.runLocal('uaParse', (session) {
                  final result = engine.parseUserAgent(session.left);
                  session.right = const JsonEncoder.withIndent('  ')
                      .convert(result.toJson());
                  controller.recordToolHistory(
                      toolId: 'uaParse',
                      title: result.browser,
                      input: session.left,
                      output: session.right);
                })),
        for (final preset in uaPresets.take(4))
          CompactButton(
            label: preset.$1,
            onPressed: () {
              controller.localFor('uaParse').left = preset.$2;
              controller.refresh();
            },
          ),
      ],
    );
  }
}

class ConfigConvertToolPage extends StatelessWidget {
  const ConfigConvertToolPage({super.key, required this.controller});
  final AppController controller;
  @override
  Widget build(BuildContext context) =>
      TextWorkbench(controller: controller, toolId: 'ymlProperties');
}

class CryptoToolPage extends StatefulWidget {
  const CryptoToolPage({super.key, required this.controller});
  final AppController controller;
  @override
  State<CryptoToolPage> createState() => _CryptoToolPageState();
}

class _CryptoToolPageState extends _PrivateJobState<CryptoToolPage> {
  @override
  AppController get controller => widget.controller;
  @override
  String get toolId => 'crypto';
  void operate(String operation, String algorithm, {bool reverse = false}) {
    runJob(
        operation,
        {
          'algorithm': algorithm,
          'source': reverse ? session.right : session.left,
          'key': session.options['key'] ?? '',
          'length': session.options['length'] ?? '24'
        },
        toLeft: reverse,
        timeout: const Duration(seconds: 25));
  }

  @override
  Widget build(BuildContext context) {
    final algorithm = session.options['algorithm'] ?? 'AES-GCM',
        base = session.options['base'] ?? 'Base64',
        digest = session.options['digest'] ?? 'SHA-256';
    return IoWorkspace(
        controller: controller,
        toolId: toolId,
        leftLabel: controller.t('tool.io.input'),
        rightLabel: controller.t('tool.io.output'),
        privateSession: true,
        busy: busy,
        onCancel: cancel,
        tabs: [
          ('symmetric', controller.t('crypto.tab.symmetric')),
          ('digest', controller.t('crypto.tab.digest')),
          ('base', controller.t('crypto.tab.base')),
          ('random', controller.t('crypto.tab.random')),
          ('asymmetric', controller.t('crypto.tab.asymmetric')),
        ],
        actions: [
          if (session.tab == 'symmetric') ...[
            option(
                tr('加密方式', 'Cipher', '暗号方式'),
                'algorithm',
                [
                  ('AES-GCM', 'AES-256-GCM'),
                  ('AES', 'AES-ECB (legacy)'),
                  ('DES', 'DES-ECB (legacy)')
                ],
                'AES-GCM'),
            field(
                'key',
                algorithm == 'AES-GCM'
                    ? tr('口令 (12+ B)', 'Passphrase (12+ B)', 'パスフレーズ（12 バイト以上）')
                    : tr('旧格式密钥', 'Legacy key', '旧形式の鍵'),
                secret: true),
            ToolActionButton(
                label: controller.t('crypto.encrypt'),
                icon: Icons.lock_outline,
                onPressed: () => operate('encrypt', algorithm)),
            ToolActionButton(
                label: controller.t('crypto.decrypt'),
                icon: Icons.lock_open,
                onPressed: () => operate('decrypt', algorithm, reverse: true)),
            info(algorithm == 'AES-GCM'
                ? tr(
                    '认证加密 · PBKDF2-SHA256（600,000 次）· 每次随机盐和 nonce。修改密文或口令错误均拒绝。',
                    'Authenticated encryption · PBKDF2-SHA256 (600,000 rounds), random salt and nonce. Modified data or wrong passphrase is rejected.',
                    '認証付き暗号・PBKDF2-SHA256（600,000 回）、乱数 salt と nonce。改変や誤ったパスフレーズを拒否。')
                : tr(
                    '旧格式只用于兼容现有数据，ECB 不提供完整性保护，不建议生成新密文。',
                    'Legacy compatibility only: ECB has no integrity protection. Not recommended for new encrypted data.',
                    '既存データ互換専用。ECB は完全性を保護しないため新規暗号化非推奨。')),
          ],
          if (session.tab == 'digest') ...[
            option(
                tr('摘要算法', 'Digest', 'ハッシュ'),
                'digest',
                [
                  for (final value in [
                    'SHA-256',
                    'SHA-384',
                    'SHA-512',
                    'SM3',
                    'MD5',
                    'SHA-1'
                  ])
                    (value, value)
                ],
                'SHA-256'),
            ToolActionButton(
                label: controller.t('crypto.digest'),
                icon: Icons.fingerprint,
                onPressed: () => operate('digest', digest)),
            info(tr(
                'MD5 / SHA-1 仅用于兼容校验，不适合安全验证。',
                'MD5 / SHA-1 are legacy checksums, not security verification.',
                'MD5 / SHA-1 は互換チェック用であり安全性を保証しません。')),
          ],
          if (session.tab == 'base') ...[
            option(tr('编码', 'Encoding', 'エンコード'), 'base',
                [('Base64', 'Base64'), ('Base32', 'Base32')], 'Base64'),
            ToolActionButton(
                label: tr('编码', 'Encode', 'エンコード'),
                onPressed: () => operate('encode', base)),
            ToolActionButton(
                label: tr('解码', 'Decode', 'デコード'),
                onPressed: () => operate('decode', base, reverse: true)),
            info(tr(
                '编码并非加密。', 'Encoding is not encryption.', 'エンコードは暗号化ではありません。')),
          ],
          if (session.tab == 'random') ...[
            field('length', tr('长度（1–4096）', 'Length (1–4096)', '長さ（1–4096）'),
                fallback: '24'),
            for (final choice in [
              ('password', controller.t('crypto.password')),
              ('UUID', 'UUID'),
              ('digits', tr('随机数字', 'Random digits', '乱数')),
              ('string', tr('随机字符串', 'Random text', 'ランダム文字列'))
            ])
              ToolActionButton(
                  label: choice.$2,
                  icon: Icons.casino_outlined,
                  onPressed: () => operate('random', choice.$1)),
            info(tr(
                '密码和随机值由系统安全随机源生成。',
                'Passwords and random values use the OS secure random source.',
                'OS の安全な乱数を使用します。')),
          ],
          if (session.tab == 'asymmetric') ...[
            option(tr('RSA 位数', 'RSA bits', 'RSA ビット数'), 'bits',
                [('2048', '2048'), ('3072', '3072')], '2048'),
            ToolActionButton(
                label: tr('生成 RSA 密钥', 'Generate RSA keys', 'RSA 鍵生成'),
                icon: Icons.vpn_key,
                onPressed: () => runJob(
                    'rsa-generate', {'bits': session.options['bits'] ?? '2048'},
                    timeout: const Duration(seconds: 60))),
            CompactButton(
                label: tr('载入生成的私钥', 'Use generated private key', '生成した秘密鍵を使用'),
                onPressed: busy
                    ? null
                    : () {
                        try {
                          final pair = jsonDecode(session.right) as Map;
                          setState(() => session.options['pem'] =
                              pair['privatePem'] as String);
                        } catch (_) {
                          setState(() => session.notice = tr('请先生成密钥',
                              'Generate a key pair first', '先に鍵を生成してください'));
                        }
                      }),
            CompactButton(
                label: tr('载入生成的公钥', 'Use generated public key', '生成した公開鍵を使用'),
                onPressed: busy
                    ? null
                    : () {
                        try {
                          final pair = jsonDecode(session.right) as Map;
                          setState(() => session.options['pem'] =
                              pair['publicPem'] as String);
                        } catch (_) {
                          setState(() => session.notice = tr('请先生成密钥',
                              'Generate a key pair first', '先に鍵を生成してください'));
                        }
                      }),
            BoundTextField(
                key: const ValueKey('rsa-pem'),
                value: session.options['pem'] ?? '',
                maxLines: 4,
                decoration: const InputDecoration(labelText: 'PKCS#1 PEM'),
                onChanged: (v) => session.options['pem'] = v),
            ToolActionButton(
                label: tr('签名', 'Sign', '署名'),
                icon: Icons.draw_outlined,
                onPressed: () => runJob('rsa-sign', {
                      'source': session.left,
                      'pem': session.options['pem'] ?? ''
                    })),
            field('signature',
                tr('Base64 签名（验证）', 'Base64 signature', 'Base64 署名')),
            ToolActionButton(
                label: tr('验证签名', 'Verify signature', '署名を検証'),
                onPressed: () => runJob('rsa-verify', {
                      'source': session.left,
                      'pem': session.options['pem'] ?? '',
                      'signature': session.options['signature'] ?? ''
                    })),
            info(tr(
                'RSA-PSS SHA-256 / 32 字节 salt。支持 PKCS#1 未加密 PEM。非对称加密、SM2 尚不支持；请勿将私钥复制到不可信位置。',
                'RSA-PSS SHA-256 / 32-byte salt. Unencrypted PKCS#1 PEM only. Asymmetric encryption and SM2 are not supported; keep private keys safe.',
                'RSA-PSS SHA-256・32バイト salt。未暗号化 PKCS#1 PEM のみ。非対称暗号化・SM2 は未対応。')),
          ],
          info(tr(
              '私密本地会话 · 不保存密钥、明文、密文或随机密码。',
              'Private local session · passphrases, plaintext, ciphertext and generated secrets are not saved.',
              'プライベートセッション・鍵、平文、暗号文、生成値を保存しません。')),
        ]);
  }
}

class TextDiffToolPage extends StatelessWidget {
  const TextDiffToolPage({super.key, required this.controller});
  final AppController controller;
  @override
  Widget build(BuildContext context) =>
      TextWorkbench(controller: controller, toolId: 'textDiff');
}

class ReformatToolPage extends StatelessWidget {
  const ReformatToolPage({super.key, required this.controller});
  final AppController controller;
  @override
  Widget build(BuildContext context) =>
      TextWorkbench(controller: controller, toolId: 'reformat');
}

class ProtobufToolPage extends StatefulWidget {
  const ProtobufToolPage({super.key, required this.controller});
  final AppController controller;
  @override
  State<ProtobufToolPage> createState() => _ProtobufToolPageState();
}

class _ProtobufToolPageState extends _PrivateJobState<ProtobufToolPage> {
  @override
  AppController get controller => widget.controller;
  @override
  String get toolId => 'protobuf';
  void process(String operation, {bool toLeft = false}) {
    runJob(
        operation,
        {
          'source': toLeft ? session.right : session.left,
          'format': session.options['format'] ?? 'Hex',
          'to': session.options['format'] == 'Base64' ? 'Hex' : 'Base64',
          'schema': session.options['schema'] ?? '',
          'message': session.options['message'] ?? 'Person'
        },
        toLeft: toLeft);
  }

  @override
  Widget build(BuildContext context) {
    final schema = session.tab == 'json';
    session.options.putIfAbsent(
        'schema',
        () =>
            'syntax = "proto3"; message Person { string name = 1; int32 age = 2; repeated string tags = 3; }');
    return IoWorkspace(
        controller: controller,
        toolId: toolId,
        privateSession: true,
        busy: busy,
        onCancel: cancel,
        leftLabel: schema ? 'JSON' : tr('二进制文本', 'Binary text', 'バイナリテキスト'),
        rightLabel: schema
            ? (session.options['format'] ?? 'Hex')
            : tr('检查结果', 'Inspection result', '検査結果'),
        tabs: [
          ('json', tr('Schema 转换', 'Schema conversion', 'スキーマ変換')),
          ('wire', tr('Wire 检查', 'Wire inspector', 'Wire 検査'))
        ],
        actions: [
          option(tr('二进制格式', 'Binary format', 'バイナリ形式'), 'format',
              [('Hex', 'Hex'), ('Base64', 'Base64')], 'Hex'),
          if (schema) ...[
            field('message', tr('消息名称', 'Message name', 'メッセージ名'),
                fallback: 'Person'),
            BoundTextField(
                key: const ValueKey('proto-schema'),
                value: session.options['schema']!,
                maxLines: 5,
                decoration: InputDecoration(
                    labelText: tr(
                        '粘贴 .proto 定义', 'Paste .proto definition', '.proto 定義'),
                    isDense: true),
                onChanged: (v) => session.options['schema'] = v),
            ToolActionButton(
                label: tr('JSON → 二进制', 'JSON → Binary', 'JSON → バイナリ'),
                onPressed: () => process('proto-encode')),
            ToolActionButton(
                label: tr('二进制 → JSON', 'Binary → JSON', 'バイナリ → JSON'),
                onPressed: () => process('proto-decode', toLeft: true)),
            info(tr(
                '仅支持基础 proto3 标量字段与 repeated；不执行插件或加载外部文件。',
                'Basic proto3 scalar/repeated subset only. No external files or plugins.',
                '基本的な proto3 スカラー/repeated のみ。外部ファイルやプラグインを実行しません。')),
          ] else ...[
            ToolActionButton(
                label: tr('检查 Wire', 'Inspect wire', 'Wire 検査'),
                icon: Icons.manage_search,
                onPressed: () => process('wire')),
            ToolActionButton(
                label: tr('转换 Hex / Base64', 'Convert Hex / Base64',
                    'Hex / Base64 変換'),
                onPressed: () => process('proto-convert')),
            info(tr(
                '无需 schema · 只显示字段编号、wire 类型、偏移和有界原始字节，不推断数据结构。',
                'Schema-free · field number, wire type, offset and bounded raw bytes. No inferred structure.',
                'スキーマ不要・フィールド番号、wire 型、オフセット、制限付き生バイトのみ。')),
          ],
          info(tr(
              '本地会话 · 1 MiB / 2048 字段。',
              'Local session · 1 MiB / 2048 fields.',
              'ローカル・1 MiB / 2048 フィールド。')),
        ]);
  }
}
