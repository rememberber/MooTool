use super::*;

impl Moo {
    pub(super) fn home(&mut self, ui: &mut Ui<'_>) {
        let l = self.settings.language;
        ui.title(tr(
            l,
            "开发者常备桌面小工具",
            "Your everyday desktop tools",
            "開発者向けデスクトップツール",
        ));
        ui.text(tr(
            l,
            "MooTool CPUI 原生实验版。轻量、响应迅速，工具全部在本机执行。",
            "MooTool's native CPUI experiment. Tools run entirely on your device.",
            "MooTool CPUI 実験版。すべて端末内で動作します。",
        ))
        .muted();
        let columns = if ui.available_width() >= 820.0 { 3 } else { 2 };
        ui.grid_cols(columns).gap(12).children(|ui| {
            for tool in TOOLS.into_iter().skip(1) {
                ui.key(tool.key(), |ui| {
                    ui.card().children(|ui| {
                        ui.row().w_fill().items_center().gap(8).children(|ui| {
                            ui.icon(tool.icon()).size(24.);
                            ui.heading(tool.name(l));
                        });
                        ui.text(tool.description(l)).muted();
                        if ui
                            .button(tr(l, "打开工具", "Open tool", "開く"))
                            .outline()
                            .w_fill()
                            .clicked()
                        {
                            self.go(tool);
                        }
                    });
                });
            }
        });
        ui.card().children(|ui|{
            ui.heading(tr(l,"实验版本说明","Experimental edition","実験版について"));
            ui.text(tr(l,"这个版本与 Classic / Electron / Tauri 完全独立，不读取旧版数据。已支持常用开发工具、快捷搜索与多份笔记；独立签名更新将在验证后加入。","This edition is independent of Classic, Electron and Tauri. It never reads their data. Includes local developer tools, quick navigation and multiple notes; a separate signed updater is planned.","Classic / Electron / Tauri とは完全に独立しています。ローカルツールと複数ノートに対応。署名付き更新は今後の予定です。")).muted();
        });
    }
    pub(super) fn notes(&mut self, ui: &mut Ui<'_>) {
        let l = self.settings.language;
        ui.row().w_fill().gap(14).children(|ui| {
            ui.column().w(195).gap(8).children(|ui| {
                ui.heading(tr(l, "笔记", "Notes", "ノート"));
                ui.text_input(&mut self.note_search)
                    .w_fill()
                    .placeholder(tr(l, "查找标题", "Find by title", "タイトル検索"));
                ui.separator();
                ui.scroll().h(260).w_fill().gap(4).children(|ui| {
                    let current = self.selected_note.clone();
                    let mut pick = current.clone();
                    if ui
                        .sidebar_item(
                            &mut pick,
                            None,
                            tr(l, "默认随手记", "Scratchpad", "既定ノート"),
                        )
                        .icon(IconName::Edit)
                        .changed()
                    {
                        self.choose_note(None);
                    }
                    let search = self.note_search.to_lowercase();
                    for name in self.note_names.clone() {
                        if !name.to_lowercase().contains(&search) {
                            continue;
                        }
                        ui.key(&name, |ui| {
                            let mut pick = self.selected_note.clone();
                            if ui
                                .sidebar_item(&mut pick, Some(name.clone()), &name)
                                .icon(IconName::FileText)
                                .changed()
                            {
                                self.choose_note(Some(name.clone()));
                            }
                        });
                    }
                });
                ui.separator();
                ui.text_input(&mut self.new_note)
                    .placeholder(tr(l, "新笔记名称", "New note name", "新規ノート名"))
                    .w_fill()
                    .max_length(80);
                if ui
                    .button(tr(l, "新建笔记", "Create note", "ノート作成"))
                    .icon(IconName::Plus)
                    .outline()
                    .w_fill()
                    .clicked()
                    && self.add_note()
                {
                    ui.toast(tr(l, "已创建笔记", "Note created", "ノートを作成"))
                        .success();
                }
                ui.text(tr(
                    l,
                    "保留原文件，不覆盖其他笔记、不读取其他版本。",
                    "No overwriting or access to other editions.",
                    "他の製品のデータを変更しません。",
                ))
                .text_sm()
                .muted();
            });
            ui.column()
                .w_fill()
                .gap(8)
                .children(|ui| self.note_editor(ui));
        });
    }
    pub(super) fn note_editor(&mut self, ui: &mut Ui<'_>) {
        let l = self.settings.language;
        ui.row().w_fill().items_center().gap(8).children(|ui| {
            ui.heading(self.selected_note.as_deref().unwrap_or(tr(
                l,
                "默认随手记",
                "Scratchpad",
                "既定ノート",
            )));
            ui.spacer();
            ui.text(if self.note == self.saved_note {
                tr(l, "已保存", "Saved", "保存済み")
            } else {
                tr(l, "未保存", "Unsaved", "未保存")
            })
            .muted();
            if (ui
                .button(tr(l, "保存", "Save", "保存"))
                .icon(IconName::Save)
                .primary()
                .disabled(self.note_readonly)
                .clicked()
                || ui.shortcut_pressed(Shortcut::command('s')))
                && self.save_note()
            {
                ui.toast(tr(l, "笔记已保存", "Note saved", "ノートを保存しました"))
                    .success();
            }
        });
        ui.text(tr(
            l,
            "原生多行编辑器 · 本地 Markdown 文本文件 · 支持原生输入法与剪贴板",
            "Native multiline editor · local Markdown text · system IME and clipboard",
            "ネイティブ複数行エディター · ローカル Markdown",
        ))
        .muted();
        let mut input = ui
            .textarea(&mut self.note)
            .w_fill()
            .h(390)
            .max_length(core::MAX_TEXT)
            .placeholder(tr(
                l,
                "记录想法、代码片段和临时文本…",
                "Capture ideas, code snippets and text…",
                "アイデア・コード・テキストを記録…",
            ));
        if self.settings.note_font_mono {
            input = input.mono();
        }
        if self.note_readonly {
            input = input.read_only();
        }
        if input.changed() && self.settings.autosave_note {
            self.note_due = Some(Instant::now() + Duration::from_millis(650));
            ui.request_repaint_after(Duration::from_millis(650));
        }
        ui.text(format_args!(
            "{} B · {} {}",
            self.note.len(),
            self.note.lines().count(),
            tr(l, "行", "lines", "行")
        ))
        .text_sm()
        .muted();
    }
    pub(super) fn json_ui(&mut self, ui: &mut Ui<'_>) {
        let l = self.settings.language;
        ui.title(Tool::Json.name(l));
        ui.text(Tool::Json.description(l)).muted();
        ui.row().gap(8).children(|ui| {
            if ui
                .button(tr(l, "格式化", "Format", "整形"))
                .primary()
                .clicked()
            {
                self.json.apply(core::json(&self.json.input, true));
            }
            if ui
                .button(tr(l, "压缩", "Minify", "圧縮"))
                .outline()
                .clicked()
            {
                self.json.apply(core::json(&self.json.input, false));
            }
            if ui.button(tr(l, "示例", "Example", "例")).ghost().clicked() {
                self.json.input =
                    "{\"project\":\"MooTool\",\"native\":true,\"items\":[1,2,3]}".into();
            }
        });
        ui.row().w_fill().items_center().gap(8).children(|ui| {
            ui.text_input(&mut self.json_pointer)
                .mono()
                .w_fill()
                .max_length(4096)
                .placeholder(tr(
                    l,
                    "JSON Pointer，例如 /items/0",
                    "JSON Pointer, e.g. /items/0",
                    "JSON Pointer 例 /items/0",
                ));
            if ui
                .button(tr(l, "查询", "Query", "検索"))
                .outline()
                .clicked()
            {
                self.json
                    .apply(core::json_pointer(&self.json.input, &self.json_pointer));
            }
        });
        work_fields(ui, l, &mut self.json);
    }
    pub(super) fn encoding_ui(&mut self, ui: &mut Ui<'_>) {
        let l = self.settings.language;
        ui.title(Tool::Encode.name(l));
        ui.text(Tool::Encode.description(l)).muted();
        ui.row().gap(8).children(|ui| {
            ui.select(
                &mut self.codec_kind,
                &[
                    (Codec::Base64, "Base64"),
                    (Codec::Url, "URL"),
                    (Codec::Hex, "Hex"),
                ],
            )
            .w(135);
            if ui
                .button(tr(l, "编码", "Encode", "エンコード"))
                .primary()
                .clicked()
            {
                self.codec
                    .apply(core::encode(&self.codec.input, self.codec_kind, false));
            }
            if ui
                .button(tr(l, "解码", "Decode", "デコード"))
                .outline()
                .clicked()
            {
                self.codec
                    .apply(core::encode(&self.codec.input, self.codec_kind, true));
            }
        });
        work_fields(ui, l, &mut self.codec);
    }
    pub(super) fn time_ui(&mut self, ui: &mut Ui<'_>) {
        let l = self.settings.language;
        ui.title(Tool::Time.name(l));
        ui.text(Tool::Time.description(l)).muted();
        ui.row().gap(8).children(|ui| {
            ui.switch(
                &mut self.milliseconds,
                tr(l, "毫秒", "Milliseconds", "ミリ秒"),
            );
            if ui.button(tr(l, "现在", "Now", "現在")).outline().clicked() {
                let now = Utc::now();
                self.time.input = if self.milliseconds {
                    now.timestamp_millis()
                } else {
                    now.timestamp()
                }
                .to_string();
            }
            if ui
                .button(tr(l, "时间戳转日期", "Timestamp to date", "時刻へ変換"))
                .primary()
                .clicked()
            {
                self.time
                    .apply(core::timestamp(&self.time.input, self.milliseconds));
            }
            if ui
                .button(tr(l, "日期转时间戳", "Date to timestamp", "Unix 時刻へ"))
                .outline()
                .clicked()
            {
                self.time.apply(core::date_timestamp(&self.time.input));
            }
        });
        work_fields(ui, l, &mut self.time);
    }
    pub(super) fn hash_ui(&mut self, ui: &mut Ui<'_>) {
        let l = self.settings.language;
        ui.title(Tool::Hash.name(l));
        ui.text(Tool::Hash.description(l)).muted();
        if ui
            .button(tr(l, "计算摘要", "Calculate digest", "計算"))
            .primary()
            .clicked()
        {
            self.hash.apply(core::hash(&self.hash.input));
        }
        work_fields(ui, l, &mut self.hash);
    }
    pub(super) fn regex_ui(&mut self, ui: &mut Ui<'_>) {
        let l = self.settings.language;
        ui.title(Tool::Regex.name(l));
        ui.text(Tool::Regex.description(l)).muted();
        ui.row().w_fill().gap(8).items_center().children(|ui| {
            ui.text_input(&mut self.pattern)
                .placeholder(tr(l, "正则表达式", "Regex pattern", "正規表現"))
                .w_fill()
                .max_length(4096)
                .mono();
            ui.checkbox(
                &mut self.insensitive,
                tr(l, "忽略大小写", "Ignore case", "大文字小文字を無視"),
            );
            if ui
                .button(tr(l, "匹配", "Match", "照合"))
                .primary()
                .clicked()
            {
                self.regex.apply(core::regex_find(
                    &self.pattern,
                    &self.regex.input,
                    self.insensitive,
                ));
            }
        });
        work_fields(ui, l, &mut self.regex);
    }
    pub(super) fn compare_ui(&mut self, ui: &mut Ui<'_>) {
        let l = self.settings.language;
        ui.title(Tool::Compare.name(l));
        ui.text(Tool::Compare.description(l)).muted();
        if ui
            .button(tr(l, "比较", "Compare", "比較"))
            .primary()
            .clicked()
        {
            self.compare.apply(core::compare_lines(
                &self.compare.input,
                &self.compare_right,
            ));
        }
        ui.row().w_fill().gap(12).children(|ui| {
            ui.column().w_fill().gap(6).children(|ui| {
                ui.heading(tr(l, "文本 A", "Text A", "テキスト A"));
                ui.textarea(&mut self.compare.input)
                    .mono()
                    .w_fill()
                    .h(200)
                    .max_length(core::MAX_TEXT);
            });
            ui.column().w_fill().gap(6).children(|ui| {
                ui.heading(tr(l, "文本 B", "Text B", "テキスト B"));
                ui.textarea(&mut self.compare_right)
                    .mono()
                    .w_fill()
                    .h(200)
                    .max_length(core::MAX_TEXT);
            });
        });
        result_fields(ui, l, &mut self.compare);
    }
    pub(super) fn uuid_ui(&mut self, ui: &mut Ui<'_>) {
        let l = self.settings.language;
        ui.title(Tool::Uuid.name(l));
        ui.text(Tool::Uuid.description(l)).muted();
        ui.row().w_fill().gap(12).items_center().children(|ui| {
            ui.text(tr(l, "数量", "Count", "個数"));
            ui.slider(&mut self.uuid_count, 1..=100).w(140);
            ui.text(format_args!("{}", self.uuid_count));
            ui.checkbox(
                &mut self.uuid_uppercase,
                tr(l, "大写", "Uppercase", "大文字"),
            );
            ui.checkbox(
                &mut self.uuid_hyphens,
                tr(l, "连字符", "Hyphens", "ハイフン"),
            );
            if ui
                .button(tr(l, "生成", "Generate", "生成"))
                .primary()
                .clicked()
            {
                self.uuid.apply(core::uuids(
                    self.uuid_count,
                    self.uuid_uppercase,
                    self.uuid_hyphens,
                ));
            }
        });
        result_fields(ui, l, &mut self.uuid);
    }
    pub(super) fn calculator_ui(&mut self, ui: &mut Ui<'_>) {
        let l = self.settings.language;
        ui.title(Tool::Calculator.name(l));
        ui.text(Tool::Calculator.description(l)).muted();
        ui.row().w_fill().gap(8).children(|ui| {
            if ui
                .text_input(&mut self.calculator.input)
                .mono()
                .w_fill()
                .max_length(4096)
                .placeholder("2 + 3 * (4 - 1)")
                .submitted()
            {
                self.calculator
                    .apply(core::calculate(&self.calculator.input));
            }
            if ui
                .button(tr(l, "计算", "Calculate", "計算"))
                .primary()
                .clicked()
            {
                self.calculator
                    .apply(core::calculate(&self.calculator.input));
            }
        });
        ui.text(tr(
            l,
            "支持 + - * / % 和圆括号。不会执行代码。",
            "Supports + - * / % and parentheses. Does not execute code.",
            "+ - * / % と括弧のみ。コードを実行しません。",
        ))
        .muted();
        result_fields(ui, l, &mut self.calculator);
    }
}

fn work_fields(ui: &mut Ui<'_>, l: Language, w: &mut Work) {
    ui.row().w_fill().items_center().children(|ui| {
        ui.heading(tr(l, "输入", "Input", "入力"));
        ui.spacer();
        if ui
            .button(tr(l, "清空", "Clear", "クリア"))
            .ghost()
            .small()
            .clicked()
        {
            w.clear();
        }
    });
    ui.textarea(&mut w.input)
        .mono()
        .w_fill()
        .h(155)
        .max_length(core::MAX_TEXT)
        .placeholder(tr(
            l,
            "在此输入或粘贴…",
            "Type or paste here…",
            "ここに入力または貼り付け…",
        ));
    result_fields(ui, l, w);
}
fn result_fields(ui: &mut Ui<'_>, l: Language, w: &mut Work) {
    ui.row().w_fill().items_center().children(|ui| {
        ui.heading(tr(l, "结果", "Result", "結果"));
        ui.spacer();
        if ui
            .button(tr(l, "复制结果", "Copy result", "結果をコピー"))
            .icon(IconName::Copy)
            .outline()
            .small()
            .disabled(w.output.is_empty())
            .clicked()
        {
            ui.copy_text(&w.output);
            ui.toast(tr(l, "已复制", "Copied", "コピーしました"))
                .success();
        }
    });
    let t = ui.theme();
    if !w.error.is_empty() {
        ui.text(&w.error).text_color(t.danger);
    }
    ui.textarea(&mut w.output)
        .mono()
        .read_only()
        .w_fill()
        .h(170);
}
