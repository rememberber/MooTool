import 'package:flutter/material.dart';
import '../../app/app_controller.dart';
import '../../core/editor/editor_document.dart';
import '../../design/studio.dart';
import '../../design/surfaces.dart';
import '../../design/theme.dart';
import '../../design/widgets.dart';
import 'translation_client.dart';

class TranslationToolPage extends StatefulWidget {
  const TranslationToolPage({super.key, required this.controller});
  final AppController controller;
  @override
  State<TranslationToolPage> createState() => _TranslationToolPageState();
}

class _TranslationToolPageState extends State<TranslationToolPage> {
  AppController get c => widget.controller;
  String tr(String zh, String en, String ja) =>
      studioText(c.settings.language, zh, en, ja);
  EditorDocument source = EditorDocument(id: 'translation-private-source'),
      target = EditorDocument(id: 'translation-private-target');
  bool showingResult = false, confirming = false;
  void sync() {
    if (source.text != c.translation.source)
      source.apply(c.translation.source, recordUndo: false);
    if (target.text != c.translation.target)
      target = EditorDocument(
          id: 'translation-private-result', text: c.translation.target);
  }

  Future<void> review() async {
    if (confirming || c.translation.translating) return;
    PreparedTranslation prepared;
    try {
      prepared = c.prepareTranslation();
    } catch (_) {
      c.translation.notice = tr(
          '请输入有效文本、语言和代理。',
          'Enter valid text, languages and proxy.',
          '有効なテキスト・言語・プロキシを指定してください。');
      c.refresh();
      return;
    }
    confirming = true;
    try {
      final ok = await showDialog<bool>(
          context: context,
          builder: (ctx) => AlertDialog(
                  title: Text(tr(
                      '确认发送给 Google 翻译',
                      'Review transfer to Google Translate',
                      'Google 翻訳への送信を確認')),
                  content: SizedBox(
                      width: 430,
                      child: Column(
                          mainAxisSize: MainAxisSize.min,
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Text('https://translate.googleapis.com'),
                            const SizedBox(height: 8),
                            Text(
                                '${prepared.sourceLang} → ${prepared.targetLang} · ${prepared.text.length} chars · ${prepared.route}'),
                            const SizedBox(height: 12),
                            Text(tr(
                                '确认后会把当前全文分段通过 HTTPS 发送给 Google，提供方可能保留请求。请勿发送口令、身份资料或其他私人内容。本应用不记录翻译历史、不切换服务。',
                                'The frozen full text will be sent to Google in chunks over HTTPS. The provider may retain requests. Do not send passwords, identity documents or private content. This app stores no translation history and does not fall back to another service.',
                                '確認した全文を分割して HTTPS で Google に送信します。提供元がリクエストを保持する場合があります。パスワード・身分証明・個人情報を送信しないでください。本アプリは翻訳履歴を保存せず、他サービスへの切替もしません。')),
                          ])),
                  actions: [
                    TextButton(
                        onPressed: () => Navigator.pop(ctx, false),
                        child: Text(tr('取消', 'Cancel', 'キャンセル'))),
                    FilledButton(
                        onPressed: () => Navigator.pop(ctx, true),
                        child: Text(
                            tr('确认翻译', 'Translate reviewed text', '確認して翻訳')))
                  ]));
      if (ok == true && mounted) {
        await c.translateText(confirmed: prepared);
        if (mounted)
          setState(() => showingResult = c.translation.target.isNotEmpty);
      }
    } finally {
      confirming = false;
    }
  }

  Widget language(bool input) {
    final s = c.translation;
    return DropdownButton<String>(
        value: input ? s.sourceLang : s.targetLang,
        items: [
          for (final code in translationLanguageCodes)
            if (input || code != 'auto')
              DropdownMenuItem(value: code, child: Text(code))
        ],
        onChanged: s.translating
            ? null
            : (value) {
                if (value != null) {
                  if (input)
                    s.sourceLang = value;
                  else
                    s.targetLang = value;
                  c.refresh();
                }
              });
  }

  @override
  Widget build(BuildContext context) {
    sync();
    final s = c.translation, t = tokensOf(context);
    final draft = QuietPanel(
        child: Padding(
            padding: const EdgeInsets.all(12),
            child:
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(tr('原文', 'Source text', '原文'),
                  style: Theme.of(context).textTheme.titleMedium),
              const SizedBox(height: 8),
              Expanded(
                  child: MooCodeEditor(
                      document: source,
                      readOnly: s.translating,
                      wrap: true,
                      onChanged: (v) {
                        if (v.length > 20000) {
                          source.apply(s.source, recordUndo: false);
                          c.refresh();
                          return;
                        }
                        s.source = v;
                      })),
            ])));
    final result = QuietPanel(
        child: Padding(
            padding: const EdgeInsets.all(12),
            child:
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(tr('译文', 'Translation', '翻訳'),
                  style: Theme.of(context).textTheme.titleMedium),
              const SizedBox(height: 8),
              Expanded(
                  child: s.target.isEmpty
                      ? Center(
                          child: Text(
                              tr(
                                  '审阅后再翻译，译文仅保留在当前会话。',
                                  'Review before translation; output stays in the current session.',
                                  '確認後に翻訳。結果は現在のセッション内のみ。'),
                              style: TextStyle(color: t.textSecondary),
                              textAlign: TextAlign.center))
                      : MooCodeEditor(
                          document: target,
                          readOnly: true,
                          onChanged: (_) {},
                          wrap: true)),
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
                              Icon(Icons.cloud_outlined,
                                  size: 18, color: t.accent),
                              const SizedBox(width: 6),
                              Expanded(
                                  child: Text(
                                      tr(
                                          '在线翻译 · Google · 审阅后外发 · 无历史',
                                          'Online translation · Google · review before sending · no history',
                                          'オンライン翻訳 · Google · 確認後送信 · 履歴なし'),
                                      style: Theme.of(context)
                                          .textTheme
                                          .bodySmall))
                            ]),
                            const SizedBox(height: 6),
                            Wrap(
                                spacing: 8,
                                runSpacing: 6,
                                crossAxisAlignment: WrapCrossAlignment.center,
                                children: [
                                  language(true),
                                  CompactButton(
                                      label: '↔',
                                      onPressed: s.translating ||
                                              s.sourceLang == 'auto'
                                          ? null
                                          : () {
                                              final old = s.sourceLang;
                                              s.sourceLang = s.targetLang;
                                              s.targetLang = old;
                                              c.refresh();
                                            }),
                                  language(false),
                                  CompactButton(
                                      label: s.translating
                                          ? tr('取消', 'Cancel', 'キャンセル')
                                          : tr('审阅翻译', 'Review & translate',
                                              '確認して翻訳'),
                                      primary: !s.translating,
                                      onPressed: s.translating
                                          ? c.cancelTranslation
                                          : review),
                                  CompactButton(
                                      label:
                                          tr('复制译文', 'Copy result', '翻訳をコピー'),
                                      icon: Icons.copy,
                                      onPressed: s.target.isEmpty
                                          ? null
                                          : () => c.copyText(s.target)),
                                  CompactButton(
                                      label: tr('清空', 'Clear', '消去'),
                                      onPressed: s.translating
                                          ? null
                                          : () {
                                              s.source = '';
                                              s.target = '';
                                              s.notice = '';
                                              c.refresh();
                                            }),
                                ]),
                          ])))),
          if (s.translating) const LinearProgressIndicator(),
          if (s.notice.isNotEmpty)
            Padding(
                padding: const EdgeInsets.all(8),
                child:
                    Text(s.notice, style: TextStyle(color: t.textSecondary))),
          const SizedBox(height: 8),
          Expanded(
              child: LayoutBuilder(
                  builder: (ctx, box) => box.maxWidth >= 780
                      ? Row(children: [
                          Expanded(child: draft),
                          const SizedBox(width: 10),
                          Expanded(child: result)
                        ])
                      : Column(children: [
                          Wrap(spacing: 6, children: [
                            ChoiceChip(
                                label: Text(tr('原文', 'Source', '原文')),
                                selected: !showingResult,
                                onSelected: (_) =>
                                    setState(() => showingResult = false)),
                            ChoiceChip(
                                label: Text(tr('译文', 'Result', '翻訳')),
                                selected: showingResult,
                                onSelected: (_) =>
                                    setState(() => showingResult = true))
                          ]),
                          const SizedBox(height: 8),
                          Expanded(child: showingResult ? result : draft),
                        ]))),
        ]));
  }
}
