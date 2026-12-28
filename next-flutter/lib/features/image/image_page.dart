import 'dart:convert';
import 'dart:io';
import 'package:file_selector/file_selector.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../app/app_controller.dart';
import '../../design/studio.dart';
import '../../design/surfaces.dart';
import '../../design/theme.dart';
import '../../design/widgets.dart';
import 'image_tools.dart';

class ImageToolPage extends StatefulWidget {
  const ImageToolPage({super.key, required this.controller});
  final AppController controller;
  @override
  State<ImageToolPage> createState() => _ImageToolPageState();
}

class _ImageToolPageState extends State<ImageToolPage> {
  AppController get c => widget.controller;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && c.imageAssets.isEmpty && c.imageCurrent == null)
        c.refreshImages();
    });
  }

  String tr(String zh, String en, String ja) =>
      studioText(c.settings.language, zh, en, ja);
  String bytes(int n) => n < 1024
      ? '$n B'
      : n < 1024 * 1024
          ? '${(n / 1024).toStringAsFixed(1)} KB'
          : '${(n / 1048576).toStringAsFixed(2)} MB';
  void panel(String name) {
    c.imagePanel = c.imagePanel == name ? '' : name;
    c.refresh();
  }

  Future<void> importFiles() async {
    final files = await openFiles(acceptedTypeGroups: [
      const XTypeGroup(
          label: 'Still images',
          extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'])
    ]);
    await c.importImageFiles([for (final file in files) File(file.path)]);
  }

  Future<void> confirmDelete(BuildContext context) async {
    final frozen = List<String>.of(c.imageTargets);
    if (frozen.isEmpty) return;
    final ok = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
                title: Text(tr('删除所选库文件？', 'Delete selected library files?',
                    '選択したライブラリファイルを削除？')),
                content: SingleChildScrollView(child: Text(frozen.join('\n'))),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(ctx, false),
                      child: Text(tr('取消', 'Cancel', 'キャンセル'))),
                  FilledButton(
                      onPressed: () => Navigator.pop(ctx, true),
                      child: Text(tr('确认删除', 'Delete', '削除')))
                ]));
    if (ok == true) await c.deleteSelectedImages(confirmedNames: frozen);
  }

  Widget _library(BuildContext context) {
    final t = tokensOf(context);
    return QuietPanel(
        child:
            Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Padding(
          padding: const EdgeInsets.all(10),
          child: Row(children: [
            Expanded(
                child: Text(tr('本机图片库', 'Local library', 'ローカルライブラリ'),
                    style: Theme.of(context).textTheme.titleSmall)),
            Text('${c.imageAssets.length}',
                style: TextStyle(color: t.textSecondary)),
          ])),
      if (c.imageAssets.length >= 1000)
        Padding(
            padding: const EdgeInsets.symmetric(horizontal: 10),
            child: Text(
                tr(
                    '列表最多展示 1000 项，原文件均保留。',
                    'Lists up to 1000 assets; all files remain preserved.',
                    '最大1000件表示。ファイルは保持します。'),
                style: TextStyle(color: t.textSecondary, fontSize: 11))),
      Expanded(
          child: c.imageAssets.isEmpty
              ? Center(
                  child: Text(tr('尚未导入图片', 'No imported images', '画像が未登録')))
              : ListView.builder(
                  itemCount: c.imageAssets.length,
                  itemBuilder: (_, i) {
                    final asset = c.imageAssets[i];
                    return ListTile(
                        dense: true,
                        contentPadding:
                            const EdgeInsets.symmetric(horizontal: 6),
                        selected: c.imageCurrentName == asset.name,
                        leading: Checkbox(
                            value: c.imageSelected.contains(asset.name),
                            onChanged: c.imageBusy
                                ? null
                                : (v) => c.toggleImageSelection(
                                    asset.name, v ?? false)),
                        title: Text(asset.name,
                            maxLines: 1, overflow: TextOverflow.ellipsis),
                        subtitle: Text(
                            '${asset.width > 0 ? '${asset.width} × ${asset.height} · ' : ''}${bytes(asset.size)}',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis),
                        onTap: c.imageBusy
                            ? null
                            : () => c.selectImage(asset.name));
                  })),
      const Divider(height: 1),
      Padding(
          padding: const EdgeInsets.all(8),
          child: Wrap(spacing: 6, runSpacing: 6, children: [
            CompactButton(
                label: tr('重命名', 'Rename', '名前変更'),
                onPressed: c.imageCurrent == null || c.imageBusy
                    ? null
                    : () => _rename(context)),
            CompactButton(
                label: tr('导出', 'Export', '書き出し'),
                onPressed: c.imageTargets.isEmpty || c.imageBusy
                    ? null
                    : () async {
                        final folder = await getDirectoryPath();
                        if (folder != null)
                          await c.exportImages(Directory(folder));
                      }),
            CompactButton(
                label: tr('删除', 'Delete', '削除'),
                onPressed: c.imageTargets.isEmpty || c.imageBusy
                    ? null
                    : () => confirmDelete(context)),
          ]))
    ]));
  }

  Future<void> _rename(BuildContext context) async {
    final old = c.imageCurrentName;
    if (old == null) return;
    final value = TextEditingController(text: old);
    try {
      final name = await showDialog<String>(
          context: context,
          builder: (ctx) => AlertDialog(
                  title: Text(tr('重命名图片', 'Rename image', '画像の名前変更')),
                  content: TextField(
                      controller: value,
                      autofocus: true,
                      decoration: InputDecoration(
                          helperText: tr(
                              '保留原格式；不覆盖同名文件。',
                              'Keep format; no existing file is overwritten.',
                              '形式は保持・上書きなし。'))),
                  actions: [
                    TextButton(
                        onPressed: () => Navigator.pop(ctx),
                        child: Text(tr('取消', 'Cancel', 'キャンセル'))),
                    FilledButton(
                        onPressed: () => Navigator.pop(ctx, value.text),
                        child: Text(tr('确定', 'Rename', '確認')))
                  ]));
      if (name != null && c.imageCurrentName == old) {
        c.localFor('image').options['rename'] = name;
        await c.renameCurrentImage();
      }
    } finally {
      value.dispose();
    }
  }

  Widget _preview(BuildContext context) {
    final t = tokensOf(context), current = c.imageCurrent;
    return QuietPanel(
        child:
            Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Padding(
          padding: const EdgeInsets.all(12),
          child: Row(children: [
            Expanded(
                child: Text(
                    c.screenshotDraft != null
                        ? tr('截图待确认', 'Screenshot preview', 'スクリーンショット確認')
                        : current?.name ??
                            tr('图片预览', 'Image preview', '画像プレビュー'),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.titleSmall)),
            if (current != null)
              Text('${current.width} × ${current.height}',
                  style: TextStyle(color: t.textSecondary, fontSize: 12))
          ])),
      Expanded(
          child: c.screenshotDraft != null
              ? InteractiveViewer(
                  child: Center(
                      child: Image.memory(c.screenshotDraft!,
                          fit: BoxFit.contain)))
              : current == null
                  ? Center(
                      child: Column(mainAxisSize: MainAxisSize.min, children: [
                      Icon(Icons.image_outlined,
                          size: 48, color: t.textSecondary),
                      const SizedBox(height: 10),
                      Text(tr('选择库文件或导入本地图片', 'Select or import a local image',
                          'ライブラリまたはローカル画像を選択')),
                      const SizedBox(height: 8),
                      CompactButton(
                          label: tr('导入图片', 'Import images', '画像を読み込む'),
                          icon: Icons.add,
                          onPressed: c.imageBusy ? null : importFiles)
                    ]))
                  : current.name.toLowerCase().endsWith('.svg')
                      ? SingleChildScrollView(
                          padding: const EdgeInsets.all(12),
                          child: SelectableText(
                              utf8.decode(current.bytes).substring(
                                  0,
                                  utf8
                                      .decode(current.bytes)
                                      .length
                                      .clamp(0, 65536)),
                              style: const TextStyle(
                                  fontFamily: 'monospace', fontSize: 12)))
                      : InteractiveViewer(
                          minScale: 0.1,
                          maxScale: 5,
                          child: Center(
                              child: Image.memory(current.bytes,
                                  fit: BoxFit.contain,
                                  filterQuality: FilterQuality.medium,
                                  errorBuilder: (_, __, ___) => Text(tr('无法预览',
                                      'Preview unavailable', 'プレビュー不可')))))),
      if (current != null)
        Padding(
            padding: const EdgeInsets.all(10),
            child: Text(
                '${current.width > 0 ? '${current.width} × ${current.height} · ' : ''}${bytes(current.size)}',
                style: TextStyle(color: t.textSecondary, fontSize: 12)))
    ]));
  }

  Widget _prepared(BuildContext context) {
    final t = tokensOf(context);
    return QuietPanel(
        child:
            Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Padding(
          padding: const EdgeInsets.all(12),
          child: Wrap(
              spacing: 8,
              runSpacing: 6,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Text(tr('已准备结果', 'Prepared variants', '生成済み結果'),
                    style: Theme.of(context).textTheme.titleSmall),
                CompactButton(
                    key: const ValueKey('image-save-prepared'),
                    label: tr('另存全部副本', 'Save new copies', '新規コピーを保存'),
                    primary: true,
                    icon: Icons.save_alt,
                    onPressed: c.imageBusy ? null : c.savePreparedImages),
                CompactButton(
                    label: tr('清除结果', 'Discard', '消去'),
                    onPressed: c.imageBusy ? null : c.clearPreparedImages)
              ])),
      Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12),
          child: Text(
              tr(
                  '冻结预览；确认另存后才写入图片库，原件和同名文件不覆盖。',
                  'Frozen results; only Save writes new library copies. Originals and existing names are protected.',
                  '生成済み結果。保存時のみ新規コピーを追加し、原本・同名ファイルは上書きしません。'),
              style: TextStyle(color: t.textSecondary, fontSize: 12))),
      Expanded(
          child: ListView.builder(
              itemCount: c.imagePrepared.length,
              itemBuilder: (_, i) {
                final item = c.imagePrepared[i];
                return ListTile(
                    leading: item.outputName.endsWith('.svg')
                        ? const Icon(Icons.code)
                        : SizedBox(
                            width: 54,
                            height: 54,
                            child: ClipRRect(
                                borderRadius: BorderRadius.circular(8),
                                child: Image.memory(item.bytes,
                                    fit: BoxFit.contain,
                                    cacheWidth: 160,
                                    errorBuilder: (_, __, ___) => const Icon(
                                        Icons.image_not_supported)))),
                    title: Text(item.sourceName,
                        maxLines: 1, overflow: TextOverflow.ellipsis),
                    subtitle: Text(
                        '${bytes(item.before)} → ${bytes(item.bytes.length)} · ${((item.bytes.length - item.before) * 100 / item.before).toStringAsFixed(1)}%'),
                    trailing: Text(
                        item.outputName.split('.').last.toUpperCase(),
                        style:
                            TextStyle(color: t.textSecondary, fontSize: 11)));
              }))
    ]));
  }

  Widget _controls(BuildContext context, String selected) {
    final session = c.localFor('image'), t = tokensOf(context);
    final options = session.options;
    String pick(String key, List<String> values, String fallback) =>
        values.contains(options[key]) ? options[key]! : fallback;
    double number(String key, double fallback, double min, double max) =>
        (double.tryParse(options[key] ?? '') ?? fallback).clamp(min, max);
    Widget dropdown(String key, List<String> values, String fallback) =>
        DropdownButton<String>(
            value: pick(key, values, fallback),
            items: [
              for (final v in values) DropdownMenuItem(value: v, child: Text(v))
            ],
            onChanged: c.imageBusy
                ? null
                : (v) {
                    options[key] = v ?? fallback;
                    c.refresh();
                  });
    Widget field(String label, int value, ValueChanged<int> changed) =>
        SizedBox(
            width: 76,
            child: BoundTextField(
                key: ValueKey('crop-$label'),
                value: '$value',
                onChanged: (v) => changed(int.tryParse(v) ?? value),
                decoration: InputDecoration(labelText: label, isDense: true)));
    final children = <Widget>[];
    switch (selected) {
      case 'screenshot':
        children.addAll([
          field('X', c.screenshotCropLeft, (v) => c.screenshotCropLeft = v),
          field('Y', c.screenshotCropTop, (v) => c.screenshotCropTop = v),
          field('W', c.screenshotCropWidth, (v) => c.screenshotCropWidth = v),
          field('H', c.screenshotCropHeight, (v) => c.screenshotCropHeight = v),
          CompactButton(
              label: tr('保存全图', 'Save full', '全体を保存'),
              onPressed: () => c.confirmScreenshotDraft(crop: false)),
          CompactButton(
              label: tr('保存裁剪', 'Save crop', '切り抜きを保存'),
              primary: c.imagePrepared.isEmpty,
              onPressed: () => c.confirmScreenshotDraft(crop: true)),
          CompactButton(
              label: tr('取消', 'Cancel', 'キャンセル'),
              onPressed: c.cancelScreenshotDraft)
        ]);
      case 'base64':
        children.addAll([
          SizedBox(
              width: 250,
              child: TextFormField(
                  initialValue: c.imageBase64Draft,
                  maxLines: 2,
                  decoration: InputDecoration(
                      hintText: tr('粘贴 Base64', 'Paste Base64', 'Base64 を貼り付け'),
                      isDense: true),
                  onChanged: (v) => c.imageBase64Draft = v)),
          CompactButton(
              label: tr('导入', 'Import', '読み込み'),
              onPressed: () => c.importImageBase64(c.imageBase64Draft)),
          if (c.imageBase64Result.isNotEmpty)
            CompactButton(
                label: tr('复制完整 Base64', 'Copy full Base64', 'Base64 全体をコピー'),
                onPressed: () =>
                    Clipboard.setData(ClipboardData(text: c.imageBase64Result)))
        ]);
      case 'compress':
        children.addAll([
          Text(
              '${tr('质量', 'Quality', '品質')} ${number('quality', 80, 10, 100).round()}%'),
          SizedBox(
              width: 125,
              child: Slider(
                  min: 10,
                  max: 100,
                  value: number('quality', 80, 10, 100),
                  onChanged: c.imageBusy
                      ? null
                      : (v) {
                          options['quality'] = '${v.round()}';
                          c.refresh();
                        })),
          Text(
              '${tr('缩放', 'Scale', '縮小')} ${number('scale', 100, 10, 100).round()}%'),
          SizedBox(
              width: 125,
              child: Slider(
                  min: 10,
                  max: 100,
                  value: number('scale', 100, 10, 100),
                  onChanged: c.imageBusy
                      ? null
                      : (v) {
                          options['scale'] = '${v.round()}';
                          c.refresh();
                        })),
          dropdown('format', ['auto', 'png', 'jpeg'], 'auto'),
          FilterChip(
              label: Text(tr('JPEG 白底', 'JPEG white matte', 'JPEG 白背景')),
              selected: options['whiteMatte'] == 'true',
              onSelected: c.imageBusy
                  ? null
                  : (v) {
                      options['whiteMatte'] = '$v';
                      c.refresh();
                    }),
          CompactButton(
              key: const ValueKey('image-prepare-compress'),
              label: tr('准备压缩', 'Prepare compression', '圧縮準備'),
              primary: c.imagePrepared.isEmpty,
              onPressed: c.imageBusy
                  ? null
                  : () => c.compressSelectedImages(
                      CompressImageOptions(
                          quality: number('quality', 80, 10, 100) / 100,
                          scale: number('scale', 100, 10, 100) / 100,
                          format:
                              pick('format', ['auto', 'png', 'jpeg'], 'auto'),
                          whiteMatte: options['whiteMatte'] == 'true'),
                      'keep'))
        ]);
      case 'watermark':
        children.addAll([
          SizedBox(
              width: 180,
              child: BoundTextField(
                  value: options['watermark'] ?? 'MooTool',
                  onChanged: (v) => options['watermark'] = v,
                  decoration: InputDecoration(
                      labelText: tr('文字水印', 'Watermark', '透かし文字'),
                      isDense: true))),
          dropdown(
              'position',
              [
                'bottom-right',
                'bottom-left',
                'top-right',
                'top-left',
                'center',
                'tile'
              ],
              'bottom-right'),
          SizedBox(
              width: 120,
              child: Slider(
                  min: 10,
                  max: 100,
                  value: number('opacity', 45, 10, 100),
                  onChanged: c.imageBusy
                      ? null
                      : (v) {
                          options['opacity'] = '${v.round()}';
                          c.refresh();
                        })),
          CompactButton(
              label: tr('准备水印', 'Prepare watermark', '透かし準備'),
              primary: c.imagePrepared.isEmpty,
              onPressed: c.imageBusy
                  ? null
                  : () => c.watermarkSelectedImages(WatermarkImageOptions(
                      text: options['watermark'] ?? 'MooTool',
                      position: pick(
                          'position',
                          [
                            'bottom-right',
                            'bottom-left',
                            'top-right',
                            'top-left',
                            'center',
                            'tile'
                          ],
                          'bottom-right'),
                      opacity: number('opacity', 45, 10, 100) / 100)))
        ]);
      case 'svg':
        children.addAll([
          dropdown('preset', ['poster', 'photo', 'bw'], 'bw'),
          dropdown('detail', ['low', 'medium', 'high'], 'medium'),
          CompactButton(
              label: tr('准备 SVG', 'Prepare SVG', 'SVG 準備'),
              primary: c.imagePrepared.isEmpty,
              onPressed: c.imageBusy
                  ? null
                  : () => c.vectorizeSelectedImages(VectorizeOptions(
                      preset: pick('preset', ['poster', 'photo', 'bw'], 'bw'),
                      detail: pick(
                          'detail', ['low', 'medium', 'high'], 'medium')))),
          Text(
              tr('生成矢量路径，不嵌入位图；最多 1 MP。', 'Vector paths only; up to 1 MP.',
                  'ベクターパスのみ・最大1 MP。'),
              style: TextStyle(color: t.textSecondary, fontSize: 12))
        ]);
    }
    return QuietPanel(
        child: Padding(
            padding: const EdgeInsets.all(10),
            child: Wrap(
                spacing: 8,
                runSpacing: 8,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: children)));
  }

  @override
  Widget build(BuildContext context) {
    final t = tokensOf(context);
    final enabled = !c.imageBusy, selected = c.imageTargets.isNotEmpty;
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
                              Icon(Icons.photo_library_outlined,
                                  color: t.accent, size: 19),
                              const SizedBox(width: 7),
                              Expanded(
                                  child: Text(
                                      tr(
                                          '图片工坊 · 本地图片库',
                                          'Image studio · local library',
                                          '画像スタジオ · ローカルライブラリ'),
                                      style: Theme.of(context)
                                          .textTheme
                                          .titleSmall))
                            ]),
                            const SizedBox(height: 6),
                            Wrap(spacing: 6, runSpacing: 6, children: [
                              CompactButton(
                                  label: tr('图片库', 'Library', 'ライブラリ'),
                                  icon: Icons.view_sidebar_outlined,
                                  onPressed: () {
                                    c.imageListVisible = !c.imageListVisible;
                                    c.refresh();
                                  }),
                              CompactButton(
                                  label: tr('导入', 'Import', '読み込み'),
                                  icon: Icons.add,
                                  primary: !selected && c.imagePrepared.isEmpty,
                                  onPressed: enabled ? importFiles : null),
                              CompactButton(
                                  label: tr('压缩', 'Compress', '圧縮'),
                                  onPressed: enabled && selected
                                      ? () => panel('compress')
                                      : null),
                              CompactButton(
                                  label: tr('水印', 'Watermark', '透かし'),
                                  onPressed: enabled && selected
                                      ? () => panel('watermark')
                                      : null),
                              CompactButton(
                                  label: 'SVG',
                                  onPressed: enabled && selected
                                      ? () => panel('svg')
                                      : null),
                              CompactButton(
                                  label: 'Base64',
                                  onPressed:
                                      enabled ? () => panel('base64') : null),
                              if (c.imageCurrent != null)
                                CompactButton(
                                    label: tr(
                                        '转 Base64', 'To Base64', 'Base64 変換'),
                                    onPressed: enabled
                                        ? c.exportCurrentImageBase64
                                        : null),
                              CompactButton(
                                  label: tr('截图', 'Screenshot', 'スクリーンショット'),
                                  onPressed: enabled
                                      ? c.captureScreenshotToLibrary
                                      : null),
                              CompactButton(
                                  label: tr('剪贴板', 'Clipboard', 'クリップボード'),
                                  onPressed: enabled
                                      ? c.importClipboardImageToLibrary
                                      : null),
                              if (c.imageBusy)
                                CompactButton(
                                    label: tr('取消', 'Cancel', '取消'),
                                    onPressed: c.cancelImageTask)
                            ]),
                            if (c.imageBusy)
                              Padding(
                                  padding: const EdgeInsets.only(top: 8),
                                  child: Row(children: [
                                    Expanded(
                                        child: LinearProgressIndicator(
                                            value: c.imageTotal > 0
                                                ? c.imageDone / c.imageTotal
                                                : null,
                                            minHeight: 4,
                                            borderRadius:
                                                BorderRadius.circular(99))),
                                    const SizedBox(width: 8),
                                    Text('${c.imageDone}/${c.imageTotal}')
                                  ])),
                          ])))),
          if (c.imageNotice.isNotEmpty)
            Padding(
                padding: const EdgeInsets.only(top: 8),
                child: QuietPanel(
                    child: ConstrainedBox(
                        constraints: const BoxConstraints(maxHeight: 86),
                        child: SingleChildScrollView(
                            padding: const EdgeInsets.all(8),
                            child: SelectableText(c.imageNotice,
                                style: TextStyle(
                                    color: t.textSecondary, fontSize: 12)))))),
          if (c.imagePanel.isNotEmpty)
            Padding(
                padding: const EdgeInsets.only(top: 8),
                child: ConstrainedBox(
                    constraints: const BoxConstraints(maxHeight: 170),
                    child: SingleChildScrollView(
                        child: _controls(context, c.imagePanel)))),
          const SizedBox(height: 10),
          Expanded(child: LayoutBuilder(builder: (context, box) {
            final view = c.imagePrepared.isNotEmpty
                ? _prepared(context)
                : _preview(context);
            if (!c.imageListVisible) return view;
            if (box.maxWidth < 650) {
              final listHeight = (box.maxHeight * .44).clamp(180.0, 280.0);
              return SingleChildScrollView(
                  child: Column(children: [
                SizedBox(height: listHeight, child: _library(context)),
                const SizedBox(height: 8),
                SizedBox(
                    height:
                        (box.maxHeight - listHeight - 8).clamp(260.0, 900.0),
                    child: view)
              ]));
            }
            return Row(children: [
              SizedBox(
                  width: box.maxWidth < 900 ? 210 : 250,
                  child: _library(context)),
              const SizedBox(width: 12),
              Expanded(child: view)
            ]);
          }))
        ]));
  }
}
