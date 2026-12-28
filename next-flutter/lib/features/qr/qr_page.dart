import 'dart:async';
import 'dart:convert';
import 'dart:isolate';
import 'package:file_selector/file_selector.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../app/app_controller.dart';
import '../../design/studio.dart';
import '../../design/surfaces.dart';
import '../../design/theme.dart';
import '../../design/widgets.dart';
import '../pdf/pdf_bridge.dart';
import 'qr_engine.dart';

abstract interface class QrLocalService {
  bool get available;
  Future<String> recognize(String path, PdfCancellation cancel);
  Future<void> save(String path, Uint8List bytes, PdfCancellation cancel);
}

class NativeQrLocalService implements QrLocalService {
  NativeQrLocalService([PdfBridge? bridge]) : _bridge = bridge ?? PdfBridge();
  final PdfBridge _bridge;
  @override
  bool get available => _bridge.available;
  @override
  Future<String> recognize(String path, PdfCancellation cancel) =>
      _bridge.recognizeQr(path, cancel);
  @override
  Future<void> save(String path, Uint8List bytes, PdfCancellation cancel) =>
      _bridge.exportMedia(path, bytes, cancel);
}

Future<String?> _pickQr() async => (await openFile(acceptedTypeGroups: [
      const XTypeGroup(
          label: 'Still images',
          extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'])
    ]))
        ?.path;
Future<String?> _saveQr() async => (await getSaveLocation(
            suggestedName: 'MooTool-qr.png',
            acceptedTypeGroups: [
          const XTypeGroup(label: 'PNG', extensions: ['png'])
        ]))
        ?.path;

void _qrWorker((SendPort, String, String, int) message) {
  final (port, text, level, size) = message;
  try {
    port.send(
        QrEngine().generatePng(text, size: size, errorCorrectionLevel: level));
  } catch (error) {
    port.send(error.toString());
  }
}

class _QrGeneration {
  final ReceivePort port = ReceivePort();
  Isolate? isolate;
  bool cancelled = false;
  Future<Uint8List> run(String text, String level, int size) async {
    try {
      isolate = await Isolate.spawn(
          _qrWorker, (port.sendPort, text, level, size),
          onExit: port.sendPort, onError: port.sendPort, errorsAreFatal: true);
      if (cancelled) isolate?.kill(priority: Isolate.immediate);
      final result = await port.first.timeout(const Duration(seconds: 8));
      if (cancelled) throw const PdfCancelled();
      if (result is! Uint8List)
        throw FormatException(result is String ? result : 'QR worker stopped');
      return result;
    } finally {
      isolate?.kill(priority: Isolate.immediate);
      port.close();
    }
  }

  void cancel() {
    if (cancelled) return;
    cancelled = true;
    isolate?.kill(priority: Isolate.immediate);
    port.sendPort.send(null);
  }
}

class QrCodeToolPage extends StatefulWidget {
  const QrCodeToolPage(
      {super.key,
      required this.controller,
      this.service,
      this.chooseImage = _pickQr,
      this.chooseExport = _saveQr});
  final AppController controller;
  final QrLocalService? service;
  final Future<String?> Function() chooseImage, chooseExport;
  @override
  State<QrCodeToolPage> createState() => _QrCodeToolPageState();
}

class _QrCodeToolPageState extends State<QrCodeToolPage> {
  late final QrLocalService service = widget.service ?? NativeQrLocalService();
  final input = TextEditingController();
  String level = 'M', result = '', notice = '';
  double size = 300;
  Uint8List? prepared;
  bool busy = false, dirty = false;
  int generation = 0;
  _QrGeneration? _generator;
  PdfCancellation? _cancel;
  String tr(String zh, String en, String ja) =>
      studioText(widget.controller.settings.language, zh, en, ja);
  void cancel() {
    _generator?.cancel();
    _cancel?.cancel();
  }

  Future<void> generate() =>
      widget.controller.updateProtectedJob(() => generateImpl());
  Future<void> generateImpl() async {
    if (busy) return;
    final text = input.text;
    if (text.trim().isEmpty || utf8.encode(text).length > 2953) {
      setState(() => notice = tr('请输入 1–2953 字节的有效内容。',
          'Enter 1–2953 bytes of content.', '1–2953 バイトの内容を入力してください。'));
      return;
    }
    final token = ++generation;
    final job = _QrGeneration();
    setState(() {
      busy = true;
      prepared = null;
      dirty = false;
      notice = '';
      _generator = job;
    });
    try {
      final bytes = await job.run(text, level, size.round());
      if (!mounted || generation != token) return;
      setState(() => prepared = bytes);
    } catch (error) {
      if (mounted && generation == token)
        setState(() => notice = error.toString());
    } finally {
      if (mounted && generation == token)
        setState(() {
          busy = false;
          _generator = null;
        });
    }
  }

  Future<void> recognize() =>
      widget.controller.updateProtectedJob(() => recognizeImpl());
  Future<void> recognizeImpl() async {
    if (busy || !service.available) return;
    final path = await widget.chooseImage();
    if (!mounted || path == null || busy) return;
    final token = ++generation;
    final cancel = PdfCancellation();
    setState(() {
      busy = true;
      result = '';
      notice = '';
      _cancel = cancel;
    });
    try {
      final value = await service.recognize(path, cancel);
      cancel.check();
      if (mounted && generation == token) setState(() => result = value);
    } catch (error) {
      if (mounted && generation == token)
        setState(() => notice = error.toString());
    } finally {
      if (mounted && generation == token)
        setState(() {
          busy = false;
          _cancel = null;
        });
    }
  }

  Future<void> save() => widget.controller.updateProtectedJob(() => saveImpl());
  Future<void> saveImpl() async {
    final bytes = prepared;
    if (bytes == null || busy || !service.available) return;
    final path = await widget.chooseExport();
    if (!mounted || path == null || busy) return;
    final token = ++generation;
    final cancel = PdfCancellation();
    setState(() {
      busy = true;
      _cancel = cancel;
      notice = '';
    });
    try {
      await service.save(path, bytes, cancel);
      if (mounted && generation == token)
        setState(() =>
            notice = tr('已另存新 PNG。', 'New PNG saved.', '新規 PNG を保存しました。'));
    } catch (error) {
      if (mounted && generation == token)
        setState(() => notice = error.toString());
    } finally {
      if (mounted && generation == token)
        setState(() {
          busy = false;
          _cancel = null;
        });
    }
  }

  @override
  void dispose() {
    generation++;
    cancel();
    input.dispose();
    super.dispose();
  }

  Widget _inputPanel() {
    final t = tokensOf(context);
    return QuietPanel(
        child: Padding(
            padding: const EdgeInsets.all(15),
            child:
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(tr('输入内容', 'Local payload', 'ローカル内容'),
                  style: Theme.of(context).textTheme.titleSmall),
              const SizedBox(height: 10),
              TextField(
                  key: const ValueKey('qr-input'),
                  controller: input,
                  enabled: !busy,
                  minLines: 4,
                  maxLines: 7,
                  maxLength: 2953,
                  decoration: InputDecoration(
                      hintText: tr('文字、链接或任意本地内容',
                          'Text, links or local content', '文字・リンク・ローカル内容'),
                      counterText:
                          '${utf8.encode(input.text).length} / 2953 B'),
                  onChanged: (_) => setState(() => dirty = prepared != null)),
              Wrap(spacing: 8, runSpacing: 8, children: [
                for (final value in ['L', 'M', 'Q', 'H'])
                  ChoiceChip(
                      label: Text(value),
                      selected: level == value,
                      showCheckmark: false,
                      onSelected: busy
                          ? null
                          : (_) => setState(() {
                                level = value;
                                dirty = prepared != null;
                              }))
              ]),
              const SizedBox(height: 10),
              Row(children: [
                Text('${size.round()} px',
                    style: TextStyle(color: t.textSecondary)),
                Expanded(
                    child: Slider(
                        min: 120,
                        max: 2000,
                        value: size,
                        divisions: 94,
                        onChanged: busy
                            ? null
                            : (v) => setState(() {
                                  size = v;
                                  dirty = prepared != null;
                                })))
              ]),
              Text(
                  tr(
                      '自动保留四模块静区，实际像素尺寸按整数模块对齐。',
                      'Four-module quiet zone; output aligns to whole pixels per module.',
                      '4 モジュールの余白。整数ピクセルに合わせます。'),
                  style: TextStyle(color: t.textSecondary, fontSize: 12))
            ])));
  }

  Widget _preview() {
    final t = tokensOf(context);
    return QuietPanel(
        child: Padding(
            padding: const EdgeInsets.all(15),
            child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(children: [
                    Expanded(
                        child: Text(tr('二维码预览', 'QR preview', 'QR プレビュー'),
                            style: Theme.of(context).textTheme.titleSmall)),
                    CompactButton(
                        key: const ValueKey('qr-save'),
                        label: tr('另存 PNG', 'Save PNG', 'PNG 保存'),
                        icon: Icons.save_alt,
                        onPressed:
                            busy || prepared == null || !service.available
                                ? null
                                : save)
                  ]),
                  const SizedBox(height: 12),
                  if (prepared != null)
                    Center(
                        child: Container(
                            padding: const EdgeInsets.all(16),
                            decoration: BoxDecoration(
                                color: Colors.white,
                                borderRadius: BorderRadius.circular(16)),
                            child: Image.memory(prepared!,
                                width: 260,
                                height: 260,
                                fit: BoxFit.contain,
                                filterQuality: FilterQuality.none)))
                  else
                    Padding(
                        padding: const EdgeInsets.symmetric(vertical: 38),
                        child: Column(children: [
                          Icon(Icons.qr_code_2_outlined,
                              size: 48, color: t.textSecondary),
                          const SizedBox(height: 10),
                          Text(tr('输入内容后生成二维码',
                              'Generate from your local input', 'ローカル入力から生成'))
                        ])),
                  if (dirty)
                    Padding(
                        padding: const EdgeInsets.only(top: 8),
                        child: Text(
                            tr(
                                '输入已更改；另存仍使用之前的 PNG。',
                                'Input changed; saving uses the prepared PNG.',
                                '入力変更後も生成済み PNG が保存されます。'),
                            style: TextStyle(
                                color: t.textSecondary, fontSize: 12))),
                ])));
  }

  Widget _recognized() {
    final t = tokensOf(context);
    return QuietPanel(
        child: Padding(
            padding: const EdgeInsets.all(15),
            child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(children: [
                    Expanded(
                        child: Text(tr('识别结果', 'Recognized text', '認識結果'),
                            style: Theme.of(context).textTheme.titleSmall)),
                    CompactButton(
                        label: tr('复制文字', 'Copy text', 'コピー'),
                        onPressed: result.isEmpty
                            ? null
                            : () =>
                                Clipboard.setData(ClipboardData(text: result)))
                  ]),
                  const SizedBox(height: 10),
                  if (result.isEmpty)
                    Text(
                        tr(
                            '选择静态 PNG/JPEG/WebP/BMP（20 MiB、4096 px 内）；识别出的链接不会自动打开。',
                            'Choose a still PNG/JPEG/WebP/BMP (20 MiB, 4096 px). Recognized links are never opened automatically.',
                            'PNG/JPEG/WebP/BMP（20 MiB・4096 px 以内）。認識したリンクは自動で開きません。'),
                        style: TextStyle(fontSize: 12, color: t.textSecondary))
                  else
                    SelectableText(result,
                        style: const TextStyle(
                            fontFamily: 'monospace', fontSize: 13)),
                ])));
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
                                  color: t.accent, size: 18),
                              const SizedBox(width: 7),
                              Expanded(
                                  child: Text(
                                      tr('二维码 · 仅本机处理', 'QR code · local only',
                                          'QR コード · ローカルのみ'),
                                      style: Theme.of(context)
                                          .textTheme
                                          .titleSmall))
                            ]),
                            const SizedBox(height: 8),
                            Wrap(spacing: 6, runSpacing: 6, children: [
                              CompactButton(
                                  key: const ValueKey('qr-generate'),
                                  label: tr('生成二维码', 'Generate QR', 'QR 生成'),
                                  icon: Icons.qr_code,
                                  primary: true,
                                  onPressed: busy ? null : generate),
                              CompactButton(
                                  key: const ValueKey('qr-recognize'),
                                  label: tr('识别图片', 'Recognize image', '画像を認識'),
                                  icon: Icons.image_search,
                                  onPressed: busy || !service.available
                                      ? null
                                      : recognize),
                              if (busy)
                                CompactButton(
                                    label: tr('取消', 'Cancel', '取消'),
                                    onPressed: cancel),
                              if (!busy)
                                CompactButton(
                                    label: tr('清空', 'Clear', '消去'),
                                    onPressed: () => setState(() {
                                          input.clear();
                                          prepared = null;
                                          result = '';
                                          notice = '';
                                          dirty = false;
                                        }))
                            ]),
                            if (!service.available)
                              Text(
                                  tr(
                                      '识别与安全另存需要安装包内的本地 helper。不会下载模型或上传。',
                                      'Recognition and safe export require the bundled local helper. No downloads or uploads.',
                                      '認識と安全保存は同梱 helper が必要。ダウンロード・送信なし。'),
                                  style: TextStyle(
                                      fontSize: 12, color: t.textSecondary)),
                            if (busy)
                              const LinearProgressIndicator(minHeight: 3),
                          ])))),
          if (notice.isNotEmpty)
            Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Text(notice,
                    style: TextStyle(color: t.textSecondary, fontSize: 12))),
          const SizedBox(height: 10),
          Expanded(child: LayoutBuilder(builder: (context, box) {
            Widget a() => Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      _inputPanel(),
                      const SizedBox(height: 12),
                      _recognized()
                    ]);
            if (box.maxWidth < 740)
              return SingleChildScrollView(
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: prepared != null
                          ? [
                              _inputPanel(),
                              const SizedBox(height: 12),
                              _preview(),
                              const SizedBox(height: 12),
                              _recognized()
                            ]
                          : [a(), const SizedBox(height: 12), _preview()]));
            return Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Expanded(child: SingleChildScrollView(child: a())),
              const SizedBox(width: 12),
              Expanded(child: SingleChildScrollView(child: _preview()))
            ]);
          }))
        ]));
  }
}
