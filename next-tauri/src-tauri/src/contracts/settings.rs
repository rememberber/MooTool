use std::collections::{BTreeMap, HashSet};

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

use super::shortcuts::validate_shortcut;

pub(crate) fn valid_git_remote(remote: &str) -> bool {
    const SCHEMES: [&str; 6] = ["https://", "http://", "ssh://", "git://", "git@", "file://"];
    remote.is_empty()
        || (remote.encode_utf16().take(2049).count() <= 2048
            && !remote.chars().any(char::is_control)
            && SCHEMES.iter().any(|scheme| {
                remote
                    .get(..scheme.len())
                    .is_some_and(|prefix| prefix.eq_ignore_ascii_case(scheme))
            }))
}

pub const SETTINGS_SCHEMA_VERSION: u32 = 13;
pub(crate) const MAX_PANE_LAYOUTS: usize = 64;
pub const MAX_CUSTOM_GROUPS: usize = 32;
pub const MAX_CUSTOM_GROUP_NAME: usize = 64;
pub const MAX_CUSTOM_GROUP_ID: usize = 80;

const PRODUCT_TOOL_IDS: [&str; 27] = [
    "quick-note",
    "text-diff",
    "reformat",
    "json",
    "config",
    "runtime",
    "protobuf",
    "variables",
    "http",
    "host",
    "network",
    "ua",
    "encode",
    "crypto",
    "regex",
    "cron",
    "qrcode",
    "timestamp",
    "message-board",
    "translation",
    "calculator",
    "color",
    "image",
    "pdf",
    "file-preview",
    "batch-rename",
    "system",
];

const fn default_true() -> bool {
    true
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Serialize)]
pub enum AppLanguage {
    #[default]
    #[serde(rename = "zh-CN")]
    SimplifiedChinese,
    #[serde(rename = "en-US")]
    English,
    #[serde(rename = "ja-JP")]
    Japanese,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum CloseBehavior {
    #[default]
    Ask,
    #[serde(alias = "minimizeToTray")]
    Hide,
    Quit,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ThemePreference {
    #[default]
    System,
    Light,
    Dark,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum WindowMaterial {
    Solid,
    Vibrancy,
    LiquidGlass,
    #[default]
    Auto,
}

// An unknown preference should fall back independently, without discarding
// unrelated settings. Keep the enum itself strict for product imports.
fn deserialize_preference<'de, D, T>(deserializer: D) -> Result<T, D::Error>
where
    D: Deserializer<'de>,
    T: serde::de::DeserializeOwned + Default,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(T::deserialize(value).unwrap_or_default())
}

fn deserialize_enabled<'de, D: Deserializer<'de>>(deserializer: D) -> Result<bool, D::Error> {
    Ok(serde_json::Value::deserialize(deserializer)?
        .as_bool()
        .unwrap_or(true))
}

fn deserialize_integer<'de, D, T, const MIN: u32, const MAX: u32, const FALLBACK: u32>(
    deserializer: D,
) -> Result<T, D::Error>
where
    D: Deserializer<'de>,
    T: TryFrom<u32>,
{
    let value = serde_json::Value::deserialize(deserializer)?
        .as_f64()
        .map(|number| number.round().clamp(MIN as f64, MAX as f64) as u32)
        .unwrap_or(FALLBACK);
    T::try_from(value).map_err(|_| serde::de::Error::custom("invalid preference range"))
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum InterfaceStyle {
    #[default]
    Modern,
    Quiet,
    Hero,
    Smartisan,
    MiuiV5,
    Claude,
}

fn default_interface_font_size() -> u8 {
    13
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum AccentColor {
    #[default]
    Blue,
    Indigo,
    Teal,
    Orange,
    Yellow,
    Coral,
    Green,
    Red,
    Purple,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum NavigationStyle {
    #[default]
    Classic,
    Card,
    Grouped,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct GeneralSettings {
    #[serde(deserialize_with = "deserialize_preference")]
    pub language: AppLanguage,
    pub launch_at_login: bool,
    #[serde(deserialize_with = "deserialize_preference")]
    pub close_behavior: CloseBehavior,
    #[serde(default = "default_true", deserialize_with = "deserialize_enabled")]
    pub auto_check_updates: bool,
    #[serde(default = "default_true", deserialize_with = "deserialize_enabled")]
    pub auto_download_updates: bool,
    pub start_maximized: bool,
    #[serde(default = "default_true")]
    pub tray_enabled: bool,
    #[serde(default = "default_true", deserialize_with = "deserialize_enabled")]
    pub escape_hides_window: bool,
    pub legacy_migration_hint_dismissed: bool,
}

impl Default for GeneralSettings {
    fn default() -> Self {
        Self {
            language: AppLanguage::default(),
            launch_at_login: false,
            close_behavior: CloseBehavior::default(),
            auto_check_updates: true,
            auto_download_updates: true,
            start_maximized: false,
            tray_enabled: true,
            escape_hides_window: true,
            legacy_migration_hint_dismissed: true,
        }
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AppearanceSettings {
    #[serde(deserialize_with = "deserialize_preference")]
    pub theme: ThemePreference,
    #[serde(deserialize_with = "deserialize_preference")]
    pub window_material: WindowMaterial,
    #[serde(deserialize_with = "deserialize_preference")]
    pub interface_style: InterfaceStyle,
    #[serde(default = "default_true", deserialize_with = "deserialize_enabled")]
    pub unified_background: bool,
    #[serde(deserialize_with = "deserialize_preference")]
    pub accent_color: AccentColor,
    #[serde(
        default = "default_interface_font_family",
        deserialize_with = "deserialize_interface_font_family"
    )]
    pub font_family: String,
    #[serde(
        default = "default_interface_font_size",
        deserialize_with = "deserialize_integer::<_, _, 12, 18, 13>"
    )]
    pub font_size: u8,
}

impl Default for AppearanceSettings {
    fn default() -> Self {
        Self {
            theme: ThemePreference::default(),
            window_material: WindowMaterial::default(),
            interface_style: InterfaceStyle::default(),
            unified_background: true,
            accent_color: AccentColor::default(),
            font_family: "system-ui".into(),
            font_size: default_interface_font_size(),
        }
    }
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct CustomToolGroup {
    pub id: String,
    pub name: String,
    pub tool_ids: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LayoutSettings {
    pub hide_navigation_titles: bool,
    pub navigation_style: NavigationStyle,
    pub compact_navigation: bool,
    pub show_separators: bool,
    pub custom_groups: Vec<CustomToolGroup>,
    pub pane_sizes: BTreeMap<String, Vec<f64>>,
    pub show_recent: bool,
    pub favorite_tool_ids: Vec<String>,
    pub hidden_navigation_tool_ids: Vec<String>,
}

#[derive(Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct LayoutSettingsFile {
    hide_navigation_titles: Option<bool>,
    sidebar_compact: Option<bool>,
    #[serde(deserialize_with = "deserialize_preference")]
    navigation_style: NavigationStyle,
    compact_navigation: bool,
    show_separators: bool,
    custom_groups: Value,
    #[serde(default, deserialize_with = "deserialize_pane_sizes")]
    pane_sizes: BTreeMap<String, Vec<f64>>,
    show_recent: bool,
    favorite_tool_ids: Value,
    hidden_navigation_tool_ids: Option<Value>,
    hidden_tools: Option<Value>,
}

impl Default for LayoutSettingsFile {
    fn default() -> Self {
        Self {
            hide_navigation_titles: None,
            sidebar_compact: None,
            navigation_style: NavigationStyle::default(),
            compact_navigation: false,
            show_separators: true,
            custom_groups: Value::Null,
            pane_sizes: BTreeMap::new(),
            show_recent: false,
            favorite_tool_ids: Value::Null,
            hidden_navigation_tool_ids: None,
            hidden_tools: None,
        }
    }
}

impl<'de> Deserialize<'de> for LayoutSettings {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let file = LayoutSettingsFile::deserialize(deserializer)?;
        Ok(Self {
            hide_navigation_titles: file
                .hide_navigation_titles
                .or(file.sidebar_compact)
                .unwrap_or(false),
            navigation_style: file.navigation_style,
            compact_navigation: file.compact_navigation,
            show_separators: file.show_separators,
            custom_groups: normalize_custom_groups(&file.custom_groups, known_tool),
            pane_sizes: file.pane_sizes,
            show_recent: file.show_recent,
            favorite_tool_ids: navigation_ids(&file.favorite_tool_ids, known_tool),
            hidden_navigation_tool_ids: navigation_ids(
                &file
                    .hidden_navigation_tool_ids
                    .or(file.hidden_tools)
                    .unwrap_or_default(),
                known_tool,
            ),
        })
    }
}

impl Default for LayoutSettings {
    fn default() -> Self {
        Self {
            hide_navigation_titles: false,
            navigation_style: NavigationStyle::default(),
            compact_navigation: false,
            show_separators: true,
            custom_groups: Vec::new(),
            pane_sizes: BTreeMap::new(),
            show_recent: false,
            favorite_tool_ids: Vec::new(),
            hidden_navigation_tool_ids: Vec::new(),
        }
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct EditorSettings {
    #[serde(
        rename = "softWrap",
        alias = "wordWrap",
        default = "default_true",
        deserialize_with = "deserialize_enabled"
    )]
    pub soft_wrap: bool,
    #[serde(
        rename = "jsonFontName",
        alias = "jsonFontFamily",
        default = "default_editor_font_name",
        deserialize_with = "deserialize_editor_font_name"
    )]
    pub json_font_name: String,
    #[serde(deserialize_with = "deserialize_integer::<_, _, 11, 24, 14>")]
    pub json_font_size: u8,
    #[serde(
        rename = "quickNoteFontName",
        alias = "quickNoteFontFamily",
        default = "default_editor_font_name",
        deserialize_with = "deserialize_editor_font_name"
    )]
    pub quick_note_font_name: String,
    #[serde(deserialize_with = "deserialize_integer::<_, _, 11, 24, 14>")]
    pub quick_note_font_size: u8,
    #[serde(deserialize_with = "deserialize_sql_dialect")]
    pub sql_dialect: String,
}

impl Default for EditorSettings {
    fn default() -> Self {
        Self {
            soft_wrap: true,
            json_font_name: "ui-monospace".into(),
            json_font_size: 14,
            quick_note_font_name: "ui-monospace".into(),
            quick_note_font_size: 14,
            sql_dialect: "Standard SQL".into(),
        }
    }
}

fn default_editor_font_name() -> String {
    "ui-monospace".into()
}

fn deserialize_editor_font_name<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(normalize_editor_font_name(
        value.as_str().unwrap_or_default(),
    ))
}

fn normalized_font_name(value: &str) -> String {
    let name: String = value.trim().chars().take(120).collect();
    if font_name_valid(&name) {
        name
    } else {
        String::new()
    }
}

pub(crate) fn normalize_editor_font_name(value: &str) -> String {
    let trimmed = normalized_font_name(value);
    match trimmed.as_str() {
        "" | "mono" => "ui-monospace".into(),
        "system" => "system-ui".into(),
        _ => trimmed,
    }
}

fn pane_size_key_valid(key: &str) -> bool {
    let count = key.chars().count();
    (1..=64).contains(&count)
        && key
            .chars()
            .all(|char| char.is_ascii_alphanumeric() || char == '-')
}

fn deserialize_pane_sizes<'de, D>(deserializer: D) -> Result<BTreeMap<String, Vec<f64>>, D::Error>
where
    D: Deserializer<'de>,
{
    Ok(normalize_pane_sizes(&serde_json::Value::deserialize(
        deserializer,
    )?))
}

pub(crate) fn normalize_pane_sizes(value: &serde_json::Value) -> BTreeMap<String, Vec<f64>> {
    let mut sizes = BTreeMap::new();
    let Some(object) = value.as_object() else {
        return sizes;
    };
    for (key, entry) in object.iter().take(MAX_PANE_LAYOUTS) {
        if !pane_size_key_valid(key) {
            continue;
        }
        let Some(list) = entry.as_array() else {
            continue;
        };
        if !(2..=4).contains(&list.len()) {
            continue;
        }
        let numbers: Vec<f64> = list.iter().filter_map(serde_json::Value::as_f64).collect();
        if numbers.len() != list.len()
            || numbers.iter().any(|size| !size.is_finite() || *size <= 0.0)
        {
            continue;
        }
        let total: f64 = numbers.iter().sum();
        let ratios: Vec<_> = numbers
            .iter()
            .map(|size| (size / total * 1_000_000.0).round() / 1_000_000.0)
            .collect();
        if ratios.iter().all(|ratio| *ratio > 0.0) {
            sizes.insert(key.clone(), ratios);
        }
    }
    sizes
}

fn default_interface_font_family() -> String {
    "system-ui".into()
}

fn deserialize_interface_font_family<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(normalize_interface_font_family(
        value.as_str().unwrap_or_default(),
    ))
}

pub(crate) fn normalize_interface_font_family(value: &str) -> String {
    let trimmed = normalized_font_name(value);
    match trimmed.as_str() {
        "" | "system" => "system-ui".into(),
        "mono" => "ui-monospace".into(),
        _ => trimmed,
    }
}

pub(crate) fn font_name_valid(value: &str) -> bool {
    !value.is_empty() && value.chars().count() <= 120 && !value.chars().any(char::is_control)
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkSettings {
    pub request_timeout_ms: u32,
    pub proxy_enabled: bool,
    pub proxy_host: String,
    pub proxy_port: String,
    pub proxy_username: String,
    pub translation_timeout_ms: u32,
}

#[derive(Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct NetworkSettingsFile {
    #[serde(deserialize_with = "deserialize_preference")]
    request_timeout_ms: Option<f64>,
    #[serde(deserialize_with = "deserialize_preference")]
    translation_timeout_ms: Option<f64>,
    #[serde(deserialize_with = "deserialize_preference")]
    timeout_seconds: Option<f64>,
    #[serde(deserialize_with = "deserialize_preference")]
    translation_timeout_seconds: Option<f64>,
    proxy_enabled: Option<bool>,
    proxy_mode: Option<String>,
    proxy_host: String,
    proxy_port: serde_json::Value,
    proxy_username: String,
}

impl Default for NetworkSettingsFile {
    fn default() -> Self {
        Self {
            request_timeout_ms: None,
            translation_timeout_ms: None,
            timeout_seconds: None,
            translation_timeout_seconds: None,
            proxy_enabled: None,
            proxy_mode: None,
            proxy_host: String::new(),
            proxy_port: serde_json::Value::String(String::new()),
            proxy_username: String::new(),
        }
    }
}

fn normalize_timeout_ms(milliseconds: Option<f64>, seconds: Option<f64>, default_ms: u32) -> u32 {
    milliseconds
        .or_else(|| seconds.map(|value| value * 1_000.0))
        .map(|value| value.round().clamp(1_000.0, 120_000.0) as u32)
        .unwrap_or(default_ms)
}

impl<'de> Deserialize<'de> for NetworkSettings {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let file = NetworkSettingsFile::deserialize(deserializer)?;
        let proxy_enabled = file
            .proxy_enabled
            .unwrap_or(file.proxy_mode.as_deref() == Some("manual"));
        let proxy_port = match file.proxy_port {
            serde_json::Value::String(text) => text.trim().chars().take(16).collect(),
            serde_json::Value::Number(number) if proxy_enabled || number.as_u64() != Some(8080) => {
                number.to_string()
            }
            _ => String::new(),
        };
        Ok(Self {
            request_timeout_ms: normalize_timeout_ms(
                file.request_timeout_ms,
                file.timeout_seconds,
                30_000,
            ),
            proxy_enabled,
            proxy_host: file.proxy_host,
            proxy_port,
            proxy_username: file.proxy_username,
            translation_timeout_ms: normalize_timeout_ms(
                file.translation_timeout_ms,
                file.translation_timeout_seconds,
                15_000,
            ),
        })
    }
}

impl Default for NetworkSettings {
    fn default() -> Self {
        Self {
            request_timeout_ms: 30_000,
            proxy_enabled: false,
            proxy_host: String::new(),
            proxy_port: String::new(),
            proxy_username: String::new(),
            translation_timeout_ms: 15_000,
        }
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct RuntimeSettings {
    pub java_path: String,
    pub groovy_path: String,
    pub python_path: String,
    pub node_path: String,
    pub environment: BTreeMap<String, String>,
    #[serde(deserialize_with = "deserialize_runtime_map")]
    pub drafts: BTreeMap<String, String>,
    #[serde(deserialize_with = "deserialize_runtime_map")]
    pub options: BTreeMap<String, RuntimeRunOptionSettings>,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct RuntimeRunOptionSettings {
    #[serde(
        rename = "arguments",
        alias = "argumentsText",
        deserialize_with = "deserialize_preference"
    )]
    pub arguments_text: String,
    #[serde(deserialize_with = "deserialize_preference")]
    pub working_directory: String,
}

fn deserialize_runtime_map<'de, D, T>(deserializer: D) -> Result<BTreeMap<String, T>, D::Error>
where
    D: Deserializer<'de>,
    T: serde::de::DeserializeOwned + Default,
{
    let mut value = serde_json::Value::deserialize(deserializer)?;
    Ok(runtime_keys()
        .map(|id| {
            let entry = value
                .get_mut(id)
                .map(serde_json::Value::take)
                .and_then(|item| T::deserialize(item).ok())
                .unwrap_or_default();
            (id.into(), entry)
        })
        .collect())
}

impl Default for RuntimeSettings {
    fn default() -> Self {
        Self {
            java_path: String::new(),
            groovy_path: String::new(),
            python_path: String::new(),
            node_path: String::new(),
            environment: BTreeMap::new(),
            drafts: runtime_keys()
                .map(|key| (key.into(), String::new()))
                .collect(),
            options: runtime_keys()
                .map(|key| (key.into(), RuntimeRunOptionSettings::default()))
                .collect(),
        }
    }
}

pub(crate) fn is_runtime_command_name(value: &str) -> bool {
    !value.is_empty() && !matches!(value, "." | "..") && !value.contains(['/', '\\', ':'])
}

pub const OPERATION_HISTORY_LIMIT: u16 = 500;

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct DataSettings {
    pub directory: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct VaultSettings {
    #[serde(default = "default_true")]
    pub auto_commit: bool,
    pub quick_note_path: String,
    pub json_path: String,
    pub root_directory: Option<String>,
    pub git_remote: String,
    pub git_username: String,
    #[serde(deserialize_with = "deserialize_integer::<_, _, 5, 3600, 30>")]
    pub auto_commit_idle_seconds: u32,
    #[serde(deserialize_with = "deserialize_integer::<_, _, 5, 3600, 120>")]
    pub auto_commit_inactive_seconds: u32,
    #[serde(deserialize_with = "deserialize_integer::<_, _, 0, 1440, 0>")]
    pub auto_pull_minutes: u32,
    pub hide_gitignored_files: bool,
    #[serde(deserialize_with = "deserialize_preference")]
    pub quick_note_tree_expand_mode: VaultTreeExpandMode,
    #[serde(deserialize_with = "deserialize_preference")]
    pub json_tree_expand_mode: VaultTreeExpandMode,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
#[derive(Default)]
pub enum VaultTreeExpandMode {
    #[default]
    ExpandAll,
    CollapseAll,
}

impl VaultSettings {
    pub fn json_vault_root(&self) -> Option<String> {
        let json_path = self.json_path.trim();
        if !json_path.is_empty() {
            return Some(json_path.to_string());
        }
        self.root_directory
            .as_ref()
            .map(|path| path.trim().to_string())
            .filter(|path| !path.is_empty())
    }

    pub fn resolved_json_vault(&self, data_directory: &std::path::Path) -> std::path::PathBuf {
        self.json_vault_root()
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| data_directory.join("json-vault"))
    }
}

fn vault_directory_valid(path: &str) -> bool {
    let path = path.trim();
    path.is_empty()
        || (path.len() <= 4_096
            && std::path::Path::new(path).is_absolute()
            && !path.chars().any(char::is_control))
}

impl Default for VaultSettings {
    fn default() -> Self {
        Self {
            auto_commit: true,
            quick_note_path: String::new(),
            json_path: String::new(),
            root_directory: None,
            git_remote: String::new(),
            git_username: String::new(),
            auto_commit_idle_seconds: 30,
            auto_commit_inactive_seconds: 120,
            auto_pull_minutes: 0,
            hide_gitignored_files: true,
            quick_note_tree_expand_mode: VaultTreeExpandMode::ExpandAll,
            json_tree_expand_mode: VaultTreeExpandMode::ExpandAll,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutSettings {
    pub search: String,
    pub settings: String,
    pub global_search_enabled: bool,
    pub global_search: String,
}

#[derive(Deserialize)]
#[serde(default, rename_all = "camelCase")]
#[derive(Default)]
struct ShortcutSettingsFile {
    search: Option<String>,
    settings: Option<String>,
    global_search_enabled: Option<bool>,
    global_search: Option<String>,
}

impl<'de> Deserialize<'de> for ShortcutSettings {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let file = ShortcutSettingsFile::deserialize(deserializer)?;
        let legacy_palette = file.global_search_enabled.is_none();
        let search = file.search.clone().unwrap_or_else(|| {
            if legacy_palette {
                file.global_search
                    .clone()
                    .unwrap_or_else(|| "CommandOrControl+K".into())
            } else {
                "CommandOrControl+K".into()
            }
        });
        Ok(Self {
            search,
            settings: file.settings.unwrap_or_else(|| "CommandOrControl+,".into()),
            global_search_enabled: file.global_search_enabled.unwrap_or(false),
            global_search: if legacy_palette {
                "CommandOrControl+Shift+Space".into()
            } else {
                file.global_search
                    .unwrap_or_else(|| "CommandOrControl+Shift+Space".into())
            },
        })
    }
}

impl Default for ShortcutSettings {
    fn default() -> Self {
        Self {
            search: "CommandOrControl+K".into(),
            settings: "CommandOrControl+,".into(),
            global_search_enabled: false,
            global_search: "CommandOrControl+Shift+Space".into(),
        }
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ToolSettings {
    #[serde(
        rename = "favorites",
        skip_serializing,
        deserialize_with = "deserialize_favorites"
    )]
    legacy_favorites: Vec<String>,
    #[serde(deserialize_with = "deserialize_recent_tools")]
    pub recent: Vec<String>,
    #[serde(deserialize_with = "deserialize_integer::<_, _, 120, 2000, 300>")]
    pub qr_code_size: u16,
    #[serde(deserialize_with = "deserialize_qr_correction")]
    pub qr_error_correction: String,
    #[serde(deserialize_with = "deserialize_integer::<_, _, 1, 4096, 16>")]
    pub random_string_length: u16,
    pub export_directory: String,
    #[serde(deserialize_with = "deserialize_preference")]
    pub translation_provider: String,
    #[serde(deserialize_with = "deserialize_preference")]
    pub translation_source_lang: String,
    #[serde(deserialize_with = "deserialize_preference")]
    pub translation_target_lang: String,
}

fn deserialize_qr_correction<'de, D: Deserializer<'de>>(
    deserializer: D,
) -> Result<String, D::Error> {
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(value
        .as_str()
        .filter(|level| matches!(*level, "L" | "M" | "Q" | "H"))
        .unwrap_or("M")
        .into())
}

fn known_tool(id: &str) -> Option<String> {
    PRODUCT_TOOL_IDS.contains(&id).then(|| id.to_owned())
}

fn navigation_ids(value: &Value, map_tool: fn(&str) -> Option<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter_map(map_tool)
        .filter(|id| seen.insert(id.clone()))
        .collect()
}

fn deserialize_favorites<'de, D: Deserializer<'de>>(
    deserializer: D,
) -> Result<Vec<String>, D::Error> {
    Ok(navigation_ids(
        &Value::deserialize(deserializer)?,
        known_tool,
    ))
}

fn deserialize_recent_tools<'de, D: Deserializer<'de>>(
    deserializer: D,
) -> Result<Vec<String>, D::Error> {
    let mut ids = deserialize_favorites(deserializer)?;
    ids.truncate(5);
    Ok(ids)
}

pub(crate) fn normalize_custom_groups(
    value: &Value,
    map_tool: fn(&str) -> Option<String>,
) -> Vec<CustomToolGroup> {
    let mut ids = HashSet::new();
    value
        .as_array()
        .into_iter()
        .flatten()
        .take(MAX_CUSTOM_GROUPS)
        .enumerate()
        .filter_map(|(index, group)| {
            let mut remaining = MAX_CUSTOM_GROUP_NAME;
            let name: String = group
                .get("name")?
                .as_str()?
                .trim()
                .chars()
                .take_while(|c| {
                    if c.len_utf16() > remaining {
                        return false;
                    }
                    remaining -= c.len_utf16();
                    true
                })
                .collect();
            let tool_ids = navigation_ids(group.get("toolIds")?, map_tool);
            if !valid_custom_group_name(&name) || tool_ids.is_empty() {
                return None;
            }
            let requested = group
                .get("id")
                .and_then(Value::as_str)
                .filter(|id| valid_custom_group_id(id))
                .map(str::to_owned)
                .unwrap_or_else(|| format!("custom-{}", index + 1));
            let mut id = requested.clone();
            let mut suffix = 2;
            while !ids.insert(id.clone()) {
                id = suffixed_group_id(&requested, suffix);
                suffix += 1;
            }
            Some(CustomToolGroup {
                id,
                name: name.trim_end().into(),
                tool_ids,
            })
        })
        .collect()
}

pub(crate) fn suffixed_group_id(base: &str, suffix: usize) -> String {
    // Valid IDs are ASCII. Leave room for the suffix even at the length limit.
    let ending = format!("-{suffix}");
    let prefix = base.len().min(MAX_CUSTOM_GROUP_ID - ending.len());
    format!("{}{ending}", &base[..prefix])
}

impl ToolSettings {
    pub(crate) fn normalize_translation(&mut self) {
        if !matches!(
            self.translation_provider.as_str(),
            "google" | "bing" | "deepl"
        ) {
            self.translation_provider = "google".into();
        }
        let (mut source, mut target) = super::translation::normalize_language_pair(
            &self.translation_source_lang,
            &self.translation_target_lang,
        );
        if self.translation_provider == "deepl" {
            if matches!(target.as_str(), "yue" | "wyw") {
                target = "en".into();
            }
            if matches!(source.as_str(), "yue" | "wyw") || source == target {
                source = "auto".into();
            }
        }
        self.translation_source_lang = source;
        self.translation_target_lang = target;
    }
}

impl Default for ToolSettings {
    fn default() -> Self {
        Self {
            legacy_favorites: Vec::new(),
            recent: Vec::new(),
            qr_code_size: 300,
            qr_error_correction: "M".into(),
            random_string_length: 16,
            export_directory: String::new(),
            translation_provider: "google".into(),
            translation_source_lang: "auto".into(),
            translation_target_lang: "zh-CN".into(),
        }
    }
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PrivacySettings {
    #[serde(deserialize_with = "deserialize_private_mode")]
    pub private_mode: bool,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AppSettings {
    pub schema_version: u32,
    pub revision: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub command_palette: Option<super::command_palette::CommandPaletteState>,
    pub general: GeneralSettings,
    pub privacy: PrivacySettings,
    pub appearance: AppearanceSettings,
    pub layout: LayoutSettings,
    pub editor: EditorSettings,
    pub network: NetworkSettings,
    pub runtime: RuntimeSettings,
    pub data: DataSettings,
    pub vault: VaultSettings,
    pub shortcuts: ShortcutSettings,
    pub tools: ToolSettings,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            schema_version: SETTINGS_SCHEMA_VERSION,
            revision: 0,
            command_palette: None,
            general: GeneralSettings::default(),
            privacy: PrivacySettings::default(),
            appearance: AppearanceSettings::default(),
            layout: LayoutSettings::default(),
            editor: EditorSettings::default(),
            network: NetworkSettings::default(),
            runtime: RuntimeSettings::default(),
            data: DataSettings::default(),
            vault: VaultSettings::default(),
            shortcuts: ShortcutSettings::default(),
            tools: ToolSettings::default(),
        }
    }
}

fn deserialize_private_mode<'de, D: Deserializer<'de>>(deserializer: D) -> Result<bool, D::Error> {
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(value.as_bool().unwrap_or(true))
}

fn deserialize_sql_dialect<'de, D: Deserializer<'de>>(deserializer: D) -> Result<String, D::Error> {
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(value
        .as_str()
        .filter(|dialect| sql_dialect_valid(dialect))
        .unwrap_or("Standard SQL")
        .into())
}

pub(crate) fn sql_dialect_valid(value: &str) -> bool {
    [
        "Standard SQL",
        "MySQL",
        "MariaDB",
        "PostgreSQL",
        "Oracle PL/SQL",
        "SQL Server Transact-SQL",
        "IBM DB2",
        "Couchbase N1QL",
        "Amazon Redshift",
        "Spark",
    ]
    .contains(&value)
}

impl AppSettings {
    pub(crate) fn migrate_favorites(&mut self) {
        let legacy = std::mem::take(&mut self.tools.legacy_favorites);
        if self.layout.favorite_tool_ids.is_empty() {
            self.layout.favorite_tool_ids = legacy;
        }
        let mut seen = HashSet::new();
        self.layout
            .favorite_tool_ids
            .retain(|id| PRODUCT_TOOL_IDS.contains(&id.as_str()) && seen.insert(id.clone()));
    }

    pub fn validate(&self) -> Result<(), String> {
        if self.schema_version != SETTINGS_SCHEMA_VERSION {
            return Err(format!(
                "unsupported settings schema {}, expected {}",
                self.schema_version, SETTINGS_SCHEMA_VERSION
            ));
        }
        if !(11..=24).contains(&self.editor.json_font_size)
            || !(11..=24).contains(&self.editor.quick_note_font_size)
        {
            return Err("tool editor font sizes must be between 11 and 24".into());
        }
        if !font_name_valid(&self.editor.json_font_name)
            || !font_name_valid(&self.editor.quick_note_font_name)
        {
            return Err("tool editor font name is invalid".into());
        }
        if !sql_dialect_valid(&self.editor.sql_dialect) {
            return Err("unsupported SQL dialect".into());
        }
        if !(1_000..=120_000).contains(&self.network.request_timeout_ms) {
            return Err("network timeout must be between 1000 and 120000 milliseconds".into());
        }
        if !(1_000..=120_000).contains(&self.network.translation_timeout_ms) {
            return Err("translation timeout must be between 1000 and 120000 milliseconds".into());
        }
        if self.network.proxy_port.chars().count() > 16
            || self.network.proxy_host.len() > 255
            || self.network.proxy_username.len() > 255
            || self.network.proxy_host.chars().any(char::is_control)
            || self.network.proxy_port.chars().any(char::is_control)
            || self.network.proxy_username.chars().any(char::is_control)
        {
            return Err("proxy settings are invalid".into());
        }
        if !font_name_valid(&self.appearance.font_family) {
            return Err("interface font family is invalid".into());
        }
        if !(12..=18).contains(&self.appearance.font_size) {
            return Err("interface font size must be between 12 and 18".into());
        }
        validate_custom_groups(&self.layout.custom_groups)?;
        validate_tool_ids(
            "hidden tools",
            &self.layout.hidden_navigation_tool_ids,
            PRODUCT_TOOL_IDS.len(),
        )?;
        if self
            .layout
            .hidden_navigation_tool_ids
            .iter()
            .any(|id| !PRODUCT_TOOL_IDS.contains(&id.as_str()))
        {
            return Err("hidden tools contains an unknown tool".into());
        }
        if self.layout.pane_sizes.len() > MAX_PANE_LAYOUTS
            || self.layout.pane_sizes.iter().any(|(key, sizes)| {
                !pane_size_key_valid(key)
                    || !(2..=4).contains(&sizes.len())
                    || sizes.iter().any(|size| !size.is_finite() || *size <= 0.0)
            })
        {
            return Err("pane sizes contain an invalid entry".into());
        }
        if !(5..=3600).contains(&self.vault.auto_commit_idle_seconds)
            || !(5..=3600).contains(&self.vault.auto_commit_inactive_seconds)
            || self.vault.auto_pull_minutes > 1440
        {
            return Err("vault git schedule is outside the supported range".into());
        }
        if !valid_git_remote(&self.vault.git_remote)
            || self.vault.git_username.encode_utf16().count() > 120
            || self.vault.git_username.chars().any(char::is_control)
        {
            return Err("vault git remote or username is invalid".into());
        }
        if !vault_directory_valid(&self.data.directory)
            || !vault_directory_valid(&self.vault.quick_note_path)
            || !vault_directory_valid(&self.vault.json_path)
            || self
                .vault
                .root_directory
                .as_ref()
                .is_some_and(|path| !vault_directory_valid(path))
        {
            return Err("vault root directory must be an absolute path".into());
        }
        validate_shortcut("search", &self.shortcuts.search)?;
        validate_shortcut("global search", &self.shortcuts.global_search)?;
        validate_shortcut("settings", &self.shortcuts.settings)?;
        if self
            .shortcuts
            .search
            .eq_ignore_ascii_case(&self.shortcuts.settings)
            || self
                .shortcuts
                .global_search
                .eq_ignore_ascii_case(&self.shortcuts.settings)
            || self
                .shortcuts
                .search
                .eq_ignore_ascii_case(&self.shortcuts.global_search)
        {
            return Err("search, global search, and settings shortcuts must be different".into());
        }
        for path in [
            &self.runtime.java_path,
            &self.runtime.groovy_path,
            &self.runtime.python_path,
            &self.runtime.node_path,
        ] {
            if path.len() > 4_096
                || path.chars().any(char::is_control)
                || (!path.is_empty()
                    && !std::path::Path::new(path).is_absolute()
                    && !is_runtime_command_name(path))
            {
                return Err("runtime paths must be empty, absolute paths, or command names".into());
            }
        }
        if self.runtime.environment.len() > 200
            || self.runtime.environment.iter().any(|(name, value)| {
                name.is_empty()
                    || name.len() > 128
                    || !name.bytes().enumerate().all(|(index, byte)| {
                        byte == b'_'
                            || byte.is_ascii_alphabetic()
                            || (index > 0 && byte.is_ascii_digit())
                    })
                    || value.len() > 16_384
                    || value.contains('\0')
            })
        {
            return Err("runtime environment overrides are invalid".into());
        }
        validate_runtime_persistence(&self.runtime)?;
        let mut seen = HashSet::new();
        if self
            .layout
            .favorite_tool_ids
            .iter()
            .any(|id| !PRODUCT_TOOL_IDS.contains(&id.as_str()) || !seen.insert(id))
        {
            return Err("favorites contains an unknown or duplicate tool".into());
        }
        validate_tool_ids("recent", &self.tools.recent, 20)?;
        validate_tool_defaults(&self.tools)?;
        Ok(())
    }
}

pub(crate) fn runtime_draft_valid(value: &str) -> bool {
    value.encode_utf16().count() <= 1024 * 1024
}

pub(crate) fn runtime_keys() -> impl Iterator<Item = &'static str> {
    ["java", "groovy", "python", "node"].into_iter()
}

fn validate_runtime_persistence(settings: &RuntimeSettings) -> Result<(), String> {
    let valid_keys = runtime_keys().collect::<HashSet<_>>();
    if settings.drafts.len() != valid_keys.len()
        || settings.options.len() != valid_keys.len()
        || settings
            .drafts
            .keys()
            .any(|key| !valid_keys.contains(key.as_str()))
        || settings
            .options
            .keys()
            .any(|key| !valid_keys.contains(key.as_str()))
        || settings
            .drafts
            .values()
            .any(|value| !runtime_draft_valid(value))
        || settings.options.values().any(|option| {
            option.arguments_text.len() > 8_192
                || option.working_directory.len() > 4_096
                || option.arguments_text.contains('\0')
                || option.working_directory.chars().any(char::is_control)
        })
    {
        return Err("runtime drafts or options are invalid".into());
    }
    Ok(())
}

fn validate_tool_defaults(settings: &ToolSettings) -> Result<(), String> {
    if !(120..=2_000).contains(&settings.qr_code_size)
        || !matches!(settings.qr_error_correction.as_str(), "L" | "M" | "Q" | "H")
        || !(1..=4_096).contains(&settings.random_string_length)
        || !matches!(
            settings.translation_provider.as_str(),
            "google" | "bing" | "deepl"
        )
        || settings.translation_source_lang.is_empty()
        || settings.translation_source_lang.len() > 32
        || settings.translation_target_lang.is_empty()
        || settings.translation_target_lang.len() > 32
        || settings.export_directory.len() > 4_096
        || settings.export_directory.chars().any(char::is_control)
    {
        return Err("tool defaults are invalid".into());
    }
    if !settings.export_directory.is_empty()
        && !std::path::Path::new(&settings.export_directory).is_absolute()
    {
        return Err("tool export directory must be empty or absolute".into());
    }
    Ok(())
}

fn validate_tool_ids(label: &str, ids: &[String], limit: usize) -> Result<(), String> {
    if ids.len() > limit {
        return Err(format!("{label} contains too many tool ids"));
    }
    if ids.iter().any(|id| {
        id.is_empty()
            || id.len() > 64
            || !id
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
    }) {
        return Err(format!("{label} contains an invalid tool id"));
    }
    Ok(())
}

pub(crate) fn valid_custom_group_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= MAX_CUSTOM_GROUP_ID
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

pub(crate) fn valid_custom_group_name(name: &str) -> bool {
    let name = name.trim();
    !name.is_empty()
        && name.encode_utf16().count() <= MAX_CUSTOM_GROUP_NAME
        && !name.chars().any(char::is_control)
}

fn validate_custom_groups(groups: &[CustomToolGroup]) -> Result<(), String> {
    if groups.len() > MAX_CUSTOM_GROUPS {
        return Err(format!(
            "custom groups cannot contain more than {MAX_CUSTOM_GROUPS} groups"
        ));
    }
    let mut group_ids = HashSet::new();
    for group in groups {
        if !valid_custom_group_id(&group.id) || !group_ids.insert(group.id.as_str()) {
            return Err("custom group id is invalid or duplicated".into());
        }
        if !valid_custom_group_name(&group.name) {
            return Err(format!(
                "custom group name must contain 1 to {MAX_CUSTOM_GROUP_NAME} safe characters"
            ));
        }
        if group.tool_ids.is_empty() || group.tool_ids.len() > PRODUCT_TOOL_IDS.len() {
            return Err(format!(
                "custom group must contain between 1 and {} tools",
                PRODUCT_TOOL_IDS.len()
            ));
        }
        let mut tool_ids = HashSet::new();
        if group.tool_ids.iter().any(|tool_id| {
            !PRODUCT_TOOL_IDS.contains(&tool_id.as_str()) || !tool_ids.insert(tool_id.as_str())
        }) {
            return Err("custom group contains an unknown or duplicated tool".into());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn window_material_preserves_preferences_and_defaults_legacy_settings() {
        for (input, expected) in [
            ("{}", "auto"),
            (r#"{"windowMaterial":"future"}"#, "auto"),
            (r#"{"windowMaterial":null}"#, "auto"),
            (r#"{"windowMaterial":42}"#, "auto"),
            (r#"{"windowMaterial":"solid"}"#, "solid"),
            (r#"{"windowMaterial":"vibrancy"}"#, "vibrancy"),
            (r#"{"windowMaterial":"liquid-glass"}"#, "liquid-glass"),
        ] {
            let settings: AppearanceSettings = serde_json::from_str(input).unwrap();
            assert_eq!(
                serde_json::to_value(settings).unwrap()["windowMaterial"],
                expected
            );
        }
    }

    #[test]
    fn defaults_cover_the_versioned_product_schema() {
        let settings = AppSettings::default();

        assert_eq!(settings.schema_version, SETTINGS_SCHEMA_VERSION);
        assert_eq!(settings.general.language, AppLanguage::SimplifiedChinese);
        assert!(settings.general.auto_check_updates);
        assert!(settings.general.escape_hides_window);
        assert_eq!(settings.appearance.theme, ThemePreference::System);
        assert_eq!(settings.appearance.interface_style, InterfaceStyle::Modern);
        assert!(settings.appearance.unified_background);
        assert_eq!(settings.appearance.font_size, 13);
        assert!(settings.layout.custom_groups.is_empty());
        assert_eq!(settings.layout.navigation_style, NavigationStyle::Classic);
        assert!(settings.layout.show_separators);
        assert!(!settings.layout.show_recent);
        assert!(settings.general.auto_download_updates);
        assert_eq!(settings.editor.json_font_size, 14);
        assert_eq!(settings.editor.quick_note_font_name, "ui-monospace");
        let legacy: EditorSettings =
            serde_json::from_str(r#"{"jsonFontFamily":"mono","quickNoteFontFamily":"system"}"#)
                .expect("editor");
        assert_eq!(legacy.json_font_name, "ui-monospace");
        assert_eq!(legacy.quick_note_font_name, "system-ui");
        let stored = serde_json::to_value(&legacy).expect("json");
        assert_eq!(stored["jsonFontName"], "ui-monospace");
        assert!(stored.get("jsonFontFamily").is_none());
        let panes: LayoutSettings = serde_json::from_str(
            r#"{"paneSizes":{"json":[200,600,200],"legacy":260,"../unsafe":[1,1]}}"#,
        )
        .expect("layout");
        assert_eq!(
            panes.pane_sizes.get("json").expect("json"),
            &vec![0.2, 0.6, 0.2]
        );
        assert!(!panes.pane_sizes.contains_key("legacy"));
        assert!(!panes.pane_sizes.contains_key("../unsafe"));
        let manual: NetworkSettings =
            serde_json::from_str(r#"{"proxyMode":"manual","proxyPort":7890}"#).expect("proxy");
        assert!(manual.proxy_enabled);
        assert_eq!(manual.proxy_port, "7890");
        let system: NetworkSettings =
            serde_json::from_str(r#"{"proxyMode":"system","proxyPort":8080}"#).expect("proxy");
        assert!(!system.proxy_enabled);
        assert_eq!(system.proxy_port, "");
        let stored_proxy = serde_json::to_value(NetworkSettings::default()).expect("proxy json");
        assert_eq!(stored_proxy["proxyEnabled"], false);
        assert_eq!(stored_proxy["proxyPort"], "");
        let interface_font: AppearanceSettings =
            serde_json::from_str(r#"{"fontFamily":"mono"}"#).expect("font");
        assert_eq!(interface_font.font_family, "ui-monospace");
        let system_font: AppearanceSettings =
            serde_json::from_str(r#"{"fontFamily":"system"}"#).expect("font");
        assert_eq!(system_font.font_family, "system-ui");
        assert_eq!(AppearanceSettings::default().font_family, "system-ui");
        let legacy_scale: AppearanceSettings =
            serde_json::from_str(r#"{"uiScale":90}"#).expect("scale");
        assert!(serde_json::to_value(legacy_scale).expect("appearance")["uiScale"].is_null());
        assert_eq!(settings.editor.quick_note_font_size, 14);
        assert_eq!(settings.network.translation_timeout_ms, 15_000);
        let legacy_timeout: NetworkSettings =
            serde_json::from_str(r#"{"timeoutSeconds":45,"translationTimeoutSeconds":20}"#)
                .expect("timeout");
        assert_eq!(legacy_timeout.request_timeout_ms, 45_000);
        assert_eq!(legacy_timeout.translation_timeout_ms, 20_000);
        let clamped_timeout: NetworkSettings =
            serde_json::from_str(r#"{"requestTimeoutMs":50,"translationTimeoutMs":999999}"#)
                .expect("timeout");
        assert_eq!(clamped_timeout.request_timeout_ms, 1_000);
        assert_eq!(clamped_timeout.translation_timeout_ms, 120_000);
        let legacy_layout: LayoutSettings =
            serde_json::from_str(r#"{"sidebarCompact":true,"hiddenTools":["json","missing"]}"#)
                .expect("layout");
        assert!(legacy_layout.hide_navigation_titles);
        assert_eq!(
            legacy_layout.hidden_navigation_tool_ids,
            vec!["json".to_string()]
        );
        let stored_layout = serde_json::to_value(LayoutSettings::default()).expect("layout json");
        assert_eq!(stored_layout["hideNavigationTitles"], false);
        assert!(stored_layout.get("density").is_none());
        assert!(stored_layout.get("sidebarCompact").is_none());
        assert!(stored_layout.get("showGroupTitles").is_none());
        assert!(stored_layout.get("hiddenNavigationToolIds").is_some());
        assert!(settings.editor.soft_wrap);
        let legacy_wrap: EditorSettings =
            serde_json::from_str(r#"{"wordWrap":false,"fontSize":18,"tabSize":8}"#)
                .expect("editor");
        assert!(!legacy_wrap.soft_wrap);
        let stored_editor = serde_json::to_value(EditorSettings::default()).expect("editor json");
        assert_eq!(stored_editor["softWrap"], true);
        assert!(stored_editor.get("wordWrap").is_none());
        assert!(stored_editor.get("fontSize").is_none());
        assert!(stored_editor.get("tabSize").is_none());
        let legacy_shortcuts: ShortcutSettings = serde_json::from_str(
            r#"{"globalSearch":"CommandOrControl+K","settings":"CommandOrControl+,"}"#,
        )
        .expect("shortcuts");
        assert_eq!(legacy_shortcuts.search, "CommandOrControl+K");
        assert!(!legacy_shortcuts.global_search_enabled);
        assert_eq!(
            legacy_shortcuts.global_search,
            "CommandOrControl+Shift+Space"
        );
        let stored_shortcuts =
            serde_json::to_value(ShortcutSettings::default()).expect("shortcuts json");
        assert_eq!(stored_shortcuts["search"], "CommandOrControl+K");
        assert_eq!(
            stored_shortcuts["globalSearch"],
            "CommandOrControl+Shift+Space"
        );
        assert_eq!(stored_shortcuts["globalSearchEnabled"], false);
        let legacy_data: DataSettings =
            serde_json::from_str(r#"{"historyLimit":42}"#).expect("data");
        let stored_data = serde_json::to_value(legacy_data).expect("data json");
        assert!(stored_data.get("historyLimit").is_none());
        assert_eq!(stored_data["directory"], "");
        assert!(
            serde_json::to_value(DataSettings::default())
                .expect("default data")
                .get("historyLimit")
                .is_none()
        );
        assert_eq!(
            settings.vault.quick_note_tree_expand_mode,
            VaultTreeExpandMode::ExpandAll
        );
        assert_eq!(
            settings.vault.json_tree_expand_mode,
            VaultTreeExpandMode::ExpandAll
        );
        assert!(settings.validate().is_ok());
    }

    #[test]
    fn rejects_values_outside_owned_ranges() {
        let mut settings = AppSettings::default();
        settings.editor.json_font_size = 40;
        assert_eq!(
            settings.validate(),
            Err("tool editor font sizes must be between 11 and 24".into())
        );

        settings.editor.json_font_size = 14;
        settings.tools.recent = vec!["../electron".into()];
        assert_eq!(
            settings.validate(),
            Err("recent contains an invalid tool id".into())
        );

        settings.tools.recent.clear();
        settings.layout.custom_groups = vec![CustomToolGroup {
            id: "daily".into(),
            name: "Daily".into(),
            tool_ids: vec!["calculator".into(), "unknown-tool".into()],
        }];
        assert_eq!(
            settings.validate(),
            Err("custom group contains an unknown or duplicated tool".into())
        );
    }

    #[test]
    fn restores_known_recent_tools_and_bounds_font_sizes_without_resetting_other_preferences() {
        let settings: AppSettings = serde_json::from_value(serde_json::json!({
            "appearance": {"fontSize": 18.8},
            "editor": {"jsonFontSize": 10, "quickNoteFontSize": 15.5, "softWrap": false},
            "tools": {"recent": ["home", "json", "json", null, "missing", "config", "http", "ua", "regex", "image"]}
        })).unwrap();
        assert_eq!(
            settings.tools.recent,
            ["json", "config", "http", "ua", "regex"]
        );
        assert_eq!(settings.appearance.font_size, 18);
        assert_eq!(settings.editor.json_font_size, 11);
        assert_eq!(settings.editor.quick_note_font_size, 16);
        assert!(!settings.editor.soft_wrap);
        let invalid: AppSettings = serde_json::from_value(serde_json::json!({
            "appearance": {"fontSize": null}, "editor": {"jsonFontSize": "16", "quickNoteFontSize": 250},
            "tools": {"recent": {}}
        })).unwrap();
        assert_eq!(invalid.appearance.font_size, 13);
        assert_eq!(invalid.editor.json_font_size, 14);
        assert_eq!(invalid.editor.quick_note_font_size, 24);
        assert!(invalid.tools.recent.is_empty());
    }

    #[test]
    fn rejects_malformed_or_conflicting_shortcuts() {
        let mut settings = AppSettings::default();
        settings.shortcuts.global_search = "K".into();
        assert_eq!(
            settings.validate(),
            Err("global search shortcut is invalid".into())
        );

        settings.shortcuts.global_search = "Control+Control+K".into();
        assert_eq!(
            settings.validate(),
            Err("global search shortcut has invalid modifiers".into())
        );

        settings.shortcuts.global_search = "Control+K".into();
        settings.shortcuts.settings = "control+k".into();
        assert_eq!(
            settings.validate(),
            Err("search, global search, and settings shortcuts must be different".into())
        );
    }

    #[test]
    fn recovers_custom_groups_without_colliding_or_splitting_unicode() {
        let id = "x".repeat(MAX_CUSTOM_GROUP_ID);
        let name = "组".repeat(63);
        let layout: LayoutSettings = serde_json::from_value(serde_json::json!({
            "customGroups": [
                {"id":id,"name":" One ", "toolIds":["http","json","http",null]},
                {"id":id,"name":format!("{name}😀"),"toolIds":["ua"]},
                {"id":"../invalid","name":"Three","toolIds":["missing","config"]},
                {"id":"custom-3","name":"Four","toolIds":["pdf"]},
                {"name":"Empty","toolIds":["unknown"]},
                {"name":"Bad\nName","toolIds":["pdf"]}
            ],
            "favoriteToolIds":["unknown","json","ua","json",false],
            "hiddenNavigationToolIds":["ua","ua",null,"home","json"]
        }))
        .unwrap();
        assert_eq!(layout.favorite_tool_ids, ["json", "ua"]);
        assert_eq!(layout.hidden_navigation_tool_ids, ["ua", "json"]);
        let groups = &layout.custom_groups;
        assert_eq!(groups.len(), 4);
        assert_eq!(groups[0].name, "One");
        assert_eq!(groups[0].tool_ids, ["http", "json"]);
        assert_eq!(groups[1].id, format!("{}-2", "x".repeat(78)));
        assert_eq!(groups[1].name, name);
        assert_eq!(groups[2].id, "custom-3");
        assert_eq!(groups[3].id, "custom-3-2");
        validate_custom_groups(groups).unwrap();
        let stored = serde_json::to_value(&layout).unwrap();
        assert_eq!(
            serde_json::from_value::<LayoutSettings>(stored).unwrap(),
            layout
        );
    }

    #[test]
    fn missing_escape_hides_window_stays_enabled() {
        let settings: GeneralSettings =
            serde_json::from_str(r#"{"language":"en-US"}"#).expect("settings");
        assert!(settings.escape_hides_window);
        let disabled: GeneralSettings =
            serde_json::from_str(r#"{"escapeHidesWindow":false}"#).expect("settings");
        assert!(!disabled.escape_hides_window);
        let hidden: GeneralSettings =
            serde_json::from_str(r#"{"closeBehavior":"minimizeToTray"}"#).expect("settings");
        assert_eq!(hidden.close_behavior, CloseBehavior::Hide);
        let stored = serde_json::to_string(&CloseBehavior::Hide).expect("json");
        assert_eq!(stored, "\"hide\"");
    }

    #[test]
    fn runtime_draft_limit_counts_utf16_units_instead_of_bytes() {
        let mut settings = RuntimeSettings::default();
        settings
            .drafts
            .insert("node".into(), "😀".repeat(512 * 1024));
        assert!(validate_runtime_persistence(&settings).is_ok());
        settings.drafts.get_mut("node").unwrap().push('中');
        assert!(validate_runtime_persistence(&settings).is_err());
    }

    #[test]
    fn runtime_arguments_keep_the_electron_field_name() {
        let legacy: RuntimeRunOptionSettings =
            serde_json::from_str(r#"{"argumentsText":"--old","workingDirectory":"/tmp"}"#)
                .expect("legacy option");
        assert_eq!(legacy.arguments_text, "--old");
        assert_eq!(legacy.working_directory, "/tmp");
        let stored = serde_json::to_value(&legacy).expect("json");
        assert_eq!(stored["arguments"], "--old");
        assert!(stored.get("argumentsText").is_none());
        let current: RuntimeRunOptionSettings =
            serde_json::from_str(r#"{"arguments":"--new"}"#).expect("current option");
        assert_eq!(current.arguments_text, "--new");
    }

    #[test]
    fn runtime_settings_read_legacy_fields_and_accept_command_names() {
        let mut settings: AppSettings =
            serde_json::from_str(r#"{"runtime":{"autoDetect":false,"nodePath":"node-custom"}}"#)
                .unwrap();
        assert!(settings.validate().is_ok());
        let stored = serde_json::to_value(&settings.runtime).unwrap();
        assert_eq!(stored["nodePath"], "node-custom");
        assert!(stored.get("autoDetect").is_none());
        settings.runtime.node_path = "./node-custom".into();
        assert!(settings.validate().is_err());
    }

    #[test]
    fn json_vault_path_keeps_the_existing_root_until_a_separate_path_is_saved() {
        let mut vault = VaultSettings::default();
        assert_eq!(vault.json_vault_root(), None);
        vault.root_directory = Some("/vault/json".into());
        assert_eq!(vault.json_vault_root().as_deref(), Some("/vault/json"));
        vault.json_path = "/vault/notes".into();
        assert_eq!(vault.json_vault_root().as_deref(), Some("/vault/notes"));
        assert_eq!(
            VaultSettings::default().resolved_json_vault(std::path::Path::new("/data")),
            std::path::PathBuf::from("/data/json-vault")
        );
        let restored: VaultSettings =
            serde_json::from_str(r#"{"rootDirectory":"/old/json"}"#).expect("vault");
        assert!(restored.auto_commit);
        let disabled: VaultSettings =
            serde_json::from_str(r#"{"autoCommit":false}"#).expect("vault");
        assert!(!disabled.auto_commit);
        assert_eq!(restored.quick_note_path, "");
        assert_eq!(restored.json_vault_root().as_deref(), Some("/old/json"));
    }
}
