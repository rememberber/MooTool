import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'quiet_canvas.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const FieldLab());
  if (Platform.environment['MOOTOOL_VISUAL_LAB_WINDOW'] == 'wide') {
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      try {
        await const MethodChannel(
                'com.rememberber.mootool.next.flutter/desktop')
            .invokeMethod<bool>('applyWindowPolicy', {
          'closeBehavior': 'quit',
          'trayEnabled': false,
          'startMaximized': true
        });
      } on PlatformException {
        // The design lab is also runnable as a pure widget.
      } on MissingPluginException {
        // No native host for a widget-rendered preview.
      }
    });
  }
}

class FieldLab extends StatefulWidget {
  const FieldLab({super.key});
  @override
  State<FieldLab> createState() => _FieldLabState();
}

class _FieldLabState extends State<FieldLab> {
  // The tactile styling is shared across Field/Focus. The control silhouettes
  // are softer than the work surface, without turning every tab into a pill.
  static const _controlRadius = 12.0;
  static const _primaryRadius = 16.0;
  static const _tabRadius = 12.0;
  static const _surfaceRadius = 16.0;
  static const _dialogRadius = 24.0;
  static const _cardRadius = 16.0;

  bool field = Platform.environment['MOOTOOL_VISUAL_LAB_CONCEPT'] != 'focus';
  bool dark = Platform.environment['MOOTOOL_VISUAL_LAB_THEME'] != 'light';
  bool note = false;
  bool inspector = true;
  bool quiet = true;
  bool glass = true;
  bool deckOpen = Platform.environment['MOOTOOL_VISUAL_LAB_DECK'] == 'true';
  String query = "";
  final input = TextEditingController(
      text:
          '{\n  "workspace": "local-studio",\n  "version": {"major":2,"minor":0},\n  "request": {\n    "method": "GET",\n    "path": "/api/tools",\n    "headers": {"Accept":"application/json"}\n  },\n  "tools": ["notes","json","http"],\n  "preferences": {"offline":true,"theme":"system"}\n}');
  final notes = TextEditingController(
      text:
          '把复杂的事情留给工具。\n\n今天的开发笔记\n• 先确认输入，再检查输出。\n• 保持文件在自己的设备上。\n\n下一步：整理 JSON 示例。');
  String result = '';
  String error = '';
  String? notice;
  int revision = 0;
  @override
  void initState() {
    super.initState();
    result = const JsonEncoder.withIndent('  ').convert(jsonDecode(input.text));
  }

  @override
  void dispose() {
    input.dispose();
    notes.dispose();
    super.dispose();
  }

  void format({bool compact = false}) {
    try {
      final parsed = jsonDecode(input.text);
      setState(() {
        result = compact
            ? jsonEncode(parsed)
            : const JsonEncoder.withIndent('  ').convert(parsed);
        error = '';
        revision++;
        notice = compact ? '已压缩 · 原文保留' : '已格式化 · 原文保留';
      });
    } on FormatException {
      setState(() {
        error = 'JSON 语法错误，原文未改动。请检查括号、引号与逗号。';
        notice = null;
      });
    }
  }

  Color get canvas => dark ? const Color(0xFF17191C) : const Color(0xFFF3F0EA);
  Color get panel => dark ? const Color(0xFF202328) : const Color(0xFFFCFAF6);
  Color get chrome => dark ? const Color(0xFF101215) : const Color(0xFFE7E3D9);
  Color get line => dark ? const Color(0xFF383C43) : const Color(0xFFD6D1C5);
  Color get fg => dark ? const Color(0xFFF0F0ED) : const Color(0xFF252624);
  Color get muted => dark ? const Color(0xFFB5B8BD) : const Color(0xFF686960);
  Color get accent => dark ? const Color(0xFFEBCB42) : const Color(0xFF8B5700);
  Color get keyColor =>
      dark ? const Color(0xFFEBCB42) : const Color(0xFFFFCF46);
  Color get errorColor =>
      dark ? const Color(0xFFFFA6A6) : const Color(0xFFB32929);
  TextStyle text(double size,
          {FontWeight weight = FontWeight.w400,
          Color? color,
          double? tracking,
          double? height}) =>
      TextStyle(
          fontSize: size,
          fontWeight: weight,
          color: color ?? fg,
          letterSpacing: tracking,
          height: height);
  Duration motion(BuildContext context) =>
      MediaQuery.disableAnimationsOf(context)
          ? Duration.zero
          : const Duration(milliseconds: 160);
  @override
  Widget build(BuildContext context) {
    return MaterialApp(
        debugShowCheckedModeBanner: false,
        title: 'MooTool · Visual Lab',
        theme: ThemeData(
          brightness: dark ? Brightness.dark : Brightness.light,
          scaffoldBackgroundColor: canvas,
          colorScheme: ColorScheme.fromSeed(
              seedColor: accent,
              brightness: dark ? Brightness.dark : Brightness.light),
          useMaterial3: true,
        ),
        home: CallbackShortcuts(
            bindings: {
              const SingleActivator(LogicalKeyboardKey.enter, meta: true): () {
                if (!note && !deckOpen) format();
              },
              const SingleActivator(LogicalKeyboardKey.keyK, meta: true): () =>
                  setState(() {
                    deckOpen = true;
                    query = "";
                  }),
              const SingleActivator(LogicalKeyboardKey.keyK, control: true):
                  () => setState(() {
                        deckOpen = true;
                        query = "";
                      }),
              const SingleActivator(LogicalKeyboardKey.escape): () =>
                  setState(() => deckOpen = false),
              const SingleActivator(LogicalKeyboardKey.enter, control: true):
                  () {
                if (!note && !deckOpen) format();
              },
            },
            child: Builder(
                builder: (context) => Scaffold(
                        body: SafeArea(
                            child: Stack(fit: StackFit.expand, children: [
                      if (quiet)
                        IgnorePointer(
                            child: CustomPaint(
                          painter: QuietCanvas(
                              dark: dark,
                              focus: !field,
                              isSurface: false,
                              base: canvas),
                        )),
                      ExcludeFocus(
                          excluding: deckOpen,
                          child: Column(children: [
                            _top(context),
                            Expanded(
                                child:
                                    field ? _field(context) : _focus(context)),
                            _foot(context),
                          ])),
                      if (deckOpen) _deck(context),
                    ]))))));
  }

  // Restrict actual backdrop blur to short chrome and the transient tool
  // deck rather than the full size text editors. Clip the sampling area.
  Widget _frost({required Widget child, double radius = 0, double sigma = 12}) {
    if (!glass) return child;
    final blur = BackdropFilter(
      filter: ui.ImageFilter.blur(sigmaX: sigma, sigmaY: sigma),
      child: child,
    );
    return radius == 0
        ? ClipRect(child: blur)
        : DecoratedBox(
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(radius),
              boxShadow: [
                BoxShadow(
                    color: Colors.black.withValues(alpha: dark ? .30 : .15),
                    blurRadius: 28,
                    offset: const Offset(0, 10)),
              ],
            ),
            child: ClipRRect(
                borderRadius: BorderRadius.circular(radius), child: blur),
          );
  }

  Color _satin(Color color, double opacity) =>
      glass ? color.withValues(alpha: opacity) : color;

  Widget _top(BuildContext context) => _frost(
      child: Material(
          color: _satin(chrome, dark ? .74 : .79),
          child: Container(
            height: 60,
            decoration:
                BoxDecoration(border: Border(bottom: BorderSide(color: line))),
            padding: const EdgeInsets.symmetric(horizontal: 18),
            child: Row(children: [
              Image.asset('assets/brand/mootool-logo.png',
                  width: 28, height: 28),
              const SizedBox(width: 9),
              Text('MooTool',
                  style: text(18, weight: FontWeight.w700, tracking: -.5)),
              const SizedBox(width: 20),
              if (MediaQuery.sizeOf(context).width >= 900) ...[
                Container(height: 26, width: 1, color: line),
                const SizedBox(width: 14),
                _toolTab(context, 'JSON', Icons.data_object, !note,
                    () => setState(() => note = false)),
                const SizedBox(width: 5),
                _toolTab(context, '随手记', Icons.notes, note,
                    () => setState(() => note = true)),
              ] else
                IconButton(
                    tooltip: note ? 'JSON' : '随手记',
                    onPressed: () => setState(() => note = !note),
                    icon: Icon(note ? Icons.data_object : Icons.notes,
                        color: fg)),
              const Spacer(),
              IconButton(
                  tooltip: '工具舱 · ⌘K',
                  onPressed: () => setState(() {
                        deckOpen = true;
                        query = '';
                      }),
                  icon: Icon(Icons.grid_view_rounded, color: accent, size: 20)),
              const SizedBox(width: 6),
              if (MediaQuery.sizeOf(context).width >= 1024) ...[
                Text('DESIGN LAB',
                    style: text(10,
                        color: muted, tracking: 1.0, weight: FontWeight.w600)),
                const SizedBox(width: 12),
              ],
              _mode(context, 'A  FIELD', field,
                  () => setState(() => field = true)),
              const SizedBox(width: 5),
              _mode(context, 'B  FOCUS', !field,
                  () => setState(() => field = false)),
              const SizedBox(width: 6),
              IconButton(
                tooltip: quiet ? '隐藏暗纹' : '显示暗纹',
                onPressed: () => setState(() => quiet = !quiet),
                icon: Icon(quiet ? Icons.grain : Icons.texture,
                    color: quiet ? accent : muted, size: 18),
              ),
              IconButton(
                tooltip: glass ? '关闭磨砂质感' : '开启磨砂质感',
                onPressed: () => setState(() => glass = !glass),
                icon: Icon(Icons.blur_on,
                    size: 20, color: glass ? accent : muted),
              ),
              IconButton(
                  tooltip: dark ? '浅色' : '深色',
                  onPressed: () => setState(() => dark = !dark),
                  icon: Icon(
                      dark
                          ? Icons.light_mode_outlined
                          : Icons.dark_mode_outlined,
                      color: muted,
                      size: 19)),
            ]),
          )));
  Widget _deck(BuildContext context) {
    final matches = [
      if (query.isEmpty || 'json 格式化 数据'.contains(query.toLowerCase())) 0,
      if (query.isEmpty || 'notes 随手记 笔记'.contains(query.toLowerCase())) 1
    ];
    return Stack(children: [
      Positioned.fill(
          child: ModalBarrier(
              color: Colors.black.withValues(alpha: .5),
              dismissible: true,
              onDismiss: () => setState(() => deckOpen = false),
              semanticsLabel: '关闭工具舱')),
      Center(
          child: Padding(
              padding: const EdgeInsets.all(24),
              child: ConstrainedBox(
                  constraints:
                      const BoxConstraints(maxWidth: 660, maxHeight: 460),
                  child: _frost(
                      radius: _dialogRadius,
                      sigma: 18,
                      child: Material(
                          color: _satin(panel, dark ? .85 : .87),
                          elevation: glass ? 0 : 12,
                          shadowColor: Colors.black.withValues(alpha: .3),
                          shape: RoundedRectangleBorder(
                              borderRadius:
                                  BorderRadius.circular(_dialogRadius),
                              side: BorderSide(color: line)),
                          clipBehavior: Clip.antiAlias,
                          child: Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                Container(
                                    color: _satin(chrome, .72),
                                    padding: const EdgeInsets.all(18),
                                    child: Row(children: [
                                      Container(
                                          width: 37,
                                          height: 37,
                                          decoration: BoxDecoration(
                                              color: keyColor,
                                              borderRadius:
                                                  BorderRadius.circular(
                                                      _controlRadius)),
                                          child: const Icon(
                                              Icons.grid_view_rounded,
                                              color: Color(0xFF231E10),
                                              size: 22)),
                                      const SizedBox(width: 12),
                                      Column(
                                          crossAxisAlignment:
                                              CrossAxisAlignment.start,
                                          children: [
                                            Text('工具舱',
                                                style: text(22,
                                                    weight: FontWeight.w600,
                                                    tracking: -.4)),
                                            Text('MOOTOOL / INSTRUMENTS',
                                                style: text(10,
                                                    color: muted,
                                                    tracking: 1.3,
                                                    weight: FontWeight.w600))
                                          ]),
                                      const Spacer(),
                                      IconButton(
                                          tooltip: '关闭工具舱',
                                          onPressed: () =>
                                              setState(() => deckOpen = false),
                                          icon: Icon(Icons.close, color: muted))
                                    ])),
                                Container(height: 1, color: line),
                                Padding(
                                  padding:
                                      const EdgeInsets.fromLTRB(20, 20, 20, 14),
                                  child: TextField(
                                      autofocus: true,
                                      onChanged: (q) =>
                                          setState(() => query = q.trim()),
                                      onSubmitted: (_) {
                                        if (matches.isNotEmpty)
                                          setState(() {
                                            note = matches.first == 1;
                                            deckOpen = false;
                                          });
                                      },
                                      style: text(15),
                                      decoration: InputDecoration(
                                          prefixIcon:
                                              Icon(Icons.search, color: accent),
                                          hintText: '查找一个工具…',
                                          hintStyle: text(14, color: muted),
                                          border: OutlineInputBorder(
                                              borderRadius:
                                                  BorderRadius.circular(
                                                      _controlRadius),
                                              borderSide:
                                                  BorderSide(color: line)),
                                          enabledBorder: OutlineInputBorder(
                                              borderRadius:
                                                  BorderRadius.circular(
                                                      _controlRadius),
                                              borderSide:
                                                  BorderSide(color: line)),
                                          focusedBorder: OutlineInputBorder(
                                              borderRadius:
                                                  BorderRadius.circular(
                                                      _controlRadius),
                                              borderSide:
                                                  BorderSide(color: accent)))),
                                ),
                                Expanded(
                                    child: ListView(
                                        padding: const EdgeInsets.fromLTRB(
                                            20, 4, 20, 14),
                                        children: [
                                      if (matches.isEmpty)
                                        Padding(
                                            padding: const EdgeInsets.all(24),
                                            child: Text('没有匹配的工具',
                                                style: text(14, color: muted))),
                                      for (final index in matches)
                                        Padding(
                                            padding: const EdgeInsets.only(
                                                bottom: 9),
                                            child: Material(
                                                color: _satin(canvas, .71),
                                                shape: RoundedRectangleBorder(
                                                    borderRadius:
                                                        BorderRadius.circular(
                                                            _cardRadius),
                                                    side: BorderSide(
                                                        color: line)),
                                                child: InkWell(
                                                    onTap: () => setState(() {
                                                          note = index == 1;
                                                          deckOpen = false;
                                                        }),
                                                    borderRadius:
                                                        BorderRadius.circular(
                                                            _cardRadius),
                                                    child: Padding(
                                                        padding:
                                                            const EdgeInsets
                                                                .all(14),
                                                        child: Row(children: [
                                                          Container(
                                                              width: 62,
                                                              height: 56,
                                                              decoration: BoxDecoration(
                                                                  color: chrome,
                                                                  borderRadius:
                                                                      BorderRadius
                                                                          .circular(
                                                                              7),
                                                                  border: Border.all(
                                                                      color:
                                                                          line)),
                                                              child: Center(
                                                                  child: Text(
                                                                      index == 0
                                                                          ? '{}'
                                                                          : 'Aa',
                                                                      style: text(
                                                                              26,
                                                                              weight: FontWeight.w600,
                                                                              color: accent,
                                                                              tracking: -1.1)
                                                                          .copyWith(fontFamily: 'monospace')))),
                                                          const SizedBox(
                                                              width: 15),
                                                          Expanded(
                                                              child: Column(
                                                                  crossAxisAlignment:
                                                                      CrossAxisAlignment
                                                                          .start,
                                                                  children: [
                                                                Text(
                                                                    index == 0
                                                                        ? 'JSON 工作台'
                                                                        : '随手记',
                                                                    style: text(
                                                                        16,
                                                                        weight:
                                                                            FontWeight.w600)),
                                                                const SizedBox(
                                                                    height: 5),
                                                                Text(
                                                                    index == 0
                                                                        ? '格式化、压缩与检查本地数据'
                                                                        : '捕捉想法，编辑纯文本',
                                                                    style: text(
                                                                        12,
                                                                        color:
                                                                            muted))
                                                              ])),
                                                          Text(
                                                              index == 0
                                                                  ? '01'
                                                                  : '02',
                                                              style: text(11,
                                                                  color: muted,
                                                                  tracking:
                                                                      1.0)),
                                                          const SizedBox(
                                                              width: 10),
                                                          Icon(
                                                              Icons
                                                                  .arrow_forward,
                                                              color: accent,
                                                              size: 20)
                                                        ]))))),
                                    ])),
                                Container(height: 1, color: line),
                                Padding(
                                    padding: const EdgeInsets.symmetric(
                                        horizontal: 20, vertical: 12),
                                    child: Row(children: [
                                      Text('实验中 · 2 个真实入口',
                                          style: text(11, color: muted)),
                                      const Spacer(),
                                      Text('↵ 打开   Esc 退出',
                                          style: text(11, color: muted))
                                    ]))
                              ]))))))
    ]);
  }

  Widget _toolTab(BuildContext context, String title, IconData icon,
          bool active, VoidCallback action) =>
      InkWell(
          onTap: action,
          borderRadius: BorderRadius.circular(_tabRadius),
          child: AnimatedContainer(
              duration: motion(context),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
              decoration: BoxDecoration(
                  color: active ? panel : Colors.transparent,
                  borderRadius: BorderRadius.circular(_tabRadius),
                  border:
                      Border.all(color: active ? line : Colors.transparent)),
              child: Row(children: [
                Icon(icon, size: 17, color: active ? accent : muted),
                const SizedBox(width: 8),
                Text(title,
                    style: text(13,
                        color: active ? fg : muted,
                        weight: active ? FontWeight.w600 : FontWeight.w400))
              ])));
  Widget _mode(BuildContext context, String label, bool active,
          VoidCallback action) =>
      InkWell(
          onTap: action,
          borderRadius: BorderRadius.circular(_tabRadius),
          child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 7),
              decoration: BoxDecoration(
                  color: active ? line : Colors.transparent,
                  borderRadius: BorderRadius.circular(_tabRadius)),
              child: Text(label,
                  style: text(11,
                      weight: FontWeight.w600,
                      color: active ? fg : muted,
                      tracking: .5))));
  Widget _field(BuildContext context) => Padding(
      padding: const EdgeInsets.fromLTRB(26, 24, 26, 24),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
          Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(note ? '02 / NOTES' : '01 / DATA',
                style: text(11,
                    color: accent, tracking: 1.8, weight: FontWeight.w700)),
            const SizedBox(height: 7),
            Text(note ? '随手记' : 'JSON 工作台',
                style: text(30, weight: FontWeight.w600, tracking: -.9)),
          ]),
          const Spacer(),
          if (!note) ...[
            _flat(
                '示例',
                Icons.description_outlined,
                () => setState(() {
                      input.text = '{"ready":true,"items":[1,2,3]}';
                      notice = null;
                    })),
            const SizedBox(width: 8),
            _flat(
                '清空',
                Icons.delete_outline,
                () => setState(() {
                      input.clear();
                      result = '';
                      notice = null;
                      error = '';
                    })),
          ],
        ]),
        const SizedBox(height: 18),
        Expanded(
            child: note
                ? _notePanel(context)
                : LayoutBuilder(builder: (context, c) {
                    final narrow = c.maxWidth < 740;
                    if (narrow)
                      return Column(children: [
                        Expanded(child: _inputPanel(context)),
                        const SizedBox(height: 8),
                        _actionStrip(context, horizontal: true),
                        const SizedBox(height: 8),
                        Expanded(child: _outputPanel(context)),
                      ]);
                    return Row(children: [
                      Expanded(child: _inputPanel(context)),
                      const SizedBox(width: 10),
                      _actionStrip(context, horizontal: false),
                      const SizedBox(width: 10),
                      Expanded(child: _outputPanel(context)),
                    ]);
                  })),
        if (error.isNotEmpty && !note)
          Padding(
              padding: const EdgeInsets.only(top: 10),
              child: Text(error, style: text(12, color: errorColor))),
      ]));
  Widget _fieldShell(Widget child, {QuietMotif motif = QuietMotif.both}) =>
      Container(
          decoration: BoxDecoration(
              color: Colors.transparent,
              border:
                  Border.all(color: line.withValues(alpha: dark ? .82 : .72)),
              borderRadius: BorderRadius.circular(_surfaceRadius),
              boxShadow: dark
                  ? const []
                  : [
                      BoxShadow(
                          color: Colors.black.withValues(alpha: .045),
                          blurRadius: 14,
                          offset: const Offset(0, 4)),
                    ]),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(_surfaceRadius),
            child: quiet
                ? CustomPaint(
                    painter: QuietCanvas(
                        dark: dark,
                        focus: !field,
                        isSurface: true,
                        base: _satin(panel, .96),
                        motif: motif),
                    child: child,
                  )
                : ColoredBox(color: _satin(panel, .96), child: child),
          ));
  Widget _label(String index, String title, String detail) => Container(
      height: 45,
      decoration: BoxDecoration(
          color: _satin(chrome, .86),
          border: Border(bottom: BorderSide(color: line))),
      padding: const EdgeInsets.symmetric(horizontal: 14),
      child: Row(children: [
        Text(index,
            style: text(10,
                color: accent, tracking: 1.0, weight: FontWeight.w700)),
        const SizedBox(width: 10),
        Text(title, style: text(13, weight: FontWeight.w600)),
        const Spacer(),
        Text(detail, style: text(11, color: muted)),
      ]));
  Widget _inputPanel(BuildContext context) => _fieldShell(
      Column(children: [
        _label('01', '输入', '可编辑'),
        Expanded(child: _editor(input, code: true)),
        _panelBottom('${input.text.split("\n").length} 行 · 原始内容',
            '${utf8.encode(input.text).length} B'),
      ]),
      motif: QuietMotif.sprig);
  Widget _outputPanel(BuildContext context) => _fieldShell(
      Column(children: [
        _label('02', '输出',
            error.isEmpty ? (result.isEmpty ? '等待输入' : 'JSON') : '语法错误'),
        Expanded(
            child: AnimatedSwitcher(
                duration: motion(context),
                child: result.isEmpty
                    ? Center(
                        key: const ValueKey('empty'),
                        child: Text('格式化后的 JSON 出现在这里',
                            style: text(13, color: muted)))
                    : SizedBox.expand(
                        key: ValueKey(revision),
                        child: SingleChildScrollView(
                            padding: const EdgeInsets.all(16),
                            child: SelectableText.rich(_syntax(result),
                                style: text(14, height: 1.7)
                                    .copyWith(fontFamily: 'monospace')))))),
        _panelBottom('${result.split("\n").length} 行 · 输出内容',
            '${utf8.encode(result).length} B'),
      ]),
      motif: QuietMotif.moth);
  Widget _panelBottom(String label, String detail) => Container(
      height: 30,
      padding: const EdgeInsets.symmetric(horizontal: 14),
      decoration: BoxDecoration(border: Border(top: BorderSide(color: line))),
      child: Row(children: [
        Text(label, style: text(11, color: muted)),
        const Spacer(),
        Text(detail,
            style: text(11, color: muted).copyWith(fontFamily: 'monospace'))
      ]));
  Widget _actionStrip(BuildContext context, {required bool horizontal}) {
    final children = <Widget>[
      _key('格式化', Icons.arrow_forward, () => format()),
      const SizedBox(width: 8, height: 8),
      _flat('压缩', Icons.compress, () => format(compact: true)),
      const SizedBox(width: 8, height: 8),
      _flat('复制', Icons.copy_outlined, () {
        Clipboard.setData(ClipboardData(text: result));
        setState(() => notice = '结果已复制');
      }),
    ];
    return horizontal
        ? Row(mainAxisAlignment: MainAxisAlignment.center, children: children)
        : Column(
            mainAxisAlignment: MainAxisAlignment.center, children: children);
  }

  Widget _key(String label, IconData icon, VoidCallback action) => Material(
      color: keyColor,
      shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(_primaryRadius)),
      child: InkWell(
          onTap: action,
          hoverColor: Colors.white.withValues(alpha: .19),
          focusColor: Colors.white.withValues(alpha: .26),
          highlightColor: Colors.black.withValues(alpha: .11),
          borderRadius: BorderRadius.circular(_primaryRadius),
          child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 15, vertical: 12),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                Icon(icon, color: const Color(0xFF231E10), size: 17),
                const SizedBox(width: 7),
                Text(label,
                    style: text(13,
                        weight: FontWeight.w700,
                        color: const Color(0xFF231E10)))
              ]))));
  Widget _flat(String label, IconData icon, VoidCallback fn) => Material(
      color: glass
          ? Color.alphaBlend(fg.withValues(alpha: dark ? .065 : .045), canvas)
              .withValues(alpha: .86)
          : Color.alphaBlend(fg.withValues(alpha: dark ? .065 : .045), canvas),
      shape: RoundedRectangleBorder(
          side: BorderSide(color: line.withValues(alpha: .75)),
          borderRadius: BorderRadius.circular(_controlRadius)),
      child: InkWell(
          onTap: fn,
          hoverColor: fg.withValues(alpha: .08),
          focusColor: accent.withValues(alpha: .14),
          highlightColor: fg.withValues(alpha: .12),
          borderRadius: BorderRadius.circular(_controlRadius),
          child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                Icon(icon, color: muted, size: 16),
                const SizedBox(width: 7),
                Text(label, style: text(12, color: fg))
              ]))));
  Widget _editor(TextEditingController controller, {required bool code}) =>
      TextField(
        controller: controller,
        onChanged: (_) => setState(() {}),
        maxLines: null,
        expands: true,
        textAlignVertical: TextAlignVertical.top,
        style: text(code ? 14 : 17, height: 1.7)
            .copyWith(fontFamily: code ? 'monospace' : null),
        decoration: const InputDecoration(
            contentPadding: EdgeInsets.all(18),
            border: InputBorder.none,
            filled: false,
            hintText: '输入内容'),
        smartQuotesType: SmartQuotesType.disabled,
        smartDashesType: SmartDashesType.disabled,
      );
  TextSpan _syntax(String value) {
    final spans = <TextSpan>[];
    final pattern =
        RegExp(r'"(?:\\.|[^"\\])*"|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?');
    var start = 0;
    for (final m in pattern.allMatches(value)) {
      if (m.start > start)
        spans.add(TextSpan(
            text: value.substring(start, m.start),
            style: TextStyle(color: muted)));
      final str = m.group(0)!;
      final key = str.startsWith('"') &&
          value.substring(m.end).trimLeft().startsWith(':');
      final color = key
          ? (dark ? const Color(0xFFCBD8EE) : const Color(0xFF284D70))
          : str.startsWith('"')
              ? (dark ? const Color(0xFFB6DDA9) : const Color(0xFF376340))
              : accent;
      spans.add(TextSpan(text: str, style: TextStyle(color: color)));
      start = m.end;
    }
    if (start < value.length)
      spans.add(TextSpan(
          text: value.substring(start), style: TextStyle(color: muted)));
    return TextSpan(children: spans);
  }

  Widget _notePanel(BuildContext context) => _fieldShell(Column(children: [
        _label('01', '笔记', '仅在实验内存中'),
        Expanded(child: _editor(notes, code: false)),
        _panelBottom('字符', '${notes.text.length}')
      ]));
  Widget _focus(BuildContext context) => Padding(
      padding: const EdgeInsets.fromLTRB(30, 24, 30, 14),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          Text(note ? '随手记' : 'JSON',
              style: text(34, weight: FontWeight.w600, tracking: -1.3)),
          const SizedBox(width: 14),
          Text(note ? '未命名笔记' : '未命名文档', style: text(13, color: muted)),
          const Spacer(),
          if (!note) ...[
            _flat('压缩', Icons.compress, () => format(compact: true)),
            const SizedBox(width: 8),
            _key('格式化', Icons.auto_fix_high, () => format()),
            const SizedBox(width: 8),
            IconButton(
                tooltip: '结果检查器',
                onPressed: () => setState(() => inspector = !inspector),
                icon: Icon(Icons.view_sidebar_outlined, color: muted)),
          ],
        ]),
        const SizedBox(height: 16),
        Expanded(
            child: note
                ? _notePanel(context)
                : LayoutBuilder(builder: (context, c) {
                    final wide = c.maxWidth >= 720;
                    final editor = _fieldShell(Column(children: [
                      _label('', '未命名.json', '本地编辑'),
                      Expanded(child: _editor(input, code: true)),
                      _panelBottom('输入', '${input.text.length} 字符'),
                    ]));
                    final checks = _fieldShell(
                        Column(children: [
                          _label('', '结果检查器', error.isEmpty ? '本地' : '错误'),
                          Expanded(
                              child: SingleChildScrollView(
                                  padding: const EdgeInsets.all(18),
                                  child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        Text(error.isEmpty ? '格式化结果' : '需要修复',
                                            style: text(19,
                                                weight: FontWeight.w600)),
                                        const SizedBox(height: 10),
                                        Text(error.isEmpty ? '原文保持不变。' : error,
                                            style: text(12,
                                                color: error.isEmpty
                                                    ? muted
                                                    : errorColor,
                                                height: 1.5)),
                                        const SizedBox(height: 16),
                                        Divider(color: line, height: 1),
                                        const SizedBox(height: 16),
                                        SelectableText.rich(_syntax(result),
                                            style: text(12, height: 1.65)
                                                .copyWith(
                                                    fontFamily: 'monospace')),
                                        const SizedBox(height: 16),
                                        _flat('应用到原文', Icons.check, () {
                                          if (error.isEmpty &&
                                              result.isNotEmpty)
                                            setState(() => input.text = result);
                                        }),
                                      ]))),
                          _panelBottom(
                              '结果', '${utf8.encode(result).length} bytes'),
                        ]),
                        motif: QuietMotif.none);
                    if (!inspector) return editor;
                    return wide
                        ? Row(children: [
                            Expanded(child: editor),
                            const SizedBox(width: 14),
                            SizedBox(width: 310, child: checks)
                          ])
                        : Column(children: [
                            Expanded(child: editor),
                            const SizedBox(height: 10),
                            Expanded(child: checks)
                          ]);
                  })),
      ]));
  Widget _foot(BuildContext context) => Container(
      height: 34,
      padding: const EdgeInsets.symmetric(horizontal: 18),
      decoration: BoxDecoration(
          color: _satin(chrome, .88),
          border: Border(top: BorderSide(color: line))),
      child: Row(children: [
        Container(
            width: 7,
            height: 7,
            decoration: BoxDecoration(color: accent, shape: BoxShape.circle)),
        const SizedBox(width: 8),
        Expanded(
            child: Text(note ? '本地实验 · 不保存' : (notice ?? '本地实验 · 输入与输出分离'),
                style: text(11, color: muted),
                overflow: TextOverflow.ellipsis)),
        Text('⌘ ↵ 格式化', style: text(11, color: muted)),
        const SizedBox(width: 16),
        Text('UTF-8',
            style: text(11, color: muted).copyWith(fontFamily: 'monospace')),
      ]));
}
