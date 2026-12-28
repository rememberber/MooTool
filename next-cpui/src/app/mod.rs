#[cfg(all(target_os = "macos", feature = "native-benchmark"))]
mod benchmark;
#[cfg(all(target_os = "macos", feature = "native-benchmark"))]
pub use benchmark::run_native_benchmark;
mod developer_ui;
mod file_ui;
mod network;
mod settings;
mod system_ui;
mod tools;
mod update_ui;
mod workspace;
use crate::{
    core,
    services::{backup, migration, task::Task},
    store,
};
use std::path::PathBuf;

use chrono::Utc;
use core::Codec;
use cpui::{App, Appearance, BaseColor, Color, IconName, Options, Shortcut, Theme, Ui, Window};
use std::time::{Duration, Instant};
use store::{Language, Mode, Settings, Store};

const VERSION: &str = env!("CARGO_PKG_VERSION");
const ACCENTS: [u32; 5] = [0x3976dc, 0x168475, 0x815ac0, 0xd07828, 0xc94d75];
const TOOLS: [Tool; 25] = [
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
    Tool::Http,
    Tool::Host,
    Tool::Network,
    Tool::Environment,
    Tool::UserAgent,
    Tool::Config,
    Tool::Cron,
    Tool::Crypto,
    Tool::Files,
    Tool::Protobuf,
    Tool::System,
    Tool::Ocr,
    Tool::Git,
    Tool::Runtime,
    Tool::Screenshot,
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
            .with_radius(5.0)
            // Fast, opaque command/confirmation panels avoid transient ghost text
            // and make intent immediately readable on CPU-rendered desktops.
            .with_motion_effect(cpui::MotionEffect::Popup, false);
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
    Http,
    Host,
    Network,
    Environment,
    UserAgent,
    Config,
    Cron,
    Crypto,
    Files,
    Protobuf,
    System,
    Ocr,
    Git,
    Runtime,
    Screenshot,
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
            Self::Http => "http",
            Self::Host => "host",
            Self::Network => "network",
            Self::Environment => "environment",
            Self::UserAgent => "useragent",
            Self::Config => "config",
            Self::Cron => "cron",
            Self::Crypto => "crypto",
            Self::Files => "files",
            Self::Protobuf => "protobuf",
            Self::System => "system",
            Self::Ocr => "ocr",
            Self::Git => "git",
            Self::Runtime => "runtime",
            Self::Screenshot => "screenshot",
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
            Self::Compare => tr(l, "文本差异", "Text Diff", "テキスト差分"),
            Self::Uuid => tr(l, "UUID 生成", "UUID Generator", "UUID 生成"),
            Self::Calculator => tr(l, "计算器", "Calculator", "計算機"),
            Self::Http => tr(l, "HTTP 工作台", "HTTP Workbench", "HTTP ワークベンチ"),
            Self::Host => tr(l, "Hosts 预览", "Hosts Preview", "Hosts プレビュー"),
            Self::Network => tr(l, "网络与 IP", "Network & IP", "ネットワーク・IP"),
            Self::Environment => tr(l, "环境变量", "Environment", "環境変数"),
            Self::UserAgent => tr(l, "User-Agent", "User-Agent", "User-Agent"),
            Self::Config => tr(l, "配置转换", "Config Conversion", "設定変換"),
            Self::Cron => tr(l, "Cron 表达式", "Cron", "Cron 式"),
            Self::Crypto => tr(l, "加密 / QR", "Crypto / QR", "暗号・QR"),
            Self::Files => tr(l, "文件工作台", "File Workbench", "ファイル作業台"),
            Self::Protobuf => tr(l, "Protobuf 检查", "Protobuf Inspector", "Protobuf 検査"),
            Self::System => tr(l, "系统信息", "System Information", "システム情報"),
            Self::Ocr => tr(l, "本地 OCR", "Local OCR", "ローカル OCR"),
            Self::Git => tr(l, "Git 概况", "Git Overview", "Git 概要"),
            Self::Runtime => tr(l, "运行时工作区", "Runtime Workbench", "ランタイム作業台"),
            Self::Screenshot => tr(l, "区域截图", "Region Screenshot", "領域スクリーンショット"),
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
                "对齐行增删与换行差异，不修改原文",
                "Align inserted and deleted lines without changing files",
                "追加・削除行を整列・元ファイル変更なし",
            ),
            Self::Uuid => tr(
                l,
                "OS 随机 UUID v4、批量生成及大小写",
                "OS-random UUID v4, batch and case options",
                "OS 乱数の UUID v4、一括生成",
            ),
            Self::Http => tr(
                l,
                "显式HTTP请求、预览与取消、无自动历史",
                "Explicit requests, preview/cancel, no automatic history",
                "明示リクエスト・プレビュー・取消・履歴なし",
            ),
            Self::Host => tr(
                l,
                "系统 Hosts 差异审阅、确认备份与安全应用",
                "Review Hosts differences, confirm backup and safe application",
                "Hosts 差分確認・バックアップ・安全適用",
            ),
            Self::Network => tr(
                l,
                "CIDR 计算、显式 DNS 查询",
                "CIDR calculation and explicit DNS lookup",
                "CIDR・明示DNS",
            ),
            Self::Environment => tr(
                l,
                "变量名称与明确揭示值",
                "Variable names; explicit value reveal",
                "変数名・明示値表示",
            ),
            Self::UserAgent => tr(
                l,
                "浏览器和系统启发式识别",
                "Browser and platform heuristic",
                "ブラウザ・OS 推定",
            ),
            Self::Config => tr(
                l,
                "JSON / TOML 配置互转",
                "JSON / TOML conversion",
                "JSON / TOML 変換",
            ),
            Self::Cron => tr(
                l,
                "五字段 UTC 计划预览",
                "Five-field UTC schedule preview",
                "UTC 5フィールド",
            ),
            Self::Files => tr(
                l,
                "本地文件预览、摘要及安全批量重命名",
                "Local file preview, digest and safe batch rename",
                "ローカルファイルの検査・ハッシュ・名前変更",
            ),
            Self::Protobuf => tr(
                l,
                "无 schema 的本地 wire 字段检查",
                "Local schema-free wire inspection",
                "スキーマなしのローカル wire 検査",
            ),
            Self::System => tr(
                l,
                "明确读取本机基本硬件信息",
                "Explicit basic hardware summary",
                "基本ハードウェア情報",
            ),
            Self::Ocr => tr(
                l,
                "选定图片的本地文字识别",
                "On-device recognition of selected images",
                "選択画像のローカル文字認識",
            ),
            Self::Git => tr(
                l,
                "显式读取本地仓库分支及提交",
                "Explicit local branch and commit metadata",
                "ローカルブランチ・コミット情報",
            ),
            Self::Runtime => tr(
                l,
                "显式审阅本地程序及参数再运行",
                "Review a local program and arguments before execution",
                "ローカルプログラムと引数を確認して実行",
            ),
            Self::Screenshot => tr(
                l,
                "明确选择区域、本地预览与另存",
                "Explicit region selection, local preview and save",
                "領域を明示選択・ローカル確認と保存",
            ),
            Self::Crypto => tr(
                l,
                "AES-GCM、HMAC、随机密码及二维码",
                "AES-GCM, HMAC, secure random and QR",
                "AES-GCM・HMAC・乱数・QR",
            ),
            Self::Calculator => tr(
                l,
                "安全四则运算、括号与取余",
                "Safe arithmetic, parentheses and remainder",
                "安全な四則演算・括弧・剰余",
            ),
        }
    }
    /// Show actual OS scope before a user selects a tool, while keeping
    /// unsupported tools discoverable and their explanatory pages accessible.
    fn availability(self, l: Language) -> Option<&'static str> {
        match self {
            Self::Ocr if !cfg!(target_os = "macos") => {
                Some(tr(l, "仅 macOS", "macOS only", "macOS のみ"))
            }
            Self::Screenshot if !crate::services::screenshot::supported() => {
                Some(tr(l, "仅 macOS", "macOS only", "macOS のみ"))
            }
            Self::Runtime if !crate::services::runtime::supported() => Some(tr(
                l,
                "仅 macOS/Linux",
                "macOS/Linux only",
                "macOS/Linux のみ",
            )),
            _ => None,
        }
    }
    fn search_matches(self, query: &str) -> bool {
        let q = query.trim().to_lowercase();
        if q.is_empty() {
            return true;
        }
        let aliases = match self {
            Self::Note => "memo markdown 笔记 记事 メモ",
            Self::Json => "format jsonpath pointer yaml xml 格式化 结构 整形",
            Self::Compare => "diff compare 比较 对比 差分",
            Self::Encode => "base64 url hex percent 编解码 変換",
            Self::Files => {
                "pdf compress merge split image watermark palette color rename hash preview qr 图片 压缩 合并 拆分 文件 重命名 调色板 二维码 画像 圧縮"
            }
            Self::Crypto => "aes gcm hmac qr random password 二维码 随机 密码 暗号",
            Self::Network => "dns cidr ip 网络 subnet",
            Self::Ocr => "vision image recognize 识字 文字识别 画像",
            Self::Screenshot => "capture screen 截屏 画像",
            Self::Runtime => "run terminal execute code 运行 実行",
            _ => "",
        };
        self.key().contains(&q)
            || aliases.contains(&q)
            || [Language::Chinese, Language::English, Language::Japanese]
                .into_iter()
                .any(|l| self.name(l).to_lowercase().contains(&q))
    }
    fn icon(self) -> IconName {
        match self {
            Self::Home => IconName::Home,
            Self::Note => IconName::Edit,
            Self::Json => IconName::Braces,
            Self::Encode => IconName::ArrowLeftRight,
            Self::Time => IconName::Clock,
            Self::Hash => IconName::Hash,
            Self::Regex => IconName::Search,
            Self::Compare => IconName::Compare,
            Self::Uuid => IconName::KeyValue,
            Self::Calculator => IconName::Sigma,
            Self::Http => IconName::Globe,
            Self::Host => IconName::Server,
            Self::Network => IconName::Diagram,
            Self::Environment => IconName::Key,
            Self::UserAgent => IconName::Monitor,
            Self::Config => IconName::FileCode,
            Self::Cron => IconName::Calendar,
            Self::Crypto => IconName::Shield,
            Self::Files => IconName::Folder,
            Self::Protobuf => IconName::Package,
            Self::System => IconName::Cpu,
            Self::Ocr => IconName::FileSearch,
            Self::Git => IconName::GitBranch,
            Self::Runtime => IconName::Terminal,
            Self::Screenshot => IconName::Crop,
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
enum BackupResult {
    Exported(PathBuf),
    Inspected(backup::Snapshot),
    Migration(migration::Preview),
    Restored(PathBuf),
}

type FindCache = (
    String,
    String,
    bool,
    bool,
    bool,
    Vec<std::ops::Range<usize>>,
);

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
    note_folder: String,
    note_preview: bool,
    note_preview_page: usize,
    note_line: String,
    find_open: bool,
    find_pattern: String,
    find_replacement: String,
    find_regex: bool,
    find_case: bool,
    find_whole_word: bool,
    find_index: Option<usize>,
    find_message: String,
    find_cache: Option<FindCache>,
    note_markdown_highlight: bool,
    new_note: String,
    json_pointer: String,
    json_tree: Vec<core::editor::JsonNode>,
    json_tree_source: String,
    json_tree_selection: Option<String>,
    json_tree_open: bool,
    palette_search: String,
    json: Work,
    json_documents: Vec<(u64, Work, String)>,
    json_document: u64,
    json_next_id: u64,
    json_pending_close: Option<u64>,
    json_vault_open: bool,
    json_vault_names: Vec<String>,
    json_vault_choice: String,
    json_vault_new: String,
    json_vault_message: String,
    codec: Work,
    time: Work,
    hash: Work,
    regex: Work,
    compare: Work,
    uuid: Work,
    calculator: Work,
    http: network::HttpUi,
    developer: developer_ui::DeveloperUi,
    files: file_ui::FileUi,
    system: system_ui::SystemUi,
    updater: update_ui::UpdateUi,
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
    backup_task: Option<Task<BackupResult>>,
    backup_preview: Option<backup::Snapshot>,
    migration_edition: migration::Edition,
    migration_preview: Option<migration::Preview>,
    #[cfg(test)]
    migration_rects: std::collections::BTreeMap<&'static str, cpui::Rect>,
    backup_message: String,
    restored_path: Option<PathBuf>,
    pending_prefs: bool,
    #[cfg(target_os = "macos")]
    trial: Option<crate::services::update_runtime::Trial>,
    #[cfg(target_os = "macos")]
    trial_initial_tool: Tool,
    #[cfg(target_os = "macos")]
    restart_task: Option<Task<crate::services::update_runtime::PendingInstall>>,
    #[cfg(target_os = "macos")]
    restart_cancelled: bool,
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
            note_folder: String::new(),
            note_preview: false,
            note_preview_page: 0,
            note_line: String::new(),
            find_open: false,
            find_pattern: String::new(),
            find_replacement: String::new(),
            find_regex: false,
            find_case: false,
            find_whole_word: false,
            find_index: None,
            find_message: String::new(),
            find_cache: None,
            note_markdown_highlight: false,
            new_note: String::new(),
            json_pointer: String::new(),
            json_tree: Vec::new(),
            json_tree_source: String::new(),
            json_tree_selection: None,
            json_tree_open: false,
            palette_search: String::new(),
            json: Work::default(),
            json_documents: Vec::new(),
            json_document: 1,
            json_next_id: 2,
            json_pending_close: None,
            json_vault_open: false,
            json_vault_names: Vec::new(),
            json_vault_choice: String::new(),
            json_vault_new: String::new(),
            json_vault_message: String::new(),
            codec: Work::default(),
            time: Work::default(),
            hash: Work::default(),
            regex: Work::default(),
            compare: Work::default(),
            uuid: Work::default(),
            calculator: Work::default(),
            http: network::HttpUi::new(),
            developer: developer_ui::DeveloperUi::new(),
            files: file_ui::FileUi::new(),
            system: system_ui::SystemUi::default(),
            updater: update_ui::UpdateUi::default(),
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
            logo: cpui::Bitmap::from_png(include_bytes!("../../../assets/logo/logo-128.png")).ok(),
            backup_task: None,
            backup_preview: None,
            migration_edition: migration::Edition::default(),
            migration_preview: None,
            #[cfg(test)]
            migration_rects: Default::default(),
            backup_message: String::new(),
            restored_path: None,
            pending_prefs: false,
            #[cfg(target_os = "macos")]
            trial: None,
            #[cfg(target_os = "macos")]
            trial_initial_tool: Tool::Home,
            #[cfg(target_os = "macos")]
            restart_task: None,
            #[cfg(target_os = "macos")]
            restart_cancelled: false,
        }
    }
    #[cfg(target_os = "macos")]
    fn restart_json_clear(&self) -> bool {
        let has_json = |w: &Work| !w.input.is_empty() || !w.output.is_empty();
        !has_json(&self.json) && !self.json_documents.iter().any(|(_, w, _)| has_json(w))
    }
    #[cfg(target_os = "macos")]
    fn begin_update_restart(
        &mut self,
        prepared: crate::services::update::Prepared,
        ui: &mut Ui<'_>,
    ) {
        let l = self.settings.language;
        if self.restart_task.is_some()
            || self.backup_task.is_some()
            || self.http.update_busy()
            || self.developer.update_busy()
            || self.files.update_busy()
            || self.system.update_busy()
        {
            self.updater.restart_status(
                tr(
                    l,
                    "请等待所有任务结束后重试。",
                    "Finish all active jobs before restarting.",
                    "すべての処理を終了してから再試行してください。",
                )
                .into(),
            );
            return;
        }
        // JSON workbench sessions are deliberately resident and not automatically
        // persisted. Never discard even a saved document's edited session.
        if !self.restart_json_clear() {
            self.updater.restart_status(tr(l,"请先保存或复制 JSON 工作台中所有会话，再清空/关闭会话后重试。","Save or copy every JSON workspace session, then clear/close the sessions before restarting.","すべての JSON セッションを保存またはコピーし、閉じてから再試行してください。").into());
            return;
        }
        if self.settings_readonly
            || self.note_readonly
            || self.note != self.saved_note && !self.save_note()
        {
            self.updater.restart_status(
                tr(
                    l,
                    "资料无法安全保存，未启动更新。",
                    "Data could not be saved safely; update was not started.",
                    "資料を安全に保存できないため、更新を開始しません。",
                )
                .into(),
            );
            return;
        }
        self.save_prefs();
        if !self.save_error.is_empty() {
            self.updater.restart_status(
                tr(
                    l,
                    "设置保存失败，未启动更新。",
                    "Settings could not be saved; update was not started.",
                    "設定を保存できないため、更新を開始しません。",
                )
                .into(),
            );
            return;
        }
        let store = self.store.clone();
        self.restart_cancelled = false;
        self.restart_task = Some(Task::spawn(move |c, _| {
            crate::services::update_runtime::prepare_pending(&store, &prepared, &c)
        }));
        ui.request_repaint();
    }
    #[cfg(target_os = "macos")]
    fn poll_update_restart(&mut self, ui: &mut Ui<'_>) -> bool {
        let Some(task) = &self.restart_task else {
            return false;
        };
        let l = self.settings.language;
        if let Some(result) = task.poll() {
            self.restart_task = None;
            match result {
                Ok(pending) if !self.restart_cancelled => {
                    if let Err(error) = pending.commit() {
                        self.updater.restart_status(error);
                    } else {
                        ui.quit();
                        return true;
                    }
                }
                Ok(_) => self.updater.restart_status(
                    tr(
                        l,
                        "重启已取消。",
                        "Restart cancelled.",
                        "再起動を中止しました。",
                    )
                    .into(),
                ),
                Err(error) => self.updater.restart_status(if self.restart_cancelled {
                    tr(
                        l,
                        "重启已取消。",
                        "Restart cancelled.",
                        "再起動を中止しました。",
                    )
                    .into()
                } else {
                    error
                }),
            }
            return false;
        }
        // Render a restricted surface in every existing window while the
        // old helper validates. No tools, dialogs, shortcuts or save jobs
        // are dispatched; cancellation never confirms the helper pipe.
        ui.column().fill().p(28).gap(12).children(|ui|{
            ui.title(tr(l,"正在准备安全重启","Preparing a safe restart","安全な再起動を準備中"));
            ui.text(tr(l,"正在重新核对安装包和更新助手。未完成前不会退出应用。","Revalidating the package and update helper. The app remains open until preparation succeeds.","パッケージと更新ヘルパーを再検証しています。準備中はアプリを終了しません。")).muted();
            ui.progress(0.5);
            if ui.button(tr(l,"取消重启","Cancel restart","再起動を中止")).disabled(self.restart_cancelled).outline().clicked(){self.restart_cancelled=true;task.cancel();}
        });
        ui.request_repaint_after(Duration::from_millis(100));
        true
    }
    fn trial_restricted(&self) -> bool {
        #[cfg(target_os = "macos")]
        {
            self.trial.is_some()
        }
        #[cfg(not(target_os = "macos"))]
        {
            false
        }
    }
    fn save_prefs(&mut self) {
        if self.backup_task.is_some() {
            self.pending_prefs = true;
            return;
        }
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
        if self.backup_task.is_some() {
            self.save_error = tr(
                self.settings.language,
                "备份任务运行中，保存暂缓。",
                "Backup task running; save deferred.",
                "バックアップ中のため保存を保留。",
            )
            .into();
            return false;
        }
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
                self.note_line.clear();
                self.note_preview_page = 0;
                self.find_index = None;
                self.find_message.clear();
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
        if self.backup_task.is_some() {
            self.save_error = tr(
                self.settings.language,
                "备份任务运行中。",
                "Backup task running.",
                "バックアップ中。",
            )
            .into();
            return false;
        }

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
        let title = self.new_note.trim();
        let name = if self.note_folder.is_empty() {
            title.to_owned()
        } else {
            format!("{}/{title}", self.note_folder)
        };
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
    fn toggle_favorite(&mut self, tool: Tool) {
        if tool == Tool::Home || self.settings_readonly {
            return;
        }
        if self.settings.favorites.iter().any(|key| key == tool.key()) {
            self.settings.favorites.retain(|key| key != tool.key());
        } else {
            self.settings.favorites.push(tool.key().into());
        }
        self.save_prefs();
    }
    fn go(&mut self, tool: Tool) {
        self.system.cancel_on_leave(tool);
        if tool != Tool::Environment {
            self.developer.hide_environment();
        }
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
        if self.backup_task.is_some() {
            return;
        }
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
    fn backup_poll(&mut self, ui: &mut Ui<'_>) {
        let result = self.backup_task.as_ref().and_then(Task::poll);
        if let Some(result) = result {
            self.backup_task = None;
            match result {
                Ok(BackupResult::Exported(path)) => {
                    self.backup_message = format!(
                        "{}: {}",
                        tr(
                            self.settings.language,
                            "备份已保存",
                            "Backup saved",
                            "バックアップ保存済み"
                        ),
                        path.display()
                    )
                }
                Ok(BackupResult::Inspected(snapshot)) => {
                    self.backup_preview = Some(snapshot);
                    self.backup_message = tr(
                        self.settings.language,
                        "备份校验通过，请确认创建恢复副本。",
                        "Backup verified. Confirm creation of a recovered copy.",
                        "バックアップ検証済み。復元コピーの作成を確認。",
                    )
                    .into();
                }
                Ok(BackupResult::Migration(preview)) => {
                    self.migration_preview = Some(preview);
                    self.backup_message = tr(
                        self.settings.language,
                        "预览已冻结，请检查清单并确认。",
                        "Preview frozen; review the list before confirming.",
                        "プレビューを固定しました。確認してください。",
                    )
                    .into();
                }
                Ok(BackupResult::Restored(path)) => {
                    self.restored_path = Some(path);
                    self.backup_preview = None;
                    self.migration_preview = None;
                    self.backup_message = tr(
                        self.settings.language,
                        "恢复副本已创建，现有数据未修改。",
                        "Recovered copy created; current data unchanged.",
                        "復元コピーを作成。現在のデータは未変更。",
                    )
                    .into();
                }
                Err(error) => self.backup_message = error,
            }
            self.save_error.clear();
            if std::mem::take(&mut self.pending_prefs) {
                self.save_prefs();
            }
            if self.settings.autosave_note && self.note != self.saved_note {
                self.note_due = Some(Instant::now());
                ui.request_repaint();
            }
        }
        if self.backup_task.is_some() {
            ui.request_repaint_after(Duration::from_millis(75));
        }
    }
}

impl App for Moo {
    fn ui(&mut self, ui: &mut Ui<'_>) {
        #[cfg(target_os = "macos")]
        if let Some(mut trial) = self.trial.take() {
            use crate::services::update_runtime::TrialState;
            // Previous real frame must have reached the renderer; never
            // acknowledge merely because the app constructor returned.
            let painted = ui
                .frame_times()
                .last()
                .is_some_and(|f| f.paint > Duration::ZERO);
            match trial.poll(&self.store, painted) {
                Ok(TrialState::Accepted) => {
                    self.tool = self.trial_initial_tool;
                    ui.profile_frames(false);
                }
                Ok(TrialState::Waiting) => {
                    self.trial = Some(trial);
                    ui.profile_frames(true);
                    let l = self.settings.language;
                    ui.column().fill().gap(0).children(|ui| {
                        ui.text(tr(
                            l,
                            "正在验证更新后的工作区…",
                            "Verifying the updated workspace…",
                            "更新後のワークスペースを確認中…",
                        ))
                        .muted();
                        ui.column()
                            .fill()
                            .disabled(true)
                            .children(|ui| self.main_ui(ui));
                    });
                    ui.request_repaint_after(Duration::from_millis(100));
                    return;
                }
                Err(_) => {
                    ui.quit();
                    return;
                }
            }
        }
        #[cfg(target_os = "macos")]
        if self.poll_update_restart(ui) {
            return;
        }
        self.backup_poll(ui);
        self.updater
            .poll(ui, &self.settings, &self.store, self.settings_readonly);
        self.http.poll(ui);
        self.developer.poll(ui);
        self.files.poll(ui);
        self.system.poll(ui);
        if ui.window() == Window::named("mootool-settings") {
            self.settings_ui(ui);
        } else {
            self.main_ui(ui);
        }
        #[cfg(target_os = "macos")]
        if let Some(prepared) = self.updater.take_restart_request() {
            self.begin_update_restart(prepared, ui);
        }
    }
    fn close_requested(&mut self, window: Window) -> bool {
        #[cfg(target_os = "macos")]
        if let Some(task) = &self.restart_task {
            self.restart_cancelled = true;
            task.cancel();
            return false;
        }
        if window != Window::named("mootool-settings")
            && (self.files.cancel_if_active() | self.system.cancel_if_active())
        {
            self.save_error = tr(
                self.settings.language,
                "正在安全取消本地任务，请待任务结束再关闭。",
                "Waiting for safe local task cancellation; close after the task finishes.",
                "ローカル処理の安全な取消を待ってから閉じてください。",
            )
            .into();
            return false;
        }
        if window != Window::named("mootool-settings") && self.updater.cancel_if_active() {
            self.save_error = tr(
                self.settings.language,
                "正在取消更新任务，完成后再关闭。",
                "Cancelling update task; close after it finishes.",
                "更新を中止中。完了までお待ちください。",
            )
            .into();
            return false;
        }
        if window != Window::named("mootool-settings") && self.http.cancel_if_active() {
            self.save_error = tr(
                self.settings.language,
                "正在取消网络任务，完成后再关闭。",
                "Cancelling network task; close again when done.",
                "通信処理を中止中。完了後に閉じてください。",
            )
            .into();
            return false;
        }
        if window != Window::named("mootool-settings")
            && let Some(task) = &self.backup_task
        {
            task.cancel();
            self.backup_message = tr(
                self.settings.language,
                "正在取消任务，完成后再关闭。",
                "Cancelling background task; close again when done.",
                "処理を中止中です。完了後に閉じてください。",
            )
            .into();
            self.save_error = self.backup_message.clone();
            return false;
        }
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
#[cfg(target_os = "macos")]
pub fn run_trial(stage: PathBuf, token: String) -> Result<(), Box<dyn std::error::Error>> {
    crate::services::update_runtime::trial_allowed().map_err(std::io::Error::other)?;
    let store = Store::standard()?;
    let trial = crate::services::update_runtime::Trial::begin(stage, token, &store)
        .map_err(std::io::Error::other)?;
    let mut app = Moo::new(store, false);
    if !app.load_error.is_empty() || app.settings_readonly || app.note_readonly {
        return Err("Updated workspace did not load safely".into());
    }
    app.trial_initial_tool = app.tool;
    app.tool = Tool::Home;
    app.trial = Some(trial);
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
pub fn run() -> Result<(), Box<dyn std::error::Error>> {
    let store = match Store::standard() {
        Ok(store) => store,
        Err(error) => {
            struct StartupError(String);
            impl App for StartupError {
                fn ui(&mut self, ui: &mut Ui<'_>) {
                    ui.column().fill().p(24).gap(12).children(|ui|{
                        ui.title("MooTool · 数据目录不可用 / Data folder unavailable");
                        ui.text(&self.0).muted();
                        ui.text("Existing data is protected. Close the other instance or check the directory.");
                        if ui.button("关闭 / Close").primary().clicked(){ui.close_window();}
                    });
                }
            }
            cpui::run(
                Options::new("MooTool CPUI").size(520, 230),
                StartupError(error.to_string()),
            )?;
            return Ok(());
        }
    };
    #[cfg(target_os = "macos")]
    if let Err(error) = crate::services::update_runtime::startup_maintenance(&store) {
        struct RecoveryNotice(String);
        impl App for RecoveryNotice {
            fn ui(&mut self, ui: &mut Ui<'_>) {
                ui.column().fill().p(24).gap(12).children(|ui| {
                    ui.title("MooTool · 更新恢复 / Update recovery");
                    ui.text(&self.0);
                    ui.text("Existing copies are protected. No workspace data will be written.");
                    if ui.button("关闭 / Close").primary().clicked() {
                        ui.quit();
                    }
                });
            }
        }
        cpui::run(
            Options::new("MooTool CPUI · Recovery").size(720, 320),
            RecoveryNotice(error),
        )?;
        return Ok(());
    }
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
    // An explicit isolated data root is required for the developer visual
    // acceptance switches. They never open or alter production data.
    let mut window_size = (1120, 740);
    if std::env::var_os("MOOTOOL_CPUI_DATA_DIR").is_some() {
        if let Some(name) = args.iter().find_map(|s| s.strip_prefix("--file-section=")) {
            app.files.set_preview_section(name);
        }
        if let Some(raw) = args.iter().find_map(|s| s.strip_prefix("--preview-size="))
            && let Some((w, h)) = raw.split_once('x')
            && let (Ok(w), Ok(h)) = (w.parse::<u32>(), h.parse::<u32>())
            && (820..=1800).contains(&w)
            && (580..=1100).contains(&h)
        {
            window_size = (w, h);
        }
    }
    let (light, dark) = themes(&app.settings);
    cpui::run(
        Options::new("MooTool Next CPUI")
            .size(window_size.0, window_size.1)
            .min_size(820, 580)
            .themes(light, dark)
            .appearance(appearance(app.settings.mode)),
        app,
    )?;
    Ok(())
}

#[cfg(test)]
mod p7_navigation_tests {
    use super::*;
    #[test]
    fn multilingual_discoverability_and_platform_labels() {
        for (query, tool) in [
            ("PDF", Tool::Files),
            ("二维码", Tool::Crypto),
            ("画像", Tool::Files),
            ("JSONPATH", Tool::Json),
            ("随手记", Tool::Note),
            ("クイックノート", Tool::Note),
            ("  BASE64  ", Tool::Encode),
            ("git", Tool::Git),
        ] {
            assert!(tool.search_matches(query), "{query}");
        }
        assert!(
            !TOOLS
                .into_iter()
                .any(|tool| tool.search_matches("nonexistent-synthetic-tool"))
        );
        assert_eq!(
            Tool::Screenshot.availability(Language::English).is_none(),
            cfg!(target_os = "macos")
        );
        assert_eq!(
            Tool::Ocr.availability(Language::English).is_none(),
            cfg!(target_os = "macos")
        );
        assert_eq!(
            Tool::Runtime.availability(Language::English).is_none(),
            cfg!(any(target_os = "macos", target_os = "linux"))
        );
        let icons: std::collections::HashSet<_> =
            TOOLS.into_iter().map(|tool| tool.icon().name()).collect();
        assert_eq!(icons.len(), TOOLS.len());
    }
}

#[cfg(all(test, target_os = "macos"))]
mod restart_gate_tests {
    use super::*;
    #[test]
    fn active_and_resident_json_sessions_block_restart() {
        let t = tempfile::tempdir().unwrap();
        let store = Store::open(t.path().join("fixture")).unwrap();
        let mut app = Moo::new(store, false);
        assert!(app.restart_json_clear());
        app.json.input = "unsaved input".into();
        assert!(!app.restart_json_clear());
        app.json.clear();
        app.json_documents.push((
            2,
            Work {
                input: String::new(),
                output: "unsaved result".into(),
                error: String::new(),
            },
            String::new(),
        ));
        assert!(!app.restart_json_clear());
        app.json_documents.clear();
        assert!(app.restart_json_clear());
    }
}
