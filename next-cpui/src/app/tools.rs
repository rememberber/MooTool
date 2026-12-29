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
            "MooTool CPUI 原生实验版。本地工具在本机处理，HTTP/DNS 仅按明确操作联网。",
            "MooTool's native CPUI experiment. Local tools stay on your device; HTTP/DNS require explicit action.",
            "MooTool CPUI 実験版。ローカル処理、HTTP/DNS は明示操作のみ。",
        ))
        .muted();
        let scale = (self.settings.font_size as f32 / 14.0).max(1.0);
        let columns = if ui.available_width() >= 820.0 * scale {
            3
        } else if ui.available_width() >= 530.0 * scale {
            2
        } else {
            1
        };
        ui.grid_cols(columns).gap(12).children(|ui| {
            for tool in TOOLS.into_iter().skip(1) {
                ui.key(tool.key(), |ui| {
                    ui.card().children(|ui| {
                        ui.row().w_fill().items_center().gap(8).children(|ui| {
                            ui.icon(tool.icon()).size(24.);
                            ui.heading(tool.name(l));
                        });
                        ui.text(tool.description(l)).muted();
                        let availability = tool.availability(l);
                        if let Some(status) = availability {
                            ui.badge(status);
                        }
                        if ui
                            .button(if availability.is_some() {
                                tr(l, "查看支持范围", "View support", "対応範囲を見る")
                            } else {
                                tr(l, "打开工具", "Open tool", "開く")
                            })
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
            ui.text(tr(l,"这个版本与 Classic / Electron / Tauri 完全独立，可明确选择只读迁移并创建副本。部分系统工具有平台限制；自动更新需独立受信签名源，实验源码暂未开放。","Independent of Classic, Electron and Tauri. Explicit read-only migration creates a separate copy. Some system tools are platform-specific; the signed update feed is disabled in experimental source.","Classic / Electron / Tauri とは独立。明示的な読み取り専用移行で別コピーを作成できます。一部は OS 限定。実験ソースでは署名更新フィードは無効です。")).muted();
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
                let mut folders = std::collections::BTreeSet::new();
                for name in &self.note_names {
                    for (i, _) in name.match_indices('/') {
                        folders.insert(name[..i].to_owned());
                    }
                }
                if !folders.is_empty() {
                    ui.scroll().h(100).w_fill().gap(2).children(|ui| {
                        if ui
                            .button(tr(l, "全部目录", "All folders", "すべて"))
                            .small()
                            .ghost()
                            .w_fill()
                            .clicked()
                        {
                            self.note_folder.clear();
                        }
                        for folder in folders {
                            if ui.button(&folder).small().ghost().w_fill().clicked() {
                                self.note_folder = folder;
                            }
                        }
                    });
                }
                ui.text_input(&mut self.note_folder)
                    .w_fill()
                    .max_length(360)
                    .placeholder(tr(
                        l,
                        "目录（空=全部）",
                        "Folder (empty = all)",
                        "フォルダ（空=全件）",
                    ));
                ui.text(tr(
                    l,
                    "新笔记可使用 项目/名称",
                    "New notes can use Project/Title",
                    "新規ノートは Project/Title 形式",
                ))
                .text_sm()
                .muted();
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
                        if !name.to_lowercase().contains(&search)
                            || (!self.note_folder.is_empty()
                                && !name.starts_with(&format!("{}/", self.note_folder)))
                        {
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
            ui.column().w_fill().gap(8).children(|ui| {
                let key = self.selected_note.clone().unwrap_or_default();
                ui.key(&key, |ui| self.note_editor(ui));
            });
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
        let mut find_action: u8 = 0;
        let mut goto_line = false;
        ui.row().w_fill().items_center().gap(6).children(|ui| {
            ui.checkbox(
                &mut self.note_preview,
                tr(
                    l,
                    "Markdown 预览",
                    "Markdown preview",
                    "Markdown プレビュー",
                ),
            );
            ui.spacer();
            ui.text_input(&mut self.note_line)
                .w(80)
                .max_length(8)
                .placeholder(tr(l, "行号", "Line", "行番号"));
            if ui
                .button(tr(l, "跳转", "Go to", "移動"))
                .outline()
                .small()
                .clicked()
            {
                goto_line = true;
                self.note_preview = false;
            }
        });
        if self.note_preview {
            ui.text(tr(l, "本地只读预览：标题、列表、引用、代码块、粗体与行内代码。链接和图片只显示文本，不加载资源。","Local read-only preview: headings, lists, quotes, code blocks, bold and inline code. Links and images remain text; no resources are loaded.","ローカルプレビュー：見出し、リスト、引用、コード、太字。外部リソースなし。")).muted().text_sm();
            let total = self.note.split('\n').count().div_ceil(80).max(1);
            self.note_preview_page = self.note_preview_page.min(total - 1);
            ui.row().items_center().w_fill().gap(6).children(|ui| {
                if ui
                    .button(tr(l, "上一页", "Previous page", "前のページ"))
                    .small()
                    .outline()
                    .disabled(self.note_preview_page == 0)
                    .clicked()
                {
                    self.note_preview_page = self.note_preview_page.saturating_sub(1);
                }
                ui.text(format!("{}/{}", self.note_preview_page + 1, total))
                    .muted();
                if ui
                    .button(tr(l, "下一页", "Next page", "次のページ"))
                    .small()
                    .outline()
                    .disabled(self.note_preview_page + 1 >= total)
                    .clicked()
                {
                    self.note_preview_page += 1;
                }
            });
            ui.key(self.note_preview_page, |ui| {
                ui.scroll()
                    .w_fill()
                    .h(390)
                    .gap(5)
                    .children(|ui| markdown_preview(ui, &self.note, self.note_preview_page, l));
            });
            return;
        }
        if ui.shortcut_pressed(Shortcut::command('f')) {
            self.find_open = true;
        }
        if ui
            .button(tr(l, "查找替换", "Find & replace", "検索・置換"))
            .outline()
            .small()
            .clicked()
        {
            self.find_open = !self.find_open;
        }
        if self.find_open {
            ui.row().w_fill().gap(6).items_center().children(|ui| {
                if ui
                    .text_input(&mut self.find_pattern)
                    .w_fill()
                    .max_length(4096)
                    .placeholder(tr(l, "查找内容", "Find text", "検索内容"))
                    .changed()
                {
                    self.find_index = None;
                    self.find_message.clear();
                }
                let old = (self.find_case, self.find_whole_word, self.find_regex);
                ui.checkbox(&mut self.find_case, "Aa");
                ui.checkbox(&mut self.find_whole_word, tr(l, "全词", "Word", "単語"));
                ui.checkbox(&mut self.find_regex, ".*");
                if old != (self.find_case, self.find_whole_word, self.find_regex) {
                    self.find_index = None;
                    self.find_message.clear();
                }
                if ui
                    .button(tr(l, "上一个", "Previous", "前へ"))
                    .small()
                    .outline()
                    .clicked()
                {
                    find_action = 1;
                }
                if ui
                    .button(tr(l, "下一个", "Next", "次へ"))
                    .small()
                    .outline()
                    .clicked()
                {
                    find_action = 2;
                }
            });
            ui.row().w_fill().gap(6).items_center().children(|ui| {
                ui.text_input(&mut self.find_replacement)
                    .w_fill()
                    .max_length(4096)
                    .placeholder(tr(l, "替换为", "Replace with", "置換文字列"));
                if ui
                    .button(tr(l, "替换第一个", "Replace first", "最初を置換"))
                    .small()
                    .outline()
                    .disabled(self.note_readonly)
                    .clicked()
                {
                    find_action = 3;
                }
                if ui
                    .button(tr(l, "全部替换", "Replace all", "すべて置換"))
                    .small()
                    .outline()
                    .disabled(self.note_readonly)
                    .clicked()
                {
                    find_action = 4;
                }
            });
            if !self.find_message.is_empty() {
                ui.text(&self.find_message).text_sm().muted();
            }
        }
        ui.checkbox(
            &mut self.note_markdown_highlight,
            tr(
                l,
                "Markdown 标记高亮",
                "Highlight Markdown markers",
                "Markdown 記号を強調",
            ),
        );
        if self.find_open && !self.find_pattern.is_empty() {
            let same =
                self.find_cache
                    .as_ref()
                    .is_some_and(|(source, pattern, regex, case, whole, _)| {
                        source == &self.note
                            && pattern == &self.find_pattern
                            && (*regex, *case, *whole)
                                == (self.find_regex, self.find_case, self.find_whole_word)
                    });
            if !same {
                let results = core::editor::search(
                    &self.note,
                    &self.find_pattern,
                    self.find_regex,
                    self.find_case,
                    self.find_whole_word,
                );
                self.find_cache = Some((
                    self.note.clone(),
                    self.find_pattern.clone(),
                    self.find_regex,
                    self.find_case,
                    self.find_whole_word,
                    results.unwrap_or_default(),
                ));
                self.find_index = None;
            }
        } else {
            self.find_cache = None;
        }
        let syntax = if self.note_markdown_highlight {
            core::editor::markdown_markers(&self.note)
        } else {
            Vec::new()
        };
        let dark = ui.theme().is_dark();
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
        for range in syntax {
            input = input.highlight(range, Color::hex(if dark { 0x394969 } else { 0xd5e4ff }));
        }
        if let Some((_, _, _, _, _, matches)) = &self.find_cache {
            for range in matches.iter().take(128) {
                input = input.highlight(
                    range.clone(),
                    Color::hex(if dark { 0x70541f } else { 0xffe59d }),
                );
            }
        }
        let response = input.response();
        if goto_line {
            match self
                .note_line
                .parse::<usize>()
                .ok()
                .and_then(|n| core::editor::line_range(&self.note, n))
            {
                Some(range) => {
                    ui.select_text(&response, range);
                    self.find_message.clear();
                }
                None => {
                    self.find_message =
                        tr(l, "行号超出范围", "Line out of range", "行番号範囲外").into();
                }
            }
        }
        if find_action == 1 || find_action == 2 {
            match core::editor::search(
                &self.note,
                &self.find_pattern,
                self.find_regex,
                self.find_case,
                self.find_whole_word,
            ) {
                Ok(matches) if !matches.is_empty() => {
                    let count = matches.len();
                    let index = match (self.find_index, find_action) {
                        (Some(i), 1) => (i % count + count - 1) % count,
                        (Some(i), _) => (i % count + 1) % count,
                        (None, 1) => count - 1,
                        (None, _) => 0,
                    };
                    self.find_index = Some(index);
                    ui.select_text(&response, matches[index].clone());
                    self.find_message = format!("{}/{}", index + 1, count);
                }
                Ok(_) => self.find_message = tr(l, "没有匹配", "No matches", "一致なし").into(),
                Err(e) => self.find_message = e,
            }
        } else if (find_action == 3 || find_action == 4) && !self.note_readonly {
            match core::editor::replace(
                &self.note,
                &self.find_pattern,
                &self.find_replacement,
                self.find_regex,
                self.find_case,
                self.find_whole_word,
                find_action == 4,
            ) {
                Ok((value, count)) => {
                    if count > 0 {
                        ui.replace_text(&response, 0..self.note.len(), &value);
                    }
                    self.find_message =
                        format!("{count} {}", tr(l, "处已替换", "replaced", "件置換"));
                    self.find_index = None;
                }
                Err(e) => self.find_message = e,
            }
        }
        if response.changed() {
            self.find_index = None;
        }
        if response.changed() && self.settings.autosave_note {
            self.note_due = Some(Instant::now() + Duration::from_millis(650));
            ui.request_repaint_after(Duration::from_millis(650));
        }
        let line = ui
            .text_selection(&response)
            .map(|sel| {
                self.note.as_bytes()[..sel.caret.min(self.note.len())]
                    .iter()
                    .filter(|&&byte| byte == b'\n')
                    .count()
                    + 1
            })
            .unwrap_or(1);
        ui.text(format_args!(
            "{} B · {}/{} {}",
            self.note.len(),
            line,
            self.note.split('\n').count(),
            tr(l, "行", "lines", "行")
        ))
        .text_sm()
        .muted();
    }
    pub(super) fn json_ui(&mut self, ui: &mut Ui<'_>) {
        let l = self.settings.language;
        ui.title(Tool::Json.name(l));
        ui.text(Tool::Json.description(l)).muted();
        let mut chosen = None;
        let mut ask_close = false;
        ui.row().w_fill().items_center().gap(6).children(|ui| {
            let mut ids: Vec<u64> = self.json_documents.iter().map(|d| d.0).collect();
            ids.push(self.json_document);
            ids.sort_unstable();
            if ids.len() <= 3 && ui.available_width() >= 500.0 {
                for id in ids {
                    let label = format!("{} {id}", tr(l, "文档", "Doc", "文書"));
                    let button = ui.button(label).small();
                    if (if id == self.json_document {
                        button.primary()
                    } else {
                        button.outline()
                    })
                    .clicked()
                    {
                        chosen = Some(id);
                    }
                }
            } else {
                let options: Vec<_> = ids
                    .into_iter()
                    .map(|id| (id, format!("{} {id}", tr(l, "文档", "Doc", "文書"))))
                    .collect();
                let mut selected = self.json_document;
                if ui.select(&mut selected, &options).changed() {
                    chosen = Some(selected);
                }
            }
            if ui
                .button("+")
                .small()
                .outline()
                .disabled(self.json_documents.len() >= 7)
                .clicked()
            {
                let id = self.json_next_id;
                self.json_next_id += 1;
                self.json_documents
                    .push((id, Work::default(), String::new()));
                chosen = Some(id);
            }
            if ui
                .button(tr(l, "关闭文档", "Close doc", "文書を閉じる"))
                .small()
                .outline()
                .clicked()
            {
                ask_close = true;
            }
        });
        if ask_close {
            self.json_pending_close = Some(self.json_document);
        }
        if let Some(id) = self.json_pending_close {
            if id != self.json_document {
                self.json_pending_close = None;
            } else {
                ui.text(tr(
                    l,
                    "关闭将丢弃这份会话的输入与结果。",
                    "Closing discards this session's input and result.",
                    "この文書の入力・結果を破棄します。",
                ))
                .muted();
                let mut confirm = false;
                let mut cancel = false;
                ui.row().gap(6).children(|ui| {
                    confirm = ui
                        .button(tr(l, "确认关闭", "Confirm close", "閉じる確認"))
                        .outline()
                        .clicked();
                    cancel = ui.button(tr(l, "取消", "Cancel", "取消")).ghost().clicked();
                });
                if cancel {
                    self.json_pending_close = None;
                }
                if confirm {
                    self.json_pending_close = None;
                    self.json = Work::default();
                    self.json_pointer.clear();
                    self.json_tree.clear();
                    self.json_tree_source.clear();
                    self.json_tree_selection = None;
                    self.json_tree_open = false;
                    if let Some((other, work, pointer)) = self.json_documents.pop() {
                        self.json_document = other;
                        self.json = work;
                        self.json_pointer = pointer;
                    } else {
                        self.json_document = self.json_next_id;
                        self.json_next_id += 1;
                    }
                }
            }
        }
        ui.text(tr(l, "最多 8 份会话文档，切换时保留输入和结果；退出不写入磁盘。", "Up to 8 session documents; switching preserves input and output. Nothing is persisted on exit.", "最大8文書。切り替え時に入力・結果を保持。終了時は保存しません。")).text_sm().muted();
        let vault_response = ui
            .button(tr(l, "已保存 JSON", "Saved JSON", "保存済み JSON"))
            .outline()
            .icon(IconName::Folder)
            .response();
        #[cfg(test)]
        self.migration_rects
            .insert("json-vault", vault_response.rect());
        if vault_response.clicked() {
            self.json_vault_open = !self.json_vault_open;
            if self.json_vault_open {
                match self.store.json_names() {
                    Ok(names) => {
                        self.json_vault_names = names;
                        self.json_vault_message.clear();
                    }
                    Err(e) => self.json_vault_message = e.to_string(),
                }
            }
        }
        if self.json_vault_open {
            ui.card().children(|ui|{
                ui.text(tr(l,"只在明确打开和另存新副本时访问本地 JSON 仓库，不自动覆盖已有文件。","Saved items are opened explicitly as new sessions. Saving always creates a new copy; originals never change.","明示的に新規セッションとして開き、別名保存のみ。原本は変更しません。")).muted();
                if !self.json_vault_names.is_empty(){
                    if !self.json_vault_names.contains(&self.json_vault_choice){self.json_vault_choice=self.json_vault_names[0].clone();}
                    let options:Vec<_>=self.json_vault_names.iter().map(|s|(s.clone(),s.clone())).collect();
                    ui.select(&mut self.json_vault_choice,&options).w_fill();
                    let open=ui.button(tr(l,"在新会话打开","Open in new session","新しいセッションで開く")).primary().disabled(self.json_documents.len()>=7).response();
                    #[cfg(test)] self.migration_rects.insert("json-open",open.rect());
                    if open.clicked(){
                        match self.store.read_json_document(&self.json_vault_choice){
                            Ok(input)=>{let id=self.json_next_id;self.json_next_id+=1;
                                self.json_documents.push((id,Work{input,..Work::default()},String::new()));chosen=Some(id);self.json_vault_message.clear();self.json_vault_open=false;},
                            Err(e)=>self.json_vault_message=e.to_string()
                        }
                    }
                }else{ui.text(tr(l,"暂无已保存文档","No saved JSON documents","保存文書はありません")).muted();}
                ui.text_input(&mut self.json_vault_new).placeholder(tr(l,"新文件名或目录/标题","New name or Folder/Title","新規名・フォルダー/タイトル")).w_fill().max_length(480);
                let save=ui.button(tr(l,"另存当前输入为新文件","Save input as new file","入力を新しいファイルに保存")).outline().disabled(self.backup_task.is_some()||self.json_vault_new.is_empty()).response();
                #[cfg(test)] self.migration_rects.insert("json-save",save.rect());
                if save.clicked(){
                    match self.store.save_json_document(&self.json_vault_new,&self.json.input){
                        Ok(())=>{self.json_vault_message=tr(l,"已保存新副本","New copy saved","新規コピー保存済み").into();
                            self.json_vault_new.clear();self.json_vault_names=self.store.json_names().unwrap_or_default();self.json_vault_open=false;},
                        Err(e)=>self.json_vault_message=e.to_string()
                    }
                }
                if !self.json_vault_message.is_empty(){ui.text(&self.json_vault_message).muted();}
            });
        }
        if !self.json_vault_open && !self.json_vault_message.is_empty() {
            ui.text(&self.json_vault_message).muted().text_sm();
        }
        if let Some(id) = chosen
            && id != self.json_document
            && let Some(index) = self.json_documents.iter().position(|d| d.0 == id)
        {
            let (_, work, pointer) = self.json_documents.remove(index);
            self.json_documents.push((
                self.json_document,
                std::mem::replace(&mut self.json, work),
                std::mem::replace(&mut self.json_pointer, pointer),
            ));
            self.json_document = id;
            self.json_tree.clear();
            self.json_tree_source.clear();
            self.json_tree_selection = None;
            self.json_tree_open = false;
        }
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
                    "Pointer /items/0 或 JSONPath $.items[*]",
                    "Pointer /items/0 or JSONPath $.items[*]",
                    "Pointer /items/0 または JSONPath $.items[*]",
                ));
            if ui
                .button(tr(l, "查询", "Query", "検索"))
                .outline()
                .clicked()
            {
                self.json.apply(if self.json_pointer.starts_with('$') {
                    core::jsonpath::query(&self.json.input, &self.json_pointer)
                } else {
                    core::json_pointer(&self.json.input, &self.json_pointer)
                });
            }
        });
        ui.row().gap(6).children(|ui| {
            if ui.button("JSON → YAML").small().outline().clicked() {
                self.json
                    .apply(core::structured::json_to_yaml(&self.json.input));
            }
            if ui.button("YAML → JSON").small().outline().clicked() {
                self.json
                    .apply(core::structured::yaml_to_json(&self.json.input));
            }
            if ui.button("XML → JSON").small().outline().clicked() {
                self.json
                    .apply(core::structured::xml_to_json(&self.json.input));
            }
            if ui
                .button(tr(
                    l,
                    "JSON 结构 → XML",
                    "JSON structure → XML",
                    "JSON 構造 → XML",
                ))
                .small()
                .outline()
                .clicked()
            {
                self.json
                    .apply(core::structured::json_to_xml(&self.json.input));
            }
        });
        ui.text(tr(l,"XML 转换采用 name/attributes/children 结构，保留混合文本及重复元素，不处理DTD。YAML拒绝锚点、别名和自定义标签。","XML uses a name/attributes/children structure, with ordered mixed content, no DTD. YAML anchors, aliases and custom tags are refused.","XML は name/attributes/children 構造、DTD非対応。YAML アンカー・エイリアス・タグ非対応。")).text_sm().muted();
        if ui
            .button(tr(l, "查看结构树", "Structure tree", "構造ツリー"))
            .outline()
            .clicked()
        {
            match core::editor::json_nodes(&self.json.input) {
                Ok(rows) => {
                    self.json_tree = rows;
                    self.json_tree_source = self.json.input.clone();
                    self.json_tree_selection = None;
                    self.json_tree_open = true;
                }
                Err(e) => {
                    self.json_tree.clear();
                    self.json_tree_open = false;
                    self.json.apply(Err(e));
                }
            }
        }
        if self.json_tree_open && self.json_tree_source != self.json.input {
            self.json_tree_open = false;
            self.json_tree.clear();
            self.json_tree_source.clear();
            self.json_tree_selection = None;
        }
        if self.json_tree_open {
            ui.row().gap(6).items_center().children(|ui| {
                if ui
                    .button(tr(l, "关闭结构树", "Close tree", "ツリーを閉じる"))
                    .small()
                    .outline()
                    .clicked()
                {
                    self.json_tree_open = false;
                }
                ui.text(tr(
                    l,
                    "选择节点后查询，可直接定位 RFC 6901 路径。",
                    "Select a node to query its RFC 6901 pointer.",
                    "ノードを選択してポインタを照会します。",
                ))
                .text_sm()
                .muted();
            });
            let old = self.json_tree_selection.clone();
            ui.scroll().h(185).w_fill().children(|ui| {
                ui.tree(&mut self.json_tree_selection)
                    .children(|tree| json_tree_rows(tree, &self.json_tree));
            });
            if self.json_tree_selection != old
                && let Some(ptr) = &self.json_tree_selection
            {
                self.json_pointer = ptr.clone();
                self.json.apply(core::json_pointer(&self.json.input, ptr));
            }
        }
        ui.key(self.json_document, |ui| work_fields(ui, l, &mut self.json));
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

fn json_tree_rows(tree: &mut cpui::TreeUi<'_, '_, String>, rows: &[core::editor::JsonNode]) {
    let mut i = 0;
    while i < rows.len() {
        let node = &rows[i];
        let mut end = i + 1;
        while end < rows.len() && rows[end].depth > node.depth {
            end += 1;
        }
        let label = format!("{} · {}", node.label, node.summary);
        if end > i + 1 {
            tree.item(node.pointer.clone(), label)
                .default_open(node.depth == 0)
                .children(|child| json_tree_rows(child, &rows[i + 1..end]));
        } else {
            tree.item(node.pointer.clone(), label).show();
        }
        i = end;
    }
}

fn markdown_preview(ui: &mut Ui<'_>, text: &str, page: usize, l: Language) {
    let start = page.saturating_mul(80);
    let mut fenced = false;
    for (i, line) in text.split('\n').enumerate().take(start.saturating_add(80)) {
        if i < start {
            if line.trim_start().starts_with("```") {
                fenced = !fenced;
            }
            continue;
        }
        let clipped: String;
        let line = if line.len() > 16 * 1024 {
            let mut end = 16 * 1024;
            while !line.is_char_boundary(end) {
                end -= 1;
            }
            clipped = format!("{}…", &line[..end]);
            ui.text(tr(
                l,
                "长行预览已截断，编辑器保留全文。",
                "Long line truncated in preview only; full text remains in editor.",
                "長い行はプレビューのみ省略。",
            ))
            .muted()
            .text_sm();
            &clipped
        } else {
            line
        };
        let line = line.trim_end_matches('\r');
        if line.trim_start().starts_with("```") {
            fenced = !fenced;
            ui.separator();
            continue;
        }
        if fenced {
            ui.rich_text::<()>(|t| {
                t.code(line);
            });
            continue;
        }
        let heading = line.chars().take_while(|&c| c == '#').count();
        if (1..=6).contains(&heading) && line.as_bytes().get(heading) == Some(&b' ') {
            ui.heading(&line[heading + 1..]);
        } else {
            let (prefix, body) =
                if let Some(s) = line.strip_prefix("- ").or_else(|| line.strip_prefix("* ")) {
                    ("• ", s)
                } else if let Some(s) = line.strip_prefix("> ") {
                    ("│ ", s)
                } else {
                    ("", line)
                };
            ui.rich_text::<()>(|t| {
                t.text(prefix);
                for (style, value) in core::editor::markdown_runs(body) {
                    match style {
                        1 => {
                            t.bold(value);
                        }
                        2 => {
                            t.code(value);
                        }
                        _ => {
                            t.text(value);
                        }
                    }
                }
            });
        }
    }
}
