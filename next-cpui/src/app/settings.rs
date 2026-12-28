use super::*;

impl Moo {
    pub(super) fn settings_ui(&mut self, ui: &mut Ui<'_>) {
        let before = self.settings.clone();
        let l = self.settings.language;
        let t = ui.theme();
        ui.set_title(tr(l, "MooTool 设置", "MooTool Settings", "MooTool 設定"));
        ui.row().fill().gap(0).children(|ui| {
            ui.column()
                .h_fill()
                .w(204)
                .p(12)
                .gap(8)
                .bg(t.surface)
                .children(|ui| {
                    ui.heading(tr(l, "设置", "Settings", "設定"));
                    if ui
                        .text_input(&mut self.settings_search)
                        .placeholder(tr(l, "搜索设置", "Search settings", "設定を検索"))
                        .w_fill()
                        .changed()
                    {
                        let query = self.settings_search.to_lowercase();
                        if !query.is_empty()
                            && let Some(first) = SECTIONS.into_iter().find(|sec| {
                                sec.name(l).to_lowercase().contains(&query)
                                    || keywords(*sec).contains(&query)
                            })
                        {
                            self.section = first;
                        }
                    }
                    ui.scroll().fill().gap(4).children(|ui| {
                        let q = self.settings_search.to_lowercase();
                        for sec in SECTIONS {
                            if !q.is_empty()
                                && !sec.name(l).to_lowercase().contains(&q)
                                && !keywords(sec).contains(&q)
                            {
                                continue;
                            }
                            ui.sidebar_item(&mut self.section, sec, sec.name(l))
                                .icon(sec.icon());
                        }
                    });
                    ui.separator();
                    ui.text(format_args!("MooTool Next CPUI v{VERSION}"))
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
                    .children(|ui| {
                        ui.heading(self.section.name(l));
                        ui.spacer();
                        if ui
                            .button(tr(l, "完成", "Done", "完了"))
                            .small()
                            .outline()
                            .clicked()
                        {
                            ui.close_window();
                        }
                    });
                ui.separator();
                ui.scroll()
                    .fill()
                    .px(24)
                    .py(18)
                    .gap(14)
                    .children(|ui| match self.section {
                        Section::General => self.general_settings(ui),
                        Section::Appearance => self.appearance_settings(ui),
                        Section::Editor => self.editor_settings(ui),
                        Section::Data => self.data_settings(ui),
                        Section::Shortcuts => self.shortcuts_settings(ui),
                        Section::About => self.about_settings(ui),
                    });
                ui.separator();
                ui.row()
                    .w_fill()
                    .px(18)
                    .py(7)
                    .items_center()
                    .children(|ui| {
                        ui.text(tr(
                            l,
                            "设置即时生效 · 单独保存",
                            "Changes apply instantly · independent settings",
                            "即時反映・独立保存",
                        ))
                        .text_sm()
                        .muted();
                        ui.spacer();
                        if !self.save_error.is_empty() {
                            ui.text(&self.save_error).text_sm().text_color(t.danger);
                        }
                    });
            });
        });
        if before != self.settings {
            if self.settings.remember_tool && !before.remember_tool {
                self.settings.last_tool = self.tool.key().into();
            }
            if before.mode != self.settings.mode {
                ui.set_appearance(appearance(self.settings.mode));
            }
            if before.accent != self.settings.accent
                || before.font_size != self.settings.font_size
                || before.compact != self.settings.compact
            {
                let (light, dark) = themes(&self.settings);
                ui.set_themes(light, dark);
            }
            if self.settings.autosave_note
                && before.autosave_note != self.settings.autosave_note
                && self.note != self.saved_note
            {
                self.save_note();
            }
            self.save_prefs();
        }
    }
    pub(super) fn general_settings(&mut self, ui: &mut Ui<'_>) {
        let l = self.settings.language;
        ui.text(tr(l, "语言与启动", "Language and startup", "言語と起動"))
            .font_semibold();
        ui.card().children(|ui| {
            setting_row(
                ui,
                tr(l, "界面语言", "Interface language", "表示言語"),
                tr(
                    l,
                    "即时切换简体中文、English 或日本語。",
                    "Switch the interface immediately.",
                    "表示言語をすぐに変更。",
                ),
                |ui| {
                    ui.select(
                        &mut self.settings.language,
                        &[
                            (Language::Chinese, "简体中文"),
                            (Language::English, "English"),
                            (Language::Japanese, "日本語"),
                        ],
                    )
                    .w(140);
                },
            );
            ui.separator();
            setting_row(
                ui,
                tr(l, "记住上次工具", "Restore last tool", "前回のツールを復元"),
                tr(
                    l,
                    "重新启动时恢复工具位置，不保存工具内容。",
                    "Restore navigation, never tool input.",
                    "最後のツールのみを復元します。",
                ),
                |ui| {
                    ui.switch(&mut self.settings.remember_tool, "");
                },
            );
        });
        ui.text(tr(l, "启动与更新", "Startup & updates", "起動と更新"))
            .font_semibold();
        ui.card().children(|ui| {
            setting_row(
                ui,
                tr(l, "当前产品", "Current edition", "製品"),
                tr(
                    l,
                    "实验产品线，独立设置、数据和发布节奏。",
                    "Experimental product with independent data.",
                    "独立した実験版。",
                ),
                |ui| {
                    ui.badge(format_args!("CPUI {VERSION}"));
                },
            );
            ui.separator();
            setting_row(
                ui,
                tr(l, "自动更新", "Automatic updates", "自動更新"),
                tr(
                    l,
                    "尚未接入独立签名更新通道。",
                    "Not enabled until a separately signed channel is validated.",
                    "署名付き更新チャネルは準備中。",
                ),
                |ui| {
                    ui.badge(tr(l, "待实现", "Planned", "予定"));
                },
            );
        });
    }
    pub(super) fn appearance_settings(&mut self, ui: &mut Ui<'_>) {
        let l = self.settings.language;
        ui.text(tr(l, "主题与颜色", "Theme & colors", "テーマと色"))
            .font_semibold();
        ui.card().children(|ui| {
            setting_row(
                ui,
                tr(l, "外观模式", "Appearance", "外観モード"),
                tr(
                    l,
                    "跟随系统或使用简洁的深浅色。",
                    "Follow the OS, or select light or dark.",
                    "システム・ライト・ダーク。",
                ),
                |ui| {
                    ui.select(
                        &mut self.settings.mode,
                        &[
                            (Mode::System, tr(l, "系统", "System", "システム")),
                            (Mode::Light, tr(l, "浅色", "Light", "ライト")),
                            (Mode::Dark, tr(l, "深色", "Dark", "ダーク")),
                        ],
                    )
                    .w(140);
                },
            );
            ui.separator();
            setting_row(
                ui,
                tr(l, "强调色", "Accent color", "アクセントカラー"),
                tr(
                    l,
                    "用于选中状态、焦点和主操作。",
                    "Selection, focus and primary controls.",
                    "選択状態・フォーカス・主操作。",
                ),
                |ui| {
                    ui.row().gap(5).children(|ui| {
                        ui.column()
                            .w(20)
                            .h(20)
                            .bg(Color::hex(ACCENTS[self.settings.accent]))
                            .rounded(5)
                            .children(|_| {});
                        ui.select(
                            &mut self.settings.accent,
                            &[
                                (0, tr(l, "蓝色", "Blue", "青")),
                                (1, tr(l, "青绿", "Teal", "青緑")),
                                (2, tr(l, "紫色", "Purple", "紫")),
                                (3, tr(l, "橙色", "Orange", "橙")),
                                (4, tr(l, "玫红", "Rose", "ローズ")),
                            ],
                        )
                        .w(115);
                    });
                },
            );
        });
        ui.text(tr(l, "排版与密度", "Typography & density", "文字と密度"))
            .font_semibold();
        ui.card().children(|ui| {
            setting_row(
                ui,
                tr(l, "界面字号", "Interface font size", "文字サイズ"),
                tr(
                    l,
                    "调整全部原生控件的字号。",
                    "Adjust all native interface controls.",
                    "すべてのネイティブコントロールに適用。",
                ),
                |ui| {
                    ui.row().gap(6).items_center().children(|ui| {
                        ui.slider(&mut self.settings.font_size, 12..=20).w(105);
                        ui.text(format_args!("{} px", self.settings.font_size));
                    });
                },
            );
            ui.separator();
            setting_row(
                ui,
                tr(l, "紧凑模式", "Compact density", "コンパクト表示"),
                tr(
                    l,
                    "减少控件与行之间的留白。",
                    "Reduce spacing between widgets.",
                    "余白を減らします。",
                ),
                |ui| {
                    ui.switch(&mut self.settings.compact, "");
                },
            );
        });
        ui.card().children(|ui| {
            ui.heading(tr(l, "外观预览", "Preview", "プレビュー"));
            ui.row().gap(8).children(|ui| {
                ui.button(tr(l, "主按钮", "Primary", "主ボタン")).primary();
                ui.button(tr(l, "普通按钮", "Secondary", "通常ボタン"))
                    .outline();
                ui.badge(tr(l, "实验版", "Preview", "実験版"));
            });
        });
    }
    pub(super) fn editor_settings(&mut self, ui: &mut Ui<'_>) {
        let l = self.settings.language;
        ui.text(tr(l, "随手记", "Quick Note", "クイックノート"))
            .font_semibold();
        ui.card().children(|ui| {
            setting_row(
                ui,
                tr(l, "自动保存", "Auto-save", "自動保存"),
                tr(
                    l,
                    "编辑后短暂等待，再原子写入本地笔记。",
                    "Debounced, atomic local note saves.",
                    "編集後にアトミック保存。",
                ),
                |ui| {
                    ui.switch(&mut self.settings.autosave_note, "");
                },
            );
            ui.separator();
            setting_row(
                ui,
                tr(l, "等宽字体", "Monospace font", "等幅フォント"),
                tr(
                    l,
                    "适用于代码片段；正文保持正常字重。",
                    "For code snippets, with regular body weight.",
                    "コード用。通常の文字の太さを維持。",
                ),
                |ui| {
                    ui.switch(&mut self.settings.note_font_mono, "");
                },
            );
        });
        ui.card().children(|ui| {
            ui.heading(tr(
                l,
                "编辑器预览",
                "Editor preview",
                "エディタープレビュー",
            ));
            let preview = "let tool = \"MooTool\";\n// Native Rust + CPUI";
            if self.settings.note_font_mono {
                ui.text(preview).mono();
            } else {
                ui.text(preview);
            }
        });
    }
    pub(super) fn data_settings(&mut self, ui: &mut Ui<'_>) {
        let l = self.settings.language;
        ui.text(tr(l, "独立存储", "Independent storage", "独立ストレージ"))
            .font_semibold();
        ui.card().children(|ui|{
            ui.heading(tr(l,"数据目录","Data directory","データ保存先"));
            ui.text(self.store.root.display()).mono().muted();
            if ui.button(tr(l,"复制路径","Copy path","パスをコピー")).icon(IconName::Copy).outline().clicked(){ui.copy_text(self.store.root.display());}
            ui.separator();
            ui.heading(tr(l,"隐私边界","Privacy boundary","プライバシー境界"));
            ui.text(tr(l,"JSON、编码、哈希等本地工具仅在内存中处理；HTTP/DNS 只在明确点击发送或查询时联网，且不记自动历史。明确保存的凭据使用操作系统安全存储。随手记和设置仅写本产品目录。","Local tool inputs/results stay in memory. HTTP/DNS require explicit Send/Lookup, without automatic history. Explicitly saved credentials use OS secure storage. Notes and preferences stay in this edition's folder.","ローカル処理はメモリ内のみ。HTTP/DNS は明示送信・照会、履歴なし。認証は明示保存のみ OS ストレージ。ノートと設定は独立保存。")).muted();
        });
        ui.text(tr(
            l,
            "备份与恢复",
            "Backup & recovery",
            "バックアップと復元",
        ))
        .font_semibold();
        ui.card().children(|ui|{
            ui.text(tr(l,"备份包含设置、默认随手记和命名笔记，为未加密的本地 JSON 文件。请妥善保管。不导出工具输入或历史。","The backup contains settings and saved notes in an unencrypted local JSON file. Keep it private. Tool inputs and history are not exported.","設定とノートを暗号化されないローカル JSON に保存します。安全に保管してください。")).muted();
            let busy=self.backup_task.is_some();
            ui.row().w_fill().gap(8).children(|ui|{
                if ui.button(tr(l,"导出备份","Export backup","バックアップ出力")).icon(IconName::Save).primary().disabled(busy).clicked(){
                    if self.note != self.saved_note {
                        self.backup_message=tr(l,"请先保存当前笔记，再导出备份。","Save the current note before exporting.","ノートを保存してから出力してください。").into();
                    }else{
                        ui.show_file_dialog("backup-export",cpui::FileDialog::save_file().file_name("MooTool-CPUI-Backup.json").filter("MooTool backup",&["json"]));
                    }
                }
                if ui.button(tr(l,"打开备份预览","Preview backup","バックアップ確認")).outline().disabled(busy).clicked(){
                    ui.show_file_dialog("backup-inspect",cpui::FileDialog::open_file().filter("MooTool backup",&["json"]));
                }
            });
            if !busy {
                if let Some([path])=ui.file_dialog_result("backup-export") {
                    let path=path.clone();let store=self.store.clone();
                    self.backup_message.clear();self.backup_task=Some(Task::spawn(move|c,p|backup::export(store,path,c,p).map(BackupResult::Exported)));
                    ui.request_repaint_after(Duration::from_millis(75));
                }
                if let Some([path])=ui.file_dialog_result("backup-inspect") {
                    let path=path.clone();
                    self.backup_preview=None;self.backup_message.clear();
                    self.backup_task=Some(Task::spawn(move|c,p|backup::inspect(path,c,p).map(BackupResult::Inspected)));
                    ui.request_repaint_after(Duration::from_millis(75));
                }
            }
            if let Some(task)=&self.backup_task {
                ui.progress(task.progress() as f64/100.0).w_fill();
                if ui.button(tr(l,"取消任务","Cancel task","中止")).outline().clicked(){task.cancel();}
            }
            if let Some(preview)=&self.backup_preview {
                ui.separator();
                ui.heading(tr(l,"恢复预览","Recovery preview","復元プレビュー"));
                ui.text(format_args!("{} {} · {} B",preview.count(),tr(l,"份笔记","notes","件のノート"),preview.text_bytes()));
                ui.text(tr(l,"校验通过。恢复将创建独立的新数据目录，当前文件和设置完全保留。","Verified. Recovery creates a separate data directory; current files and settings stay unchanged.","検証済み。別のデータフォルダーを作り、現在のファイルと設定は変更しません。")).muted();
                if ui.button(tr(l,"确认创建恢复副本","Create recovered copy","復元コピーを作成")).primary().disabled(self.backup_task.is_some()).clicked(){
                    let snapshot=preview.clone();let root=self.store.root.clone();
                    self.backup_task=Some(Task::spawn(move|c,p|backup::restore_copy(root,snapshot,c,p).map(BackupResult::Restored)));
                    ui.request_repaint_after(Duration::from_millis(75));
                }
            }
            if let Some(path)=&self.restored_path {
                ui.separator();ui.text(path.display()).mono().muted();
                ui.row().gap(8).children(|ui|{
                    if ui.button(tr(l,"复制恢复目录","Copy recovered path","復元先をコピー")).outline().clicked(){ui.copy_text(path.display());}
                    if ui.button(tr(l,"独立打开恢复副本","Open recovered copy separately","復元コピーを別々に開く")).outline().clicked() {
                        match std::env::current_exe().and_then(|exe|std::process::Command::new(exe).env("MOOTOOL_CPUI_DATA_DIR",path).spawn()){
                            Ok(_)=>{ self.backup_message=tr(l,"已启动恢复副本，不会切换当前数据。","Recovered copy launched; current data unchanged.","復元コピーを起動。現在のデータは未変更。").into();},
                            Err(e)=>self.backup_message=e.to_string()
                        }
                    }
                });
            }
            if !self.backup_message.is_empty(){ui.text(&self.backup_message).muted();}
        });
    }
    pub(super) fn shortcuts_settings(&mut self, ui: &mut Ui<'_>) {
        let l = self.settings.language;
        let cmd = if cfg!(target_os = "macos") {
            "⌘"
        } else {
            "Ctrl+"
        };
        ui.text(tr(
            l,
            "工具与编辑快捷键",
            "Tool and editing shortcuts",
            "ツールと編集のショートカット",
        ))
        .font_semibold();
        ui.card().children(|ui| {
            for (label, key) in [
                (
                    tr(l, "打开工具面板", "Open tool palette", "ツールパレット"),
                    "K",
                ),
                (tr(l, "打开设置", "Open settings", "設定"), ","),
                (
                    tr(l, "保存当前随手记", "Save current note", "ノートを保存"),
                    "S",
                ),
                (
                    tr(l, "全选当前编辑器", "Select all in editor", "全選択"),
                    "A",
                ),
                (tr(l, "复制当前选择", "Copy selection", "コピー"), "C"),
                (tr(l, "剪切当前选择", "Cut selection", "切り取り"), "X"),
                (tr(l, "粘贴文本", "Paste", "貼り付け"), "V"),
            ] {
                ui.row().w_fill().items_center().py(7).children(|ui| {
                    ui.text(label);
                    ui.spacer();
                    ui.badge(format_args!("{cmd}{key}"));
                });
                ui.separator();
            }
        });
        ui.card().gap(6).children(|ui| {
            ui.heading(tr(
                l,
                "收藏快捷键",
                "Favorite shortcuts",
                "お気に入りのショートカット",
            ));
            ui.text(tr(
                l,
                "按收藏顺序分配 1–9；使用上下按钮调整，取消收藏即可解除绑定。",
                "Slots 1–9 follow favorite order. Move them up or down, or remove to unbind.",
                "お気に入り順に1〜9を割り当て。上下ボタンで移動、解除で削除。",
            ))
            .muted();
            let mut action = None;
            for (i, key) in self.settings.favorites.iter().enumerate() {
                if let Some(tool) = TOOLS.into_iter().find(|t| t.key() == key) {
                    ui.row().items_center().w_fill().gap(5).children(|ui| {
                        ui.text(format!("{cmd}{} · {}", i + 1, tool.name(l)));
                        ui.spacer();
                        if ui
                            .button("↑")
                            .small()
                            .outline()
                            .disabled(i == 0 || self.settings_readonly)
                            .clicked()
                        {
                            action = Some((i, -1));
                        }
                        if ui
                            .button("↓")
                            .small()
                            .outline()
                            .disabled(
                                i + 1 == self.settings.favorites.len() || self.settings_readonly,
                            )
                            .clicked()
                        {
                            action = Some((i, 1));
                        }
                        if ui
                            .button("×")
                            .small()
                            .outline()
                            .disabled(self.settings_readonly)
                            .clicked()
                        {
                            action = Some((i, 0));
                        }
                    });
                }
            }
            if let Some((i, direction)) = action {
                if direction == 0 {
                    self.settings.favorites.remove(i);
                } else {
                    self.settings
                        .favorites
                        .swap(i, (i as isize + direction) as usize);
                }
                self.save_prefs();
            }
        });
    }
    pub(super) fn about_settings(&mut self, ui: &mut Ui<'_>) {
        let l = self.settings.language;
        ui.card().children(|ui|{
            ui.title("MooTool Next CPUI");
            ui.text(format_args!("v{VERSION} · Rust · CPUI 0.4.3")).muted();
            ui.badge(tr(l,"实验性产品线","Experimental edition","実験版"));
            ui.separator();
            ui.text(tr(l,"以 Winc 的轻量原生体验为参考，使用 Apache-2.0 CPUI 独立实现。未复制 Winc GPL 源代码。","Inspired by Winc's lightweight native experience; independently implemented with Apache-2.0 CPUI, without copying Winc GPL source.","Winc の軽量体験を参考に、Apache-2.0 CPUI で独立実装。Winc GPL ソースのコピーなし。")).muted();
            if ui.button("GitHub · rememberber/MooTool").outline().clicked(){ui.copy_text("https://github.com/rememberber/MooTool");ui.toast(tr(l,"链接已复制","Link copied","リンクをコピーしました")).success();}
        });
    }
}

fn keywords(s: Section) -> &'static str {
    match s {
        Section::General => "general language startup update 语言 启动 更新 言語",
        Section::Appearance => {
            "theme color font dark light appearance 主题 颜色 字号 深色 浅色 テーマ"
        }
        Section::Editor => "note editor autosave font 笔记 随手记 自动保存 ノート",
        Section::Data => "privacy data path local 隐私 数据 路径 本地 データ",
        Section::Shortcuts => "keyboard shortcuts 快捷键 命令面板 ショートカット",
        Section::About => "version about cpui rust 版本 关于 情報",
    }
}
fn setting_row(ui: &mut Ui<'_>, label: &str, detail: &str, control: impl FnOnce(&mut Ui<'_>)) {
    ui.row()
        .w_fill()
        .items_center()
        .gap(12)
        .py(5)
        .children(|ui| {
            ui.column().w_fill().gap(3).children(|ui| {
                ui.text(label).font_medium();
                ui.text(detail).text_sm().muted();
            });
            ui.column().w(165).items_end().children(control);
        });
}
