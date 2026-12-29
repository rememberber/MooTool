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
                .w(204.0 + self.settings.font_size.saturating_sub(14) as f32 * 6.0)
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
                                            .sidebar_item(&mut current, tool, &label)
                                            .icon(tool.icon())
                                            .tooltip(&label)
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
                                .tooltip(tool.name(l))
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
                ui.scroll()
                    .h(if matches.is_empty() { 88 } else { 270 })
                    .w_fill()
                    .gap(3)
                    .children(|ui| {
                        if matches.is_empty() {
                            ui.text(tr(
                                l,
                                "没有匹配的工具",
                                "No matching tools",
                                "一致するツールなし",
                            ))
                            .muted();
                            ui.text(tr(
                                l,
                                "试试 PDF、JSON 或 Base64，按 Esc 返回。",
                                "Try PDF, JSON or Base64. Press Esc to return.",
                                "PDF、JSON、Base64 などを試してください。Esc で戻ります。",
                            ))
                            .text_sm()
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

#[cfg(test)]
mod p7_shell_acceptance {
    use super::*;
    use cpui::{Context, Key, Offscreen};
    #[test]
    fn twenty_thousand_line_note_full_document_select_cut_undo() {
        let temp = tempfile::tempdir().unwrap();
        let store = Store::open(temp.path().join("profile")).unwrap();
        let body = (0..20_000)
            .map(|i| format!("synthetic row {i} · 中文🙂\n"))
            .collect::<String>();
        assert!(body.len() < core::MAX_TEXT);
        store.save_note(&body).unwrap();
        let mut app = Moo::new(store.clone(), false);
        app.tool = Tool::Note;
        app.settings.language = Language::English;
        let (_, dark) = themes(&app.settings);
        let mut ctx = Context::new(dark);
        let mut target = Offscreen::new(1120., 900., 1.).unwrap();
        let started = Instant::now();
        ctx.frame(&mut target, &mut app);
        ctx.frame(&mut target, &mut app);
        let render = started.elapsed();
        let tree = ctx.accessibility();
        let editor = tree
            .nodes
            .iter()
            .find(|(_, n)| n.value().is_some_and(|v| v.starts_with("synthetic row 0")))
            .expect("note accessible editor");
        let bounds = editor.1.bounds().expect("note bounds");
        ctx.input.pointer = Some((
            (bounds.x0 + bounds.x1) as f32 / 2.,
            (bounds.y0 + bounds.y1) as f32 / 2.,
        ));
        ctx.input.pressed = true;
        ctx.input.down = true;
        ctx.frame(&mut target, &mut app);
        ctx.input.released = true;
        ctx.input.down = false;
        ctx.frame(&mut target, &mut app);
        let started = Instant::now();
        ctx.input.keys.push(Key::SelectAll);
        ctx.frame(&mut target, &mut app);
        ctx.input.keys.push(Key::Cut);
        ctx.frame(&mut target, &mut app);
        assert!(
            app.note.is_empty(),
            "Select All must include every logical line"
        );
        ctx.input.keys.push(Key::Undo);
        ctx.frame(&mut target, &mut app);
        assert_eq!(app.note, body);
        assert!(app.save_note());
        assert_eq!(store.note().unwrap(), body);
        println!(
            "actual CPUI offscreen 20k lines {} bytes render {:?}, select/cut/undo/save {:?}",
            body.len(),
            render,
            started.elapsed()
        );
    }
    #[test]
    fn shell_home_command_palette_accessibility_and_keyboard_matrix() {
        let temp = tempfile::tempdir().unwrap();
        let capture = std::env::var_os("MOOTOOL_CPUI_P7_CAPTURES").map(PathBuf::from);
        let mut count = 0;
        for (language, label) in [
            (Language::Chinese, "zh"),
            (Language::English, "en"),
            (Language::Japanese, "ja"),
        ] {
            for (mode, theme_label) in [(Mode::Dark, "dark"), (Mode::Light, "light")] {
                for width in [820., 1120.] {
                    let store = Store::open(temp.path().join(format!("case-{count}"))).unwrap();
                    let mut app = Moo::new(store, false);
                    app.settings.language = language;
                    app.settings.mode = mode;
                    let (light, dark) = themes(&app.settings);
                    let mut ctx = Context::new(if mode == Mode::Dark { dark } else { light });
                    let mut target = Offscreen::new(width, 740., 1.).unwrap();
                    ctx.frame(&mut target, &mut app);
                    ctx.frame(&mut target, &mut app);
                    let home = ctx.accessibility();
                    assert!(
                        home.nodes
                            .iter()
                            .any(|(_, n)| n.label() == Some(Tool::Home.name(language)))
                    );
                    assert!(
                        home.nodes
                            .iter()
                            .any(|(_, n)| n.label()
                                == Some(tr(language, "设置", "Settings", "設定")))
                    );
                    if let Some(dir) = &capture {
                        std::fs::create_dir_all(dir).unwrap();
                        let shot = target.snapshot();
                        let pixels: Vec<_> = shot
                            .pixels
                            .iter()
                            .flat_map(|&p| [(p >> 16) as u8, (p >> 8) as u8, p as u8, 255])
                            .collect();
                        image::save_buffer(
                            dir.join(format!("home-{label}-{theme_label}-{width}.png")),
                            &pixels,
                            shot.width,
                            shot.height,
                            image::ColorType::Rgba8,
                        )
                        .unwrap();
                    }
                    ctx.input.shortcuts.push(Shortcut::command('k'));
                    ctx.frame(&mut target, &mut app);
                    ctx.frame(&mut target, &mut app);
                    app.palette_search = "__synthetic_no_match__".into();
                    ctx.frame(&mut target, &mut app);
                    ctx.frame(&mut target, &mut app);
                    let modal = ctx.accessibility();
                    let empty = tr(
                        language,
                        "没有匹配的工具",
                        "No matching tools",
                        "一致するツールなし",
                    );
                    assert!(
                        modal
                            .nodes
                            .iter()
                            .any(|(_, n)| n.label() == Some(empty) || n.value() == Some(empty)),
                        "empty palette {label} {theme_label} {width}: {:?}",
                        modal
                            .nodes
                            .iter()
                            .map(|(_, n)| (n.role(), n.label(), n.value()))
                            .collect::<Vec<_>>()
                    );
                    assert!(
                        !modal
                            .nodes
                            .iter()
                            .any(|(_, n)| n.label() == Some(Tool::Home.name(language))),
                        "background navigation exposed to modal AX"
                    );
                    ctx.input.keys.push(Key::Enter);
                    ctx.frame(&mut target, &mut app);
                    assert_eq!(app.tool, Tool::Home);
                    if let Some(dir) = &capture {
                        // Popup animation is disabled for immediately readable,
                        // opaque panels; capture the actual settled surface.
                        ctx.frame(&mut target, &mut app);
                        let shot = target.snapshot();
                        let pixels: Vec<_> = shot
                            .pixels
                            .iter()
                            .flat_map(|&p| [(p >> 16) as u8, (p >> 8) as u8, p as u8, 255])
                            .collect();
                        image::save_buffer(
                            dir.join(format!("palette-empty-{label}-{theme_label}-{width}.png")),
                            &pixels,
                            shot.width,
                            shot.height,
                            image::ColorType::Rgba8,
                        )
                        .unwrap();
                    }
                    app.palette_search = "PDF".into();
                    ctx.frame(&mut target, &mut app);
                    ctx.frame(&mut target, &mut app);
                    let hits = ctx.accessibility();
                    assert!(
                        hits.nodes
                            .iter()
                            .any(|(_, n)| n.label() == Some(Tool::Files.name(language)))
                    );
                    ctx.input.keys.push(Key::Enter);
                    ctx.frame(&mut target, &mut app);
                    ctx.frame(&mut target, &mut app);
                    assert_eq!(app.tool, Tool::Files, "keyboard result selection");
                    count += 2;
                }
            }
        }
        assert_eq!(count, 24);
    }
}
