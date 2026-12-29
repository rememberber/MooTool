import 'package:file_selector/file_selector.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:path/path.dart' as p;

import '../../app/app_controller.dart';
import '../../design/studio.dart';
import '../../design/surfaces.dart';
import '../../design/theme.dart';
import '../../design/widgets.dart';
import 'pdf_bridge.dart';

enum _PdfMode { compress, organize, split }

enum _Profile { light, standard, strong, custom, target }

Future<List<String>> _choosePdfs() async => [
      for (final file in await openFiles(acceptedTypeGroups: [
        const XTypeGroup(label: 'PDF', extensions: ['pdf'])
      ]))
        file.path
    ];
Future<String?> _choosePdfOutput(String name) async =>
    (await getSaveLocation(suggestedName: name, acceptedTypeGroups: [
      const XTypeGroup(label: 'PDF', extensions: ['pdf'])
    ]))
        ?.path;

class PdfToolPage extends StatefulWidget {
  const PdfToolPage(
      {super.key,
      required this.controller,
      this.engine,
      this.chooseSources = _choosePdfs,
      this.chooseOutput = _choosePdfOutput,
      this.chooseFolder = getDirectoryPath});
  final AppController controller;
  final PdfEngine? engine;
  final Future<List<String>> Function() chooseSources;
  final Future<String?> Function(String) chooseOutput;
  final Future<String?> Function() chooseFolder;

  @override
  State<PdfToolPage> createState() => _PdfToolPageState();
}

class _PreparedItem {
  _PreparedItem(this.name, PdfPrepared value, {required bool saveable})
      : original = value.originalSize,
        output = value.data.length,
        pages = value.pages,
        rounds = value.attempts,
        images = value.optimizedImages,
        resized = value.resizedImages,
        quality = value.quality,
        dpi = value.dpi,
        target = value.target,
        data = saveable ? value.data : null,
        error = null;
  _PreparedItem.failed(this.name, this.error)
      : original = 0,
        output = 0,
        pages = 0,
        rounds = 0,
        images = 0,
        resized = 0,
        quality = null,
        dpi = null,
        target = null,
        data = null;
  final String name;
  final int original, output, pages, rounds, images, resized;
  final int? quality, dpi, target;
  final Uint8List? data;
  final String? error;
}

class _PdfToolPageState extends State<PdfToolPage> {
  AppController get c => widget.controller;
  String tr(String zh, String en, String ja) =>
      studioText(c.settings.language, zh, en, ja);
  late final PdfEngine _engine = widget.engine ?? PdfBridge();
  final _rows = <PdfSource>[];
  final _results = <_PreparedItem>[];
  _PdfMode _mode = _PdfMode.compress;
  _Profile _profile = _Profile.standard;
  String _target = '5', _quality = '85', _dpi = '180';
  String _notice = '';
  bool _busy = false, _dirty = false;
  int _done = 0, _total = 0;
  PdfCancellation? _cancel;
  static const _maxPrepared = 128 * 1024 * 1024;
  bool get _available => _engine.available;
  bool get _hasSaved => _results.any((item) => item.data != null);

  void _changed() {
    if (_results.isNotEmpty) _dirty = true;
  }

  void _setMode(_PdfMode mode) {
    if (_busy || _mode == mode) return;
    setState(() {
      _mode = mode;
      _results.clear();
      _notice = '';
      _dirty = false;
    });
  }

  Future<void> _choose() => c.updateProtectedJob(() => _chooseImpl());
  Future<void> _chooseImpl() async {
    if (_busy) return;
    final paths = await widget.chooseSources();
    if (!mounted || _busy || paths.isEmpty) return;
    final existing = _rows.map((r) => r.path).toSet();
    final additions = [
      for (final path in paths)
        if (p.isAbsolute(path) &&
            p.extension(path).toLowerCase() == '.pdf' &&
            existing.add(path))
          PdfSource(path)
    ];
    setState(() {
      if (_rows.length + additions.length > 20) {
        _notice = tr('最多选择 20 份 PDF。', 'Choose at most 20 PDFs.',
            '最大20件の PDF を選択してください。');
      } else {
        _rows.addAll(additions);
        _results.clear();
        _notice = '';
        _dirty = false;
      }
    });
  }

  void _remove(int index) => setState(() {
        _rows.removeAt(index);
        _results.clear();
        _dirty = false;
      });

  void _move(int from, int to) => setState(() {
        final item = _rows.removeAt(from);
        _rows.insert(to, item);
        _changed();
      });

  PdfCompressionRequest _compressionRequest() {
    switch (_profile) {
      case _Profile.light:
        return const PdfCompressionRequest(quality: 95, dpi: 300);
      case _Profile.standard:
        return const PdfCompressionRequest(quality: 80, dpi: 180);
      case _Profile.strong:
        return const PdfCompressionRequest(quality: 45, dpi: 100);
      case _Profile.custom:
        final quality = int.tryParse(_quality), dpi = int.tryParse(_dpi);
        if (quality == null ||
            quality < 1 ||
            quality > 100 ||
            dpi == null ||
            dpi < 72 ||
            dpi > 600) {
          throw FormatException(tr(
              '请输入 JPEG 1–100、DPI 72–600。',
              'Enter JPEG quality 1–100 and DPI 72–600.',
              'JPEG 1–100、DPI 72–600 を入力してください。'));
        }
        return PdfCompressionRequest(quality: quality, dpi: dpi);
      case _Profile.target:
        final mb = double.tryParse(_target);
        if (mb == null ||
            !mb.isFinite ||
            mb <= 0 ||
            mb * 1000000 > maxPdfBytes) {
          throw FormatException(tr(
              '请输入大于 0、最多 50 MiB 的目标。',
              'Enter a positive target up to 50 MiB.',
              '0 より大きく 50 MiB 以下の目標を入力してください。'));
        }
        return PdfCompressionRequest(
            quality: 95,
            dpi: 300,
            targetBytes: (mb * 1000000).round().clamp(1, maxPdfBytes));
    }
  }

  Future<void> _prepare() => c.updateProtectedJob(() => _prepareImpl());
  Future<void> _prepareImpl() async {
    if (_busy || _rows.isEmpty || !_available) return;
    final mode = _mode;
    PdfCompressionRequest? request;
    try {
      if (mode == _PdfMode.compress) request = _compressionRequest();
    } catch (e) {
      setState(() => _notice = e.toString());
      return;
    }
    final sources = List<PdfSource>.of(_rows);
    final cancel = PdfCancellation();
    setState(() {
      _cancel = cancel;
      _results.clear();
      _notice = '';
      _dirty = false;
      _busy = true;
      _done = 0;
      _total = mode == _PdfMode.organize ? 1 : sources.length;
    });
    var preparedBytes = 0;
    final work = mode == _PdfMode.organize
        ? [sources]
        : [
            for (final source in sources) [source]
          ];
    for (final group in work) {
      if (!mounted || cancel.cancelled) break;
      final name = mode == _PdfMode.organize
          ? 'MooTool-organized.pdf'
          : group.single.name;
      _PreparedItem item;
      try {
        final result = mode == _PdfMode.compress
            ? await _engine.compress(group.single, request!, cancel)
            : await _engine.organize(group, cancel);
        cancel.check();
        final saveable = mode != _PdfMode.compress || result.reduced;
        if (saveable && result.data.length > _maxPrepared - preparedBytes) {
          throw const FormatException(
              'Prepared batch exceeds 128 MiB; use smaller batches');
        }
        if (saveable) preparedBytes += result.data.length;
        item = _PreparedItem(name, result, saveable: saveable);
      } on PdfCancelled {
        break;
      } catch (e) {
        if (cancel.cancelled) break;
        item = _PreparedItem.failed(name, e.toString());
      }
      if (!mounted || cancel.cancelled) break;
      setState(() {
        _results.add(item);
        _done++;
      });
    }
    if (!mounted) return;
    setState(() {
      _busy = false;
      _cancel = null;
      if (cancel.cancelled)
        _notice = tr(
            '已取消，已准备的结果仍可另存。',
            'Cancelled; prepared results remain available.',
            'キャンセルしました。生成済み結果は保存できます。');
    });
  }

  String _suggested(_PreparedItem item, [int? index]) {
    final stem = p
        .basenameWithoutExtension(item.name)
        .replaceAll(RegExp(r'[^a-zA-Z0-9\u0080-\uFFFF_-]'), '_');
    final safe = stem.length > 50 ? stem.substring(0, 50) : stem;
    final suffix = switch (_mode) {
      _PdfMode.compress => 'compressed',
      _PdfMode.split => 'extracted',
      _PdfMode.organize => 'organized',
    };
    if (_mode == _PdfMode.organize) return 'MooTool-organized.pdf';
    return 'MooTool-${index == null ? '' : '${index + 1}-'}$safe-$suffix.pdf';
  }

  Future<void> _saveOne(_PreparedItem item) =>
      c.updateProtectedJob(() => _saveOneImpl(item));
  Future<void> _saveOneImpl(_PreparedItem item) async {
    final bytes = item.data;
    if (bytes == null || _busy) return;
    final path = await widget.chooseOutput(_suggested(item));
    if (path == null || !mounted || _busy) return;
    await _export([(path, bytes)]);
  }

  Future<void> _saveBatch() => c.updateProtectedJob(() => _saveBatchImpl());
  Future<void> _saveBatchImpl() async {
    if (_busy) return;
    final frozen = _results.where((r) => r.data != null).toList();
    if (frozen.isEmpty) return;
    if (frozen.length == 1) {
      await _saveOne(frozen.single);
      return;
    }
    final folder = await widget.chooseFolder();
    if (folder == null || !mounted || _busy) return;
    await _export([
      for (var i = 0; i < frozen.length; i++)
        (p.join(folder, _suggested(frozen[i], i)), frozen[i].data!)
    ]);
  }

  Future<void> _export(List<(String, Uint8List)> files) async {
    final cancel = PdfCancellation();
    setState(() {
      _cancel = cancel;
      _busy = true;
      _done = 0;
      _total = files.length;
      _notice = '';
    });
    final messages = <String>[];
    for (final (path, bytes) in files) {
      if (!mounted || cancel.cancelled) break;
      try {
        await _engine.export(path, bytes, cancel);
        messages.add('✓ ${p.basename(path)}');
      } catch (e) {
        if (cancel.cancelled) break;
        messages.add('✕ ${p.basename(path)}: $e');
      }
      if (!mounted) return;
      setState(() => _done++);
    }
    if (!mounted) return;
    setState(() {
      _busy = false;
      _cancel = null;
      if (cancel.cancelled)
        messages.add(tr(
            '已取消；已经写入的新文件会保留。',
            'Cancelled; already written files remain saved.',
            'キャンセルしました。保存済みファイルは保持されます。'));
      _notice = messages.join('\n');
    });
  }

  @override
  void dispose() {
    _cancel?.cancel();
    super.dispose();
  }

  String _modeTitle(_PdfMode mode) => switch (mode) {
        _PdfMode.compress => tr('压缩', 'Compress', '圧縮'),
        _PdfMode.organize => tr('合并 / 整理', 'Merge / organize', '結合・整理'),
        _PdfMode.split => tr('拆分 / 提取', 'Split / extract', '分割・抽出'),
      };
  String _profileTitle(_Profile profile) => switch (profile) {
        _Profile.light => tr('轻度', 'Light', '軽度'),
        _Profile.standard => tr('标准', 'Standard', '標準'),
        _Profile.strong => tr('高强度', 'Strong', '強'),
        _Profile.custom => tr('自定义', 'Custom', 'カスタム'),
        _Profile.target => tr('目标大小', 'Target size', '目標サイズ'),
      };
  String _mb(int size) => size < 1000
      ? '$size B'
      : size < 1000000
          ? '${(size / 1000).toStringAsFixed(1)} KB'
          : '${(size / 1000000).toStringAsFixed(2)} MB';

  Widget _choice(Key key, String label, bool selected, VoidCallback action) {
    final t = tokensOf(context);
    return ChoiceChip(
      key: key,
      label: Text(label,
          style: TextStyle(
              fontSize: 12, color: selected ? t.accent : t.textPrimary)),
      selected: selected,
      showCheckmark: false,
      shape: StadiumBorder(
          side: BorderSide(
              color: selected ? t.accent.withValues(alpha: .58) : t.border)),
      selectedColor: t.accent.withValues(alpha: .10),
      backgroundColor: t.surface,
      onSelected: _busy ? null : (_) => action(),
      visualDensity: VisualDensity.compact,
    );
  }

  Widget _field(String label, String text, ValueChanged<String> onChanged,
          {String? suffix, int max = 8}) =>
      SizedBox(
          width: 132,
          child: TextFormField(
            initialValue: text,
            enabled: !_busy,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            inputFormatters: [LengthLimitingTextInputFormatter(max)],
            decoration: InputDecoration(
                labelText: label, suffixText: suffix, isDense: true),
            onChanged: (value) {
              onChanged(value);
              setState(_changed);
            },
          ));

  Widget _settings() {
    final t = tokensOf(context);
    return QuietPanel(
        child: Padding(
      padding: const EdgeInsets.all(16),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(tr('压缩方式', 'Compression', '圧縮方法'),
            style: Theme.of(context).textTheme.titleSmall),
        const SizedBox(height: 10),
        Wrap(spacing: 6, runSpacing: 6, children: [
          for (final profile in _Profile.values)
            _choice(
                ValueKey('pdf-profile-${profile.name}'),
                _profileTitle(profile),
                _profile == profile,
                () => setState(() {
                      _profile = profile;
                      _changed();
                    }))
        ]),
        const SizedBox(height: 12),
        if (_profile == _Profile.target)
          _field(tr('每份目标', 'Per file', '文書ごと'), _target, (v) => _target = v,
              suffix: 'MB'),
        if (_profile == _Profile.custom)
          Wrap(spacing: 10, runSpacing: 10, children: [
            _field('JPEG 1–100', _quality, (v) => _quality = v),
            _field('DPI 72–600', _dpi, (v) => _dpi = v),
          ]),
        if (_profile == _Profile.light ||
            _profile == _Profile.standard ||
            _profile == _Profile.strong)
          Text(
              switch (_profile) {
                _Profile.light => 'JPEG 95 · 300 DPI',
                _Profile.standard => 'JPEG 80 · 180 DPI',
                _ => 'JPEG 45 · 100 DPI',
              },
              style: TextStyle(color: t.textSecondary)),
        const SizedBox(height: 8),
        Text(
            tr(
                '目标模式依次尝试较高画质，再降低质量与 DPI。仅优化可安全识别的图片，保留可选文字、矢量与复杂结构；并非每份文件都可达到目标。',
                'Target mode tries higher quality first, then lower quality/DPI. Only safely recognized images are optimized; text, vectors and complex structures are retained. A target is not guaranteed.',
                '目標モードでは高品質から段階的に品質・DPI を下げます。安全な画像だけを最適化し、文字・ベクター・複雑な構造は保持。目標達成は保証されません。'),
            style:
                TextStyle(fontSize: 12, height: 1.45, color: t.textSecondary)),
      ]),
    ));
  }

  Widget _sourcePanel() {
    final t = tokensOf(context);
    return QuietPanel(
        child: Padding(
            padding: const EdgeInsets.all(14),
            child:
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Expanded(
                    child: Text(tr('待处理文件', 'Source files', '元ファイル'),
                        style: Theme.of(context).textTheme.titleSmall)),
                Text('${_rows.length}/20',
                    style: TextStyle(color: t.textSecondary)),
              ]),
              const SizedBox(height: 8),
              if (_mode != _PdfMode.compress)
                Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Text(
                        tr(
                            '留空=全部；支持 3,1-2、5-3、odd（奇数页）、even（偶数页）。复杂文档结构不支持整理，文档级元数据不转移。',
                            'Blank = all; e.g. 3,1-2, 5-3, odd or even. Complex document structures are rejected for organization; document-level metadata is not copied.',
                            '空欄は全ページ。例：3,1-2、5-3、odd、even。複雑な文書は整理不可。文書メタデータはコピーしません。'),
                        style:
                            TextStyle(fontSize: 12, color: t.textSecondary))),
              if (_rows.isEmpty)
                Padding(
                    padding: const EdgeInsets.symmetric(vertical: 30),
                    child: Center(
                        child: Column(children: [
                      Icon(Icons.picture_as_pdf_outlined,
                          size: 36, color: t.textSecondary),
                      const SizedBox(height: 12),
                      Text(tr('选择一份或多份本地 PDF', 'Choose local PDFs',
                          'ローカル PDF を選択')),
                      const SizedBox(height: 8),
                      CompactButton(
                          label: tr('选择文件', 'Choose files', 'ファイルを選択'),
                          icon: Icons.add_rounded,
                          onPressed: _busy || !_available ? null : _choose),
                    ]))),
              for (var i = 0; i < _rows.length; i++) ...[
                if (i > 0) const Divider(height: 20),
                Row(key: ValueKey('pdf-row-${_rows[i].path}'), children: [
                  Icon(Icons.picture_as_pdf_outlined,
                      color: t.accent, size: 20),
                  const SizedBox(width: 8),
                  Expanded(
                      child: Text(_rows[i].name,
                          maxLines: 2, overflow: TextOverflow.ellipsis)),
                  if (_mode == _PdfMode.organize) ...[
                    IconButton(
                        tooltip: tr('上移', 'Move up', '上に移動'),
                        icon: const Icon(Icons.arrow_upward, size: 17),
                        onPressed:
                            _busy || i == 0 ? null : () => _move(i, i - 1)),
                    IconButton(
                        tooltip: tr('下移', 'Move down', '下に移動'),
                        icon: const Icon(Icons.arrow_downward, size: 17),
                        onPressed: _busy || i == _rows.length - 1
                            ? null
                            : () => _move(i, i + 1)),
                  ],
                  IconButton(
                      tooltip: tr('移除', 'Remove', '削除'),
                      icon: const Icon(Icons.close, size: 18),
                      onPressed: _busy ? null : () => _remove(i)),
                ]),
                if (_mode != _PdfMode.compress)
                  TextFormField(
                      key: ValueKey('pdf-ranges-${_rows[i].path}'),
                      initialValue: _rows[i].ranges,
                      enabled: !_busy,
                      inputFormatters: [LengthLimitingTextInputFormatter(512)],
                      decoration: InputDecoration(
                          labelText: tr('页码范围', 'Page order', 'ページ順'),
                          hintText: '3,1-2',
                          isDense: true),
                      onChanged: (value) {
                        _rows[i] = PdfSource(_rows[i].path, ranges: value);
                        setState(_changed);
                      }),
              ],
            ])));
  }

  Widget _resultPanel() {
    final t = tokensOf(context);
    return QuietPanel(
        child: Padding(
      padding: const EdgeInsets.all(14),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(
              child: Text(tr('已准备结果', 'Prepared results', '生成済み結果'),
                  style: Theme.of(context).textTheme.titleSmall)),
          CompactButton(
              key: const ValueKey('pdf-export-all'),
              label: tr('另存全部', 'Save all', 'すべて保存'),
              icon: Icons.save_alt,
              onPressed: !_hasSaved || _busy ? null : _saveBatch),
        ]),
        if (_dirty)
          Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(
                  tr(
                      '设置已变更；另存仍使用之前生成的结果。',
                      'Settings changed. Saving still uses the prepared result.',
                      '設定変更後も生成済み結果が保存されます。'),
                  style: TextStyle(color: t.textSecondary, fontSize: 12))),
        const SizedBox(height: 10),
        if (_results.isEmpty)
          Padding(
              padding: const EdgeInsets.symmetric(vertical: 26),
              child: Center(
                  child: Column(children: [
                Icon(Icons.layers_outlined, color: t.textSecondary, size: 36),
                const SizedBox(height: 10),
                Text(tr('准备后在这里比较体积与结果', 'Prepare to compare the results',
                    '準備後に結果を比較します')),
                const SizedBox(height: 6),
                Text(
                    tr(
                        '仅另存新文件，不覆盖原件',
                        'Exports only new files; never overwrites originals',
                        '新規ファイルのみ保存、原本は上書きしません'),
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12, color: t.textSecondary)),
              ]))),
        for (final item in _results) ...[
          const Divider(height: 24),
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(
                child: Text(item.name,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontWeight: FontWeight.w600))),
            if (item.data != null)
              CompactButton(
                  label: tr('另存', 'Save', '保存'),
                  onPressed: _busy ? null : () => _saveOne(item))
          ]),
          if (item.error != null)
            Text(item.error!,
                style: TextStyle(
                    color: Theme.of(context).colorScheme.error, fontSize: 12))
          else ...[
            const SizedBox(height: 8),
            if (_mode == _PdfMode.compress)
              Wrap(spacing: 8, runSpacing: 4, children: [
                Text(_mb(item.original),
                    style: TextStyle(color: t.textSecondary)),
                Icon(Icons.arrow_forward_rounded, color: t.accent, size: 18),
                Text(_mb(item.output),
                    style: TextStyle(
                        color: t.accent, fontWeight: FontWeight.w700)),
                if (item.original > item.output)
                  Text(
                      '-${((item.original - item.output) * 100 / item.original).toStringAsFixed(1)}%')
              ])
            else
              Text('${item.pages} p · ${_mb(item.output)}'),
            if (_mode == _PdfMode.compress)
              Text(
                  '${item.pages} p · ${item.rounds} ${tr('轮', 'rounds', '回')} · ${item.images} ${tr('张图片', 'images', '画像')}',
                  style: TextStyle(fontSize: 12, color: t.textSecondary)),
            if (item.target != null)
              Text(
                  '${_mb(item.target!)} · ${item.output <= item.target! ? tr('达到目标', 'Target met', '目標達成') : tr('未达目标', 'Target not met', '目標未達')}',
                  style: TextStyle(
                      color: item.output <= item.target!
                          ? t.accent
                          : t.textSecondary,
                      fontSize: 12)),
            if (_mode == _PdfMode.compress && item.quality != null)
              Text(
                  'JPEG ${item.quality} · ${item.dpi ?? '—'} DPI ${tr('目标', 'target', '目標')} · ${item.resized} ${tr('张重采样', 'resampled', '再サンプル')}',
                  style: TextStyle(fontSize: 12, color: t.textSecondary)),
            if (item.data == null)
              Text(
                  tr('无体积减小，原件保留。', 'No size reduction; original retained.',
                      '縮小なし。原本を保持します。'),
                  style: TextStyle(fontSize: 12, color: t.textSecondary)),
          ]
        ]
      ]),
    ));
  }

  @override
  Widget build(BuildContext context) {
    final t = tokensOf(context);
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
                                  color: t.accent, size: 19),
                              const SizedBox(width: 7),
                              Expanded(
                                  child: Text(
                                      tr(
                                          'PDF 工作台 · 全程本地',
                                          'PDF workbench · on device',
                                          'PDF ワークベンチ · ローカル'),
                                      style: Theme.of(context)
                                          .textTheme
                                          .titleSmall)),
                            ]),
                            const SizedBox(height: 8),
                            Wrap(spacing: 6, runSpacing: 6, children: [
                              for (final mode in _PdfMode.values)
                                _choice(
                                    ValueKey('pdf-mode-${mode.name}'),
                                    _modeTitle(mode),
                                    _mode == mode,
                                    () => _setMode(mode)),
                              CompactButton(
                                  key: const ValueKey('pdf-pick'),
                                  label: tr('添加 PDF', 'Add PDFs', 'PDF を追加'),
                                  icon: Icons.add,
                                  onPressed:
                                      _busy || !_available ? null : _choose),
                              CompactButton(
                                  key: const ValueKey('pdf-prepare'),
                                  label: tr('准备', 'Prepare', '準備'),
                                  primary: true,
                                  icon: Icons.auto_awesome_outlined,
                                  onPressed:
                                      _busy || _rows.isEmpty || !_available
                                          ? null
                                          : _prepare),
                              if (_busy)
                                CompactButton(
                                    key: const ValueKey('pdf-cancel'),
                                    label: tr('取消', 'Cancel', 'キャンセル'),
                                    onPressed: () => _cancel?.cancel()),
                              if (!_busy && _rows.isNotEmpty)
                                CompactButton(
                                    label: tr('清空', 'Clear', '消去'),
                                    onPressed: () => setState(() {
                                          _rows.clear();
                                          _results.clear();
                                          _notice = '';
                                          _dirty = false;
                                        })),
                            ]),
                            if (!_available)
                              Padding(
                                  padding: const EdgeInsets.only(top: 8),
                                  child: Text(
                                      tr(
                                          '本地 PDF helper 未安装，当前无法处理。不会自动联网下载。',
                                          'Local PDF helper is unavailable; no automatic network download.',
                                          'ローカル PDF helper がありません。自動ダウンロードはしません。'),
                                      style: TextStyle(
                                          color: t.textSecondary,
                                          fontSize: 12))),
                            if (_busy)
                              Padding(
                                  padding: const EdgeInsets.only(top: 8),
                                  child: Row(children: [
                                    Expanded(
                                        child: LinearProgressIndicator(
                                            value: _total == 0
                                                ? null
                                                : _done / _total,
                                            minHeight: 4,
                                            borderRadius:
                                                BorderRadius.circular(99))),
                                    const SizedBox(width: 12),
                                    Text('$_done / $_total')
                                  ])),
                          ])))),
          if (_notice.isNotEmpty)
            Padding(
                padding: const EdgeInsets.only(top: 8),
                child: QuietPanel(
                    child: ConstrainedBox(
                        constraints: const BoxConstraints(maxHeight: 100),
                        child: SingleChildScrollView(
                            padding: const EdgeInsets.all(10),
                            child: SelectableText(_notice,
                                style: TextStyle(
                                    fontSize: 12, color: t.textSecondary)))))),
          const SizedBox(height: 10),
          Expanded(child: LayoutBuilder(builder: (context, box) {
            Widget source() => Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (_mode == _PdfMode.compress) ...[
                        _settings(),
                        const SizedBox(height: 12)
                      ],
                      _sourcePanel()
                    ]);
            if (box.maxWidth < 760)
              return SingleChildScrollView(
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                    source(),
                    const SizedBox(height: 12),
                    _resultPanel()
                  ]));
            return Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Expanded(child: SingleChildScrollView(child: source())),
              const SizedBox(width: 12),
              Expanded(child: SingleChildScrollView(child: _resultPanel())),
            ]);
          })),
        ]));
  }
}
