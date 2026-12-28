use super::*;

impl Moo {
    pub(super) fn main_ui(&mut self, ui: &mut Ui<'_>) {
        let l = self.settings.language;
        if !self.trial_restricted() {
            if self.settings_preview {
                self.settings_preview = false;
                self.open_settings(ui);
            }
            if ui.shortcut_pressed(Shortcut::command(',')) {
                self.open_settings(ui);
            }
            if ui.shortcut_pressed(Shortcut::command('k')) {
                self.palette_search.clear();
                ui.open_dialog("tool-palette");
            }
            for i in 0..self.settings.favorites.len().min(9) {
                if let Some(key) = char::from_digit(i as u32 + 1, 10)
                    && ui.shortcut_pressed(Shortcut::command(key))
                    && let Some(tool) = TOOLS
                        .into_iter()
                        .find(|t| t.key() == self.settings.favorites[i])
                {
                    self.go(tool);
                }
            }
        }
        let t = ui.theme();
        ui.row().fill().gap(0).children(|ui| {
            ui.column()
                .w(204)
                .h_fill()
                .bg(t.surface)
                .p(12)
                .gap(9)
                .children(|ui| {
                    ui.row().w_fill().items_center().gap(8).children(|ui| {
                        if let Some(logo) = &self.logo {
                            ui.image(logo).size(36, 36).alt("MooTool");
                        } else {
                            ui.icon(IconName::Code).size(32.);
                        }
                        ui.column().gap(1).children(|ui| {
                            ui.heading("MooTool");
                            ui.text("NEXT · CPUI").text_sm().muted();
                        });
                    });
                    ui.text_input(&mut self.nav_search)
                        .placeholder(tr(l, "搜索工具", "Search tools", "ツール検索"))
                        .w_fill();
                    ui.separator();
                    ui.scroll().fill().gap(3).children(|ui| {
                        let query = self.nav_search.to_lowercase();
                        let favorites = self.settings.favorites.clone();
                        if !favorites.is_empty() && query.is_empty() {
                            ui.text(tr(l, "收藏", "Favorites", "お気に入り"))
                                .muted()
                                .text_sm();
                            for (index, key) in favorites.iter().enumerate() {
                                if let Some(tool) = TOOLS.into_iter().find(|t| t.key() == key) {
                                    let mut current = self.tool;
                                    let label = format!("{} · {}", index + 1, tool.name(l));
                                    ui.key(("favorite", tool.key()), |ui| {
                                        if ui
                                            .sidebar_item(&mut current, tool, label)
                                            .icon(tool.icon())
                                            .changed()
                                        {
                                            self.go(current);
                                        }
                                    });
                                }
                            }
                            ui.separator();
                            ui.text(tr(l, "全部工具", "All tools", "すべてのツール"))
                                .muted()
                                .text_sm();
                        }
                        let mut any = false;
                        for tool in TOOLS {
                            if !tool.search_matches(&query) {
                                continue;
                            }
                            any = true;
                            let mut current = self.tool;
                            if ui
                                .sidebar_item(&mut current, tool, tool.name(l))
                                .icon(tool.icon())
                                .changed()
                            {
                                self.go(current);
                            }
                        }
                        if !any {
                            ui.text(tr(
                                l,
                                "没有匹配的工具",
                                "No matching tools",
                                "一致するツールなし",
                            ))
                            .text_sm()
                            .muted();
                        }
                    });
                    ui.separator();
                    if ui
                        .button(tr(l, "设置", "Settings", "設定"))
                        .icon(IconName::Settings)
                        .ghost()
                        .w_fill()
                        .clicked()
                    {
                        self.open_settings(ui);
                    }
                    ui.text(format_args!("v{VERSION} · Experimental"))
                        .text_sm()
                        .muted();
                });
            ui.column().w(1).h_fill().bg(t.border).children(|_| {});
            ui.column().fill().gap(0).children(|ui| {
                ui.row()
                    .w_fill()
                    .px(22)
                    .py(13)
                    .bg(t.surface)
                    .items_center()
                    .gap(8)
                    .children(|ui| {
                        ui.icon(self.tool.icon()).size(20.);
                        ui.heading(self.tool.name(l));
                        ui.spacer();
                        if self.tool != Tool::Home {
                            let favorite = self
                                .settings
                                .favorites
                                .iter()
                                .any(|key| key == self.tool.key());
                            let label = if favorite {
                                tr(l, "取消收藏", "Unfavorite", "お気に入り解除")
                            } else {
                                tr(l, "收藏", "Favorite", "お気に入り")
                            };
                            if ui
                                .button(label)
                                .small()
                                .ghost()
                                .disabled(self.settings_readonly)
                                .clicked()
                            {
                                self.toggle_favorite(self.tool);
                            }
                        }
                        let palette_label = if cfg!(target_os = "macos") {
                            tr(l, "搜索工具 ⌘K", "Tools ⌘K", "ツール ⌘K")
                        } else {
                            tr(l, "搜索工具 Ctrl+K", "Tools Ctrl+K", "ツール Ctrl+K")
                        };
                        if ui
                            .button(palette_label)
                            .icon(IconName::Search)
                            .small()
                            .ghost()
                            .clicked()
                        {
                            self.palette_search.clear();
                            ui.open_dialog("tool-palette");
                        }
                        if ui.available_width() > 700. {
                            ui.badge(tr(
                                l,
                                "本地 · 实验版",
                                "LOCAL · PREVIEW",
                                "ローカル・実験版",
                            ));
                        }
                        if ui
                            .button(tr(l, "设置", "Settings", "設定"))
                            .icon(IconName::Settings)
                            .small()
                            .ghost()
                            .clicked()
                        {
                            self.open_settings(ui);
                        }
                    });
                ui.separator();
                if !self.load_error.is_empty() {
                    ui.text(&self.load_error).text_color(t.warning);
                }
                if !self.save_error.is_empty() {
                    ui.text(&self.save_error).text_color(t.danger);
                }
                ui.scroll()
                    .fill()
                    .p(22)
                    .gap(14)
                    .children(|ui| match self.tool {
                        Tool::Home => self.home(ui),
                        Tool::Note => self.notes(ui),
                        Tool::Json => self.json_ui(ui),
                        Tool::Encode => self.encoding_ui(ui),
                        Tool::Time => self.time_ui(ui),
                        Tool::Hash => self.hash_ui(ui),
                        Tool::Regex => self.regex_ui(ui),
                        Tool::Compare => self.compare_ui(ui),
                        Tool::Uuid => self.uuid_ui(ui),
                        Tool::Calculator => self.calculator_ui(ui),
                        Tool::Http => self.http.show(ui, l),
                        Tool::Files => self.files.show(ui, l, &self.store.root),
                        Tool::Protobuf
                        | Tool::System
                        | Tool::Ocr
                        | Tool::Git
                        | Tool::Runtime
                        | Tool::Screenshot => self.system.show(ui, l, self.tool),
                        other => self.developer.show(ui, l, other, &self.store.root),
                    });
                ui.separator();
                ui.row().w_fill().px(20).py(6).gap(8).children(|ui| {
                    ui.text(tr(
                        l,
                        "原生 Rust / CPU 渲染 · 无 WebView",
                        "Native Rust / CPU-rendered · no WebView",
                        "Rust ネイティブ / CPU 描画 · WebView なし",
                    ))
                    .text_sm()
                    .muted();
                    ui.spacer();
                    ui.text(tr(
                        l,
                        "本地处理 · HTTP/DNS 明确操作",
                        "Local processing · explicit HTTP/DNS",
                        "ローカル処理・HTTP/DNS は明示操作",
                    ))
                    .text_sm()
                    .muted();
                });
            });
        });
        let chosen = ui
            .dialog("tool-palette")
            .title(tr(l, "快速打开工具", "Open a tool", "ツールを開く"))
            .children(|ui| {
                let submitted = ui
                    .text_input(&mut self.palette_search)
                    .autofocus()
                    .placeholder(tr(l, "搜索工具名称", "Type a tool name", "ツール名を入力"))
                    .submitted();
                let q = self.palette_search.to_lowercase();
                let matches: Vec<_> = TOOLS.into_iter().filter(|t| t.search_matches(&q)).collect();
                let mut selected = if submitted {
                    matches.first().copied()
                } else {
                    None
                };
                ui.scroll().h(270).w_fill().gap(3).children(|ui| {
                    if matches.is_empty() {
                        ui.text(tr(
                            l,
                            "没有匹配的工具",
                            "No matching tools",
                            "一致するツールなし",
                        ))
                        .muted();
                    }
                    for tool in matches {
                        ui.key(tool.key(), |ui| {
                            let label = tool.availability(l).map_or_else(
                                || tool.name(l).to_owned(),
                                |status| format!("{} · {}", tool.name(l), status),
                            );
                            if ui
                                .button(label)
                                .icon(tool.icon())
                                .w_fill()
                                .ghost()
                                .clicked()
                            {
                                selected = Some(tool);
                            }
                        });
                    }
                });
                selected
            })
            .flatten();
        if let Some(tool) = chosen {
            self.go(tool);
            ui.close_dialog("tool-palette");
        }
        self.note_timer(ui);
        if std::mem::take(&mut self.close_warning) {
            ui.open_dialog("close-note");
        }
        ui.dialog("close-note")
            .title(tr(l, "笔记尚未保存", "Unsaved note", "未保存のノート"))
            .children(|ui| {
                ui.text(tr(
                    l,
                    "关闭前保存笔记，或明确放弃未保存的内容。",
                    "Save before closing, or discard changes explicitly.",
                    "閉じる前に保存するか、明示的に破棄してください。",
                ));
                if ui
                    .button(tr(l, "保存并关闭", "Save and close", "保存して閉じる"))
                    .primary()
                    .clicked()
                    && self.save_note()
                {
                    ui.close_dialog("close-note");
                    ui.close_window();
                }
                if ui
                    .button(tr(l, "放弃未保存的内容", "Discard changes", "変更を破棄"))
                    .outline()
                    .clicked()
                {
                    self.ask_discard = true;
                    ui.close_dialog("close-note");
                    ui.close_window();
                }
                if ui
                    .button(tr(l, "继续编辑", "Keep editing", "編集を続ける"))
                    .ghost()
                    .clicked()
                {
                    ui.close_dialog("close-note");
                }
            });
    }
}
