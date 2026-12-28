mod core;
mod store;

use chrono::Utc;
use core::Codec;
use cpui::{App, Appearance, BaseColor, Color, IconName, Options, Shortcut, Theme, Ui, Window};
use std::time::{Duration, Instant};
use store::{Language, Mode, Settings, Store};

const VERSION: &str = env!("CARGO_PKG_VERSION");
const ACCENTS: [u32; 5] = [0x3976dc, 0x168475, 0x815ac0, 0xd07828, 0xc94d75];
const TOOLS: [Tool; 10] = [
    Tool::Home,
    Tool::Note,
    Tool::Json,
    Tool::Encode,
    Tool::Time,
    Tool::Hash,
    Tool::Regex,
    Tool::Compare,
    Tool::Uuid,
    Tool::Calculator,
];
const SECTIONS: [Section; 6] = [
    Section::General,
    Section::Appearance,
    Section::Editor,
    Section::Data,
    Section::Shortcuts,
    Section::About,
];

fn tr(l: Language, zh: &'static str, en: &'static str, ja: &'static str) -> &'static str {
    match l {
        Language::Chinese => zh,
        Language::English => en,
        Language::Japanese => ja,
    }
}
fn themes(s: &Settings) -> (Theme, Theme) {
    let tune = |mut t: Theme| {
        t = t
            .with_base_color(BaseColor::Neutral)
            .with_accent(Color::hex(ACCENTS[s.accent]))
            .with_font_size(s.font_size as f32)
            .with_radius(5.0);
        if t.is_dark() {
            t.background = Color::hex(0x202124);
            t.surface = Color::hex(0x28292d);
            t.muted = Color::hex(0x363940);
            t.border = Color::hex(0x3c3e43);
            t.muted_foreground = Color::hex(0xaeb1b9);
        } else {
            t.background = Color::hex(0xf8f9fb);
            t.surface = Color::hex(0xffffff);
            t.muted = Color::hex(0xe4e9f0);
            t.border = Color::hex(0xdce0e6);
            t.muted_foreground = Color::hex(0x5c6370);
        }
        if s.compact { t.compact() } else { t }
    };
    (tune(Theme::light()), tune(Theme::dark()))
}
fn appearance(mode: Mode) -> Appearance {
    match mode {
        Mode::Dark => Appearance::Dark,
        Mode::Light => Appearance::Light,
        Mode::System => Appearance::System,
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Default, Debug)]
enum Tool {
    #[default]
    Home,
    Note,
    Json,
    Encode,
    Time,
    Hash,
    Regex,
    Compare,
    Uuid,
    Calculator,
}
impl Tool {
    fn key(self) -> &'static str {
        match self {
            Self::Home => "home",
            Self::Note => "note",
            Self::Json => "json",
            Self::Encode => "encode",
            Self::Time => "time",
            Self::Hash => "hash",
            Self::Regex => "regex",
            Self::Compare => "compare",
            Self::Uuid => "uuid",
            Self::Calculator => "calculator",
        }
    }
    fn name(self, l: Language) -> &'static str {
        match self {
            Self::Home => tr(l, "工作台", "Workbench", "ワークベンチ"),
            Self::Note => tr(l, "随手记", "Quick Note", "クイックノート"),
            Self::Json => tr(l, "JSON 工作台", "JSON Workbench", "JSON ワークベンチ"),
            Self::Encode => tr(l, "编码转换", "Encoding", "エンコード変換"),
            Self::Time => tr(l, "时间转换", "Timestamp", "時刻変換"),
            Self::Hash => tr(l, "哈希摘要", "Hash Digest", "ハッシュ"),
            Self::Regex => tr(l, "正则测试", "Regex", "正規表現"),
            Self::Compare => tr(l, "文本逐行对比", "Line Compare", "行比較"),
            Self::Uuid => tr(l, "UUID 生成", "UUID Generator", "UUID 生成"),
            Self::Calculator => tr(l, "计算器", "Calculator", "計算機"),
        }
    }
    fn description(self, l: Language) -> &'static str {
        match self {
            Self::Home => tr(
                l,
                "常用工具，随时可用。",
                "Your everyday local tools.",
                "日常のローカルツール。",
            ),
            Self::Note => tr(
                l,
                "独立的本地文本与 Markdown 笔记",
                "Local plain text and Markdown notes",
                "ローカルテキスト・Markdown ノート",
            ),
            Self::Json => tr(
                l,
                "格式化、压缩与合法性检查",
                "Format, minify and validate JSON",
                "JSON の整形・圧縮・検証",
            ),
            Self::Encode => tr(
                l,
                "Base64、URL、Hex 编解码",
                "Base64, URL and Hex encode/decode",
                "Base64・URL・Hex 変換",
            ),
            Self::Time => tr(
                l,
                "Unix 秒、毫秒与带时区时间互转",
                "Unix seconds, milliseconds and zoned dates",
                "Unix 秒・ミリ秒・時刻の変換",
            ),
            Self::Hash => tr(
                l,
                "计算 SHA-256 和 SHA-512",
                "Calculate SHA-256 and SHA-512",
                "SHA-256・SHA-512 の計算",
            ),
            Self::Regex => tr(
                l,
                "匹配内容与字节范围，限制资源消耗",
                "Find matches with byte ranges and resource limits",
                "マッチとバイト範囲を表示",
            ),
            Self::Compare => tr(
                l,
                "按行号比较文本，不修改原文件",
                "Compare text by line number, without writing files",
                "行番号ごとの比較・元ファイル変更なし",
            ),
            Self::Uuid => tr(
                l,
                "OS 随机 UUID v4、批量生成及大小写",
                "OS-random UUID v4, batch and case options",
                "OS 乱数の UUID v4、一括生成",
            ),
            Self::Calculator => tr(
                l,
                "安全四则运算、括号与取余",
                "Safe arithmetic, parentheses and remainder",
                "安全な四則演算・括弧・剰余",
            ),
        }
    }
    fn icon(self) -> IconName {
        match self {
            Self::Home => IconName::Home,
            Self::Note => IconName::Edit,
            Self::Json => IconName::Braces,
            Self::Encode => IconName::Code,
            Self::Time => IconName::Clock,
            Self::Hash => IconName::Hash,
            Self::Regex => IconName::Search,
            Self::Compare => IconName::ArrowLeftRight,
            Self::Uuid => IconName::Hash,
            Self::Calculator => IconName::Code,
        }
    }
}
#[derive(Clone, Copy, PartialEq, Eq, Default)]
enum Section {
    #[default]
    General,
    Appearance,
    Editor,
    Data,
    Shortcuts,
    About,
}
impl Section {
    fn name(self, l: Language) -> &'static str {
        match self {
            Self::General => tr(l, "通用", "General", "一般"),
            Self::Appearance => tr(l, "外观", "Appearance", "外観"),
            Self::Editor => tr(l, "编辑器与笔记", "Editor & notes", "エディター・ノート"),
            Self::Data => tr(l, "数据与隐私", "Data & privacy", "データ・プライバシー"),
            Self::Shortcuts => tr(l, "快捷键", "Shortcuts", "ショートカット"),
            Self::About => tr(l, "关于", "About", "情報"),
        }
    }
    fn icon(self) -> IconName {
        match self {
            Self::General => IconName::Settings,
            Self::Appearance => IconName::Palette,
            Self::Editor => IconName::Edit,
            Self::Data => IconName::Shield,
            Self::Shortcuts => IconName::Code,
            Self::About => IconName::Info,
        }
    }
}

#[derive(Default)]
struct Work {
    input: String,
    output: String,
    error: String,
}
impl Work {
    fn apply(&mut self, result: Result<String, String>) {
        match result {
            Ok(s) => {
                self.output = s;
                self.error.clear();
            }
            Err(e) => {
                self.error = e;
                self.output.clear();
            }
        }
    }
    fn clear(&mut self) {
        self.input.clear();
        self.output.clear();
        self.error.clear();
    }
}
struct Moo {
    settings: Settings,
    store: Store,
    settings_readonly: bool,
    note_readonly: bool,
    tool: Tool,
    nav_search: String,
    section: Section,
    settings_search: String,
    note: String,
    saved_note: String,
    note_due: Option<Instant>,
    selected_note: Option<String>,
    note_names: Vec<String>,
    note_search: String,
    new_note: String,
    json_pointer: String,
    palette_search: String,
    json: Work,
    codec: Work,
    time: Work,
    hash: Work,
    regex: Work,
    compare: Work,
    uuid: Work,
    calculator: Work,
    uuid_count: u32,
    uuid_uppercase: bool,
    uuid_hyphens: bool,
    codec_kind: Codec,
    milliseconds: bool,
    pattern: String,
    insensitive: bool,
    compare_right: String,
    load_error: String,
    save_error: String,
    close_warning: bool,
    ask_discard: bool,
    settings_preview: bool,
    logo: Option<cpui::Bitmap>,
}
impl Moo {
    fn new(store: Store, settings_preview: bool) -> Self {
        let (settings, settings_readonly, mut load_error) = match store.load_settings() {
            Ok(s) => (s, false, String::new()),
            Err(e) => (
                Settings::default(),
                true,
                format!("Settings: {e}. Existing file protected."),
            ),
        };
        let (note, note_readonly) = match store.note() {
            Ok(s) => (s, false),
            Err(e) => {
                load_error.push_str(&format!(" Note: {e}. Existing note protected."));
                (String::new(), true)
            }
        };
        let note_names = match store.note_names() {
            Ok(names) => names,
            Err(e) => {
                load_error.push_str(&format!(" Notes: {e}."));
                Vec::new()
            }
        };
        let tool = if settings.remember_tool {
            TOOLS
                .into_iter()
                .find(|t| t.key() == settings.last_tool)
                .unwrap_or_default()
        } else {
            Tool::Home
        };
        Self {
            settings,
            store,
            settings_readonly,
            note_readonly,
            tool,
            nav_search: String::new(),
            section: Section::default(),
            settings_search: String::new(),
            saved_note: note.clone(),
            note,
            note_due: None,
            selected_note: None,
            note_names,
            note_search: String::new(),
            new_note: String::new(),
            json_pointer: String::new(),
            palette_search: String::new(),
            json: Work::default(),
            codec: Work::default(),
            time: Work::default(),
            hash: Work::default(),
            regex: Work::default(),
            compare: Work::default(),
            uuid: Work::default(),
            calculator: Work::default(),
            uuid_count: 5,
            uuid_uppercase: false,
            uuid_hyphens: true,
            codec_kind: Codec::Base64,
            milliseconds: false,
            pattern: String::new(),
            insensitive: false,
            compare_right: String::new(),
            load_error,
            save_error: String::new(),
            close_warning: false,
            ask_discard: false,
            settings_preview,
            logo: cpui::Bitmap::from_png(include_bytes!("../../assets/logo/logo-128.png")).ok(),
        }
    }
    fn save_prefs(&mut self) {
        if self.settings_readonly {
            return;
        }
        self.settings.normalize();
        if let Err(e) = self.store.save_settings(&self.settings) {
            self.save_error = e.to_string();
        } else {
            self.save_error.clear();
        }
    }
    fn save_note(&mut self) -> bool {
        if self.note_readonly {
            return false;
        }
        let result = match self.selected_note.as_deref() {
            Some(name) => self.store.save_named_note(name, &self.note),
            None => self.store.save_note(&self.note),
        };
        match result {
            Ok(()) => {
                self.saved_note = self.note.clone();
                self.note_due = None;
                self.save_error.clear();
                true
            }
            Err(e) => {
                self.save_error = e.to_string();
                self.note_due = None;
                false
            }
        }
    }
    fn choose_note(&mut self, name: Option<String>) -> bool {
        if self.selected_note == name {
            return true;
        }
        if self.note != self.saved_note {
            if !self.settings.autosave_note {
                self.save_error = tr(
                    self.settings.language,
                    "请先保存当前笔记再切换。",
                    "Save the current note before switching.",
                    "切り替える前に現在のノートを保存してください。",
                )
                .into();
                return false;
            }
            if !self.save_note() {
                return false;
            }
        }
        let loaded = match name.as_deref() {
            Some(n) => self.store.read_named_note(n),
            None => self.store.note(),
        };
        match loaded {
            Ok(text) => {
                self.selected_note = name;
                self.note = text;
                self.saved_note = self.note.clone();
                self.note_readonly = false;
                self.note_due = None;
                self.save_error.clear();
                true
            }
            Err(e) => {
                self.save_error = e.to_string();
                false
            }
        }
    }
    fn add_note(&mut self) -> bool {
        if self.note != self.saved_note && (!self.settings.autosave_note || !self.save_note()) {
            self.save_error = tr(
                self.settings.language,
                "请先保存当前笔记。",
                "Save the current note first.",
                "先に現在のノートを保存してください。",
            )
            .into();
            return false;
        }
        let name = self.new_note.trim().to_owned();
        match self.store.create_named_note(&name) {
            Ok(()) => {
                match self.store.note_names() {
                    Ok(names) => self.note_names = names,
                    Err(e) => {
                        self.save_error = e.to_string();
                        return false;
                    }
                }
                self.new_note.clear();
                self.note_search.clear();
                self.choose_note(Some(name))
            }
            Err(e) => {
                self.save_error = e.to_string();
                false
            }
        }
    }
    fn go(&mut self, tool: Tool) {
        self.tool = tool;
        if self.settings.remember_tool {
            self.settings.last_tool = tool.key().into();
            self.save_prefs();
        }
    }
    fn open_settings(&mut self, ui: &mut Ui<'_>) {
        let (light, dark) = themes(&self.settings);
        ui.open_window(
            Window::named("mootool-settings"),
            Options::new(tr(
                self.settings.language,
                "MooTool 设置",
                "MooTool Settings",
                "MooTool 設定",
            ))
            .size(860, 600)
            .min_size(680, 470)
            .themes(light, dark)
            .appearance(appearance(self.settings.mode)),
        );
    }
    fn note_timer(&mut self, ui: &mut Ui<'_>) {
        if let Some(due) = self.note_due {
            if due <= Instant::now() {
                if self.settings.autosave_note {
                    self.save_note();
                } else {
                    self.note_due = None;
                }
            } else {
                ui.request_repaint_after(due.saturating_duration_since(Instant::now()));
            }
        }
    }
    fn main_ui(&mut self, ui: &mut Ui<'_>) {
        let l = self.settings.language;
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
                        for tool in TOOLS {
                            if !query.is_empty()
                                && !tool.name(l).to_lowercase().contains(&query)
                                && !tool.key().contains(&query)
                            {
                                continue;
                            }
                            let mut current = self.tool;
                            if ui
                                .sidebar_item(&mut current, tool, tool.name(l))
                                .icon(tool.icon())
                                .changed()
                            {
                                self.go(current);
                            }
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
                        if ui
                            .button(tr(l, "搜索工具 ⌘K", "Tools ⌘K", "ツール ⌘K"))
                            .icon(IconName::Search)
                            .small()
                            .ghost()
                            .clicked()
                        {
                            self.palette_search.clear();
                            ui.open_dialog("tool-palette");
                        }
                        ui.badge(tr(
                            l,
                            "本地 · 实验版",
                            "LOCAL · PREVIEW",
                            "ローカル・実験版",
                        ));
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
                        "本地处理，不上传输入",
                        "Local processing · no input uploads",
                        "ローカル処理・入力送信なし",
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
                let matches: Vec<_> = TOOLS
                    .into_iter()
                    .filter(|t| {
                        q.is_empty()
                            || t.name(l).to_lowercase().contains(&q)
                            || t.key().contains(&q)
                    })
                    .collect();
                let mut selected = if submitted {
                    matches.first().copied()
                } else {
                    None
                };
                ui.scroll().h(270).w_fill().gap(3).children(|ui| {
                    for tool in matches {
                        ui.key(tool.key(), |ui| {
                            if ui
                                .button(tool.name(l))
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
    fn home(&mut self, ui: &mut Ui<'_>) {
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
    fn notes(&mut self, ui: &mut Ui<'_>) {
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
    fn note_editor(&mut self, ui: &mut Ui<'_>) {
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
    fn json_ui(&mut self, ui: &mut Ui<'_>) {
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
    fn encoding_ui(&mut self, ui: &mut Ui<'_>) {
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
    fn time_ui(&mut self, ui: &mut Ui<'_>) {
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
    fn hash_ui(&mut self, ui: &mut Ui<'_>) {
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
    fn regex_ui(&mut self, ui: &mut Ui<'_>) {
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
    fn compare_ui(&mut self, ui: &mut Ui<'_>) {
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
    fn uuid_ui(&mut self, ui: &mut Ui<'_>) {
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
    fn calculator_ui(&mut self, ui: &mut Ui<'_>) {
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
    fn settings_ui(&mut self, ui: &mut Ui<'_>) {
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
    fn general_settings(&mut self, ui: &mut Ui<'_>) {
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
                    ui.badge("CPUI 0.2.0");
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
    fn appearance_settings(&mut self, ui: &mut Ui<'_>) {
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
    fn editor_settings(&mut self, ui: &mut Ui<'_>) {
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
    fn data_settings(&mut self, ui: &mut Ui<'_>) {
        let l = self.settings.language;
        ui.text(tr(l, "独立存储", "Independent storage", "独立ストレージ"))
            .font_semibold();
        ui.card().children(|ui|{
            ui.heading(tr(l,"数据目录","Data directory","データ保存先"));
            ui.text(self.store.root.display()).mono().muted();
            if ui.button(tr(l,"复制路径","Copy path","パスをコピー")).icon(IconName::Copy).outline().clicked(){ui.copy_text(self.store.root.display());}
            ui.separator();
            ui.heading(tr(l,"隐私边界","Privacy boundary","プライバシー境界"));
            ui.text(tr(l,"JSON、编码、哈希等输入与结果只保留在内存中，不写历史、不发网络请求。随手记和设置只写入本产品目录，旧版不会被读取或修改。","Tool inputs/results stay in memory. No history or network requests. Notes and preferences are written only to this edition's folder.","ツール入力・結果はメモリ内のみ。通信・履歴なし。ノートと設定だけを独立フォルダーへ保存。")).muted();
        });
    }
    fn shortcuts_settings(&self, ui: &mut Ui<'_>) {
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
    }
    fn about_settings(&mut self, ui: &mut Ui<'_>) {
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
impl App for Moo {
    fn ui(&mut self, ui: &mut Ui<'_>) {
        if ui.window() == Window::named("mootool-settings") {
            self.settings_ui(ui);
        } else {
            self.main_ui(ui);
        }
    }
    fn close_requested(&mut self, window: Window) -> bool {
        if window == Window::named("mootool-settings")
            || self.note == self.saved_note
            || std::mem::take(&mut self.ask_discard)
        {
            return true;
        }
        if self.settings.autosave_note && self.save_note() {
            return true;
        }
        self.close_warning = true;
        false
    }
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let store = Store::standard()?;
    let args: Vec<String> = std::env::args().collect();
    let preview = args
        .iter()
        .any(|s| s == "--settings" || s.starts_with("--settings="));
    let mut app = Moo::new(store, preview);
    if let Some(name) = args.iter().find_map(|s| s.strip_prefix("--settings=")) {
        app.section = match name {
            "appearance" => Section::Appearance,
            "editor" => Section::Editor,
            "data" => Section::Data,
            "shortcuts" => Section::Shortcuts,
            "about" => Section::About,
            _ => Section::General,
        };
    }
    if let Some(name) = args.iter().find_map(|s| s.strip_prefix("--tool="))
        && let Some(tool) = TOOLS.into_iter().find(|tool| tool.key() == name)
    {
        app.tool = tool;
    }
    let (light, dark) = themes(&app.settings);
    cpui::run(
        Options::new("MooTool Next CPUI")
            .size(1120, 740)
            .min_size(820, 580)
            .themes(light, dark)
            .appearance(appearance(app.settings.mode)),
        app,
    )?;
    Ok(())
}
