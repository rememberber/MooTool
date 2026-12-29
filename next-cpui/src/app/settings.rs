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
                .w(204.0 + self.settings.font_size.saturating_sub(14) as f32 * 6.0)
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
                                .icon(sec.icon())
                                .tooltip(sec.name(l));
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
                if crate::services::update::configured() {
                    tr(l,"管理自动检查、静默下载与受信安装。","Manage checks, verified downloads and installation.","自動確認、署名済み取得、インストールを管理。")
                } else {
                    tr(l,"自动更新已实现，独立生产信任根尚未配置；当前不会联网检查。","The updater is implemented. No network checks until the independent trust root is configured.","更新機能は実装済み。独立した本番信頼ルートを構成するまでは通信しません。")
                },
                |ui| {
                    if ui.button(tr(l,"更新设置","Update settings","更新設定")).outline().clicked(){
                        self.section=Section::About;
                        self.settings_search.clear();
                    }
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
            ui.text(tr(l,"备份包含设置、默认随手记、命名笔记和已明确保存的 JSON，为未加密的本地 JSON 文件。请妥善保管。不导出工具输入或历史。","The backup contains settings, saved notes and explicitly saved JSON in an unencrypted local JSON file. Keep it private. Tool inputs and history are not exported.","設定、ノート、保存済み JSON を暗号化されないローカル JSON に保存します。安全に保管してください。")).muted();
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
                ui.text(format_args!("{} {} · {} JSON · {} B",preview.count(),tr(l,"份笔记","notes","件のノート"),preview.json_count(),preview.text_bytes()));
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
        ui.text(tr(
            l,
            "旧版文档迁移",
            "Migrate legacy documents",
            "旧版文書の移行",
        ))
        .font_semibold();
        ui.card().children(|ui|{
            ui.text(tr(l,"只读取您明确选择的数据目录中的 quick-notes 与 json-beauty（Classic）或 json-vault（Electron/Tauri）。不读取数据库、设置、密钥、历史、附件或外部自定义目录。原文件保持不变。","Only the selected data folder's quick-notes and json-beauty (Classic) or json-vault (Electron/Tauri). No database, preferences, credentials, history, attachments or external custom paths are read. Original data stays unchanged.","選択したデータフォルダーの quick-notes と json-beauty / json-vault のみ。DB、設定、認証、履歴、添付、外部パスは読みません。原本は変更しません。")).muted();
            let busy=self.backup_task.is_some();
            let before=self.migration_edition;
            let choices=[(migration::Edition::Classic,"Classic"),(migration::Edition::Electron,"Electron"),(migration::Edition::Tauri,"Tauri")];
            ui.row().gap(8).children(|ui|{
                if !busy {ui.select(&mut self.migration_edition,&choices.map(|(e,s)|(e,s.to_owned()))).w(150.);}
                else {ui.text(before.label());}
                let choose=ui.button(tr(l,"选择旧版目录并预览","Choose legacy folder","旧版フォルダーを選択")).primary().disabled(busy).response();
                #[cfg(test)] self.migration_rects.insert("choose",choose.rect());
                if choose.clicked(){
                    self.migration_preview=None;
                    ui.show_file_dialog("migration-root",cpui::FileDialog::open_folder());
                }
            });
            if before!=self.migration_edition{self.migration_preview=None;}
            if !busy && let Some([path])=ui.file_dialog_result("migration-root"){
                let source=path.clone();let edition=self.migration_edition;let current=self.store.root.clone();
                self.migration_preview=None;self.backup_preview=None;self.restored_path=None;self.backup_message.clear();
                self.backup_task=Some(Task::spawn(move|c,p|migration::preview(source,edition,current,c,p).map(BackupResult::Migration)));
                ui.request_repaint_after(Duration::from_millis(75));
            }
            if let Some(preview)=&self.migration_preview{
                let (notes,json)=preview.counts();
                ui.heading(format!("{} · {} B",preview.edition.label(),preview.bytes));
                ui.text(format!("{}: {notes} · {}: {json} · {}: {} · {}: {} · {}: {}",
                    tr(l,"笔记","Notes","ノート"),tr(l,"JSON","JSON","JSON"),tr(l,"改名映射","Mapped names","名前変更"),preview.mapped,
                    tr(l,"未导入项","Skipped entries","未移行"),preview.skipped,tr(l,"无效 JSON 原样保留","Invalid JSON kept as text","無効 JSON を原文保持"),preview.invalid_json));
                ui.scroll().h((preview.documents.len() as f32*24.+8.).clamp(56.,160.)).w_fill().gap(4).children(|ui|{
                    for d in &preview.documents{ui.text(format!("{} → {} / {}.{}",d.source,if d.json{"json-vault"}else{"notes"},d.name,if d.json{"json"}else{"md"})).text_sm();}
                });
                ui.text(tr(l,"确认后按此冻结清单创建独立 CPUI 数据副本，原目录、现有 CPUI 数据、当前笔记和设置都不会修改。JSON 文件保留为本地文件，附件未迁移。","Confirmation creates a separate CPUI data copy of this frozen preview. Existing folders, current notes and settings remain untouched. JSON is kept as local files; attachments are not imported.","確認後、固定した一覧から別の CPUI データを作成します。原本・現在のノート・設定は変更しません。JSON はファイル保存、添付は移行しません。")).muted();
                let confirm=ui.button(tr(l,"确认创建迁移副本","Create isolated migration copy","別の移行コピーを作成")).primary().disabled(busy).response();
                #[cfg(test)] self.migration_rects.insert("confirm",confirm.rect());
                if confirm.clicked(){
                    let plan=preview.clone();let current=self.store.root.clone();
                    self.backup_task=Some(Task::spawn(move|c,p|migration::create_copy(current,plan,c,p).map(BackupResult::Restored)));
                    ui.request_repaint_after(Duration::from_millis(75));
                }
            }
            if let Some(task)=&self.backup_task{
                ui.progress(task.progress() as f64/100.).w_fill();
                if ui.button(tr(l,"取消","Cancel","取消")).outline().clicked(){task.cancel();}
            }
            if let Some(path)=&self.restored_path {
                ui.text(path.display()).mono().muted();
                if ui.button(tr(l,"独立打开数据副本","Open copy separately","コピーを別に開く")).outline().clicked(){
                    match std::env::current_exe().and_then(|exe|std::process::Command::new(exe).env("MOOTOOL_CPUI_DATA_DIR",path).spawn()){
                        Ok(_)=>self.backup_message=tr(l,"独立副本已启动，当前数据不变。","Separate copy launched; current data unchanged.","別コピーを起動。現在のデータは未変更。").into(),
                        Err(e)=>self.backup_message=e.to_string()
                    }
                }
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
        self.updater
            .show(ui, &mut self.settings, &self.store, self.settings_readonly);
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
        Section::About => "version about cpui rust update 版本 关于 更新 情報",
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

#[cfg(test)]
mod migration_acceptance {
    use super::*;
    use cpui::{Context, FrameOutput, Offscreen, Theme};
    use std::{fs, thread, time::Instant};
    struct Page {
        app: Moo,
        json: bool,
    }
    impl App for Page {
        fn ui(&mut self, ui: &mut Ui<'_>) {
            self.app.backup_poll(ui);
            if self.json {
                self.app.main_ui(ui)
            } else {
                ui.scroll()
                    .fill()
                    .p(12)
                    .gap(8)
                    .children(|ui| self.app.data_settings(ui));
            }
        }
    }
    struct Driver {
        page: Page,
        ctx: Context,
        target: Offscreen,
    }
    impl Driver {
        fn frame(&mut self) -> FrameOutput {
            self.ctx.frame(&mut self.target, &mut self.page)
        }
        fn click(&mut self, tag: &str) -> FrameOutput {
            self.frame();
            self.frame();
            let r = self.page.app.migration_rects[tag];
            assert!(
                r.w > 0.
                    && r.h > 0.
                    && r.x >= 0.
                    && r.y >= 0.
                    && r.x + r.w <= 1120.
                    && r.y + r.h <= 1500.,
                "clipped {tag}: {r:?}"
            );
            self.ctx.input.pointer = Some((r.x + r.w / 2., r.y + r.h / 2.));
            self.ctx.input.pressed = true;
            self.ctx.input.down = true;
            let press = self.frame();
            self.ctx.input.released = true;
            self.ctx.input.down = false;
            let release = self.frame();
            if release.file_dialog.is_some() {
                release
            } else {
                press
            }
        }
        fn finish(&mut self) {
            let until = Instant::now() + Duration::from_secs(10);
            while self.page.app.backup_task.is_some() {
                assert!(Instant::now() < until);
                thread::sleep(Duration::from_millis(5));
                self.frame();
            }
            self.frame();
            self.frame();
        }
    }
    #[test]
    fn real_settings_controls_freeze_preview_and_create_only_after_confirm() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("legacy");
        fs::create_dir_all(root.join("quick-notes")).unwrap();
        fs::create_dir_all(root.join("json-vault")).unwrap();
        fs::write(root.join("quick-notes/Welcome.md"), "synthetic note").unwrap();
        fs::write(root.join("json-vault/Demo.json"), r#"{"synthetic":true}"#).unwrap();
        let store = Store::open(temp.path().join("current")).unwrap();
        store.save_note("current unchanged").unwrap();
        let mut app = Moo::new(store.clone(), false);
        app.settings.language = Language::English;
        let mut d = Driver {
            page: Page { app, json: false },
            ctx: Context::new(Theme::dark()),
            target: Offscreen::new(1120., 1500., 1.).unwrap(),
        };
        let (id, _) = d.click("choose").file_dialog.expect("folder dialog");
        d.ctx.input.file_dialog = Some((id, vec![root.clone()]));
        d.frame();
        d.finish();
        assert_eq!(
            d.page.app.migration_preview.as_ref().unwrap().counts(),
            (1, 1)
        );
        assert!(d.page.app.restored_path.is_none());
        d.click("confirm");
        d.finish();
        let path = d.page.app.restored_path.clone().expect("created copy");
        let copy = Store::open(path).unwrap();
        assert_eq!(copy.read_named_note("Welcome").unwrap(), "synthetic note");
        assert_eq!(
            copy.read_json_document("Demo").unwrap(),
            r#"{"synthetic":true}"#
        );
        assert_eq!(store.note().unwrap(), "current unchanged");
        assert_eq!(
            fs::read_to_string(root.join("quick-notes/Welcome.md")).unwrap(),
            "synthetic note"
        );
    }
    #[test]
    fn saved_json_controls_open_new_session_and_never_replace() {
        let temp = tempfile::tempdir().unwrap();
        let store = Store::open(temp.path().join("current")).unwrap();
        store
            .save_json_document("Demo", "{\"saved\":true}")
            .unwrap();
        let mut app = Moo::new(store.clone(), false);
        app.settings.language = Language::English;
        app.tool = Tool::Json;
        app.json.input = "original session".into();
        let mut d = Driver {
            page: Page { app, json: true },
            ctx: Context::new(Theme::dark()),
            target: Offscreen::new(1120., 1500., 1.).unwrap(),
        };
        d.click("json-vault");
        d.click("json-open");
        assert_eq!(d.page.app.json.input, r#"{"saved":true}"#);
        assert!(
            d.page
                .app
                .json_documents
                .iter()
                .any(|v| v.1.input == "original session")
        );
        d.click("json-vault");
        d.page.app.json_vault_new = "Demo".into();
        d.page.app.json.input = "changed".into();
        d.click("json-save");
        assert_eq!(
            store.read_json_document("Demo").unwrap(),
            r#"{"saved":true}"#
        );
        d.page.app.json_vault_new = "Copy".into();
        d.click("json-save");
        assert_eq!(store.read_json_document("Copy").unwrap(), "changed");
    }
    struct FullSettings {
        app: Moo,
    }
    impl App for FullSettings {
        fn ui(&mut self, ui: &mut Ui<'_>) {
            self.app.settings_ui(ui)
        }
    }
    #[test]
    fn p6_settings_json_and_update_layouts() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("legacy");
        fs::create_dir_all(root.join("quick-notes")).unwrap();
        fs::create_dir_all(root.join("json-vault")).unwrap();
        fs::write(root.join("quick-notes/Welcome.md"), "synthetic note").unwrap();
        fs::write(root.join("json-vault/Demo.json"), r#"{"synthetic":true}"#).unwrap();
        let capture = std::env::var_os("MOOTOOL_CPUI_P6_CAPTURES").map(PathBuf::from);
        let mut count = 0;
        for (language, label) in [
            (Language::Chinese, "zh"),
            (Language::English, "en"),
            (Language::Japanese, "ja"),
        ] {
            for mode in [Mode::Dark, Mode::Light] {
                for width in [820., 1120.] {
                    for section in ["data", "about", "json"] {
                        let store = Store::open(temp.path().join(format!("case-{count}"))).unwrap();
                        store
                            .save_json_document("Demo", r#"{"synthetic":true}"#)
                            .unwrap();
                        let mut app = Moo::new(store.clone(), false);
                        app.settings.language = language;
                        app.settings.mode = mode;
                        let (light, dark) = themes(&app.settings);
                        let mut ctx = Context::new(if mode == Mode::Dark { dark } else { light });
                        let mut target = Offscreen::new(width, 760., 1.).unwrap();
                        if section == "json" {
                            app.tool = Tool::Json;
                            app.json_vault_open = true;
                            app.json_vault_names = store.json_names().unwrap();
                            app.json.input = r#"{"local":true}"#.into();
                            app.json_vault_new = "Copy".into();
                            ctx.frame(&mut target, &mut app);
                            ctx.frame(&mut target, &mut app);
                        } else {
                            app.section = if section == "data" {
                                Section::Data
                            } else {
                                Section::About
                            };
                            if section == "data" {
                                app.migration_preview = Some(
                                    migration::preview(
                                        root.clone(),
                                        migration::Edition::Electron,
                                        store.root.clone(),
                                        Default::default(),
                                        Default::default(),
                                    )
                                    .unwrap(),
                                );
                            }
                            let mut page = FullSettings { app };
                            ctx.frame(&mut target, &mut page);
                            ctx.frame(&mut target, &mut page);
                            if section == "data" {
                                ctx.input.pointer = Some((width - 30., 600.));
                                ctx.input.scroll = 600.;
                                ctx.frame(&mut target, &mut page);
                                ctx.frame(&mut target, &mut page);
                            }
                        }
                        let shot = target.snapshot();
                        assert_eq!((shot.width, shot.height), (width as u32, 760));
                        assert!(shot.pixels.iter().any(|p| *p != shot.pixels[0]));
                        if let Some(dir) = &capture {
                            fs::create_dir_all(dir).unwrap();
                            let pixels: Vec<u8> = shot
                                .pixels
                                .iter()
                                .flat_map(|p| [(*p >> 16) as u8, (*p >> 8) as u8, *p as u8, 255])
                                .collect();
                            image::save_buffer(
                                dir.join(format!(
                                    "{section}-{label}-{mode:?}-{}.png",
                                    width as u32
                                )),
                                &pixels,
                                shot.width,
                                shot.height,
                                image::ColorType::Rgba8,
                            )
                            .unwrap();
                        }
                        count += 1;
                    }
                }
            }
        }
        assert_eq!(count, 36);
    }
}

#[cfg(test)]
mod p7_large_font_acceptance {
    use super::*;
    use cpui::{Context, Offscreen, Shortcut};
    struct SettingsPage(Moo);
    impl App for SettingsPage {
        fn ui(&mut self, ui: &mut Ui<'_>) {
            self.0.settings_ui(ui);
        }
    }
    fn capture(target: &mut Offscreen, path: PathBuf) {
        let shot = target.snapshot();
        let pixels: Vec<_> = shot
            .pixels
            .iter()
            .flat_map(|&p| [(p >> 16) as u8, (p >> 8) as u8, p as u8, 255])
            .collect();
        image::save_buffer(
            path,
            &pixels,
            shot.width,
            shot.height,
            image::ColorType::Rgba8,
        )
        .unwrap();
    }
    #[test]
    fn maximum_font_minimum_window_settings_and_palette() {
        let temp = tempfile::tempdir().unwrap();
        let capture_root = std::env::var_os("MOOTOOL_CPUI_P7_LARGE_FONT").map(PathBuf::from);
        if let Some(root) = &capture_root {
            std::fs::create_dir_all(root).unwrap();
        }
        let mut count = 0;
        for (language, label) in [
            (Language::Chinese, "zh"),
            (Language::English, "en"),
            (Language::Japanese, "ja"),
        ] {
            for (mode, theme_label) in [(Mode::Dark, "dark"), (Mode::Light, "light")] {
                let store = Store::open(temp.path().join(format!("case-{count}"))).unwrap();
                let mut app = Moo::new(store, false);
                app.settings.language = language;
                app.settings.mode = mode;
                app.settings.font_size = 20;
                let (light, dark) = themes(&app.settings);
                let theme = if mode == Mode::Dark { dark } else { light };
                let mut ctx = Context::new(theme);
                let mut target = Offscreen::new(820., 580., 1.).unwrap();
                ctx.frame(&mut target, &mut app);
                ctx.frame(&mut target, &mut app);
                assert!(
                    ctx.accessibility()
                        .nodes
                        .iter()
                        .any(|(_, n)| n.label() == Some(Tool::Home.name(language)))
                );
                if let Some(root) = &capture_root {
                    capture(
                        &mut target,
                        root.join(format!("home-{label}-{theme_label}.png")),
                    );
                }
                ctx.input.shortcuts.push(Shortcut::command('k'));
                ctx.frame(&mut target, &mut app);
                ctx.frame(&mut target, &mut app);
                app.palette_search = "__none__".into();
                ctx.frame(&mut target, &mut app);
                ctx.frame(&mut target, &mut app);
                let empty = tr(
                    language,
                    "没有匹配的工具",
                    "No matching tools",
                    "一致するツールなし",
                );
                assert!(
                    ctx.accessibility()
                        .nodes
                        .iter()
                        .any(|(_, n)| n.label() == Some(empty) || n.value() == Some(empty))
                );
                if let Some(root) = &capture_root {
                    capture(
                        &mut target,
                        root.join(format!("palette-{label}-{theme_label}.png")),
                    );
                }
                count += 2;
                // Separate settings window's own minimum dimensions are tested
                // with full category view and actual AX navigation, not a mock.
                let store = Store::open(temp.path().join(format!("settings-{count}"))).unwrap();
                let mut settings = Moo::new(store, false);
                settings.settings.language = language;
                settings.settings.mode = mode;
                settings.settings.font_size = 20;
                let mut page = SettingsPage(settings);
                let mut ctx = Context::new(theme);
                let mut target = Offscreen::new(820., 580., 1.).unwrap();
                ctx.frame(&mut target, &mut page);
                ctx.frame(&mut target, &mut page);
                let done = tr(language, "完成", "Done", "完了");
                let tree = ctx.accessibility();
                let node = tree
                    .nodes
                    .iter()
                    .find(|(_, n)| n.label() == Some(done))
                    .expect("settings Done action");
                let b = node.1.bounds().expect("settings Done bounds");
                assert!(b.x0 >= 0. && b.y0 >= 0. && b.x1 <= 820. && b.y1 <= 580.);
                if let Some(root) = &capture_root {
                    capture(
                        &mut target,
                        root.join(format!("settings-{label}-{theme_label}.png")),
                    );
                }
                page.0.section = Section::About;
                ctx.frame(&mut target, &mut page);
                ctx.frame(&mut target, &mut page);
                if let Some(root) = &capture_root {
                    capture(
                        &mut target,
                        root.join(format!("about-{label}-{theme_label}.png")),
                    );
                }
                count += 2;
            }
        }
        assert_eq!(count, 24);
    }
}
