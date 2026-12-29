import 'package:flutter/material.dart';
import 'package:file_selector/file_selector.dart';
import '../image/image_job.dart';
import '../pdf/pdf_bridge.dart';
import '../../app/app_controller.dart';
import '../../app/local_session.dart';
import '../../design/studio.dart';
import '../../design/surfaces.dart';
import '../../design/theme.dart';
import '../../design/widgets.dart';
import '../calculator/calculator_engine.dart';
import '../color/color_engine.dart';

abstract class _UtilityState<T extends StatefulWidget> extends State<T> {
  AppController get controller;
  String get id;
  LocalSession get session => controller.localFor(id);
  String tr(String zh, String en, String ja) =>
      studioText(controller.settings.language, zh, en, ja);
  void update(VoidCallback fn) {
    setState(fn);
    controller.scheduleSave();
  }

  Widget tabs(List<(String, String)> tabs) =>
      Wrap(spacing: 8, runSpacing: 6, children: [
        for (final t in tabs)
          CompactButton(
              label: t.$2,
              primary: session.tab == t.$1,
              onPressed: () => update(() {
                    session.tab = t.$1;
                    session.notice = '';
                    session.right = '';
                  }))
      ]);
  Widget caption(String text) => Text(text,
      style: Theme.of(context)
          .textTheme
          .bodySmall
          ?.copyWith(color: tokensOf(context).textSecondary));
  Widget section(String title, Widget content) => QuietPanel(
      child: Padding(
          padding: const EdgeInsets.all(14),
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text(title,
                style: Theme.of(context)
                    .textTheme
                    .titleMedium
                    ?.copyWith(fontWeight: FontWeight.w600)),
            const SizedBox(height: 12),
            content
          ])));
  Widget option(
      String key, String label, List<String> values, String fallback) {
    final saved = session.options[key] ?? fallback,
        chosen = values.contains(saved) ? saved : fallback;
    session.options[key] = chosen;
    return InputDecorator(
        decoration: InputDecoration(labelText: label, isDense: true),
        child: DropdownButtonHideUnderline(
            child: DropdownButton<String>(
                isExpanded: true,
                isDense: true,
                value: chosen,
                items: [
                  for (final value in values)
                    DropdownMenuItem(value: value, child: Text(value))
                ],
                onChanged: (v) {
                  if (v != null) update(() => session.options[key] = v);
                })));
  }

  Widget canvas(Widget child) => Stack(children: [
        const Positioned.fill(child: QuietBackdrop()),
        Positioned.fill(
            child: SingleChildScrollView(
                padding: const EdgeInsets.all(16), child: child))
      ]);
}

class CalculatorToolPage extends StatefulWidget {
  const CalculatorToolPage({super.key, required this.controller});
  final AppController controller;
  @override
  State<CalculatorToolPage> createState() => _CalculatorState();
}

class _CalculatorState extends _UtilityState<CalculatorToolPage> {
  @override
  AppController get controller => widget.controller;
  @override
  String get id => 'calculator';
  final engine = CalculatorEngine();
  void calculate([String? operation]) {
    controller.runLocal(id, (s) {
      if (s.tab == 'base') {
        s.right = engine.convertBase(
            s.left,
            int.parse(s.options['from'] ?? '10'),
            int.parse(s.options['to'] ?? '16'));
      } else if (s.tab == 'advanced') {
        final rhs = s.options['rhs'] ?? '';
        s.right = switch (operation) {
          'lcm' => engine.lcm(s.left, rhs),
          'permutation' => engine.permutation(s.left, rhs),
          'combination' => engine.combination(s.left, rhs),
          _ => engine.gcd(s.left, rhs)
        };
      } else {
        s.right = engine.evaluateExpression(s.left);
      }
      controller.recordToolHistory(
          toolId: id, title: s.tab, input: s.left, output: s.right);
    });
    setState(() {});
  }

  void press(String digit) {
    if (digit == '=') {
      calculate();
      return;
    }
    update(() {
      if (digit == 'AC') {
        session.left = '';
        session.right = '';
        session.notice = '';
      } else if (digit == '⌫') {
        if (session.left.isNotEmpty)
          session.left = session.left.substring(0, session.left.length - 1);
      } else if (session.left.length < 500) {
        session.left += digit;
      }
    });
  }

  Widget keypad() => LayoutBuilder(builder: (context, c) {
        final width = (c.maxWidth - 24) / 4;
        return Wrap(spacing: 8, runSpacing: 8, children: [
          for (final key in [
            'AC',
            '⌫',
            '(',
            ')',
            '7',
            '8',
            '9',
            '/',
            '4',
            '5',
            '6',
            '*',
            '1',
            '2',
            '3',
            '-',
            '0',
            '.',
            '=',
            '+'
          ])
            SizedBox(
                width: width,
                height: 42,
                child: CompactButton(
                    label: key,
                    primary: key == '=',
                    onPressed: () => press(key)))
        ]);
      });
  @override
  Widget build(BuildContext context) {
    final mode = session.tab;
    final controls = section(
        tr('计算', 'Calculate', '計算'),
        Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          if (mode == 'base') ...[
            option('from', tr('原进制', 'From base', '変換元'),
                [for (var i = 2; i <= 36; i++) '$i'], '10'),
            const SizedBox(height: 12),
            option('to', tr('目标进制', 'To base', '変換先'),
                [for (var i = 2; i <= 36; i++) '$i'], '16'),
            const SizedBox(height: 12),
            CompactButton(
                label: tr('转换', 'Convert', '変換'),
                primary: true,
                onPressed: calculate),
          ] else if (mode == 'advanced') ...[
            BoundTextField(
                value: session.options['rhs'] ?? '',
                decoration: InputDecoration(
                    labelText: tr('第二整数', 'Second integer', '第2整数')),
                onChanged: (v) => update(() => session.options['rhs'] = v)),
            const SizedBox(height: 12),
            for (final choice in [
              ('gcd', 'GCD'),
              ('lcm', 'LCM'),
              ('permutation', 'P(n,m)'),
              ('combination', 'C(n,m)')
            ])
              Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: CompactButton(
                      label: choice.$2,
                      primary: choice.$1 == 'gcd',
                      onPressed: () => calculate(choice.$1)))
          ] else
            keypad(),
          const SizedBox(height: 12),
          caption(mode == 'expr'
              ? tr(
                  '整数及有理数精确计算；非终止小数显示至 24 位。',
                  'Exact rational arithmetic; nonterminating decimals round to 24 places.',
                  '整数・有理数を厳密計算。循環小数は24桁まで。')
              : tr(
                  '本机处理；不会执行表达式中的代码。',
                  'Local computation, never executing expressions as code.',
                  'ローカル計算のみ。コードは実行しません。'))
        ]));
    final display = section(
        tr('算式与结果', 'Expression and result', '計算式と結果'),
        Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          BoundTextField(
              value: session.left,
              maxLines: 3,
              decoration: InputDecoration(
                  labelText: tr('输入', 'Input', '入力'),
                  hintText: mode == 'expr' ? '2 * (3 + 4)' : '255'),
              onChanged: (v) => update(() => session.left = v)),
          const SizedBox(height: 20),
          caption(tr('结果', 'Result', '結果')),
          const SizedBox(height: 6),
          ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 80, maxHeight: 160),
              child: SingleChildScrollView(
                  child: SelectableText(
                      session.right.isEmpty ? '—' : session.right,
                      style: TextStyle(
                          fontSize: session.right.length > 24 ? 18 : 32,
                          fontWeight: FontWeight.w500,
                          fontFamily: 'monospace',
                          color: tokensOf(context).textPrimary)))),
          if (session.notice.isNotEmpty) caption(session.notice),
          Wrap(spacing: 8, runSpacing: 6, children: [
            CompactButton(
                label: tr('复制结果', 'Copy result', '結果をコピー'),
                icon: Icons.copy,
                onPressed: session.right.isEmpty
                    ? null
                    : () => controller.copyText(session.right)),
            CompactButton(
                label: tr('清空', 'Clear', '消去'),
                icon: Icons.clear,
                onPressed: () => press('AC')),
          ])
        ]));
    return canvas(
        Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      tabs([
        ('expr', tr('算术', 'Arithmetic', '算術')),
        ('base', tr('进制转换', 'Base conversion', '基数変換')),
        ('advanced', tr('整数运算', 'Integer tools', '整数演算'))
      ]),
      const SizedBox(height: 12),
      LayoutBuilder(
          builder: (context, c) => c.maxWidth > 690
              ? Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Expanded(flex: 3, child: display),
                  const SizedBox(width: 12),
                  Expanded(flex: 2, child: controls)
                ])
              : Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [display, const SizedBox(height: 12), controls])),
    ]));
  }
}

class ColorBoardToolPage extends StatefulWidget {
  const ColorBoardToolPage({super.key, required this.controller});
  final AppController controller;
  @override
  State<ColorBoardToolPage> createState() => _ColorBoardState();
}

class _ColorBoardState extends _UtilityState<ColorBoardToolPage> {
  @override
  AppController get controller => widget.controller;
  @override
  String get id => 'colorBoard';
  final engine = ColorEngine();
  RgbColor color = const RgbColor(r: 115, g: 141, b: 118);
  RgbColor foreground = const RgbColor(r: 0, g: 0, b: 0);
  String notice = '';
  List<RgbColor> photoPalette = [];
  PdfCancellation? readCancel;
  ImageJob? paletteJob;
  bool extracting = false;
  Future<void> extractPalette() async {
    if (extracting) return;
    final bridge = PdfBridge();
    if (!bridge.available) {
      setState(() => notice = tr('本地媒体组件不可用', 'Local media helper unavailable',
          'ローカルメディアヘルパーが利用できません'));
      return;
    }
    final cancel = PdfCancellation();
    readCancel = cancel;
    setState(() {
      extracting = true;
      notice = '';
    });
    try {
      final selection = await openFile(acceptedTypeGroups: [
        const XTypeGroup(
            label: 'Images',
            extensions: ['png', 'jpg', 'jpeg', 'bmp', 'gif', 'webp'])
      ]);
      if (selection == null || !mounted || cancel.cancelled) return;
      final bytes = await bridge.readMedia(selection.path, cancel);
      cancel.check();
      final job = ImageJob();
      paletteJob = job;
      final values =
          await job.run<List<String>>({'op': 'palette', 'bytes': bytes});
      if (mounted && !cancel.cancelled)
        setState(() => photoPalette = values.map(engine.parseColor).toList());
    } catch (error) {
      if (mounted)
        setState(() =>
            notice = error.toString().replaceFirst('FormatException: ', ''));
    } finally {
      if (mounted) setState(() => extracting = false);
      readCancel = null;
      paletteJob = null;
    }
  }

  void cancelPalette() {
    readCancel?.cancel();
    paletteJob?.cancel();
  }

  @override
  void dispose() {
    cancelPalette();
    super.dispose();
  }

  @override
  void initState() {
    super.initState();
    try {
      color = engine.parseColor(session.left);
    } catch (_) {
      session.left = engine.formatColor(color, 'HEX_UPPER');
    }
    try {
      foreground = engine.parseColor(
          session.options['foreground'] ?? engine.bestTextColor(color));
    } catch (_) {}
  }

  Color uiColor(RgbColor c) => Color.fromARGB(255, c.r, c.g, c.b);
  String hex(RgbColor c) => engine.formatColor(c, 'HEX_UPPER');
  void apply(RgbColor c) {
    update(() {
      color = c;
      session.left = hex(c);
      session.right = engine.hslString(c);
      notice = '';
    });
  }

  void parse() {
    try {
      apply(engine.parseColor(session.left));
    } catch (error) {
      setState(() =>
          notice = error.toString().replaceFirst('FormatException: ', ''));
    }
  }

  void parseForeground() {
    try {
      update(() =>
          foreground = engine.parseColor(session.options['foreground'] ?? ''));
    } catch (error) {
      setState(() => notice = error.toString());
    }
  }

  Widget swatch(RgbColor c) {
    final selected = c == color;
    return Tooltip(
        message: hex(c),
        child: Semantics(
            button: true,
            label: hex(c),
            selected: selected,
            child: InkWell(
                onTap: () => apply(c),
                borderRadius: BorderRadius.circular(14),
                child: Container(
                    width: 62,
                    height: 46,
                    decoration: BoxDecoration(
                        color: uiColor(c),
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(
                            color: selected
                                ? tokensOf(context).actionFill
                                : tokensOf(context).border,
                            width: selected ? 2 : 1)),
                    alignment: Alignment.center,
                    child: selected
                        ? Icon(Icons.check,
                            size: 18,
                            color: uiColor(
                                engine.parseColor(engine.bestTextColor(c))))
                        : null))));
  }

  Widget valueRow(String label, String value) => Row(children: [
        SizedBox(width: 48, child: caption(label)),
        Expanded(
            child: SelectableText(value,
                style: const TextStyle(fontFamily: 'monospace'))),
        IconButton(
            tooltip: tr('复制', 'Copy', 'コピー'),
            icon: const Icon(Icons.copy, size: 16),
            onPressed: () => controller.copyText(value))
      ]);
  @override
  Widget build(BuildContext context) {
    final bg = uiColor(color),
        best = uiColor(engine.parseColor(engine.bestTextColor(color))),
        ratio = engine.contrast(foreground, color),
        themeId = session.options['theme'] ?? 'default';
    final palette = colorThemes.firstWhere((p) => p.id == themeId,
        orElse: () => colorThemes.first);
    final primary = section(
        tr('色彩样本', 'Color specimen', '色彩サンプル'),
        Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Container(
              height: 170,
              padding: const EdgeInsets.all(18),
              decoration: BoxDecoration(
                  color: bg,
                  borderRadius: BorderRadius.circular(20),
                  boxShadow: [
                    BoxShadow(
                        color: bg.withValues(alpha: .2),
                        blurRadius: 18,
                        offset: const Offset(0, 6))
                  ]),
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text(tr('当前色值', 'CURRENT COLOR', '現在の色'),
                        style: TextStyle(
                            color: best, fontSize: 11, letterSpacing: 1.2)),
                    Text(hex(color),
                        style: TextStyle(
                            color: best,
                            fontSize: 34,
                            fontWeight: FontWeight.w500,
                            fontFamily: 'monospace')),
                    Text(engine.hslString(color),
                        style: TextStyle(color: best, fontSize: 12)),
                  ])),
          const SizedBox(height: 16),
          BoundTextField(
              value: session.left,
              decoration: const InputDecoration(labelText: 'HEX / RGB / HSL'),
              onChanged: (v) => update(() => session.left = v)),
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 8, children: [
            CompactButton(
                label: tr('应用', 'Apply', '適用'),
                primary: true,
                onPressed: parse),
            CompactButton(
                label: tr('取色', 'Pick screen color', '画面の色を取得'),
                icon: Icons.colorize,
                onPressed: () async {
                  await controller.pickScreenColorInto(id);
                  if (mounted) parse();
                }),
            CompactButton(
                label: tr('收藏', 'Favorite', 'お気に入り'),
                icon: Icons.star_border,
                onPressed: () =>
                    controller.addFavorite(id, hex(color), hex(color))),
            CompactButton(
                label: tr('反色', 'Invert', '反転'),
                onPressed: () => apply(
                    engine.applyColorOperation('invert', color, foreground))),
          ]),
          if (notice.isNotEmpty) caption(notice),
          const SizedBox(height: 8),
          valueRow('HEX', hex(color)),
          valueRow('RGB', engine.formatColor(color, 'RGB')),
          valueRow('HSL', engine.hslString(color)),
        ]));
    final contrastPanel = section(
        tr('可读性与对比', 'Readability & contrast', '読みやすさとコントラスト'),
        Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Container(
              padding: const EdgeInsets.all(18),
              decoration: BoxDecoration(
                  color: bg, borderRadius: BorderRadius.circular(16)),
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Aa',
                        style: TextStyle(
                            fontSize: 44,
                            fontWeight: FontWeight.w600,
                            color: uiColor(foreground))),
                    Text(tr('真正可读的文字', 'Readable text in context', '読みやすいテキスト'),
                        style: TextStyle(color: uiColor(foreground))),
                  ])),
          const SizedBox(height: 14),
          Row(children: [
            Expanded(
                child: Text('${ratio.toStringAsFixed(2)} : 1',
                    style: Theme.of(context).textTheme.headlineSmall)),
            Container(
                padding:
                    const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                decoration: BoxDecoration(
                    border: Border.all(color: tokensOf(context).border),
                    borderRadius: BorderRadius.circular(24)),
                child: Text(
                    ratio >= 7
                        ? 'AAA'
                        : ratio >= 4.5
                            ? 'AA'
                            : ratio >= 3
                                ? tr('大字 AA', 'Large AA', '大文字 AA')
                                : tr('未达标', 'Low', '不足'),
                    style: TextStyle(
                        color: tokensOf(context).textPrimary,
                        fontWeight: FontWeight.w600)))
          ]),
          caption(tr(
              '普通文字 AA ≥ 4.5:1 · AAA ≥ 7:1',
              'Normal text AA ≥ 4.5:1 · AAA ≥ 7:1',
              '通常文字 AA ≥ 4.5:1 · AAA ≥ 7:1')),
          const SizedBox(height: 12),
          BoundTextField(
              value: session.options['foreground'] ?? hex(foreground),
              decoration: InputDecoration(
                  labelText: tr('前景文字颜色', 'Foreground color', '文字色')),
              onChanged: (v) =>
                  update(() => session.options['foreground'] = v)),
          const SizedBox(height: 8),
          Wrap(spacing: 6, runSpacing: 8, children: [
            CompactButton(
                label: tr('应用前景', 'Set foreground', '文字色を適用'),
                onPressed: parseForeground),
            CompactButton(
                label: tr('最佳黑白', 'Best black/white', '最適な白黒'),
                onPressed: () => update(() {
                      foreground =
                          engine.parseColor(engine.bestTextColor(color));
                      session.options['foreground'] = hex(foreground);
                    })),
          ])
        ]));
    return canvas(
        Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      LayoutBuilder(
          builder: (context, c) => c.maxWidth > 700
              ? Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Expanded(child: primary),
                  const SizedBox(width: 12),
                  Expanded(child: contrastPanel)
                ])
              : Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                      primary,
                      const SizedBox(height: 12),
                      contrastPanel
                    ])),
      const SizedBox(height: 12),
      section(
          tr('色阶与配色', 'Tones & palettes', '色調とパレット'),
          Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [for (final c in engine.tones(color)) swatch(c)]),
            const SizedBox(height: 12),
            caption(tr('标准颜色', 'Standard colors', '標準色')),
            const SizedBox(height: 8),
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final c in standardColors) swatch(engine.parseColor(c))
            ]),
            const SizedBox(height: 16),
            option('theme', tr('主题色板', 'Theme palette', 'テーマパレット'),
                colorThemes.map((p) => p.id).toList(), 'default'),
            const SizedBox(height: 12),
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final c in palette.main) swatch(engine.parseColor(c))
            ]),
            const SizedBox(height: 12),
            Wrap(spacing: 8, runSpacing: 8, children: [
              CompactButton(
                  label:
                      tr('从本地图片提取配色', 'Extract from local image', 'ローカル画像から抽出'),
                  icon: Icons.photo_library_outlined,
                  onPressed: extracting ? null : extractPalette),
              if (extracting)
                CompactButton(
                    label: tr('取消', 'Cancel', '取消'), onPressed: cancelPalette),
            ]),
            if (extracting) const LinearProgressIndicator(minHeight: 2),
            if (photoPalette.isNotEmpty) ...[
              const SizedBox(height: 12),
              caption(tr(
                  '提取的主要不透明色彩（采样）', 'Sampled opaque colors', '抽出した不透明色（サンプル）')),
              Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [for (final c in photoPalette) swatch(c)])
            ],
            const SizedBox(height: 12),
            caption(tr(
                '颜色仅在本机转换；取色仅在明确点击时请求系统权限。',
                'All conversion is local; system color picking is only requested on explicit action.',
                '変換はローカルのみ。画面色取得は明示操作時のみ。'))
          ]))
    ]));
  }
}
