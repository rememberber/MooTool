import 'dart:convert' show JsonEncoder;
import 'package:flutter/material.dart';

import '../../app/app_controller.dart';
import '../../design/widgets.dart';
import '../calculator/calculator_engine.dart';
import '../color/color_engine.dart';
import '../cron/cron_engine.dart';
import '../encode/encode_engine.dart';
import '../regex/regex_engine.dart';
import '../../app/local_session.dart';
import '../../design/studio.dart';
import 'local_job.dart';
import '../time/time_engine.dart';
import '../ua/ua_engine.dart';
import 'io_workspace.dart';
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

class CalculatorToolPage extends StatelessWidget {
  const CalculatorToolPage({super.key, required this.controller});
  final AppController controller;

  @override
  Widget build(BuildContext context) {
    final engine = CalculatorEngine();
    return IoWorkspace(
      controller: controller,
      toolId: 'calculator',
      leftLabel: controller.t('calculator.expression'),
      rightLabel: controller.t('tool.io.output'),
      actions: [
        ToolActionButton(
            label: '=',
            onPressed: () => controller.runLocal('calculator', (session) {
                  session.right = engine.evaluateExpression(session.left);
                  controller.recordToolHistory(
                      toolId: 'calculator',
                      title: '=',
                      input: session.left,
                      output: session.right);
                })),
        ToolActionButton(
            label: controller.t('calculator.base'),
            onPressed: () => controller.runLocal('calculator', (session) {
                  session.right = engine.convertBase(
                      session.left,
                      int.parse(session.options['from'] ?? '10'),
                      int.parse(session.options['to'] ?? '16'));
                })),
        _field(controller, 'calculator', 'from', '10'),
        _field(controller, 'calculator', 'to', '16'),
      ],
    );
  }
}

class TimeConvertToolPage extends StatelessWidget {
  const TimeConvertToolPage({super.key, required this.controller});
  final AppController controller;

  @override
  Widget build(BuildContext context) {
    final engine = TimeEngine();
    final session = controller.localFor('timeConvert');
    session.options.putIfAbsent('zone', () => 'Asia/Shanghai');
    session.options.putIfAbsent('unit', () => 'second');
    return IoWorkspace(
      controller: controller,
      toolId: 'timeConvert',
      leftLabel: controller.t('time.timestamp'),
      rightLabel: controller.t('time.local'),
      actions: [
        ToolActionButton(
            label: controller.t('time.toLocal'),
            onPressed: () => controller.runLocal('timeConvert', (session) {
                  final result = engine.timestampToLocal(
                      session.left,
                      session.options['unit'] ?? 'second',
                      session.options['zone'] ?? 'Asia/Shanghai');
                  session.right = result.localTime;
                  session.options['detectedUnit'] = result.unit;
                  controller.recordToolHistory(
                      toolId: 'timeConvert',
                      title: 'toLocal',
                      input: session.left,
                      output: session.right);
                })),
        ToolActionButton(
            label: controller.t('time.toTimestamp'),
            onPressed: () => controller.runLocal('timeConvert', (session) {
                  session.left = engine.localToTimestamp(
                      session.right,
                      session.options['unit'] ?? 'second',
                      session.options['zone'] ?? 'Asia/Shanghai');
                })),
        ToolActionButton(
            label: controller.t('time.now'),
            onPressed: () => controller.runLocal('timeConvert', (session) {
                  final now = DateTime.now().millisecondsSinceEpoch;
                  session.left = '${now ~/ 1000}';
                  session.right = engine.formatLocalTime(
                      now, session.options['zone'] ?? 'Asia/Shanghai');
                })),
        DropdownButton<String>(
          value: commonTimezones.contains(session.options['zone'])
              ? session.options['zone']
              : 'Asia/Shanghai',
          isExpanded: true,
          items: [
            for (final zone in commonTimezones)
              DropdownMenuItem(
                  value: zone,
                  child: Text(zone, style: const TextStyle(fontSize: 11)))
          ],
          onChanged: (value) {
            if (value == null) return;
            session.options['zone'] = value;
            controller.refresh();
          },
        ),
      ],
    );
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
      Duration timeout = const Duration(seconds: 12)}) async {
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

class CronToolPage extends StatelessWidget {
  const CronToolPage({super.key, required this.controller});
  final AppController controller;

  @override
  Widget build(BuildContext context) {
    final engine = CronEngine();
    return IoWorkspace(
      controller: controller,
      toolId: 'cron',
      leftLabel: controller.t('cron.expression'),
      rightLabel: controller.t('cron.next'),
      headerActions: [
        CompactButton(
          label: controller.t('tool.favorite'),
          onPressed: () {
            final session = controller.localFor('cron');
            controller.addFavorite('cron', session.left, session.left);
          },
        ),
      ],
      actions: [
        ToolActionButton(
            label: controller.t('cron.nextRuns'),
            onPressed: () => controller.runLocal('cron', (session) {
                  final zone = session.options['zone'] ?? 'Asia/Shanghai';
                  final runs =
                      engine.nextCronRuns(session.left, zone, count: 10);
                  session.right =
                      '${engine.describeCron(session.left, controller.settings.language.name)}\n${runs.join('\n')}';
                  controller.recordToolHistory(
                      toolId: 'cron',
                      title: session.left,
                      input: session.left,
                      output: session.right);
                })),
        for (final preset in cronPresets)
          CompactButton(
            label: preset.$1,
            onPressed: () {
              controller.localFor('cron').left = preset.$2;
              controller.refresh();
            },
          ),
      ],
    );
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
          if (session.tab == 'asymmetric')
            info(controller.t('crypto.asymmetricPending')),
          info(tr(
              '私密本地会话 · 不保存密钥、明文、密文或随机密码。',
              'Private local session · passphrases, plaintext, ciphertext and generated secrets are not saved.',
              'プライベートセッション・鍵、平文、暗号文、生成値を保存しません。')),
        ]);
  }
}

class ColorBoardToolPage extends StatelessWidget {
  const ColorBoardToolPage({super.key, required this.controller});
  final AppController controller;

  @override
  Widget build(BuildContext context) {
    final engine = ColorEngine();
    final session = controller.localFor('colorBoard');
    return IoWorkspace(
      controller: controller,
      toolId: 'colorBoard',
      leftLabel: controller.t('color.primary'),
      rightLabel: controller.t('color.result'),
      headerActions: [
        CompactButton(
          label: controller.t('tool.favorite'),
          onPressed: () =>
              controller.addFavorite('colorBoard', session.left, session.right),
        ),
        CompactButton(
          label: controller.t('color.pick'),
          onPressed: () => controller.pickScreenColorInto('colorBoard'),
        ),
      ],
      actions: [
        ToolActionButton(
            label: controller.t('color.parse'),
            onPressed: () => controller.runLocal('colorBoard', (session) {
                  final color = engine.parseColor(session.left);
                  session.right = engine.formatColor(color, 'HEX_UPPER');
                })),
        ToolActionButton(
            label: controller.t('color.invert'),
            onPressed: () => controller.runLocal('colorBoard', (session) {
                  final color = engine.applyColorOperation(
                      'invert',
                      engine.parseColor(session.left),
                      const RgbColor(r: 0, g: 0, b: 0));
                  session.right = engine.formatColor(color, 'HEX_UPPER');
                })),
        Wrap(
          spacing: 4,
          runSpacing: 4,
          children: [
            for (final color in standardColors)
              GestureDetector(
                onTap: () {
                  session.left = color;
                  controller.refresh();
                },
                child:
                    Container(width: 18, height: 18, color: _parseHex(color)),
              ),
          ],
        ),
      ],
    );
  }

  Color _parseHex(String value) {
    final hex = value.replaceFirst('#', '');
    return Color(int.parse('FF$hex', radix: 16));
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

Widget _field(
    AppController controller, String toolId, String key, String fallback) {
  final session = controller.localFor(toolId);
  return BoundTextField(
    key: ValueKey('$toolId-option-$key'),
    value: session.options[key] ?? fallback,
    decoration: InputDecoration(labelText: key, isDense: true),
    obscureText: toolId == 'crypto' && key == 'key',
    onChanged: (value) {
      session.options[key] = value;
      controller.scheduleSave();
    },
  );
}
