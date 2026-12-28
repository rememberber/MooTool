use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs::{self, File},
    io::Read,
    path::{Component, Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use rusqlite::{Connection, OpenFlags};
use serde::Deserialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use tauri::{Emitter, Manager};

use crate::{
    contracts::{
        backup::QuickNoteBackup,
        command_palette::CommandPaletteState,
        error::{AppError, AppResult},
        image::ImageAssetSummary,
        local_data::{
            HostProfile, OperationHistory, QuickNote, TranslationHistory, TranslationWord,
        },
        product_import::{
            ProductImportCounts, ProductImportLocations, ProductImportPreview, ProductImportResult,
            ProductImportSource, ProductImportStatus,
        },
        settings::{
            AccentColor, AppLanguage, AppSettings, CloseBehavior, CustomToolGroup, InterfaceStyle,
            MAX_CUSTOM_GROUPS, MAX_PANE_LAYOUTS, NavigationStyle, OPERATION_HISTORY_LIMIT,
            ThemePreference, VaultTreeExpandMode, WindowMaterial, font_name_valid,
            normalize_custom_groups, normalize_editor_font_name, normalize_interface_font_family,
            normalize_pane_sizes, runtime_draft_valid, runtime_keys, sql_dialect_valid,
            suffixed_group_id,
        },
        shortcuts::{host_platform, is_fixed_menu_shortcut, normalize_shortcut},
        translation::{TranslationProvider, language_code, normalize_language_pair},
        vault::{VaultChangedEvent, VaultSelections},
    },
    repositories::{
        local_data::{LocalDataRepository, ProductImportRecords, database_import, tool_draft},
        settings::SettingsRepository,
        vault::{VAULT_CHANGED_EVENT, VaultRepository},
    },
};

mod electron_paths;
mod json_vault;
mod quick_notes;
mod workspace;

const MAX_DATABASE_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const MAX_JAVA_SETTINGS_BYTES: u64 = 2 * 1024 * 1024;
const MAX_IMAGE_BYTES: u64 = 20 * 1024 * 1024;
const MAX_TOTAL_FILE_BYTES: u64 = 1024 * 1024 * 1024;
const MAX_FILES: usize = 5_000;

#[derive(Debug)]
struct SourceFile {
    source: PathBuf,
    relative: PathBuf,
}

#[derive(Debug)]
struct SourceImage {
    source: PathBuf,
    preferred_name: String,
    mime_type: String,
    width: u32,
    height: u32,
    size_bytes: usize,
}

#[derive(Default)]
struct InstalledImportFiles {
    image_paths: Vec<PathBuf>,
    image_assets: Vec<ImageAssetSummary>,
    vault_path: Option<PathBuf>,
    quick_notes: quick_notes::InstalledNotes,
}

impl InstalledImportFiles {
    fn cleanup(&self) {
        cleanup_import_files(&self.image_paths, self.vault_path.as_deref());
        self.quick_notes.cleanup();
    }
}

#[derive(Debug, Default)]
struct SafeSettingsPatch {
    language: Option<AppLanguage>,
    auto_check_updates: Option<bool>,
    theme: Option<ThemePreference>,
    accent_color: Option<AccentColor>,
    interface_style: Option<InterfaceStyle>,
    window_material: Option<WindowMaterial>,
    font_family: Option<String>,
    font_size: Option<u8>,
    unified_background: Option<bool>,
    hide_navigation_titles: Option<bool>,
    navigation_style: Option<NavigationStyle>,
    compact_navigation: Option<bool>,
    show_separators: Option<bool>,
    show_recent: Option<bool>,
    tool_preferences: ToolPreferences,
    translation_preferences: TranslationPreferences,
    desktop_preferences: DesktopPreferences,
    automation_preferences: AutomationPreferences,
    interaction_preferences: InteractionPreferences,
    runtime_drafts: RuntimeDrafts,
    hidden_navigation_tool_ids: Option<Vec<String>>,
    custom_groups: Vec<CustomToolGroup>,
    editor_font_size: Option<u8>,
    workspace: WorkspacePreferences,
    vault_auto_commit: Option<bool>,
}

#[derive(Debug, Default, PartialEq)]
struct DesktopPreferences {
    start_maximized: Option<bool>,
    escape_hides_window: Option<bool>,
    hide_gitignored_files: Option<bool>,
    request_timeout_ms: Option<u32>,
}

fn electron_timeout(settings: &Value, key: &str) -> Option<u32> {
    json_value(settings, &["network", key])?
        .as_f64()
        .map(|value| value.round().clamp(1_000.0, 120_000.0) as u32)
}

impl DesktopPreferences {
    fn from_electron(settings: &Value) -> Self {
        Self {
            start_maximized: json_bool(settings, &["general", "startMaximized"]),
            escape_hides_window: json_bool(settings, &["general", "escapeHidesWindow"]),
            hide_gitignored_files: json_bool(settings, &["vault", "hideGitignoredFiles"]),
            request_timeout_ms: electron_timeout(settings, "requestTimeoutMs"),
        }
    }

    fn apply(&self, settings: &mut AppSettings) {
        if let Some(value) = self.start_maximized {
            settings.general.start_maximized = value;
        }
        if let Some(value) = self.escape_hides_window {
            settings.general.escape_hides_window = value;
        }
        if let Some(value) = self.hide_gitignored_files {
            settings.vault.hide_gitignored_files = value;
        }
        if let Some(value) = self.request_timeout_ms {
            settings.network.request_timeout_ms = value;
        }
    }
}

#[derive(Debug, Default, PartialEq)]
struct InteractionPreferences {
    tray_enabled: Option<bool>,
    close_behavior: Option<CloseBehavior>,
    search: Option<String>,
    settings: Option<String>,
}

impl InteractionPreferences {
    fn from_electron(settings: &Value) -> Self {
        let shortcut = |key| {
            json_string(settings, &["shortcuts", key])
                .map(str::trim)
                .filter(|value| normalize_shortcut(value, host_platform()).is_some())
                .map(str::to_owned)
        };
        Self {
            tray_enabled: json_bool(settings, &["general", "trayEnabled"]),
            close_behavior: json_value(settings, &["general", "closeBehavior"])
                .and_then(|value| CloseBehavior::deserialize(value).ok()),
            search: shortcut("search"),
            settings: shortcut("settings"),
        }
    }

    fn shortcuts_conflict(&self, settings: &AppSettings) -> bool {
        let current = &settings.shortcuts;
        let normalize = |s: &str| {
            normalize_shortcut(s, host_platform()).unwrap_or_else(|| s.to_ascii_lowercase())
        };
        let search = normalize(self.search.as_ref().unwrap_or(&current.search));
        let preferences = normalize(self.settings.as_ref().unwrap_or(&current.settings));
        let global = normalize(&current.global_search);
        search == preferences
            || search == global
            || preferences == global
            || is_fixed_menu_shortcut(&search, host_platform())
            || is_fixed_menu_shortcut(&preferences, host_platform())
    }

    fn apply(&self, settings: &mut AppSettings) {
        if let Some(value) = self.tray_enabled {
            settings.general.tray_enabled = value;
        }
        if let Some(value) = self.close_behavior {
            settings.general.close_behavior = value;
        }
        // Apply the pair together so swapping two accelerators is valid. Never
        // replace a system-wide binding or enable it from another installation.
        if !self.shortcuts_conflict(settings) {
            if let Some(value) = &self.search {
                settings.shortcuts.search.clone_from(value);
            }
            if let Some(value) = &self.settings {
                settings.shortcuts.settings.clone_from(value);
            }
        }
    }
}

// Only migrate local scheduling preferences. Enabling a pull would access
// the destination Vault's remote, which may be unrelated to the source.
#[derive(Debug, Default, PartialEq)]
struct AutomationPreferences {
    auto_download_updates: Option<bool>,
    auto_commit_idle_seconds: Option<u32>,
    auto_commit_inactive_seconds: Option<u32>,
}

impl AutomationPreferences {
    fn from_electron(settings: &Value) -> Self {
        let seconds = |key| {
            json_value(settings, &["vault", key])?
                .as_f64()
                .map(|value| value.round().clamp(5.0, 3600.0) as u32)
        };
        Self {
            auto_download_updates: json_bool(settings, &["general", "autoDownloadUpdates"]),
            auto_commit_idle_seconds: seconds("autoCommitIdleSeconds"),
            auto_commit_inactive_seconds: seconds("autoCommitInactiveSeconds"),
        }
    }

    fn apply(&self, settings: &mut AppSettings) {
        if let Some(value) = self.auto_download_updates {
            settings.general.auto_download_updates = value;
        }
        if let Some(value) = self.auto_commit_idle_seconds {
            settings.vault.auto_commit_idle_seconds = value;
        }
        if let Some(value) = self.auto_commit_inactive_seconds {
            settings.vault.auto_commit_inactive_seconds = value;
        }
    }
}

#[derive(Debug, Default)]
struct RuntimeDrafts {
    valid: BTreeMap<&'static str, String>,
    invalid: usize,
}

impl RuntimeDrafts {
    fn from_electron(settings: &Value) -> Self {
        let mut drafts = Self::default();
        for id in runtime_keys() {
            match json_value(settings, &["runtime", "drafts", id]) {
                None => (),
                Some(Value::String(text)) if text.is_empty() => (),
                Some(Value::String(text)) if runtime_draft_valid(text) => {
                    drafts.valid.insert(id, text.clone());
                }
                Some(_) => drafts.invalid += 1,
            }
        }
        drafts
    }

    fn count(&self) -> usize {
        self.valid.len() + self.invalid
    }

    // Only fill empty editors. Executables, environment and run options stay local.
    fn merge(self, settings: &mut AppSettings) -> usize {
        let mut imported = 0;
        for (id, text) in self.valid {
            if let Some(local) = settings.runtime.drafts.get_mut(id)
                && local.is_empty()
            {
                *local = text;
                imported += 1;
            }
        }
        imported
    }
}

#[derive(Debug, Default, PartialEq)]
struct TranslationPreferences {
    provider: Option<String>,
    source: Option<&'static str>,
    target: Option<&'static str>,
    timeout_ms: Option<u32>,
}

impl TranslationPreferences {
    fn from_electron(settings: &Value) -> Self {
        let language = |key| json_string(settings, &["tools", key]).and_then(language_code);
        Self {
            provider: json_string(settings, &["tools", "translationProvider"])
                .filter(|value| matches!(*value, "google" | "bing" | "deepl"))
                .map(str::to_owned),
            source: language("translationSourceLang"),
            target: language("translationTargetLang").filter(|value| *value != "auto"),
            timeout_ms: electron_timeout(settings, "translationTimeoutMs"),
        }
    }

    fn apply(&self, settings: &mut AppSettings) {
        if let Some(provider) = &self.provider {
            settings.tools.translation_provider.clone_from(provider);
        }
        if let Some(source) = self.source {
            settings.tools.translation_source_lang = source.into();
        }
        if let Some(target) = self.target {
            settings.tools.translation_target_lang = target.into();
        }
        if let Some(timeout_ms) = self.timeout_ms {
            settings.network.translation_timeout_ms = timeout_ms;
        }
        settings.tools.normalize_translation();
    }
}

#[derive(Debug, Default, PartialEq)]
struct ToolPreferences {
    favorite_tool_ids: Vec<String>,
    command_palette: CommandPaletteState,
    qr_code_size: Option<u16>,
    qr_error_correction: Option<String>,
    random_string_length: Option<u16>,
}

impl ToolPreferences {
    fn from_electron(document: &Value, settings: &Value) -> Self {
        let number = |key| json_u64(settings, &["tools", key]).and_then(|n| u16::try_from(n).ok());
        Self {
            favorite_tool_ids: json_string_array(settings, &["layout", "favoriteToolIds"])
                .map(map_electron_navigation_tools)
                .unwrap_or_default(),
            command_palette: CommandPaletteState::from(document["commandPalette"].clone()),
            qr_code_size: number("qrCodeSize").filter(|value| (120..=2000).contains(value)),
            qr_error_correction: json_string(settings, &["tools", "qrErrorCorrection"])
                .filter(|value| matches!(*value, "L" | "M" | "Q" | "H"))
                .map(str::to_owned),
            random_string_length: number("randomStringLength")
                .filter(|value| (1..=4096).contains(value)),
        }
    }

    fn apply(&self, settings: &mut AppSettings) {
        for id in &self.favorite_tool_ids {
            if !settings.layout.favorite_tool_ids.contains(id) {
                settings.layout.favorite_tool_ids.push(id.clone());
            }
        }
        if self.command_palette != CommandPaletteState::default() {
            settings
                .command_palette
                .get_or_insert_default()
                .append_missing(&self.command_palette);
        }
        if let Some(size) = self.qr_code_size {
            settings.tools.qr_code_size = size;
        }
        if let Some(level) = &self.qr_error_correction {
            settings.tools.qr_error_correction.clone_from(level);
        }
        if let Some(length) = self.random_string_length {
            settings.tools.random_string_length = length;
        }
    }
}

// Only import presentation preferences. Local paths, credentials, active
// documents and the current tool belong to the running Tauri workspace.
#[derive(Debug, Default, PartialEq)]
struct WorkspacePreferences {
    pane_sizes: BTreeMap<String, Vec<f64>>,
    recent: Vec<String>,
    json_font_name: Option<String>,
    quick_note_font_name: Option<String>,
    quick_note_font_size: Option<u8>,
    sql_dialect: Option<String>,
    soft_wrap: Option<bool>,
    quick_note_tree: Option<VaultTreeExpandMode>,
    json_tree: Option<VaultTreeExpandMode>,
}

fn electron_pane_count(key: &str) -> Option<usize> {
    match key {
        "config-convert"
        | "config-validate"
        | "crypto-base"
        | "crypto-symmetric"
        | "encode-panes"
        | "json-three-pane"
        | "protobuf-wire"
        | "protobuf-convert"
        | "quick-note-tree-replace" => Some(3),
        "calculator-panels"
        | "color-board"
        | "cron-builder"
        | "crypto-asymmetric-data"
        | "crypto-key-pair"
        | "host-workspace"
        | "http-workspace"
        | "image-library"
        | "json-two-pane"
        | "network-workspace"
        | "protobuf-json"
        | "qrcode-generate"
        | "qrcode-recognize"
        | "quick-note-editor-preview"
        | "quick-note-tree-no-replace"
        | "quick-note-no-tree-replace"
        | "reformat-file"
        | "regex-test"
        | "runtime-editor-output"
        | "settings-page"
        | "text-diff"
        | "translation-editor"
        | "translation-words"
        | "ua-parser" => Some(2),
        _ => None,
    }
}

impl WorkspacePreferences {
    fn from_electron(document: &Value, settings: &Value) -> Self {
        let editor_font = |name: &str, legacy: &str| {
            json_string(settings, &["editor", name])
                .or_else(|| json_string(settings, &["editor", legacy]))
                .map(str::trim)
                .filter(|name| font_name_valid(name))
                .map(normalize_editor_font_name)
        };
        let tree_mode = |key: &str| {
            json_value(settings, &["vault", key])
                .and_then(|value| VaultTreeExpandMode::deserialize(value).ok())
        };
        let recent = json_string_array(document, &["workspace", "recentToolIds"])
            .map(map_electron_navigation_tools)
            .unwrap_or_default();
        let mut pane_sizes = json_value(settings, &["layout", "paneSizes"])
            .map(normalize_pane_sizes)
            .unwrap_or_default();
        pane_sizes.retain(|key, sizes| electron_pane_count(key) == Some(sizes.len()));
        Self {
            pane_sizes,
            recent: recent.into_iter().take(5).collect(),
            json_font_name: editor_font("jsonFontName", "jsonFontFamily"),
            quick_note_font_name: editor_font("quickNoteFontName", "quickNoteFontFamily"),
            quick_note_font_size: json_u64(settings, &["editor", "quickNoteFontSize"])
                .and_then(import_editor_size),
            sql_dialect: json_string(settings, &["editor", "sqlDialect"])
                .filter(|value| sql_dialect_valid(value))
                .map(str::to_owned),
            soft_wrap: json_bool(settings, &["editor", "softWrap"])
                .or_else(|| json_bool(settings, &["editor", "wordWrap"])),
            quick_note_tree: tree_mode("quickNoteTreeExpandMode"),
            json_tree: tree_mode("jsonTreeExpandMode"),
        }
    }

    fn apply(&self, settings: &mut AppSettings) {
        let panes = &mut settings.layout.pane_sizes;
        for (key, sizes) in &self.pane_sizes {
            if panes.len() < MAX_PANE_LAYOUTS || panes.contains_key(key) {
                panes.insert(key.clone(), sizes.clone());
            }
        }
        if !self.recent.is_empty() {
            let mut recent = self.recent.clone();
            for id in &settings.tools.recent {
                if recent.len() == 5 {
                    break;
                }
                if !recent.contains(id) {
                    recent.push(id.clone());
                }
            }
            settings.tools.recent = recent;
        }
        if let Some(name) = &self.json_font_name {
            settings.editor.json_font_name.clone_from(name);
        }
        if let Some(name) = &self.quick_note_font_name {
            settings.editor.quick_note_font_name.clone_from(name);
        }
        if let Some(size) = self.quick_note_font_size {
            settings.editor.quick_note_font_size = size;
        }
        if let Some(dialect) = &self.sql_dialect {
            settings.editor.sql_dialect.clone_from(dialect);
        }
        if let Some(wrap) = self.soft_wrap {
            settings.editor.soft_wrap = wrap;
        }
        if let Some(mode) = self.quick_note_tree {
            settings.vault.quick_note_tree_expand_mode = mode;
        }
        if let Some(mode) = self.json_tree {
            settings.vault.json_tree_expand_mode = mode;
        }
    }
}

impl SafeSettingsPatch {
    fn preferences_are_empty(&self) -> bool {
        self.language.is_none()
            && self.auto_check_updates.is_none()
            && self.theme.is_none()
            && self.accent_color.is_none()
            && self.interface_style.is_none()
            && self.window_material.is_none()
            && self.font_family.is_none()
            && self.font_size.is_none()
            && self.unified_background.is_none()
            && self.hide_navigation_titles.is_none()
            && self.navigation_style.is_none()
            && self.compact_navigation.is_none()
            && self.show_separators.is_none()
            && self.show_recent.is_none()
            && self.tool_preferences == ToolPreferences::default()
            && self.translation_preferences == TranslationPreferences::default()
            && self.desktop_preferences == DesktopPreferences::default()
            && self.automation_preferences == AutomationPreferences::default()
            && self.interaction_preferences == InteractionPreferences::default()
            && self.hidden_navigation_tool_ids.is_none()
            && self.editor_font_size.is_none()
            && self.workspace == WorkspacePreferences::default()
            && self.vault_auto_commit.is_none()
    }

    fn apply(&self, settings: &mut AppSettings) {
        if let Some(value) = self.language {
            settings.general.language = value;
        }
        if let Some(value) = self.auto_check_updates {
            settings.general.auto_check_updates = value;
        }
        if let Some(value) = self.theme {
            settings.appearance.theme = value;
        }
        if let Some(value) = self.accent_color {
            settings.appearance.accent_color = value;
        }
        if let Some(value) = self.interface_style {
            settings.appearance.interface_style = value;
        }
        if let Some(value) = self.window_material {
            settings.appearance.window_material = value;
        }
        if let Some(value) = &self.font_family {
            settings.appearance.font_family.clone_from(value);
        }
        if let Some(value) = self.font_size {
            settings.appearance.font_size = value;
        }
        if let Some(value) = self.unified_background {
            settings.appearance.unified_background = value;
        }
        if let Some(value) = self.hide_navigation_titles {
            settings.layout.hide_navigation_titles = value;
        }
        if let Some(value) = self.navigation_style {
            settings.layout.navigation_style = value;
        }
        if let Some(value) = self.compact_navigation {
            settings.layout.compact_navigation = value;
        }
        if let Some(value) = self.show_separators {
            settings.layout.show_separators = value;
        }
        if let Some(value) = self.show_recent {
            settings.layout.show_recent = value;
        }
        if let Some(value) = self.hidden_navigation_tool_ids.clone() {
            settings.layout.hidden_navigation_tool_ids = value;
        }
        self.tool_preferences.apply(settings);
        self.translation_preferences.apply(settings);
        self.desktop_preferences.apply(settings);
        self.automation_preferences.apply(settings);
        self.interaction_preferences.apply(settings);
        self.workspace.apply(settings);
        if let Some(value) = self.editor_font_size {
            settings.editor.json_font_size = value;
        }
        if let Some(value) = self.vault_auto_commit {
            settings.vault.auto_commit = value;
        }
    }
}

struct ScannedSource {
    preview: ProductImportPreview,
    source_paths: [PathBuf; 5],
    records: ProductImportRecords,
    settings_patch: SafeSettingsPatch,
    json_vault: json_vault::VaultSource,
    images: Vec<SourceImage>,
    quick_notes: quick_notes::NotesSource,
}

#[tauri::command]
pub fn get_default_java_import_directory(app: tauri::AppHandle) -> AppResult<String> {
    let home = app
        .path()
        .home_dir()
        .map_err(|error| format!("failed to locate the Java data directory: {error}"))?;
    Ok(home.join(".MooTool").to_string_lossy().into_owned())
}

#[tauri::command]
pub fn get_electron_import_locations(
    source_directory: String,
) -> AppResult<Option<ProductImportLocations>> {
    let root = resolve_source_root(&source_directory)?;
    let file = root.join("mootool-next.json");
    let contents = read_import_settings(&file, super::backup::MAX_SETTINGS_BYTES)?;
    Ok(electron_paths::configured(
        &root,
        &file,
        contents.as_deref(),
    )?)
}

#[tauri::command]
pub fn preview_product_import(
    app: tauri::AppHandle,
    local_data: tauri::State<'_, LocalDataRepository>,
    source_product: ProductImportSource,
    source_directory: String,
    electron_locations: Option<ProductImportLocations>,
) -> AppResult<ProductImportPreview> {
    Ok(scan_product_source(
        &app,
        &local_data,
        source_product,
        &source_directory,
        electron_locations.as_ref(),
    )?
    .preview)
}

#[tauri::command]
pub fn run_product_import(
    app: tauri::AppHandle,
    local_data: tauri::State<'_, LocalDataRepository>,
    expected_target: String,
    source_product: ProductImportSource,
    source_directory: String,
    expected_fingerprint: String,
    electron_locations: Option<ProductImportLocations>,
) -> AppResult<ProductImportResult> {
    let settings = app.state::<SettingsRepository>();
    let vault = app.state::<VaultRepository>();
    let mut source = scan_product_source(
        &app,
        &local_data,
        source_product,
        &source_directory,
        electron_locations.as_ref(),
    )?;
    if !is_valid_fingerprint(&expected_fingerprint)
        || source.preview.fingerprint != expected_fingerprint
    {
        return Err(AppError::new(
            "product_import_source_changed",
            "The selected source changed after preview; scan it again before importing",
            true,
        ));
    }
    let target = source
        .preview
        .target
        .as_ref()
        .ok_or("missing import destination")?;
    let check_target = || -> AppResult<()> {
        if expected_target != target.confirmation || current_target(&app, &local_data)? != *target {
            return Err(AppError::new(
                "product_import_target_changed",
                "The destination changed after preview. Scan the source again.",
                true,
            ));
        }
        Ok(())
    };
    check_target()?;
    if source.preview.already_imported {
        return Err(AppError::new(
            "product_import_duplicate",
            "This source snapshot was already imported into MooTool Next Tauri",
            false,
        ));
    }

    let app_data = import_data_root(&app)?;
    fs::create_dir_all(&app_data)
        .map_err(|error| format!("failed to initialize Tauri data directory: {error}"))?;
    let timestamp = now_millis();
    let report_path = prepare_import_report(&app_data, timestamp, &source.preview)?;
    let backup = super::backup::create_internal_backup(
        &app,
        &local_data,
        &settings,
        &vault,
        &app_data.join("migration-backups"),
    )?;

    let _library = super::images::lock_library()?;
    check_target()?;
    let image_library = super::settings::images_directory(&app, &settings.snapshot())?;
    let mut installed = install_images(&image_library, &source.images, &local_data)?;
    if !source.json_vault.is_empty() {
        let result = (|| {
            let root = independent_import_destination(&vault.root()?, &source.source_paths)?;
            json_vault::install(
                &root,
                &source.json_vault,
                source_product,
                source.records.database.source_connection(),
            )
        })();
        match result {
            Ok(path) => installed.vault_path = Some(path),
            Err(error) => {
                installed.cleanup();
                return Err(error.into());
            }
        }
    }
    if !source.quick_notes.is_empty() || !source.records.quick_notes.is_empty() {
        let result = (|| {
            let root = super::quick_note_files::vault_root(&app, &settings.snapshot())?;
            let root = independent_import_destination(&root, &source.source_paths)?;
            quick_notes::install(
                &root,
                &source.quick_notes,
                &source.records.quick_notes,
                source_product,
            )
        })();
        match result {
            Ok(notes) => installed.quick_notes = notes,
            Err(error) => {
                installed.cleanup();
                return Err(error.into());
            }
        }
        let note_count = source.records.quick_notes.len() + source.quick_notes.notes.len();
        source.records.quick_note_files = QuickNoteBackup {
            note_count,
            directory_count: source.quick_notes.folders.len(),
            file_count: note_count + source.quick_notes.attachments.len(),
        };
        source.records.quick_notes.clear();
    }
    source.records.images.extend(installed.image_assets.clone());

    let previous_settings = settings.snapshot();
    let mut next_settings = previous_settings.clone();
    source.settings_patch.apply(&mut next_settings);
    let preferences_changed = next_settings != previous_settings;
    let added_groups = merge_custom_groups(
        &mut next_settings.layout.custom_groups,
        &source.settings_patch.custom_groups,
    );
    source.records.imported_runtime_drafts = source
        .settings_patch
        .runtime_drafts
        .merge(&mut next_settings);
    let settings_changed =
        preferences_changed || added_groups > 0 || source.records.imported_runtime_drafts > 0;
    let saved_settings = if settings_changed {
        match settings.restore(next_settings) {
            Ok(saved) => Some(saved),
            Err(error) => {
                installed.cleanup();
                return Err(error.into());
            }
        }
    } else {
        None
    };

    let import_result = local_data.import_product_records(
        source_product.id(),
        &source.preview.source_directory,
        &source.preview.fingerprint,
        source.records,
        OPERATION_HISTORY_LIMIT,
        timestamp,
    );
    let (mut imported, mut skipped) = match import_result {
        Ok(result) => result,
        Err(error) => {
            if settings_changed {
                let _ = settings.restore(previous_settings);
            }
            installed.cleanup();
            return Err(error.into());
        }
    };
    let imported_files = workspace::remember_import(
        &settings.active_files,
        &target.locations,
        &source.preview.active_files,
        installed.vault_path.as_deref(),
        installed.quick_notes.directory.as_deref(),
    );
    drop(_library);
    imported.settings = usize::from(preferences_changed);
    imported.custom_groups = added_groups;
    skipped.settings = source
        .preview
        .items
        .settings
        .saturating_sub(imported.settings);
    skipped.custom_groups = source
        .preview
        .items
        .custom_groups
        .saturating_sub(imported.custom_groups);

    if let Some(saved) = saved_settings.as_ref() {
        if let Err(error) = app.emit(super::settings::SETTINGS_CHANGED_EVENT, saved) {
            tracing::warn!(error = %error, "import completed but settings event could not be emitted");
        }
        if let Err(error) = super::desktop::sync_desktop_preferences(&app, saved) {
            tracing::warn!(%error, "import completed but desktop menu synchronization failed");
        }
        super::global_shortcut::sync_global_shortcut(&app, saved);
    }
    if let Err(error) = app.emit(
        super::local_data::LOCAL_DATA_CHANGED_EVENT,
        "product-import",
    ) {
        tracing::warn!(error = %error, "import completed but local-data event could not be emitted");
    }
    if imported.operation_history > 0
        && let Err(error) = app.emit(super::history::HISTORY_CHANGED_EVENT, ())
    {
        tracing::warn!(%error, "import completed but operation history event could not be emitted");
    }
    if installed.vault_path.is_some()
        && let Err(error) = app.emit(
            VAULT_CHANGED_EVENT,
            VaultChangedEvent {
                reason: "import".into(),
            },
        )
    {
        tracing::warn!(error = %error, "import completed but JSON Vault event could not be emitted");
    }

    if let Err(error) = write_import_report(
        &report_path,
        &source.preview,
        &imported,
        &skipped,
        &backup.backup_path,
        installed.vault_path.as_deref(),
        installed.quick_notes.directory.as_deref(),
    ) {
        tracing::warn!(
            error = %crate::contracts::error::redact_for_log(&error),
            "import completed but migration report could not be finalized"
        );
    }
    tracing::info!(
        source.product = source_product.id(),
        source.fingerprint = %source.preview.fingerprint,
        imported.total = imported.total(),
        "Imported data from another MooTool product line"
    );
    Ok(ProductImportResult {
        imported_files,
        preview: source.preview,
        imported,
        skipped,
        backup_path: backup.backup_path,
        report_path: report_path.display().to_string(),
        imported_vault_path: installed.vault_path.map(|path| path.display().to_string()),
        imported_quick_note_path: installed
            .quick_notes
            .directory
            .map(|path| path.display().to_string()),
    })
}

pub(super) fn current_target(
    app: &tauri::AppHandle,
    local_data: &LocalDataRepository,
) -> Result<crate::contracts::product_import::ProductImportTarget, String> {
    let settings = app.state::<SettingsRepository>().snapshot();
    let data = super::settings::data_directory(app, &settings)?;
    let json = app
        .state::<VaultRepository>()
        .configured_root()?
        .unwrap_or_else(|| settings.vault.resolved_json_vault(&data));
    workspace::target(
        ProductImportLocations {
            database: super::settings::database_file(app, &settings)?
                .display()
                .to_string(),
            quick_notes: super::quick_note_files::vault_root(app, &settings)?
                .display()
                .to_string(),
            json_vault: json.display().to_string(),
            images: data.join("images").display().to_string(),
        },
        &local_data.workspace()?.key,
    )
}

fn scan_product_source(
    app: &tauri::AppHandle,
    local_data: &LocalDataRepository,
    source_product: ProductImportSource,
    requested_directory: &str,
    electron_locations: Option<&ProductImportLocations>,
) -> Result<ScannedSource, String> {
    let root = resolve_source_root(requested_directory)?;
    let target = current_target(app, local_data)?;
    let settings = app.state::<SettingsRepository>().snapshot();
    let data = super::settings::data_directory(app, &settings)?;
    let mut destinations = vec![
        import_data_root(app)?,
        settings.vault.resolved_json_vault(&data),
        super::quick_note_files::vault_root(app, &settings)?,
        data,
    ];
    if let Some(root) = app.state::<VaultRepository>().configured_root()? {
        destinations.push(root);
    }
    let home = app.path().home_dir().ok();
    let mut scan = scan_with_locations(
        &root,
        local_data,
        source_product,
        home.as_deref(),
        &destinations,
        electron_locations,
    )?;
    if target != current_target(app, local_data)? {
        return Err("Import destination changed while scanning".into());
    }
    scan.preview.target = Some(target);
    let interaction = &scan.settings_patch.interaction_preferences;
    if (interaction.search.is_some() || interaction.settings.is_some())
        && interaction.shortcuts_conflict(&settings)
    {
        scan.preview.warnings.push("shortcutConflict".into());
    }
    Ok(scan)
}

#[cfg(test)]
fn scan_resolved_source(
    root: &Path,
    local_data: &LocalDataRepository,
    source_product: ProductImportSource,
    home: Option<&Path>,
    destinations: &[PathBuf],
) -> Result<ScannedSource, String> {
    scan_with_locations(root, local_data, source_product, home, destinations, None)
}

fn scan_with_locations(
    root: &Path,
    local_data: &LocalDataRepository,
    source_product: ProductImportSource,
    home: Option<&Path>,
    destinations: &[PathBuf],
    electron_locations: Option<&ProductImportLocations>,
) -> Result<ScannedSource, String> {
    if electron_locations.is_some() && source_product != ProductImportSource::NextElectron {
        return Err("Electron locations require an Electron source".into());
    }
    independent_imports(destinations, &[root.to_path_buf()])?;
    let settings_path = match source_product {
        ProductImportSource::Java => root.join("config").join("config.setting"),
        ProductImportSource::NextElectron => {
            electron_source_file(root, "config", "mootool-next.json")?
        }
    };
    let settings_limit = match source_product {
        ProductImportSource::Java => MAX_JAVA_SETTINGS_BYTES,
        ProductImportSource::NextElectron => super::backup::MAX_SETTINGS_BYTES,
    };
    let settings_bytes = read_import_settings(&settings_path, settings_limit)?;
    let settings_found = settings_bytes.is_some();
    let java_settings = settings_bytes
        .as_deref()
        .filter(|_| source_product == ProductImportSource::Java)
        .map(|bytes| parse_sectioned_settings(&String::from_utf8_lossy(bytes)))
        .unwrap_or_default();
    let [database_path, quick_note_root, vault_root, image_root] =
        match (source_product, electron_locations) {
            (ProductImportSource::Java, _) => [
                java_source_directory(root, home, &java_settings, "func.advanced.dbFilePath", "")?
                    .join("MooTool.db"),
                java_source_directory(
                    root,
                    home,
                    &java_settings,
                    "func.quickNote.quickNoteVaultPath",
                    "quick-notes",
                )?,
                java_source_directory(
                    root,
                    home,
                    &java_settings,
                    "func.jsonBeauty.jsonBeautyVaultPath",
                    "json-beauty",
                )?,
                root.join("images"),
            ],
            (ProductImportSource::NextElectron, Some(approved)) => electron_paths::approved_paths(
                root,
                &settings_path,
                settings_bytes.as_deref(),
                approved,
            )?,
            (ProductImportSource::NextElectron, None) => [
                electron_source_file(root, "database", "MooToolNext.db")?,
                root.join("quick-notes"),
                root.join("json-vault"),
                root.join("images"),
            ],
        };
    let source_paths = [
        root.to_path_buf(),
        database_path,
        quick_note_root,
        vault_root,
        image_root,
    ];
    let [_, database_path, quick_note_root, vault_root, image_root] = &source_paths;
    independent_imports(destinations, &source_paths[1..])?;
    let source_locations = ProductImportLocations {
        database: database_path.display().to_string(),
        quick_notes: quick_note_root.display().to_string(),
        json_vault: vault_root.display().to_string(),
        images: image_root.display().to_string(),
    };
    let has_database_migration_marker = |root: &Path| {
        source_product == ProductImportSource::Java
            && root
                .join(".migrated-from-db")
                .symlink_metadata()
                .is_ok_and(|entry| entry.is_file())
    };
    let exclude_database_notes = has_database_migration_marker(quick_note_root);
    let exclude_database_json = has_database_migration_marker(vault_root);
    let database_found = validate_optional_file(database_path, MAX_DATABASE_BYTES)?;
    let database_wal_path = sqlite_sidecar_path(database_path, "-wal");
    let database_wal_found =
        database_found && validate_optional_file(&database_wal_path, MAX_DATABASE_BYTES)?;
    let mut quick_notes = quick_notes::scan(quick_note_root)?;
    let mut json_vault = json_vault::scan(vault_root, source_product)?;
    let image_files = collect_files(
        image_root,
        &["png", "jpg", "jpeg", "webp", "gif", "bmp"],
        MAX_IMAGE_BYTES,
    )?;
    if !database_found
        && !settings_found
        && quick_notes.is_empty()
        && json_vault.is_empty()
        && image_files.is_empty()
    {
        return Err(format!(
            "No {} data was found in the selected directory",
            source_product.id()
        ));
    }

    let mut fingerprint_files = Vec::new();
    if database_found {
        fingerprint_files.push(SourceFile {
            source: database_path.clone(),
            relative: PathBuf::from("database"),
        });
    }
    if database_wal_found {
        fingerprint_files.push(SourceFile {
            source: database_wal_path.clone(),
            relative: PathBuf::from("database-wal"),
        });
    }
    if settings_found {
        fingerprint_files.push(SourceFile {
            source: settings_path.clone(),
            relative: PathBuf::from("settings"),
        });
    }
    fingerprint_files.extend(
        quick_notes
            .notes
            .iter()
            .filter(|file| quick_notes::was_legacy_note(file))
            .map(|file| categorized_source_file("quick-notes", file)),
    );
    fingerprint_files.extend(
        json_vault
            .files
            .iter()
            .map(|file| categorized_source_file("json-vault", file)),
    );
    // Keep the original fingerprints as fallbacks for snapshots imported before BMP support.
    let (bmp_files, other_images): (Vec<_>, Vec<_>) = image_files
        .iter()
        .map(|file| categorized_source_file("images", file))
        .partition(|file| {
            file.relative
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("bmp"))
        });
    fingerprint_files.extend(other_images);
    let legacy_fingerprint = source_fingerprint(source_product, &fingerprint_files)?;
    fingerprint_files.extend(
        quick_notes
            .notes
            .iter()
            .filter(|file| !quick_notes::was_legacy_note(file))
            .chain(&quick_notes.attachments)
            .map(|file| categorized_source_file("quick-notes", file)),
    );
    let files_fingerprint = source_fingerprint(source_product, &fingerprint_files)?;
    let note_fingerprint = fingerprint_with_folders(
        files_fingerprint.clone(),
        &quick_notes.folders,
        b"\0quick-note-folder\0",
    );
    let folder_fingerprint = fingerprint_with_folders(
        note_fingerprint.clone(),
        &json_vault.folders,
        b"\0json-vault-folder\0",
    );
    let quick_note_migration_fingerprint = if exclude_database_notes {
        fingerprint_with_folders(
            folder_fingerprint.clone(),
            &[PathBuf::from(".migrated-from-db")],
            b"\0java-quick-note-migrated\0",
        )
    } else {
        folder_fingerprint.clone()
    };
    let pre_bmp_fingerprint = if exclude_database_json {
        fingerprint_with_folders(
            quick_note_migration_fingerprint.clone(),
            &[PathBuf::from(".migrated-from-db")],
            b"\0java-json-vault-migrated\0",
        )
    } else {
        quick_note_migration_fingerprint.clone()
    };
    let bmp_fingerprint = source_fingerprint(source_product, &bmp_files)?;
    let fingerprint = if bmp_files.is_empty() {
        pre_bmp_fingerprint.clone()
    } else {
        hex_digest(&Sha256::digest(format!(
            "{pre_bmp_fingerprint}:bmp:{bmp_fingerprint}"
        )))
    };
    let base_time = now_millis();
    let mut records = if database_found {
        scan_database(
            database_path,
            source_product,
            &fingerprint,
            base_time,
            exclude_database_notes,
        )?
    } else {
        ProductImportRecords::default()
    };
    if let Some(connection) = records.database.source_connection() {
        records.tool_drafts = tool_draft::scan(connection, source_product, &java_settings)?;
    }
    if source_product == ProductImportSource::Java
        && !exclude_database_json
        && let Some(connection) = records.database.source_connection()
    {
        json_vault.scan_java_database(connection)?;
    }
    let mut images = scan_images(&image_files)?;
    let mut active_files = VaultSelections::default();
    let mut settings_patch = if let Some(bytes) = &settings_bytes {
        match source_product {
            ProductImportSource::Java => parse_java_settings(&java_settings),
            ProductImportSource::NextElectron => {
                let document: Value = serde_json::from_slice(bytes)
                    .map_err(|error| format!("Electron settings JSON is invalid: {error}"))?;
                active_files = workspace::electron_selection(
                    &document,
                    &source_locations,
                    settings_path == root.join("config/mootool-next.json"),
                    &json_vault.files,
                    &quick_notes.notes,
                );
                electron_settings_patch(&document)?
            }
        }
    } else {
        SafeSettingsPatch::default()
    };
    if source_fingerprint(source_product, &fingerprint_files)? != files_fingerprint
        || (!bmp_files.is_empty()
            && source_fingerprint(source_product, &bmp_files)? != bmp_fingerprint)
        || read_import_settings(&settings_path, settings_limit)? != settings_bytes
        || validate_optional_file(database_path, MAX_DATABASE_BYTES)? != database_found
        || (database_found && validate_optional_file(&database_wal_path, MAX_DATABASE_BYTES)?)
            != database_wal_found
        || has_database_migration_marker(quick_note_root) != exclude_database_notes
        || has_database_migration_marker(vault_root) != exclude_database_json
    {
        return Err(
            "source changed while it was being scanned; try again after closing the source product"
                .into(),
        );
    }
    let (previous, status) = prior_product_import(
        local_data,
        &[
            &fingerprint,
            &pre_bmp_fingerprint,
            &quick_note_migration_fingerprint,
            &folder_fingerprint,
            &note_fingerprint,
            &legacy_fingerprint,
        ],
    )?;
    let repair_preferences = settings_patch.tool_preferences != ToolPreferences::default()
        && matches!(
            status,
            ProductImportStatus::Imported {
                tool_preferences: false,
                ..
            }
        );
    let repair_translation = settings_patch.translation_preferences
        != TranslationPreferences::default()
        && matches!(
            status,
            ProductImportStatus::Imported {
                translation_preferences: false,
                ..
            }
        );
    let repair_desktop = settings_patch.desktop_preferences != DesktopPreferences::default()
        && matches!(
            status,
            ProductImportStatus::Imported {
                desktop_preferences: false,
                ..
            }
        );
    let repair_interaction = settings_patch.interaction_preferences
        != InteractionPreferences::default()
        && matches!(
            status,
            ProductImportStatus::Imported {
                interaction_preferences: false,
                ..
            }
        );
    let repair_automation = settings_patch.automation_preferences
        != AutomationPreferences::default()
        && matches!(
            status,
            ProductImportStatus::Imported {
                automation_preferences: false,
                ..
            }
        );
    let repair_runtime = settings_patch.runtime_drafts.count() > 0
        && matches!(
            status,
            ProductImportStatus::Imported {
                runtime_drafts: false,
                ..
            }
        );
    let repair_bmp = !bmp_files.is_empty() && previous != fingerprint;
    let has_http = records.database.has_http();
    let has_notes = !quick_notes.is_empty() || !records.quick_notes.is_empty();
    let java_conversions = records.database.java_conversion_history_count();
    let has_history = records.database.tool_history_count() > java_conversions;
    let has_favorites = records.database.has_favorites();
    let (
        repair_http,
        repair_notes,
        repair_history,
        repair_drafts,
        repair_favorites,
        repair_vault,
        repair_java_json,
        repair_conversions,
    ) = match status {
        ProductImportStatus::New => (false, false, false, false, false, false, false, false),
        ProductImportStatus::Imported {
            http,
            quick_note_files,
            tool_history,
            tool_drafts,
            tool_favorites,
            json_vault: vault_imported,
            java_database_json,
            java_conversion_history,
            ..
        } => (
            has_http && !http,
            has_notes && !quick_note_files,
            has_history && !tool_history,
            !records.tool_drafts.is_empty() && !tool_drafts,
            has_favorites && !tool_favorites,
            json_vault.has_files() && !vault_imported,
            !json_vault.database_documents.is_empty() && !java_database_json,
            java_conversions > 0 && !java_conversion_history,
        ),
    };
    let repair = repair_http
        || repair_notes
        || repair_history
        || repair_drafts
        || repair_favorites
        || repair_vault
        || repair_java_json
        || repair_conversions
        || repair_bmp
        || repair_preferences
        || repair_translation
        || repair_desktop
        || repair_interaction
        || repair_automation
        || repair_runtime;
    if repair {
        records.database.keep(
            repair_http,
            repair_history,
            repair_favorites,
            repair_conversions,
        );
        records = ProductImportRecords {
            database: records.database,
            tool_drafts: if repair_drafts {
                records.tool_drafts
            } else {
                Vec::new()
            },
            quick_notes: if repair_notes {
                records.quick_notes
            } else {
                Vec::new()
            },
            repair_from: Some(previous.to_string()),
            ..ProductImportRecords::default()
        };
        if !repair_notes {
            active_files.quick_note = None;
            quick_notes = quick_notes::NotesSource::default();
        }
        images.retain(|image| repair_bmp && image.mime_type == "image/bmp");
        if !repair_vault {
            active_files.json = None;
            json_vault.files.clear();
            json_vault.folders.clear();
        }
        if !repair_java_json {
            json_vault.database_documents.clear();
        }
        settings_patch = SafeSettingsPatch {
            interaction_preferences: if repair_interaction {
                settings_patch.interaction_preferences
            } else {
                InteractionPreferences::default()
            },
            automation_preferences: if repair_automation {
                settings_patch.automation_preferences
            } else {
                AutomationPreferences::default()
            },
            desktop_preferences: if repair_desktop {
                settings_patch.desktop_preferences
            } else {
                DesktopPreferences::default()
            },
            runtime_drafts: if repair_runtime {
                settings_patch.runtime_drafts
            } else {
                RuntimeDrafts::default()
            },
            translation_preferences: if repair_translation {
                settings_patch.translation_preferences
            } else {
                TranslationPreferences::default()
            },
            tool_preferences: if repair_preferences {
                settings_patch.tool_preferences
            } else {
                ToolPreferences::default()
            },
            ..Default::default()
        };
    }

    records.interaction_preferences =
        settings_patch.interaction_preferences != InteractionPreferences::default();
    records.automation_preferences =
        settings_patch.automation_preferences != AutomationPreferences::default();
    records.desktop_preferences =
        settings_patch.desktop_preferences != DesktopPreferences::default();
    records.runtime_drafts = settings_patch.runtime_drafts.count();
    records.translation_preferences =
        settings_patch.translation_preferences != TranslationPreferences::default();
    records.tool_preferences = settings_patch.tool_preferences != ToolPreferences::default();
    records.vault_files = json_vault.files.len();
    records.vault_folders = json_vault.folders.len();
    records.java_database_json_files = json_vault.database_documents.len();
    let mut counts = records.counts();
    counts.quick_notes += quick_notes.notes.len();
    counts.quick_note_folders = quick_notes.folders.len();
    counts.quick_note_attachments = quick_notes.attachments.len();
    counts.images = images.len();
    counts.settings = usize::from(!settings_patch.preferences_are_empty());
    counts.custom_groups = settings_patch.custom_groups.len();
    if counts.total() > 25_000 {
        return Err("source contains too many importable records".into());
    }
    let mut warnings = vec!["secretsSkipped".into(), "sourceRemainsReadOnly".into()];
    if records.interaction_preferences {
        warnings.push("interactionPreferences".into());
    }
    if records.automation_preferences {
        warnings.push("automationPreferences".into());
    }
    if records.desktop_preferences {
        warnings.push("desktopPreferences".into());
    }
    if !settings_patch.runtime_drafts.valid.is_empty() {
        warnings.push("runtimeDrafts".into());
    }
    if settings_patch.runtime_drafts.invalid > 0 {
        warnings.push("invalidRuntimeDraft".into());
    }
    if records.translation_preferences {
        warnings.push("translationPreferences".into());
    }
    if settings_patch.workspace != WorkspacePreferences::default() || records.tool_preferences {
        warnings.push("workspacePreferences".into());
    }
    if !database_found {
        warnings.push("databaseNotFound".into());
    }
    if electron_locations.is_some() {
        for (directory, warning) in [
            (quick_note_root, "quickNotesNotFound"),
            (vault_root, "jsonVaultNotFound"),
            (image_root, "imagesNotFound"),
        ] {
            if !directory.is_dir() {
                warnings.push(warning.into());
            }
        }
    }
    if !settings_found {
        warnings.push("settingsNotFound".into());
    }
    if records
        .tool_drafts
        .iter()
        .any(|draft| draft.value.is_none())
    {
        warnings.push("invalidToolDraft".into());
    }
    if records.database.has_http() {
        warnings.push("httpContents".into());
    }
    if repair {
        warnings.push("missingDataOnly".into());
    }
    let already_imported = status != ProductImportStatus::New && !repair;
    let source_directory = root.display().to_string();
    let total_items = counts.total();
    Ok(ScannedSource {
        preview: ProductImportPreview {
            source_product,
            source_directory,
            source_locations: Some(source_locations),
            target: None,
            active_files,
            fingerprint,
            database_found,
            settings_found,
            already_imported,
            items: counts,
            total_items,
            warnings,
        },
        source_paths,
        records,
        settings_patch,
        json_vault,
        images,
        quick_notes,
    })
}

fn prior_product_import<'a>(
    local_data: &LocalDataRepository,
    fingerprints: &[&'a str],
) -> Result<(&'a str, ProductImportStatus), String> {
    for (index, &fingerprint) in fingerprints.iter().enumerate() {
        if fingerprints[..index].contains(&fingerprint) {
            continue;
        }
        let status = local_data.product_import_status(fingerprint)?;
        if status != ProductImportStatus::New {
            return Ok((fingerprint, status));
        }
    }
    Ok((fingerprints[0], ProductImportStatus::New))
}

fn independent_imports(destinations: &[PathBuf], sources: &[PathBuf]) -> Result<(), String> {
    for target in destinations {
        independent_import_destination(target, sources)?;
    }
    Ok(())
}

fn independent_import_destination(target: &Path, sources: &[PathBuf]) -> Result<PathBuf, String> {
    let destination = canonical_import_path(target)?;
    for source in sources {
        let source = canonical_import_path(source)?;
        if destination.starts_with(&source) || source.starts_with(&destination) {
            return Err("Import source and destination must use separate directories".into());
        }
    }
    Ok(destination)
}

fn canonical_import_path(path: &Path) -> Result<PathBuf, String> {
    path.ancestors()
        .find_map(|ancestor| {
            let canonical = ancestor.canonicalize().ok()?;
            let remainder = path.strip_prefix(ancestor).ok()?;
            remainder
                .components()
                .all(|part| matches!(part, Component::Normal(_)))
                .then(|| canonical.join(remainder))
        })
        .ok_or_else(|| format!("failed to resolve import path: {}", path.display()))
}

fn java_source_directory(
    root: &Path,
    home: Option<&Path>,
    settings: &HashMap<String, String>,
    key: &str,
    default: &str,
) -> Result<PathBuf, String> {
    let Some(value) = settings
        .get(key)
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
    else {
        return Ok(root.join(default));
    };
    if value.len() > 4096 || value.chars().any(char::is_control) {
        return Err(format!("invalid Java data directory for {key}"));
    }
    let home_relative = value
        .strip_prefix("~/")
        .or_else(|| value.strip_prefix("~\\"));
    let path = if value == "~" || home_relative.is_some() {
        home.ok_or("failed to resolve the home directory for Java data import")?
            .join(home_relative.unwrap_or_default())
    } else {
        root.join(value)
    };
    if !path.is_absolute() {
        return Err(format!(
            "unable to resolve the Java data directory for {key}"
        ));
    }
    let mut normalized = PathBuf::new();
    for component in path.components() {
        match component {
            Component::ParentDir => {
                normalized.pop();
            }
            Component::CurDir => {}
            _ => normalized.push(component),
        }
    }
    match normalized.symlink_metadata() {
        Ok(metadata) if metadata.is_dir() => {}
        Ok(_) => {
            return Err(format!(
                "Java data directory for {key} must be a regular directory"
            ));
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => {
            return Err(format!(
                "failed to inspect Java data directory for {key}: {error}"
            ));
        }
    }
    Ok(normalized)
}

fn electron_source_file(root: &Path, backup_folder: &str, name: &str) -> Result<PathBuf, String> {
    let direct = root.join(name);
    match direct.symlink_metadata() {
        Ok(_) => return Ok(direct),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(format!("failed to inspect Electron source {name}: {error}")),
    }
    let folder = root.join(backup_folder);
    match folder.symlink_metadata() {
        Ok(metadata) if metadata.is_dir() => Ok(folder.join(name)),
        Ok(_) => Err(format!(
            "Electron backup {backup_folder} must be a real directory"
        )),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(direct),
        Err(error) => Err(format!(
            "failed to inspect Electron backup {backup_folder}: {error}"
        )),
    }
}

fn resolve_source_root(value: &str) -> Result<PathBuf, String> {
    let requested = PathBuf::from(value.trim());
    if value.trim().is_empty() || value.len() > 4_096 || !requested.is_absolute() {
        return Err("product import source must be an absolute directory".into());
    }
    let metadata = fs::symlink_metadata(&requested)
        .map_err(|error| format!("product import source does not exist: {error}"))?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err("product import source must be a real directory, not a symbolic link".into());
    }
    requested
        .canonicalize()
        .map_err(|error| format!("failed to canonicalize product import source: {error}"))
}

fn import_data_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Some(acceptance) = app.try_state::<super::native_acceptance::NativeAcceptanceConfig>() {
        return Ok(acceptance.data_root.clone());
    }
    app.path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve Tauri data directory: {error}"))
}

fn validate_optional_file(path: &Path, maximum: u64) -> Result<bool, String> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(error) => {
            return Err(format!(
                "failed to inspect source file {}: {error}",
                path.display()
            ));
        }
    };
    if !metadata.is_file() || metadata.file_type().is_symlink() || metadata.len() > maximum {
        return Err(format!(
            "source file is unsafe or too large: {}",
            path.display()
        ));
    }
    Ok(true)
}

fn read_import_settings(path: &Path, limit: u64) -> Result<Option<Vec<u8>>, String> {
    if !validate_optional_file(path, limit)? {
        return Ok(None);
    }
    Ok(Some(read_limited_file(path, limit)?))
}

fn collect_files(
    root: &Path,
    extensions: &[&str],
    per_file_limit: u64,
) -> Result<Vec<SourceFile>, String> {
    if !root.exists() {
        return Ok(Vec::new());
    }
    let metadata = fs::symlink_metadata(root).map_err(|error| {
        format!(
            "failed to inspect source directory {}: {error}",
            root.display()
        )
    })?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err(format!("source directory is unsafe: {}", root.display()));
    }
    let mut result = Vec::new();
    let mut stack = vec![(root.to_path_buf(), 0_usize)];
    let mut total_bytes = 0_u64;
    while let Some((directory, depth)) = stack.pop() {
        if depth > 16 {
            return Err("source directory nesting exceeds 16 levels".into());
        }
        let mut entries = fs::read_dir(&directory)
            .map_err(|error| {
                format!(
                    "failed to read source directory {}: {error}",
                    directory.display()
                )
            })?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| format!("failed to read source directory entry: {error}"))?;
        entries.sort_by_key(|entry| entry.file_name());
        for entry in entries {
            let path = entry.path();
            let metadata = fs::symlink_metadata(&path).map_err(|error| {
                format!("failed to inspect source entry {}: {error}", path.display())
            })?;
            if metadata.file_type().is_symlink() {
                return Err(format!(
                    "source contains a symbolic link: {}",
                    path.display()
                ));
            }
            if metadata.is_dir() {
                stack.push((path, depth + 1));
                continue;
            }
            if !metadata.is_file() {
                return Err(format!(
                    "source contains an unsupported entry: {}",
                    path.display()
                ));
            }
            let extension = path
                .extension()
                .and_then(|value| value.to_str())
                .unwrap_or_default();
            if !extensions
                .iter()
                .any(|allowed| extension.eq_ignore_ascii_case(allowed))
            {
                continue;
            }
            if metadata.len() == 0 || metadata.len() > per_file_limit {
                return Err(format!(
                    "source file is empty or too large: {}",
                    path.display()
                ));
            }
            total_bytes = total_bytes.saturating_add(metadata.len());
            if total_bytes > MAX_TOTAL_FILE_BYTES || result.len() >= MAX_FILES {
                return Err("source files exceed the import size or count limit".into());
            }
            let relative = path
                .strip_prefix(root)
                .map_err(|_| "source file escaped the selected directory".to_string())?
                .to_path_buf();
            result.push(SourceFile {
                source: path,
                relative,
            });
        }
    }
    result.sort_by(|left, right| left.relative.cmp(&right.relative));
    Ok(result)
}

fn categorized_source_file(category: &str, file: &SourceFile) -> SourceFile {
    SourceFile {
        source: file.source.clone(),
        relative: PathBuf::from(category).join(&file.relative),
    }
}

fn sqlite_sidecar_path(database_path: &Path, suffix: &str) -> PathBuf {
    let file_name = database_path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("database");
    database_path.with_file_name(format!("{file_name}{suffix}"))
}

fn source_fingerprint(
    source_product: ProductImportSource,
    files: &[SourceFile],
) -> Result<String, String> {
    let mut hash = Sha256::new();
    hash.update(b"mootool-next-tauri-import-v1\0");
    hash.update(source_product.id().as_bytes());
    for file in files {
        hash.update(b"\0path\0");
        hash.update(file.relative.to_string_lossy().as_bytes());
        let mut input = File::open(&file.source).map_err(|error| {
            format!(
                "failed to open source file {}: {error}",
                file.source.display()
            )
        })?;
        let mut buffer = [0_u8; 1024 * 1024];
        loop {
            let read = input.read(&mut buffer).map_err(|error| {
                format!(
                    "failed to hash source file {}: {error}",
                    file.source.display()
                )
            })?;
            if read == 0 {
                break;
            }
            hash.update(&buffer[..read]);
        }
    }
    Ok(hex_digest(hash.finalize().as_slice()))
}

fn fingerprint_with_folders(files_hash: String, folders: &[PathBuf], category: &[u8]) -> String {
    if folders.is_empty() {
        return files_hash;
    }
    let mut hash = Sha256::new();
    hash.update(files_hash.as_bytes());
    for folder in folders {
        hash.update(category);
        hash.update(folder.to_string_lossy().as_bytes());
    }
    hex_digest(hash.finalize().as_slice())
}

fn scan_database(
    path: &Path,
    source_product: ProductImportSource,
    fingerprint: &str,
    base_time: i64,
    exclude_database_notes: bool,
) -> Result<ProductImportRecords, String> {
    let connection = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|error| format!("failed to open source database read-only: {error}"))?;
    connection
        .execute_batch("BEGIN")
        .map_err(|error| format!("failed to lock a read-only source snapshot: {error}"))?;
    connection
        .query_row("PRAGMA quick_check", [], |row| row.get::<_, String>(0))
        .map_err(|error| format!("failed to check source database: {error}"))
        .and_then(|result| {
            if result == "ok" {
                Ok(())
            } else {
                Err(format!("source database integrity check failed: {result}"))
            }
        })?;
    let mut records = ProductImportRecords::default();
    if !exclude_database_notes {
        read_database_notes(&connection, fingerprint, base_time, &mut records)?;
    }
    read_database_hosts(&connection, fingerprint, base_time, &mut records)?;
    read_database_translation_words(&connection, fingerprint, base_time, &mut records)?;
    read_database_translation_history(&connection, fingerprint, base_time, &mut records)?;
    if source_product == ProductImportSource::Java {
        read_database_operation_history(
            &connection,
            source_product,
            fingerprint,
            base_time,
            &mut records,
        )?;
    }
    records.database = database_import::scan(connection, source_product)?;
    Ok(records)
}

fn table_exists(connection: &Connection, table: &str) -> Result<bool, String> {
    connection
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
            [table],
            |row| row.get(0),
        )
        .map_err(|error| format!("failed to inspect source database table {table}: {error}"))
}

fn read_database_notes(
    connection: &Connection,
    fingerprint: &str,
    base_time: i64,
    records: &mut ProductImportRecords,
) -> Result<(), String> {
    if !table_exists(connection, "t_quick_note")? {
        return Ok(());
    }
    let mut statement = connection
        .prepare(
            "SELECT CAST(id AS TEXT), COALESCE(name, ''), COALESCE(content, '')
             FROM t_quick_note ORDER BY id LIMIT 5000",
        )
        .map_err(|error| format!("failed to read source quick notes: {error}"))?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .map_err(|error| format!("failed to query source quick notes: {error}"))?;
    for (index, row) in rows.enumerate() {
        let (source_id, title, content) =
            row.map_err(|error| format!("failed to read source quick note: {error}"))?;
        records.quick_notes.push(QuickNote {
            id: imported_id(fingerprint, "note-db", &source_id),
            title: truncate_chars(title.trim(), 256),
            content: truncate_utf8_bytes(&content, 2 * 1024 * 1024),
            tags: Vec::new(),
            color: "default".into(),
            folder_path: String::new(),
            relative_path: String::new(),
            editor_font: "default".into(),
            line_height: "normal".into(),
            style: String::new(),
            font_size: 14,
            font_name: String::new(),
            line_spacing: 1.0,
            line_wrapping: true,
            syntax: "markdown".into(),
            pinned: false,
            created_at: base_time.saturating_add(index as i64),
            updated_at: base_time.saturating_add(index as i64),
        });
    }
    Ok(())
}

fn read_database_hosts(
    connection: &Connection,
    _fingerprint: &str,
    base_time: i64,
    records: &mut ProductImportRecords,
) -> Result<(), String> {
    if !table_exists(connection, "t_host")? {
        return Ok(());
    }
    let mut statement = connection
        .prepare(
            "SELECT id, COALESCE(name, ''), COALESCE(content, ''), COALESCE(create_time, ''), COALESCE(modified_time, '')
             FROM t_host ORDER BY id LIMIT 5000",
        )
        .map_err(|error| format!("failed to read source host profiles: {error}"))?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
            ))
        })
        .map_err(|error| format!("failed to query source host profiles: {error}"))?;
    for (index, row) in rows.enumerate() {
        let (source_id, name, content, create_time, modified_time) =
            row.map_err(|error| format!("failed to read source host profile: {error}"))?;
        if name.trim().is_empty() || source_id <= 0 {
            continue;
        }
        let fallback = sqlite_import_date(base_time.saturating_add(index as i64));
        records.host_profiles.push(HostProfile {
            id: source_id,
            name: truncate_chars(name.trim(), 200),
            content: truncate_utf8_bytes(&content, 2 * 1024 * 1024),
            create_time: if valid_import_date(&create_time) {
                create_time
            } else {
                fallback.clone()
            },
            modified_time: if valid_import_date(&modified_time) {
                modified_time
            } else {
                fallback
            },
        });
    }
    Ok(())
}

fn read_database_translation_words(
    connection: &Connection,
    _fingerprint: &str,
    base_time: i64,
    records: &mut ProductImportRecords,
) -> Result<(), String> {
    if !table_exists(connection, "t_translation_word")? {
        return Ok(());
    }
    let mut statement = connection
        .prepare(
            "SELECT id, COALESCE(source_text, ''), COALESCE(target_text, ''),
                    COALESCE(source_lang, 'auto'), COALESCE(target_lang, 'zh-CN'), COALESCE(remark, ''),
                    COALESCE(create_time, ''), COALESCE(modified_time, '')
             FROM t_translation_word ORDER BY id LIMIT 5000",
        )
        .map_err(|error| format!("failed to read source translation words: {error}"))?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, String>(5)?,
                row.get::<_, String>(6)?,
                row.get::<_, String>(7)?,
            ))
        })
        .map_err(|error| format!("failed to query source translation words: {error}"))?;
    for (index, row) in rows.enumerate() {
        let (
            source_id,
            source_text,
            target_text,
            source_lang,
            target_lang,
            remark,
            create_time,
            modified_time,
        ) = row.map_err(|error| format!("failed to read source translation word: {error}"))?;
        if source_text.trim().is_empty() || source_id <= 0 {
            continue;
        }
        let (source_lang, target_lang) = normalize_language_pair(&source_lang, &target_lang);
        let fallback = sqlite_import_date(base_time.saturating_add(index as i64));
        records.translation_words.push(TranslationWord {
            id: source_id,
            source_text: truncate_chars(source_text.trim(), 50_000),
            target_text: truncate_chars(target_text.trim(), 50_000),
            source_lang,
            target_lang,
            remark: truncate_chars(remark.trim(), 2_000),
            create_time: if valid_import_date(&create_time) {
                create_time
            } else {
                fallback.clone()
            },
            modified_time: if valid_import_date(&modified_time) {
                modified_time
            } else {
                fallback
            },
        });
    }
    Ok(())
}

fn read_database_translation_history(
    connection: &Connection,
    _fingerprint: &str,
    base_time: i64,
    records: &mut ProductImportRecords,
) -> Result<(), String> {
    if !table_exists(connection, "t_translation_history")? {
        return Ok(());
    }
    let mut statement = connection
        .prepare(
            "SELECT id, COALESCE(source_text, ''), COALESCE(target_text, ''),
                    COALESCE(source_lang, 'auto'), COALESCE(target_lang, 'zh-CN'),
                    COALESCE(translator_type, 'google'), COALESCE(create_time, '')
             FROM t_translation_history ORDER BY id LIMIT 5000",
        )
        .map_err(|error| format!("failed to read source translation history: {error}"))?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, String>(5)?,
                row.get::<_, String>(6)?,
            ))
        })
        .map_err(|error| format!("failed to query source translation history: {error}"))?;
    for (index, row) in rows.enumerate() {
        let (source_id, source_text, target_text, source_lang, target_lang, provider, create_time) =
            row.map_err(|error| format!("failed to read source translation history row: {error}"))?;
        if source_text.trim().is_empty() || source_id <= 0 {
            continue;
        }
        let (source_lang, target_lang) = normalize_language_pair(&source_lang, &target_lang);
        records.translation_history.push(TranslationHistory {
            id: source_id,
            source_text: truncate_chars(source_text.trim(), 50_000),
            target_text: truncate_chars(target_text.trim(), 50_000),
            source_lang,
            target_lang,
            translator_type: if provider.eq_ignore_ascii_case("bing") {
                TranslationProvider::Bing
            } else if provider.eq_ignore_ascii_case("deepl") {
                TranslationProvider::DeepL
            } else {
                TranslationProvider::Google
            },
            create_time: if valid_import_date(&create_time) {
                create_time
            } else {
                sqlite_import_date(base_time.saturating_add(index as i64))
            },
        });
    }
    Ok(())
}

fn read_database_operation_history(
    connection: &Connection,
    source_product: ProductImportSource,
    fingerprint: &str,
    base_time: i64,
    records: &mut ProductImportRecords,
) -> Result<(), String> {
    if !table_exists(connection, "t_func_history")? {
        return Ok(());
    }
    let mut statement = connection
        .prepare(
            "SELECT CAST(id AS TEXT), COALESCE(func_type, 'import'), COALESCE(summary, '')
             FROM t_func_history ORDER BY id DESC LIMIT 5000",
        )
        .map_err(|error| format!("failed to read source operation history: {error}"))?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .map_err(|error| format!("failed to query source operation history: {error}"))?;
    for (index, row) in rows.enumerate() {
        let (source_id, tool_id, summary) =
            row.map_err(|error| format!("failed to read source operation: {error}"))?;
        records.operation_history.push(OperationHistory {
            id: imported_id(fingerprint, "operation", &source_id),
            tool_id: normalize_tool_id(&tool_id),
            action: format!("Imported from {}", source_product.id()),
            summary: truncate_chars(summary.trim(), 2_000),
            status: "success".into(),
            input_text: String::new(),
            output_text: String::new(),
            metadata_json: "{}".into(),
            created_at: base_time.saturating_add(index as i64),
        });
    }
    Ok(())
}

fn scan_images(files: &[SourceFile]) -> Result<Vec<SourceImage>, String> {
    files
        .iter()
        .map(|file| {
            let bytes = read_limited_file(&file.source, MAX_IMAGE_BYTES)?;
            let (mime_type, width, height) = image_info(&bytes).ok_or_else(|| {
                format!(
                    "unsupported or invalid source image: {}",
                    file.relative.display()
                )
            })?;
            let preferred_name = file
                .relative
                .file_name()
                .and_then(|value| value.to_str())
                .ok_or_else(|| "source image name is not valid UTF-8".to_string())?
                .to_string();
            Ok(SourceImage {
                source: file.source.clone(),
                preferred_name,
                mime_type: mime_type.into(),
                width,
                height,
                size_bytes: bytes.len(),
            })
        })
        .collect()
}

fn install_images(
    image_root: &Path,
    images: &[SourceImage],
    local_data: &LocalDataRepository,
) -> Result<InstalledImportFiles, String> {
    let mut installed = InstalledImportFiles::default();
    if images.is_empty() {
        return Ok(installed);
    }
    let result = (|| {
        fs::create_dir_all(image_root)
            .map_err(|error| format!("failed to create Tauri image library: {error}"))?;
        let mut used_names = local_data
            .list_image_assets()?
            .into_iter()
            .map(|image| image.name)
            .collect::<HashSet<_>>();
        for entry in fs::read_dir(image_root)
            .map_err(|error| format!("failed to inspect image library: {error}"))?
        {
            let entry = entry
                .map_err(|error| format!("failed to inspect an image library entry: {error}"))?;
            used_names.insert(entry.file_name().to_string_lossy().into_owned());
        }
        for image in images {
            let name = unique_image_name(&image.preferred_name, &image.mime_type, &mut used_names);
            let target = image_root.join(&name);
            let mut input = File::open(&image.source)
                .map_err(|error| format!("failed to read imported image: {error}"))?;
            let mut output = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&target)
                .map_err(|error| format!("failed to create imported image: {error}"))?;
            installed.image_paths.push(target);
            std::io::copy(&mut input, &mut output)
                .map_err(|error| format!("failed to copy imported image: {error}"))?;
            let modified = input
                .metadata()
                .and_then(|meta| meta.modified())
                .map_err(|error| format!("failed to inspect imported image time: {error}"))?;
            output
                .set_modified(modified)
                .map_err(|error| format!("failed to preserve imported image time: {error}"))?;
            let metadata = output.metadata().map_err(|error| error.to_string())?;
            installed.image_assets.push(ImageAssetSummary {
                name,
                mime_type: image.mime_type.clone(),
                width: image.width,
                height: image.height,
                size_bytes: image.size_bytes,
                updated_at: super::images::library::modified_millis(&metadata)?,
            });
        }
        Ok::<_, String>(())
    })();
    if let Err(error) = result {
        installed.cleanup();
        return Err(error);
    }
    Ok(installed)
}

fn cleanup_import_files(images: &[PathBuf], vault: Option<&Path>) {
    for image in images {
        let _ = fs::remove_file(image);
    }
    if let Some(vault) = vault {
        let _ = fs::remove_dir_all(vault);
    }
}

fn import_folder_name(product: ProductImportSource) -> &'static str {
    match product {
        ProductImportSource::NextElectron => "Imported Next Electron",
        ProductImportSource::Java => "Imported MooTool Java",
    }
}

fn publish_import_folder(
    staging: &Path,
    destination: &Path,
    product: ProductImportSource,
) -> Result<PathBuf, String> {
    let base = import_folder_name(product);
    for suffix in 1..10_000 {
        let name = if suffix == 1 {
            base.to_string()
        } else {
            format!("{base}-{suffix}")
        };
        let folder = destination.join(name);
        match fs::create_dir(&folder) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(format!("failed to create import folder: {error}")),
        }
        let result = (|| {
            for entry in fs::read_dir(staging)? {
                let entry = entry?;
                fs::rename(entry.path(), folder.join(entry.file_name()))?;
            }
            Ok::<_, std::io::Error>(())
        })();
        if let Err(error) = result {
            let _ = fs::remove_dir_all(&folder);
            return Err(format!("failed to publish import folder: {error}"));
        }
        return Ok(folder);
    }
    Err("failed to allocate a unique import directory".into())
}

fn unique_image_name(preferred: &str, mime_type: &str, used: &mut HashSet<String>) -> String {
    let extension = match mime_type {
        "image/jpeg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "image/bmp" => "bmp",
        _ => "png",
    };
    let raw_stem = Path::new(preferred)
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("Imported image");
    let stem = truncate_chars(
        &raw_stem
            .chars()
            .map(|character| {
                if character.is_control() || matches!(character, '/' | '\\' | ':') {
                    '_'
                } else {
                    character
                }
            })
            .collect::<String>(),
        140,
    );
    for suffix in 1..10_000 {
        let candidate = if suffix == 1 {
            format!("{stem}.{extension}")
        } else {
            format!("{stem}-{suffix}.{extension}")
        };
        if used.insert(candidate.clone()) {
            return candidate;
        }
    }
    format!("imported-image-{}.{}", now_millis(), extension)
}

fn prepare_import_report(
    app_data: &Path,
    timestamp: i64,
    preview: &ProductImportPreview,
) -> Result<PathBuf, String> {
    let directory = app_data.join("migration-reports");
    fs::create_dir_all(&directory)
        .map_err(|error| format!("failed to create migration report directory: {error}"))?;
    let path = directory.join(format!("{}-{timestamp}.json", preview.source_product.id()));
    let report = serde_json::json!({
        "schemaVersion": 1,
        "status": "prepared",
        "targetProduct": "next-tauri",
        "sourceProduct": preview.source_product,
        "sourceDirectory": preview.source_directory,
        "sourceLocations": preview.source_locations,
        "targetLocations": preview.target.as_ref().map(|target| &target.locations),
        "activeFiles": preview.active_files,
        "fingerprint": preview.fingerprint,
        "createdAt": timestamp
    });
    write_report_value(&path, &report)?;
    Ok(path)
}

fn write_import_report(
    path: &Path,
    preview: &ProductImportPreview,
    imported: &ProductImportCounts,
    skipped: &ProductImportCounts,
    backup_path: &str,
    imported_vault_path: Option<&Path>,
    imported_quick_note_path: Option<&Path>,
) -> Result<PathBuf, String> {
    let report = serde_json::json!({
        "schemaVersion": 1,
        "status": "completed",
        "targetProduct": "next-tauri",
        "sourceProduct": preview.source_product,
        "sourceDirectory": preview.source_directory,
        "sourceLocations": preview.source_locations,
        "targetLocations": preview.target.as_ref().map(|target| &target.locations),
        "activeFiles": preview.active_files,
        "fingerprint": preview.fingerprint,
        "imported": imported,
        "skipped": skipped,
        "backupPath": backup_path,
        "importedVaultPath": imported_vault_path.map(|value| value.display().to_string()),
        "importedQuickNotePath": imported_quick_note_path.map(|value| value.display().to_string()),
        "warnings": preview.warnings,
        "createdAt": now_millis()
    });
    write_report_value(path, &report)?;
    Ok(path.to_path_buf())
}

fn write_report_value(path: &Path, report: &Value) -> Result<(), String> {
    let mut bytes = serde_json::to_vec_pretty(report)
        .map_err(|error| format!("failed to serialize migration report: {error}"))?;
    bytes.push(b'\n');
    fs::write(path, bytes).map_err(|error| format!("failed to write migration report: {error}"))
}

fn parse_java_settings(values: &HashMap<String, String>) -> SafeSettingsPatch {
    let get =
        |section: &str, key: &str| values.get(&format!("{section}.{key}")).map(String::as_str);
    SafeSettingsPatch {
        language: get("setting.common", "locale").and_then(parse_language),
        auto_check_updates: get("setting.common", "autoCheckUpdate").and_then(parse_bool),
        automation_preferences: AutomationPreferences {
            auto_download_updates: get("setting.common", "autoDownloadUpdate").and_then(parse_bool),
            ..AutomationPreferences::default()
        },
        theme: get("setting.appearance", "theme").and_then(parse_theme),
        hide_navigation_titles: get("setting.custom", "tabCompact").and_then(parse_bool),
        editor_font_size: get("func.jsonBeauty", "jsonBeautyFontSize").and_then(parse_font_size),
        vault_auto_commit: get("func.quickNote", "quickNoteAutoGitCommit")
            .and_then(parse_bool)
            .or_else(|| get("func.jsonBeauty", "jsonBeautyAutoGitCommit").and_then(parse_bool)),
        ..SafeSettingsPatch::default()
    }
}

fn parse_sectioned_settings(contents: &str) -> HashMap<String, String> {
    let mut result = HashMap::new();
    let mut section = String::new();
    for raw_line in contents.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            section = line[1..line.len() - 1].trim().to_string();
            continue;
        }
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let value = value.trim().trim_matches('"').trim_matches('\'');
        result.insert(format!("{}.{}", section, key.trim()), value.to_string());
    }
    result
}

#[cfg(test)]
fn parse_electron_settings(bytes: &[u8]) -> Result<SafeSettingsPatch, String> {
    let document: Value = serde_json::from_slice(bytes)
        .map_err(|error| format!("Electron settings JSON is invalid: {error}"))?;
    electron_settings_patch(&document)
}

fn electron_settings_patch(document: &Value) -> Result<SafeSettingsPatch, String> {
    let settings = document.get("settings").unwrap_or(document);
    Ok(SafeSettingsPatch {
        language: json_string(settings, &["general", "language"]).and_then(parse_language),
        auto_check_updates: json_bool(settings, &["general", "autoCheckUpdates"]),
        theme: json_string(settings, &["appearance", "theme"]).and_then(parse_theme),
        accent_color: json_string(settings, &["appearance", "accentColor"]).and_then(parse_accent),
        interface_style: json_value(settings, &["appearance", "interfaceStyle"])
            .and_then(|value| InterfaceStyle::deserialize(value).ok()),
        window_material: json_value(settings, &["appearance", "windowMaterial"])
            .and_then(|value| WindowMaterial::deserialize(value).ok()),
        font_family: json_string(settings, &["appearance", "fontFamily"])
            .map(str::trim)
            .filter(|value| font_name_valid(value))
            .map(normalize_interface_font_family),
        font_size: json_u64(settings, &["appearance", "fontSize"])
            .and_then(|value| u8::try_from(value).ok())
            .filter(|value| (12..=18).contains(value)),
        unified_background: json_bool(settings, &["appearance", "unifiedBackground"]),
        hide_navigation_titles: json_bool(settings, &["layout", "hideNavigationTitles"])
            .or_else(|| json_bool(settings, &["layout", "sidebarCompact"])),
        navigation_style: json_string(settings, &["layout", "navigationStyle"])
            .and_then(parse_navigation_style),
        compact_navigation: json_bool(settings, &["layout", "compactNavigation"]),
        show_separators: json_bool(settings, &["layout", "showSeparators"]),
        show_recent: json_bool(settings, &["layout", "showRecent"]),
        tool_preferences: ToolPreferences::from_electron(document, settings),
        translation_preferences: TranslationPreferences::from_electron(settings),
        desktop_preferences: DesktopPreferences::from_electron(settings),
        automation_preferences: AutomationPreferences::from_electron(settings),
        interaction_preferences: InteractionPreferences::from_electron(settings),
        runtime_drafts: RuntimeDrafts::from_electron(settings),
        hidden_navigation_tool_ids: json_string_array(
            settings,
            &["layout", "hiddenNavigationToolIds"],
        )
        .or_else(|| json_string_array(settings, &["layout", "hiddenTools"]))
        .map(map_electron_navigation_tools),
        custom_groups: json_value(settings, &["layout", "customGroups"])
            .map(|value| normalize_custom_groups(value, map_electron_tool_id))
            .unwrap_or_default(),
        workspace: WorkspacePreferences::from_electron(document, settings),
        editor_font_size: json_u64(settings, &["editor", "jsonFontSize"])
            .or_else(|| json_u64(settings, &["editor", "fontSize"]))
            .and_then(import_editor_size),
        vault_auto_commit: json_bool(settings, &["vault", "autoCommit"]),
    })
}

fn json_value<'a>(root: &'a Value, path: &[&str]) -> Option<&'a Value> {
    path.iter().try_fold(root, |value, key| value.get(*key))
}

fn json_string<'a>(root: &'a Value, path: &[&str]) -> Option<&'a str> {
    json_value(root, path)?.as_str()
}

fn json_bool(root: &Value, path: &[&str]) -> Option<bool> {
    json_value(root, path)?.as_bool()
}

fn json_u64(root: &Value, path: &[&str]) -> Option<u64> {
    json_value(root, path)?.as_u64()
}

fn json_string_array(root: &Value, path: &[&str]) -> Option<Vec<String>> {
    let array = json_value(root, path)?.as_array()?;
    Some(
        array
            .iter()
            .filter_map(|value| value.as_str().map(str::to_string))
            .collect(),
    )
}

fn parse_navigation_style(value: &str) -> Option<NavigationStyle> {
    match value.to_ascii_lowercase().as_str() {
        "classic" => Some(NavigationStyle::Classic),
        "card" => Some(NavigationStyle::Card),
        "grouped" => Some(NavigationStyle::Grouped),
        _ => None,
    }
}

fn map_electron_tool_id(value: &str) -> Option<String> {
    let mapped = match value {
        "quickNote" => "quick-note",
        "textDiff" => "text-diff",
        "java" => "runtime",
        "ymlProperties" => "config",
        "net" => "network",
        "uaParse" => "ua",
        "qrCode" => "qrcode",
        "timeConvert" => "timestamp",
        "colorBoard" => "color",
        "hardware" => "system",
        "messageBoard" => "message-board",
        "batchRename" => "batch-rename",
        "filePreview" => "file-preview",
        "reformat" | "json" | "protobuf" | "variables" | "http" | "host" | "encode" | "crypto"
        | "regex" | "cron" | "translation" | "calculator" | "image" | "pdf" => value,
        "mootool" => return None,
        _ => return None,
    };
    Some(mapped.into())
}

fn map_electron_navigation_tools(values: Vec<String>) -> Vec<String> {
    let mut mapped = Vec::new();
    let mut seen = HashSet::new();
    for value in values {
        let Some(tool_id) = map_electron_tool_id(&value) else {
            continue;
        };
        if !seen.insert(tool_id.clone()) {
            continue;
        }
        mapped.push(tool_id);
    }
    mapped
}

fn merge_custom_groups(
    destination: &mut Vec<CustomToolGroup>,
    incoming: &[CustomToolGroup],
) -> usize {
    let before = destination.len();
    'incoming: for source in incoming {
        if destination.len() >= MAX_CUSTOM_GROUPS {
            break;
        }
        let mut candidate = source.clone();
        let mut suffix = 2;
        while let Some(existing) = destination.iter().find(|group| group.id == candidate.id) {
            if existing.name == candidate.name && existing.tool_ids == candidate.tool_ids {
                continue 'incoming;
            }
            candidate.id = suffixed_group_id(&source.id, suffix);
            suffix += 1;
        }
        destination.push(candidate);
    }
    destination.len() - before
}

fn parse_language(value: &str) -> Option<AppLanguage> {
    match value.to_ascii_lowercase().replace('_', "-").as_str() {
        "zh-cn" | "zh" => Some(AppLanguage::SimplifiedChinese),
        "en-us" | "en" => Some(AppLanguage::English),
        "ja-jp" | "ja" => Some(AppLanguage::Japanese),
        _ => None,
    }
}

fn parse_theme(value: &str) -> Option<ThemePreference> {
    let value = value.to_ascii_lowercase();
    if value == "system" || value.contains("follow") {
        Some(ThemePreference::System)
    } else if value == "dark" || value.contains("dark") {
        Some(ThemePreference::Dark)
    } else if value == "light" || value.contains("light") {
        Some(ThemePreference::Light)
    } else {
        None
    }
}

fn parse_accent(value: &str) -> Option<AccentColor> {
    match value.to_ascii_lowercase().as_str() {
        "blue" => Some(AccentColor::Blue),
        "indigo" => Some(AccentColor::Indigo),
        "teal" => Some(AccentColor::Teal),
        "orange" => Some(AccentColor::Orange),
        "yellow" => Some(AccentColor::Yellow),
        "coral" => Some(AccentColor::Coral),
        "green" => Some(AccentColor::Green),
        "red" => Some(AccentColor::Red),
        "purple" => Some(AccentColor::Purple),
        _ => None,
    }
}

fn parse_bool(value: &str) -> Option<bool> {
    match value.trim().to_ascii_lowercase().as_str() {
        "true" | "1" | "yes" | "on" => Some(true),
        "false" | "0" | "no" | "off" => Some(false),
        _ => None,
    }
}

fn import_editor_size(size: u64) -> Option<u8> {
    // Older releases allowed 10. Keep the imported value stable across a restart.
    (10..=24).contains(&size).then_some(size.max(11) as u8)
}

fn parse_font_size(value: &str) -> Option<u8> {
    value.parse().ok().and_then(import_editor_size)
}

fn read_limited_file(path: &Path, maximum: u64) -> Result<Vec<u8>, String> {
    let metadata = fs::metadata(path)
        .map_err(|error| format!("failed to inspect source file {}: {error}", path.display()))?;
    if !metadata.is_file() || metadata.len() == 0 || metadata.len() > maximum {
        return Err(format!(
            "source file is empty or too large: {}",
            path.display()
        ));
    }
    fs::read(path)
        .map_err(|error| format!("failed to read source file {}: {error}", path.display()))
}

fn normalize_tool_id(value: &str) -> String {
    match value.trim().to_ascii_lowercase().as_str() {
        "jsonbeauty" | "json-beauty" | "json" => "json".into(),
        "qrcode" | "qr-code" | "qr" => "qrcode".into(),
        "quicknote" | "quick-note" => "quick-note".into(),
        "textdiff" | "text-diff" => "text-diff".into(),
        other
            if !other.is_empty()
                && other.len() <= 64
                && other.bytes().all(|byte| {
                    byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-'
                }) =>
        {
            other.into()
        }
        _ => "import".into(),
    }
}

fn sqlite_import_date(millis: i64) -> String {
    let utc =
        time::OffsetDateTime::from_unix_timestamp_nanos((millis as i128).saturating_mul(1_000_000))
            .unwrap_or(time::OffsetDateTime::UNIX_EPOCH);
    let local = time::UtcOffset::current_local_offset()
        .map(|offset| utc.to_offset(offset))
        .unwrap_or(utc);
    format!(
        "{:04}-{:02}-{:02} {:02}:{:02}:{:02}",
        local.year(),
        local.month() as u8,
        local.day(),
        local.hour(),
        local.minute(),
        local.second()
    )
}

fn valid_import_date(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 19
        && bytes.get(4) == Some(&b'-')
        && bytes.get(7) == Some(&b'-')
        && bytes.get(10) == Some(&b' ')
        && bytes.get(13) == Some(&b':')
        && bytes.get(16) == Some(&b':')
        && bytes
            .iter()
            .enumerate()
            .all(|(index, byte)| matches!(index, 4 | 7 | 10 | 13 | 16) || byte.is_ascii_digit())
}

fn imported_id(fingerprint: &str, category: &str, source_id: &str) -> String {
    let mut hash = Sha256::new();
    hash.update(fingerprint.as_bytes());
    hash.update(b"\0");
    hash.update(category.as_bytes());
    hash.update(b"\0");
    hash.update(source_id.as_bytes());
    let digest = hex_digest(hash.finalize().as_slice());
    format!("import-{}", &digest[..32])
}

fn is_valid_fingerprint(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn hex_digest(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut result = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        result.push(HEX[(byte >> 4) as usize] as char);
        result.push(HEX[(byte & 0x0f) as usize] as char);
    }
    result
}

fn truncate_chars(value: &str, maximum: usize) -> String {
    value.chars().take(maximum).collect()
}

fn truncate_utf8_bytes(value: &str, maximum: usize) -> String {
    if value.len() <= maximum {
        return value.to_string();
    }
    let mut end = maximum;
    while end > 0 && !value.is_char_boundary(end) {
        end -= 1;
    }
    value[..end].to_string()
}

fn image_info(bytes: &[u8]) -> Option<(&'static str, u32, u32)> {
    if bytes.starts_with(b"BM") {
        return super::images::inspect_image_bytes(bytes).ok();
    }
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") && bytes.len() >= 24 {
        return Some((
            "image/png",
            u32::from_be_bytes(bytes[16..20].try_into().ok()?),
            u32::from_be_bytes(bytes[20..24].try_into().ok()?),
        ));
    }
    if (bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a")) && bytes.len() >= 10 {
        return Some((
            "image/gif",
            u16::from_le_bytes(bytes[6..8].try_into().ok()?) as u32,
            u16::from_le_bytes(bytes[8..10].try_into().ok()?) as u32,
        ));
    }
    if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        return webp_dimensions(bytes).map(|(width, height)| ("image/webp", width, height));
    }
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        return jpeg_dimensions(bytes).map(|(width, height)| ("image/jpeg", width, height));
    }
    None
}

fn jpeg_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    let mut index = 2_usize;
    while index + 8 < bytes.len() {
        if bytes[index] != 0xff {
            index += 1;
            continue;
        }
        let marker = bytes[index + 1];
        index += 2;
        if matches!(marker, 0xd8 | 0xd9) || (0xd0..=0xd7).contains(&marker) {
            continue;
        }
        if index + 2 > bytes.len() {
            return None;
        }
        let length = u16::from_be_bytes(bytes[index..index + 2].try_into().ok()?) as usize;
        if length < 2 || index + length > bytes.len() {
            return None;
        }
        if matches!(marker, 0xc0..=0xc3 | 0xc5..=0xc7 | 0xc9..=0xcb | 0xcd..=0xcf) && length >= 7 {
            let height = u16::from_be_bytes(bytes[index + 3..index + 5].try_into().ok()?) as u32;
            let width = u16::from_be_bytes(bytes[index + 5..index + 7].try_into().ok()?) as u32;
            return Some((width, height));
        }
        index += length;
    }
    None
}

fn webp_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    match bytes.get(12..16)? {
        b"VP8X" if bytes.len() >= 30 => {
            let width = 1 + u32::from_le_bytes([bytes[24], bytes[25], bytes[26], 0]);
            let height = 1 + u32::from_le_bytes([bytes[27], bytes[28], bytes[29], 0]);
            Some((width, height))
        }
        b"VP8 " if bytes.len() >= 30 => Some((
            u16::from_le_bytes([bytes[26], bytes[27]]) as u32 & 0x3fff,
            u16::from_le_bytes([bytes[28], bytes[29]]) as u32 & 0x3fff,
        )),
        b"VP8L" if bytes.len() >= 25 => {
            let bits = u32::from_le_bytes([bytes[21], bytes[22], bytes[23], bytes[24]]);
            Some(((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1))
        }
        _ => None,
    }
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .try_into()
        .unwrap_or(i64::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contracts::settings::MAX_CUSTOM_GROUP_ID;

    #[test]
    fn imports_electron_drafts_without_replacing_local_work_or_copying_unrelated_keys() {
        let source = tempfile::tempdir().unwrap();
        let path = source.path().join("MooToolNext.db");
        Connection::open(&path).unwrap().execute_batch(r#"
            CREATE TABLE t_tool_draft(kind TEXT PRIMARY KEY, value TEXT NOT NULL);
            INSERT INTO t_tool_draft VALUES
                ('regex', '{"pattern":"abc","source":"abcabc","engine":"javascript","options":{"global":false}}'),
                ('calculator', '{"expression":"4+5"}'),
                ('other', '{"unknown":true}');
        "#).unwrap();
        let before = fs::read(&path).unwrap();
        let target = LocalDataRepository::open_in_memory().unwrap();
        target
            .save_tool_draft("calculator", r#"{"expression":"3+6"}"#)
            .unwrap();
        let scan = || {
            scan_resolved_source(
                source.path(),
                &target,
                ProductImportSource::NextElectron,
                None,
                &[],
            )
            .unwrap()
        };
        let fresh = scan();
        assert_eq!(fresh.preview.total_items, 2);
        assert_eq!(fresh.preview.items.tool_drafts, 2);
        let (imported, skipped) = target
            .import_product_records(
                "next-electron",
                "test",
                &fresh.preview.fingerprint,
                fresh.records,
                500,
                1000,
            )
            .unwrap();
        assert_eq!((imported.tool_drafts, skipped.tool_drafts), (1, 1));
        let regex = target.get_tool_draft("regex").unwrap().unwrap();
        let regex: Value = serde_json::from_str(&regex).unwrap();
        assert_eq!(regex["engine"], "javascript");
        assert_eq!(regex["options"]["global"], false);
        assert_eq!(
            target.get_tool_draft("calculator").unwrap().unwrap(),
            r#"{"expression":"3+6"}"#
        );
        assert!(scan().preview.already_imported);
        assert_eq!(fs::read(path).unwrap(), before);
    }

    #[test]
    fn skips_invalid_and_oversized_drafts_without_reviving_older_content() {
        let source = tempfile::tempdir().unwrap();
        Connection::open(source.path().join("MooTool.db"))
            .unwrap()
            .execute_batch(
                "
            CREATE TABLE t_func_content(id INTEGER PRIMARY KEY, func TEXT, content TEXT);
            INSERT INTO t_func_content VALUES (1,'Regex','stale'),(2,'regex',hex(zeroblob(524289))),
                (3,'Calculator','saved');
        ",
            )
            .unwrap();
        let target = LocalDataRepository::open_in_memory().unwrap();
        let pending =
            scan_resolved_source(source.path(), &target, ProductImportSource::Java, None, &[])
                .unwrap();
        assert!(
            pending
                .preview
                .warnings
                .iter()
                .any(|warning| warning == "invalidToolDraft")
        );
        let (imported, skipped) = target
            .import_product_records(
                "java",
                "test",
                &pending.preview.fingerprint,
                pending.records,
                500,
                1000,
            )
            .unwrap();
        assert_eq!((imported.tool_drafts, skipped.tool_drafts), (1, 1));
        assert_eq!(target.get_tool_draft("regex").unwrap(), None);
        assert!(target.get_tool_draft("calculator").unwrap().is_some());
        let malformed = Connection::open_in_memory().unwrap();
        malformed
            .execute_batch(
                "CREATE TABLE t_tool_draft (kind TEXT, value TEXT);
            INSERT INTO t_tool_draft VALUES ('regex', 'invalid'), ('calculator', '[]');",
            )
            .unwrap();
        let drafts = tool_draft::scan(
            &malformed,
            ProductImportSource::NextElectron,
            &HashMap::new(),
        )
        .unwrap();
        assert_eq!(drafts.len(), 2);
        assert!(drafts.iter().all(|draft| draft.value.is_none()));
    }

    #[test]
    fn supplements_older_java_imports_with_latest_drafts_and_expression_settings_once() {
        let source = tempfile::tempdir().unwrap();
        fs::create_dir(source.path().join("config")).unwrap();
        fs::write(source.path().join("config/config.setting"),
            "[func.regex]\nregexText = (moo)([0-9]+)\n[func.calculator]\ncalculatorInputExpress = 9*9\n").unwrap();
        let path = source.path().join("MooTool.db");
        Connection::open(&path)
            .unwrap()
            .execute_batch(
                "
            CREATE TABLE t_func_content(id INTEGER PRIMARY KEY, func TEXT, content TEXT);
            INSERT INTO t_func_content VALUES (1,'Regex','old'),(2,'regex','moo22'),
                (3,'Calculator','9 * 9 = 81'),(4,'Other','ignored');
        ",
            )
            .unwrap();
        let before = fs::read(&path).unwrap();
        let target_dir = tempfile::tempdir().unwrap();
        let target_path = target_dir.path().join("local.sqlite");
        let target = LocalDataRepository::open(target_path.clone()).unwrap();
        let scan = || {
            scan_resolved_source(source.path(), &target, ProductImportSource::Java, None, &[])
                .unwrap()
        };
        let fingerprint = scan().preview.fingerprint;
        let conn = Connection::open(&target_path).unwrap();
        conn.execute(
            r#"INSERT INTO product_import_runs (fingerprint, source_product, source_path, imported_at, report_json)
               VALUES (?1, 'java', 'old', 1000, '{"javaToolHistory":true,"toolHistory":4}')"#,
            [&fingerprint],
        ).unwrap();
        let pending = scan();
        assert!(!pending.preview.already_imported);
        assert_eq!(pending.preview.total_items, 2);
        assert_eq!(pending.preview.items.tool_drafts, 2);
        let (imported, skipped) = target
            .import_product_records("java", "old", &fingerprint, pending.records, 500, 2000)
            .unwrap();
        assert_eq!((imported.tool_drafts, skipped.total()), (2, 0));
        let read = |kind| {
            serde_json::from_str::<Value>(&target.get_tool_draft(kind).unwrap().unwrap()).unwrap()
        };
        assert_eq!(
            read("regex"),
            serde_json::json!({"source":"moo22","pattern":"(moo)([0-9]+)","engine":"java"})
        );
        assert_eq!(
            read("calculator"),
            serde_json::json!({"expression":"9*9","log":["9 * 9 = 81"]})
        );
        let report: String = conn
            .query_row(
                "SELECT report_json FROM product_import_runs WHERE fingerprint=?1",
                [&fingerprint],
                |row| row.get(0),
            )
            .unwrap();
        let report: Value = serde_json::from_str(&report).unwrap();
        assert_eq!(report["toolDrafts"], 2);
        assert_eq!(report["toolHistory"], 4);
        assert!(scan().preview.already_imported);
        assert_eq!(fs::read(path).unwrap(), before);
    }

    #[test]
    fn supplements_previously_imported_java_history_with_restorable_tool_records() {
        let source = tempfile::tempdir().unwrap();
        let database_path = source.path().join("MooTool.db");
        let database = Connection::open(&database_path).unwrap();
        database.execute_batch("
            CREATE TABLE t_func_history (id INTEGER PRIMARY KEY, func_type TEXT, summary TEXT,
                input_text TEXT, output_text TEXT, extra_data TEXT, create_time DATETIME);
            INSERT INTO t_func_history VALUES
                (1, 'Regex', 'Legacy expression', '[A-Z]+', 'Old test text', 'Matched 2', '2025-01-02 11:12:13'),
                (2, 'CRON', 'Legacy schedule', '0 0 9 ? * MON-FRI', 'Previous result', '日文', '2025-01-03 11:12:13'),
                (3, 'YmlProperties', 'Legacy YAML', 'name: MooTool', 'name=MooTool', 'Yml2Prop', '2025-01-04 11:12:13'),
                (4, 'TextDiff', 'Unmapped history', 'before', 'after', NULL, '2025-01-05 11:12:13'),
                (5, 'Regex', 'Summary only', '', NULL, NULL, '2025-01-06 11:12:13');
        ").unwrap();
        drop(database);
        let original = fs::read(&database_path).unwrap();
        let target = tempfile::tempdir().unwrap();
        let target_path = target.path().join("local.sqlite");
        let repository = LocalDataRepository::open(target_path.clone()).unwrap();
        let scan = || {
            scan_resolved_source(
                source.path(),
                &repository,
                ProductImportSource::Java,
                None,
                &[],
            )
            .unwrap()
        };
        let preview = scan().preview;
        assert_eq!(preview.items.tool_history, 3);
        assert_eq!(preview.items.operation_history, 5);
        let target_db = Connection::open(target_path).unwrap();
        target_db.execute(
            r#"INSERT INTO product_import_runs (fingerprint, source_product, source_path, imported_at, report_json)
               VALUES (?1, 'java', 'legacy', 1000, '{"operationHistory":5,"javaHttpAndFavorites":true,"toolHistory":0}')"#,
            [&preview.fingerprint],
        ).unwrap();
        let repair = scan();
        assert_eq!(repair.preview.fingerprint, preview.fingerprint);
        assert_eq!(repair.preview.total_items, 3);
        assert!(!repair.preview.already_imported);
        let (imported, skipped) = repository
            .import_product_records(
                "java",
                "legacy",
                &preview.fingerprint,
                repair.records,
                500,
                2000,
            )
            .unwrap();
        assert_eq!(imported.tool_history, 3);
        assert_eq!(imported.operation_history, 0);
        assert_eq!(skipped.total(), 0);
        let regex = repository.list_func_history("regex", "").unwrap();
        assert_eq!(regex.len(), 1);
        assert_eq!(regex[0].input_text, "[A-Z]+");
        assert_eq!(regex[0].output_text, "Old test text");
        assert_eq!(regex[0].create_time, "2025-01-02 11:12:13");
        let cron = repository.list_func_history("cron", "").unwrap();
        assert_eq!(cron[0].extra_data.as_deref(), Some("日文"));
        assert_eq!(cron[0].input_text, "0 0 9 ? * MON-FRI");
        let yaml = repository.list_func_history("ymlProperties", "").unwrap();
        assert_eq!(yaml[0].extra_data.as_deref(), Some("Yml2Prop"));
        assert_eq!(yaml[0].output_text, "name=MooTool");
        assert!(
            repository
                .list_func_history("textDiff", "")
                .unwrap()
                .is_empty()
        );
        assert!(scan().preview.already_imported);
        assert_eq!(fs::read(&database_path).unwrap(), original);
    }

    #[test]
    fn supplements_java_conversion_history_after_the_original_tool_history_import() {
        let source = tempfile::tempdir().unwrap();
        let database_path = source.path().join("MooTool.db");
        let database = Connection::open(&database_path).unwrap();
        database.execute_batch(r#"
            CREATE TABLE t_func_history (id INTEGER PRIMARY KEY, func_type TEXT, summary TEXT,
                input_text TEXT, output_text TEXT, extra_data TEXT, create_time DATETIME);
            INSERT INTO t_func_history VALUES
                (1, 'Regex', 'Legacy expression', '[A-Z]+', 'Old test text', 'Matched 2', '2025-01-02 11:12:13'),
                (2, 'EnCode', 'URL解码(GB2312)', '%D6%D0', '中', 'URL|UrlDecode', '2025-01-03 11:12:13'),
                (3, 'Crypto', 'Base32 解码', 'MZXW6===', 'foo', 'Base64|Base64Decode', '2025-01-04 11:12:13'),
                (4, 'ProtoBuf', 'Protobuf转JSON - sample.Person (Base64)', 'CgNCb2I=', '{"name":"Bob"}', 'JSON/二进制|BinaryToJson', '2025-01-05 11:12:13');
        "#).unwrap();
        drop(database);
        let original = fs::read(&database_path).unwrap();

        for previously_imported in [false, true] {
            let target = tempfile::tempdir().unwrap();
            let target_path = target.path().join("local.sqlite");
            let repository = LocalDataRepository::open(target_path.clone()).unwrap();
            let target_db = Connection::open(target_path).unwrap();
            let scan = || {
                scan_resolved_source(
                    source.path(),
                    &repository,
                    ProductImportSource::Java,
                    None,
                    &[],
                )
                .unwrap()
            };
            let fresh = scan().preview;
            assert_eq!(fresh.items.tool_history, 4);
            assert_eq!(fresh.items.operation_history, 4);
            if previously_imported {
                target_db.execute(
                    r#"INSERT INTO product_import_runs (fingerprint, source_product, source_path, imported_at, report_json)
                       VALUES (?1, 'java', 'legacy', 1000, '{"operationHistory":4,"javaHttpAndFavorites":true,"javaToolHistory":true,"toolHistory":1}')"#,
                    [&fresh.fingerprint],
                ).unwrap();
            }
            let pending = scan();
            assert_eq!(pending.preview.fingerprint, fresh.fingerprint);
            assert!(!pending.preview.already_imported);
            let expected_tool_history = if previously_imported { 3 } else { 4 };
            let expected_operation_history = if previously_imported { 0 } else { 4 };
            assert_eq!(pending.preview.items.tool_history, expected_tool_history);
            assert_eq!(
                pending.preview.items.operation_history,
                expected_operation_history
            );
            let (imported, skipped) = repository
                .import_product_records(
                    "java",
                    "legacy",
                    &fresh.fingerprint,
                    pending.records,
                    500,
                    2000,
                )
                .unwrap();
            assert_eq!(imported.tool_history, expected_tool_history);
            assert_eq!(imported.operation_history, expected_operation_history);
            assert_eq!(skipped.total(), 0);
            let regex = repository.list_func_history("regex", "").unwrap();
            assert_eq!(regex.len(), usize::from(!previously_imported));
            for (kind, input, output, operation) in [
                ("encode", "%D6%D0", "中", "URL|UrlDecode"),
                ("crypto", "MZXW6===", "foo", "Base64|Base64Decode"),
                (
                    "protobuf",
                    "CgNCb2I=",
                    r#"{"name":"Bob"}"#,
                    "JSON/二进制|BinaryToJson",
                ),
            ] {
                let records = repository.list_func_history(kind, "").unwrap();
                assert_eq!(records.len(), 1);
                assert_eq!(records[0].input_text, input);
                assert_eq!(records[0].output_text, output);
                assert_eq!(records[0].extra_data.as_deref(), Some(operation));
            }
            let report: String = target_db
                .query_row(
                    "SELECT report_json FROM product_import_runs WHERE fingerprint = ?1",
                    [&fresh.fingerprint],
                    |row| row.get(0),
                )
                .unwrap();
            let report: serde_json::Value = serde_json::from_str(&report).unwrap();
            assert_eq!(report["toolHistory"], 4);
            assert_eq!(report["javaConversionHistory"], 3);
            assert_eq!(report["operationHistory"], 4);
            assert!(scan().preview.already_imported);
        }
        assert_eq!(fs::read(&database_path).unwrap(), original);
    }

    #[test]
    fn restores_java_conversion_records_from_new_and_existing_electron_imports() {
        let temp = tempfile::tempdir().unwrap();
        let source_path = temp.path().join("MooToolNext.db");
        let database = Connection::open(&source_path).unwrap();
        database.execute_batch(r#"
            CREATE TABLE t_func_history (id INTEGER PRIMARY KEY, func_type TEXT, summary TEXT,
                input_text TEXT, output_text TEXT, extra_data TEXT, create_time TEXT);
            INSERT INTO t_func_history VALUES
                (1, 'EnCode', 'Old URL', 'A%20B', 'A B', 'URL|UrlDecode', '2025-01-02 11:12:13'),
                (2, 'encode', 'New URL', 'x y', 'x%20y', '{"tab":"url"}', '2025-01-03 11:12:13'),
                (3, 'Crypto', 'Old random', '4', '1024', '随机|RandomNum', '2025-01-04 11:12:13'),
                (4, 'ProtoBuf', 'Old Wire', '0801', 'old result', 'Wire解码|WireDecode', '2025-01-05 11:12:13');
        "#).unwrap();
        drop(database);
        let original = fs::read(&source_path).unwrap();
        let target_path = temp.path().join("target.sqlite");
        let target = LocalDataRepository::open(target_path.clone()).unwrap();
        let fingerprint = "e".repeat(64);
        let records = scan_database(
            &source_path,
            ProductImportSource::NextElectron,
            &fingerprint,
            1000,
            false,
        )
        .unwrap();
        assert_eq!(records.counts().tool_history, 4);
        let (imported, skipped) = target
            .import_product_records("next-electron", "/backup", &fingerprint, records, 500, 1000)
            .unwrap();
        assert_eq!((imported.tool_history, skipped.tool_history), (4, 0));
        let verify = |repository: &LocalDataRepository| {
            let encoding = repository.list_func_history("encode", "").unwrap();
            assert_eq!(encoding.len(), 2);
            assert_eq!(encoding[0].summary, "New URL");
            assert_eq!(encoding[1].extra_data.as_deref(), Some("URL|UrlDecode"));
            let crypto = repository.list_func_history("crypto", "").unwrap();
            assert_eq!(crypto[0].extra_data.as_deref(), Some("随机|RandomNum"));
            let protobuf = repository.list_func_history("protobuf", "").unwrap();
            assert_eq!(
                protobuf[0].extra_data.as_deref(),
                Some("Wire解码|WireDecode")
            );
        };
        verify(&target);
        drop(target);

        let database = Connection::open(&target_path).unwrap();
        database
            .execute_batch(
                "
            UPDATE t_func_history SET func_type = 'EnCode' WHERE summary = 'Old URL';
            UPDATE t_func_history SET func_type = 'Crypto' WHERE summary = 'Old random';
            UPDATE t_func_history SET func_type = 'ProtoBuf' WHERE summary = 'Old Wire';
        ",
            )
            .unwrap();
        drop(database);
        let reopened = LocalDataRepository::open(target_path).unwrap();
        verify(&reopened);
        assert_eq!(fs::read(source_path).unwrap(), original);
    }

    #[test]
    fn supplements_older_java_imports_with_database_json_without_copying_files_twice() {
        let source = tempfile::tempdir().unwrap();
        let source_path = source.path().join("MooTool.db");
        let vault = source.path().join("json-beauty");
        fs::create_dir(&vault).unwrap();
        fs::write(vault.join("sample.json"), r#"{"file":true}"#).unwrap();
        let database = Connection::open(&source_path).unwrap();
        database
            .execute_batch(
                "
            CREATE TABLE t_json_beauty (id INTEGER PRIMARY KEY, name TEXT, content TEXT,
                create_time DATETIME, modified_time DATETIME);
        ",
            )
            .unwrap();
        let raw = "  { \"id\": 9007199254740993, \"id\": true }\n";
        database
            .execute(
                "INSERT INTO t_json_beauty VALUES (1, 'Sample', ?1, NULL, '1970-01-02 00:00:00Z'),
                 (2, ' . .Regex/limits.json', '{not validated}', NULL, NULL)",
                [raw],
            )
            .unwrap();
        drop(database);
        let original = fs::read(&source_path).unwrap();
        let target = tempfile::tempdir().unwrap();
        let target_db = target.path().join("local.sqlite");
        let repository = LocalDataRepository::open(target_db.clone()).unwrap();
        let scan = || {
            scan_resolved_source(
                source.path(),
                &repository,
                ProductImportSource::Java,
                None,
                &[],
            )
            .unwrap()
        };
        let preview = scan();
        let fingerprint = preview.preview.fingerprint.clone();
        assert_eq!(preview.preview.items.vault_files, 3);
        let fresh = target.path().join("fresh");
        fs::create_dir(&fresh).unwrap();
        let first = json_vault::install(
            &fresh,
            &preview.json_vault,
            ProductImportSource::Java,
            preview.records.database.source_connection(),
        )
        .unwrap();
        assert_eq!(
            fs::read_to_string(first.join("sample.json")).unwrap(),
            r#"{"file":true}"#
        );
        let imported = first.join("Sample (Legacy).json");
        assert_eq!(fs::read_to_string(&imported).unwrap(), raw);
        use std::time::{Duration, UNIX_EPOCH};
        assert_eq!(
            fs::metadata(imported).unwrap().modified().unwrap(),
            UNIX_EPOCH + Duration::from_secs(86_400)
        );
        assert_eq!(
            fs::read_to_string(first.join("Regex_limits.json")).unwrap(),
            "{not validated}"
        );
        drop(preview);

        let migration_marker = vault.join(".migrated-from-db");
        fs::write(&migration_marker, b"done").unwrap();
        let marked = scan();
        assert_ne!(marked.preview.fingerprint, fingerprint);
        assert_eq!(marked.preview.items.vault_files, 1);
        assert!(marked.json_vault.database_documents.is_empty());
        drop(marked);
        fs::remove_file(migration_marker).unwrap();

        let target_connection = Connection::open(target_db).unwrap();
        target_connection.execute(
            r#"INSERT INTO product_import_runs (fingerprint, source_product, source_path, imported_at, report_json)
               VALUES (?1, 'java', 'legacy', 1000, '{"vaultFiles":1,"vaultFolders":0,"javaHttpAndFavorites":true}')"#,
            [&fingerprint],
        ).unwrap();
        let supplement = scan();
        assert_eq!(supplement.preview.fingerprint, fingerprint);
        assert_eq!(supplement.preview.items.vault_files, 2);
        assert!(
            supplement
                .preview
                .warnings
                .iter()
                .any(|warning| warning == "missingDataOnly")
        );
        assert!(supplement.json_vault.files.is_empty());
        let second = json_vault::install(
            &fresh,
            &supplement.json_vault,
            ProductImportSource::Java,
            supplement.records.database.source_connection(),
        )
        .unwrap();
        assert_ne!(second, first);
        assert!(!second.join("sample.json").exists());
        assert_eq!(
            fs::read_to_string(second.join("Sample (Legacy).json")).unwrap(),
            raw
        );
        let (imported, skipped) = repository
            .import_product_records(
                "java",
                "legacy",
                &fingerprint,
                supplement.records,
                500,
                2000,
            )
            .unwrap();
        assert_eq!((imported.vault_files, skipped.vault_files), (2, 0));
        let counts: (u32, u32) = target_connection.query_row(
            "SELECT json_extract(report_json, '$.vaultFiles'), json_extract(report_json, '$.javaDatabaseJsonFiles')
             FROM product_import_runs WHERE fingerprint = ?1",
            [&fingerprint],
            |row| Ok((row.get(0)?, row.get(1)?)),
        ).unwrap();
        assert_eq!(counts, (3, 2));
        assert!(scan().preview.already_imported);
        assert_eq!(fs::read(&source_path).unwrap(), original);
    }

    #[test]
    fn follows_configured_java_paths_and_honors_the_note_migration_marker() {
        let workspace = tempfile::tempdir().unwrap();
        let root = workspace.path().join("legacy");
        let home = workspace.path().join("home");
        let database = workspace.path().join("database").join("MooTool.db");
        let notes = workspace.path().join("Shared Notes");
        let vault = home.join("JSON Archive");
        for path in [
            root.join("config"),
            root.join("quick-notes"),
            root.join("json-beauty"),
            database.parent().unwrap().into(),
            notes.clone(),
            vault.clone(),
        ] {
            fs::create_dir_all(path).unwrap();
        }
        fs::write(root.join("config").join("config.setting"), format!(
            "[func.advanced]\ndbFilePath=../database\n[func.quickNote]\nquickNoteVaultPath=\"{}\"\n[func.jsonBeauty]\njsonBeautyVaultPath=~/JSON Archive\n",
            notes.display(),
        )).unwrap();
        fs::write(root.join("MooTool.db"), b"old default database").unwrap();
        fs::write(root.join("quick-notes/Old.md"), "old default text").unwrap();
        fs::write(root.join("json-beauty/old.json"), "{}").unwrap();
        let note = notes.join("Notes.md");
        fs::write(&note, "configured note").unwrap();
        let document = vault.join("sample.json");
        fs::write(&document, r#"{"external":true}"#).unwrap();
        let marker = notes.join(".migrated-from-db");
        fs::write(&marker, b"done").unwrap();
        let connection = Connection::open(&database).unwrap();
        connection
            .execute_batch(
                "
            CREATE TABLE t_quick_note (id INTEGER PRIMARY KEY, name TEXT, content TEXT);
            INSERT INTO t_quick_note VALUES (1, 'Database note', 'migrated earlier');
        ",
            )
            .unwrap();
        drop(connection);
        let original = fs::read(&database).unwrap();
        let repository = LocalDataRepository::open_in_memory().unwrap();

        let scanned = scan_resolved_source(
            &root,
            &repository,
            ProductImportSource::Java,
            Some(&home),
            &[],
        )
        .unwrap();
        assert_eq!(
            scanned.preview.source_locations.as_ref(),
            Some(&ProductImportLocations {
                database: database.display().to_string(),
                quick_notes: notes.display().to_string(),
                json_vault: vault.display().to_string(),
                images: root.join("images").display().to_string(),
            })
        );
        assert!(scanned.preview.database_found);
        assert_eq!(
            (
                scanned.preview.items.quick_notes,
                scanned.preview.items.vault_files
            ),
            (1, 1)
        );
        assert_eq!(scanned.quick_notes.notes[0].source, note);
        assert_eq!(scanned.json_vault.files[0].source, document);
        assert!(scanned.records.quick_notes.is_empty());

        let target = workspace.path().join("target");
        fs::create_dir(&target).unwrap();
        let quick_note_import = quick_notes::install(
            &target,
            &scanned.quick_notes,
            &scanned.records.quick_notes,
            ProductImportSource::Java,
        )
        .unwrap();
        let vault_import = json_vault::install(
            &target,
            &scanned.json_vault,
            ProductImportSource::Java,
            None,
        )
        .unwrap();
        assert_eq!(
            fs::read_to_string(vault_import.join("sample.json")).unwrap(),
            r#"{"external":true}"#
        );
        assert_eq!(
            fs::read_to_string(quick_note_import.directory.unwrap().join("Notes.md")).unwrap(),
            "configured note"
        );
        assert_eq!(fs::read(&database).unwrap(), original);

        let overlapping = scan_resolved_source(
            &root,
            &repository,
            ProductImportSource::Java,
            Some(&home),
            &[vault.join("target")],
        );
        assert!(matches!(overlapping, Err(message) if message.contains("separate directories")));
        fs::remove_file(marker).unwrap();
        let unmarked = scan_resolved_source(
            &root,
            &repository,
            ProductImportSource::Java,
            Some(&home),
            &[],
        )
        .unwrap();
        assert_ne!(scanned.preview.fingerprint, unmarked.preview.fingerprint);
        assert_eq!(unmarked.preview.items.quick_notes, 2);
        fs::write(&document, r#"{"external":false}"#).unwrap();
        let changed = scan_resolved_source(
            &root,
            &repository,
            ProductImportSource::Java,
            Some(&home),
            &[],
        )
        .unwrap();
        assert_ne!(unmarked.preview.fingerprint, changed.preview.fingerprint);
    }

    #[test]
    fn repairs_java_http_and_favorites_without_reimporting_the_snapshot() {
        let source = tempfile::tempdir().unwrap();
        let source_path = source.path().join("MooTool.db");
        let connection = Connection::open(&source_path).unwrap();
        connection.execute_batch(r#"
            CREATE TABLE t_msg_http (id INTEGER PRIMARY KEY, msg_name TEXT UNIQUE, method TEXT, url TEXT,
                params TEXT, headers TEXT, cookies TEXT, body TEXT, body_type TEXT, create_time DATETIME,
                modified_time DATETIME, response_body TEXT, response_headers TEXT, response_cookies TEXT);
            CREATE TABLE t_http_request_history (id INTEGER PRIMARY KEY, request_id INTEGER, title TEXT,
                method TEXT, url TEXT, params TEXT, headers TEXT, cookies TEXT, body TEXT, body_type TEXT,
                response_body TEXT, response_headers TEXT, response_cookies TEXT, status TEXT, cost_time INTEGER,
                create_time DATETIME, modified_time DATETIME);
            INSERT INTO t_msg_http VALUES (41, 'Catalog', 'POST', 'https://example.test/catalog',
                '[{"name":"limit","value":"20"}]', '[{"name":"X-Source","value":"java"}]',
                '[{"name":"session","value":"sample","expiry":"2027-01-01"}]', '{"active":true}',
                'application/json', '2025-06-01 12:00:00', '2025-06-01 12:00:01', '{"id":1}',
                'Content-Type: application/json', 'session=new');
            INSERT INTO t_http_request_history VALUES (8, 41, 'Catalog history', 'POST', 'https://example.test/catalog',
                '[]', '[]', '[]', '{}', 'application/json', '{"id":2}', '', '', '201 Created', 17,
                '2025-06-01 12:01:00', '2025-06-01 12:01:00');
            CREATE TABLE t_favorite_regex_list (id INTEGER PRIMARY KEY, title TEXT, remark TEXT, create_time DATETIME);
            CREATE TABLE t_favorite_regex_item (id INTEGER PRIMARY KEY, list_id INTEGER, name TEXT,
                value TEXT, sort_num INTEGER, remark TEXT, create_time DATETIME);
            INSERT INTO t_favorite_regex_list VALUES
                (7, 'Validation', 'From Java', 1574434141000), (8, 'Empty folder', '', '2025-06-01');
            INSERT INTO t_favorite_regex_item VALUES
                (1, 7, 'Later', 'a+', 30, 'Item note', '2025-06-01'),
                (2, 7, 'Pattern', 'z+', 10, '', '2025-06-01');
            CREATE TABLE t_favorite_cron_list (id INTEGER PRIMARY KEY, title TEXT, remark TEXT, create_time DATETIME);
            CREATE TABLE t_favorite_cron_item (id INTEGER PRIMARY KEY, list_id INTEGER, name TEXT,
                value TEXT, sort_num INTEGER, remark TEXT, create_time DATETIME);
            INSERT INTO t_favorite_cron_list VALUES (1, '默认收藏夹', '', '2025-06-01');
            INSERT INTO t_favorite_cron_item VALUES (2, 1, 'Daily', '0 0 9 * * ?', 0, '', '2025-06-01'),
                (3, 99, 'Orphaned', '0 0 8 * * ?', 1, '', '2025-06-01');
            CREATE TABLE t_favorite_color_item (id INTEGER PRIMARY KEY, list_id INTEGER, name TEXT,
                value TEXT, sort_num INTEGER, remark TEXT, create_time DATETIME);
            INSERT INTO t_favorite_color_item VALUES (1, NULL, 'Teal', '#008080', 0, 'Accent', '2025-06-01');
            CREATE TABLE t_func_history (id INTEGER PRIMARY KEY, func_type TEXT, summary TEXT);
            INSERT INTO t_func_history VALUES (1, 'Regex', 'Previous operation');
        "#).unwrap();
        drop(connection);
        let original = fs::read(&source_path).unwrap();

        let target = tempfile::tempdir().unwrap();
        let target_path = target.path().join("target.sqlite");
        let repo = LocalDataRepository::open(target_path.clone()).unwrap();
        let connection = Connection::open(target_path).unwrap();
        let initial =
            scan_resolved_source(source.path(), &repo, ProductImportSource::Java, None, &[])
                .unwrap();
        assert_eq!(initial.preview.items.operation_history, 1);
        assert_eq!(
            (
                initial.preview.items.http_requests,
                initial.preview.items.http_history
            ),
            (1, 1)
        );
        assert_eq!(
            (
                initial.preview.items.tool_favorite_folders,
                initial.preview.items.tool_favorites
            ),
            (4, 5)
        );
        let fingerprint = initial.preview.fingerprint;
        drop(initial.records);
        connection.execute(
            r#"INSERT INTO product_import_runs (fingerprint, source_product, source_path, imported_at, report_json)
                VALUES (?1, 'java', 'legacy', 1000,
                    '{"operationHistory":1,"httpRequests":0,"httpHistory":0,"toolFavoriteFolders":0,"toolFavorites":0}')"#,
            [&fingerprint],
        ).unwrap();
        connection.execute_batch(r#"
            INSERT INTO t_msg_http (id, msg_name, method, url, params, headers, cookies, body, body_type, create_time, modified_time, response_body, response_headers, response_cookies) VALUES (1, 'Catalog', 'GET', 'https://example.test/local',
                '[]', '[]', '[]', '', 'text/plain', '', '', '', '', '');
            INSERT INTO t_next_favorite_folder VALUES (1, 'regex', 'Validation', '2025-06-01');
            INSERT INTO t_next_favorite (kind, folder_id, name, value, description, create_time, sort_order)
                VALUES ('regex', 1, 'Pattern', 'local', '', '2025-06-01', 0);
        "#).unwrap();
        let repair =
            scan_resolved_source(source.path(), &repo, ProductImportSource::Java, None, &[])
                .unwrap();
        assert_eq!(repair.preview.fingerprint, fingerprint);
        assert_eq!(repair.preview.total_items, 11);
        assert!(!repair.preview.already_imported);
        assert!(
            repair
                .preview
                .warnings
                .iter()
                .any(|entry| entry == "missingDataOnly")
        );
        assert!(
            repair
                .preview
                .warnings
                .iter()
                .any(|entry| entry == "httpContents")
        );
        let (imported, skipped) = repo
            .import_product_records("java", "legacy", &fingerprint, repair.records, 500, 2000)
            .unwrap();
        assert_eq!(
            (
                imported.http_requests,
                imported.http_history,
                imported.operation_history
            ),
            (1, 1, 0)
        );
        assert_eq!(
            (
                imported.tool_favorite_folders,
                imported.tool_favorites,
                skipped.tool_favorite_folders
            ),
            (3, 5, 1)
        );
        let requests = repo.list_http_requests("").unwrap();
        let request = requests
            .iter()
            .find(|request| request.name == "Catalog (2)")
            .unwrap();
        assert_eq!(request.headers[0].value, "java");
        assert_eq!(request.params[0].value, "20");
        assert_eq!(request.cookies[0].expires, "2027-01-01");
        assert_eq!(request.response_body, r#"{"id":1}"#);
        let history = repo.list_http_history("").unwrap();
        assert_eq!(history[0].request_id_value, Some(request.id));
        assert_eq!(history[0].status, "201");
        assert_eq!(history[0].cost_time, 17);
        let regex = repo.list_named_favorites("regex", Some(1)).unwrap();
        assert_eq!(
            regex
                .iter()
                .map(|item| item.name.as_str())
                .collect::<Vec<_>>(),
            ["Pattern", "Pattern (2)", "Later"]
        );
        assert_eq!(regex[2].description, "Item note\nFrom Java");
        assert!(
            repo.list_favorite_folders("regex")
                .unwrap()
                .iter()
                .any(|folder| folder.title == "Empty folder")
        );
        assert_eq!(repo.list_named_favorites("cron", None).unwrap().len(), 2);
        assert_eq!(
            repo.list_named_favorites("color", None).unwrap()[0].value,
            "#008080"
        );
        assert!(
            scan_resolved_source(source.path(), &repo, ProductImportSource::Java, None, &[])
                .unwrap()
                .preview
                .already_imported
        );
        assert_eq!(fs::read(&source_path).unwrap(), original);
    }

    #[test]
    fn imports_java_requests_saved_before_the_http_history_upgrade() {
        let source = tempfile::tempdir().unwrap();
        let source_path = source.path().join("MooTool.db");
        let connection = Connection::open(&source_path).unwrap();
        connection.execute_batch("
            CREATE TABLE t_msg_http (id INTEGER PRIMARY KEY, msg_name TEXT UNIQUE, method TEXT, url TEXT,
                params TEXT, headers TEXT, cookies TEXT, body TEXT, body_type TEXT, create_time DATETIME, modified_time DATETIME);
            INSERT INTO t_msg_http VALUES (1, 'Old request', 'GET', 'https://example.test/old',
                '[]', '[]', '[]', '', 'text/plain', 1574434141000, '2025-06-01 12:00:00');
        ").unwrap();
        drop(connection);
        let repository = LocalDataRepository::open(source.path().join("target.sqlite")).unwrap();
        let fingerprint = "c".repeat(64);
        let records = scan_database(
            &source_path,
            ProductImportSource::Java,
            &fingerprint,
            1000,
            false,
        )
        .unwrap();
        assert_eq!(
            (
                records.counts().http_requests,
                records.counts().http_history
            ),
            (1, 0)
        );
        let (imported, _) = repository
            .import_product_records("java", "legacy", &fingerprint, records, 500, 1000)
            .unwrap();
        assert_eq!(imported.http_requests, 1);
        let requests = repository.list_http_requests("").unwrap();
        assert_eq!(requests[0].url, "https://example.test/old");
        assert!(requests[0].response_body.is_empty());
        assert!(requests[0].response_headers.is_empty());
        assert!(requests[0].response_cookies.is_empty());
    }

    #[test]
    fn repairs_electron_favorites_and_keeps_local_order_and_conflicting_values() {
        let directory = tempfile::tempdir().unwrap();
        let source_path = directory.path().join("MooToolNext.db");
        let source = Connection::open(&source_path).unwrap();
        source.execute_batch(r#"
            CREATE TABLE t_next_favorite_folder (id INTEGER PRIMARY KEY, kind TEXT, title TEXT, create_time TEXT);
            CREATE TABLE t_next_favorite (id INTEGER PRIMARY KEY, kind TEXT, folder_id INTEGER, name TEXT,
                value TEXT, description TEXT, create_time TEXT, sort_order INTEGER);
            INSERT INTO t_next_favorite_folder VALUES
                (7, 'regex', 'Utilities', '2025-06-01'), (8, 'regex', 'Empty folder', '2025-06-02'),
                (9, 'color', 'Utilities', '2025-06-02'), (10, 'cron', 'Schedules', '2025-06-02');
            INSERT INTO t_next_favorite VALUES
                (1, 'regex', 7, 'A later', 'a+', '', '2025-06-03', 20),
                (2, 'regex', 7, 'Z first', 'z+', '', '2025-06-03', 0),
                (3, 'regex', 7, 'Find', 'incoming', 'Source note', '2025-06-03', 10),
                (4, 'regex', 7, 'Duplicate', 'same', 'Equal note', '2025-06-03', 12),
                (5, 'color', 9, 'Teal', '#008080', 'Palette note', '2025-06-04', 3),
                (6, 'cron', 10, 'Weekly', '0 15 10 ? * MON-FRI', 'Weekdays', '2025-06-04', 2);
        "#).unwrap();
        drop(source);
        let original = fs::read(&source_path).unwrap();

        let target_path = directory.path().join("target.sqlite");
        let target = LocalDataRepository::open(target_path.clone()).unwrap();
        let conn = Connection::open(&target_path).unwrap();
        conn.execute_batch(r#"
            INSERT INTO t_next_favorite_folder VALUES
                (1, 'regex', 'Utilities', '2025-12-01'), (7, 'regex', 'Local folder', '2025-12-02');
            INSERT INTO t_next_favorite (kind, folder_id, name, value, description, create_time, sort_order) VALUES
                ('regex', 1, 'Z local', 'local', '', '2025-12-01', 0),
                ('regex', 1, 'Duplicate', 'same', 'Equal note', '2025-12-01', 60),
                ('regex', 1, 'Find', 'kept', 'Local note', '2025-12-01', 90);
        "#).unwrap();
        let fingerprint = "a".repeat(64);
        conn.execute(
            r#"INSERT INTO product_import_runs (fingerprint, source_product, source_path, imported_at, report_json)
               VALUES (?1, 'next-electron', '/backup', 1000, '{"toolHistory":5,"httpRequests":1,"quickNoteAttachments":0}')"#,
            [&fingerprint],
        ).unwrap();
        let mut records = scan_database(
            &source_path,
            ProductImportSource::NextElectron,
            &fingerprint,
            1000,
            false,
        )
        .unwrap();
        assert_eq!(
            (
                records.counts().tool_favorite_folders,
                records.counts().tool_favorites
            ),
            (4, 6)
        );
        records.repair_from = Some(fingerprint.clone());
        let (imported, skipped) = target
            .import_product_records("next-electron", "/backup", &fingerprint, records, 500, 1000)
            .unwrap();
        assert_eq!(
            (imported.tool_favorite_folders, imported.tool_favorites),
            (3, 5)
        );
        assert_eq!(
            (skipped.tool_favorite_folders, skipped.tool_favorites),
            (1, 1)
        );
        let list = target.list_named_favorites("regex", Some(1)).unwrap();
        assert_eq!(
            list.iter()
                .map(|favorite| favorite.name.as_str())
                .collect::<Vec<_>>(),
            [
                "Z local",
                "Duplicate",
                "Find",
                "Z first",
                "Find (2)",
                "A later",
            ]
        );
        assert_eq!(list[2].value, "kept");
        assert_eq!(list[4].value, "incoming");
        assert_eq!(list[4].description, "Source note");
        assert_eq!(list[4].create_time, "2025-06-03");
        assert!(
            target
                .list_named_favorites("regex", Some(7))
                .unwrap()
                .is_empty()
        );
        assert!(
            target
                .list_favorite_folders("regex")
                .unwrap()
                .iter()
                .any(|folder| folder.title == "Empty folder")
        );
        assert_eq!(
            target.list_named_favorites("color", None).unwrap()[0].value,
            "#008080"
        );
        assert_eq!(
            target.list_named_favorites("cron", None).unwrap()[0].description,
            "Weekdays"
        );
        assert_eq!(
            target.product_import_status(&fingerprint).unwrap(),
            ProductImportStatus::Imported {
                http: true,
                quick_note_files: true,
                tool_history: true,
                tool_favorites: true,
                json_vault: false,
                java_database_json: false,
                java_conversion_history: false,
                translation_preferences: false,
                desktop_preferences: false,
                automation_preferences: false,
                interaction_preferences: false,
                runtime_drafts: false,
                tool_preferences: false,
                tool_drafts: false,
            }
        );
        let replay = "b".repeat(64);
        let records = scan_database(
            &source_path,
            ProductImportSource::NextElectron,
            &replay,
            2000,
            false,
        )
        .unwrap();
        let (imported, skipped) = target
            .import_product_records("next-electron", "/backup", &replay, records, 500, 2000)
            .unwrap();
        assert_eq!(imported.tool_favorites, 0);
        assert_eq!(skipped.tool_favorites, 6);
        assert_eq!(fs::read(source_path).unwrap(), original);
    }

    #[test]
    fn imports_older_flat_favorites_into_the_default_folder_and_can_edit_electron_names() {
        let directory = tempfile::tempdir().unwrap();
        let source_path = directory.path().join("MooToolNext.db");
        let source = Connection::open(&source_path).unwrap();
        source.execute_batch(
            "CREATE TABLE t_next_favorite (id INTEGER PRIMARY KEY, kind TEXT, name TEXT, value TEXT, description TEXT, create_time TEXT);
             INSERT INTO t_next_favorite VALUES (1, 'regex', 'Second', 'b', '', '2025-06-01');",
        ).unwrap();
        let long_name = "月".repeat(120);
        source.execute(
            "INSERT INTO t_next_favorite VALUES (2, 'regex', ?1, 'a', 'Original note', '2025-06-01')",
            [&long_name],
        ).unwrap();
        drop(source);
        let fingerprint = "a".repeat(64);
        let records = scan_database(
            &source_path,
            ProductImportSource::NextElectron,
            &fingerprint,
            1000,
            false,
        )
        .unwrap();
        let target = LocalDataRepository::open(directory.path().join("target.sqlite")).unwrap();
        let (imported, _) = target
            .import_product_records("next-electron", "/backup", &fingerprint, records, 500, 1000)
            .unwrap();
        assert_eq!(
            (imported.tool_favorite_folders, imported.tool_favorites),
            (1, 2)
        );
        let folders = target.list_favorite_folders("regex").unwrap();
        assert_eq!(
            (folders.len(), folders[0].title.as_str()),
            (1, "默认收藏夹")
        );
        let records = target
            .list_named_favorites("regex", Some(folders[0].id))
            .unwrap();
        assert_eq!(records[0].name, "Second");
        assert_eq!(records[1].name, long_name);
        let saved = target
            .save_named_favorite(crate::contracts::local_data::SaveNamedFavoriteInput {
                id: Some(records[1].id),
                kind: "regex".into(),
                folder_id: Some(records[1].folder_id),
                name: long_name.clone(),
                value: records[1].value.clone(),
                description: Some("Updated note".into()),
            })
            .unwrap();
        assert_eq!(saved.name, long_name);
        assert_eq!(saved.description, "Updated note");
        assert_eq!(
            target
                .rename_favorite_folder(folders[0].id, &long_name)
                .unwrap()
                .title,
            long_name
        );
    }

    #[test]
    fn repairs_tool_history_with_original_payload_and_keeps_the_recent_local_entries() {
        let temp = tempfile::tempdir().unwrap();
        let source_path = temp.path().join("MooToolNext.db");
        let source = Connection::open(&source_path).unwrap();
        source.execute_batch(r#"
            CREATE TABLE t_func_history (id INTEGER PRIMARY KEY, func_type TEXT NOT NULL, summary TEXT,
                 input_text TEXT, output_text TEXT, extra_data TEXT, create_time TEXT);
            INSERT INTO t_func_history VALUES
                (1, 'textDiff', 'Earlier diff', 'start', 'old', NULL, '2025-10-01 12:00:00'),
                (2, 'textDiff', 'Saved diff', 'left side', 'right side',
                    '{"ignoreWhitespace":true,"highlightMode":"lines"}', '2025-11-01 12:00:00'),
                (3, 'calculator', 'Sum', '1 + 2', '3', NULL, '2025-11-02 12:00:00'),
                (4, 'not a type', 'Invalid category', 'x', 'y', NULL, '2025-11-02 12:00:00');
        "#).unwrap();
        drop(source);
        let before = fs::read(&source_path).unwrap();

        let target_path = temp.path().join("target.sqlite");
        let target = LocalDataRepository::open(target_path.clone()).unwrap();
        let conn = Connection::open(target_path).unwrap();
        conn.execute_batch(r#"
            WITH RECURSIVE fixture(id) AS (SELECT 1 UNION ALL SELECT id + 1 FROM fixture WHERE id < 199)
            INSERT INTO t_func_history (func_type, summary, input_text, output_text, create_time)
            SELECT 'textDiff', 'Local ' || id, 'unchanged', 'local result', '2025-12-01 12:00:00' FROM fixture;
            INSERT INTO t_func_history (func_type, summary, input_text, output_text, create_time)
                VALUES ('calculator', 'Sum', '1 + 2', '3', '2025-11-02 12:00:00');
        "#).unwrap();
        let fingerprint = "a".repeat(64);
        conn.execute(
            r#"INSERT INTO product_import_runs (fingerprint, source_product, source_path, imported_at, report_json)
               VALUES (?1, 'next-electron', '/backup', 1000, '{"operationHistory":4,"httpRequests":1,"quickNoteAttachments":3}')"#,
            [&fingerprint],
        ).unwrap();
        let mut records = scan_database(
            &source_path,
            ProductImportSource::NextElectron,
            &fingerprint,
            1000,
            false,
        )
        .unwrap();
        assert_eq!(
            (
                records.counts().tool_history,
                records.counts().operation_history
            ),
            (3, 0)
        );
        records.repair_from = Some(fingerprint.clone());
        let (imported, skipped) = target
            .import_product_records("next-electron", "/backup", &fingerprint, records, 500, 1000)
            .unwrap();
        assert_eq!((imported.tool_history, skipped.tool_history), (1, 2));
        let all = target.list_func_history("textDiff", "").unwrap();
        assert_eq!(all.len(), 200);
        assert_eq!(all[0].summary, "Local 199");
        let history = all.last().unwrap();
        assert_eq!(
            (
                &*history.summary,
                &*history.input_text,
                &*history.output_text
            ),
            ("Saved diff", "left side", "right side")
        );
        assert_eq!(
            history.extra_data.as_deref(),
            Some(r#"{"ignoreWhitespace":true,"highlightMode":"lines"}"#)
        );
        assert_eq!(history.create_time, "2025-11-01 12:00:00");
        assert_eq!(target.list_func_history("calculator", "").unwrap().len(), 1);
        assert_eq!(
            target.product_import_status(&fingerprint).unwrap(),
            ProductImportStatus::Imported {
                http: true,
                quick_note_files: true,
                tool_history: true,
                tool_favorites: false,
                json_vault: false,
                java_database_json: false,
                java_conversion_history: false,
                translation_preferences: false,
                desktop_preferences: false,
                automation_preferences: false,
                interaction_preferences: false,
                runtime_drafts: false,
                tool_preferences: false,
                tool_drafts: false,
            }
        );
        assert_eq!(fs::read(source_path).unwrap(), before);
    }

    #[test]
    fn supplements_bmp_images_without_duplicating_the_previously_migrated_gallery() {
        let source = tempfile::tempdir().unwrap();
        let images = source.path().join("images");
        fs::create_dir(&images).unwrap();
        let fixture = image::RgbImage::from_pixel(2, 3, image::Rgb([91, 152, 17]));
        fixture.save(images.join("first.png")).unwrap();
        let target = tempfile::tempdir().unwrap();
        let library = target.path().join("images");
        let repository = LocalDataRepository::open(target.path().join("local.sqlite")).unwrap();
        let scan = || {
            scan_resolved_source(
                source.path(),
                &repository,
                ProductImportSource::NextElectron,
                None,
                &[],
            )
            .unwrap()
        };
        let install = |mut scanned: ScannedSource| {
            let copied = install_images(&library, &scanned.images, &repository).unwrap();
            scanned.records.images = copied.image_assets;
            repository
                .import_product_records(
                    "next-electron",
                    "/backup",
                    &scanned.preview.fingerprint,
                    scanned.records,
                    10,
                    1000,
                )
                .unwrap()
                .0
        };
        assert_eq!(install(scan()).images, 1);
        fixture.save(images.join("bitmap.bmp")).unwrap();
        File::options()
            .write(true)
            .open(images.join("bitmap.bmp"))
            .unwrap()
            .set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000))
            .unwrap();

        let supplement = scan();
        assert_eq!(supplement.preview.items.images, 1);
        assert!(
            supplement
                .preview
                .warnings
                .iter()
                .any(|warning| warning == "missingDataOnly")
        );
        assert_eq!(install(supplement).images, 1);
        assert_eq!(repository.list_image_assets().unwrap().len(), 2);
        let bmp = repository.get_image_asset("bitmap.bmp").unwrap().unwrap();
        assert_eq!(bmp.updated_at, 1_700_000_000_000);
        assert_eq!(
            (bmp.mime_type.as_str(), bmp.width, bmp.height),
            ("image/bmp", 2, 3)
        );
        assert_eq!(
            fs::read(library.join("bitmap.bmp")).unwrap(),
            fs::read(images.join("bitmap.bmp")).unwrap()
        );
        assert!(scan().preview.already_imported);
    }

    #[test]
    fn repairs_note_files_from_a_legacy_fingerprint_without_reimporting_http() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("import.sqlite");
        let repository = LocalDataRepository::open(path.clone()).unwrap();
        let legacy = "a".repeat(64);
        let current = "b".repeat(64);
        let conn = Connection::open(path).unwrap();
        conn.execute(
            r#"INSERT INTO product_import_runs (fingerprint, source_product, source_path, imported_at, report_json)
               VALUES (?1, 'next-electron', '/backup', 1000, '{"quickNotes":1,"httpRequests":2,"httpHistory":3}')"#,
            [&legacy],
        ).unwrap();
        let (previous, status) =
            prior_product_import(&repository, &[&current, &legacy, &legacy]).unwrap();
        assert_eq!(previous, legacy);
        assert_eq!(
            status,
            ProductImportStatus::Imported {
                http: true,
                quick_note_files: false,
                tool_history: false,
                tool_favorites: false,
                json_vault: false,
                java_database_json: false,
                java_conversion_history: false,
                translation_preferences: false,
                desktop_preferences: false,
                automation_preferences: false,
                interaction_preferences: false,
                runtime_drafts: false,
                tool_preferences: false,
                tool_drafts: false,
            }
        );
        let records = ProductImportRecords {
            repair_from: Some(previous.into()),
            quick_note_files: QuickNoteBackup {
                note_count: 1,
                directory_count: 2,
                file_count: 4,
            },
            ..Default::default()
        };
        let (imported, skipped) = repository
            .import_product_records("next-electron", "/backup", &current, records, 500, 1000)
            .unwrap();
        assert_eq!(
            (
                imported.quick_notes,
                imported.quick_note_folders,
                imported.quick_note_attachments
            ),
            (1, 2, 3)
        );
        assert_eq!(imported.http_requests, 0);
        assert_eq!(skipped.total(), 0);
        assert_eq!(
            prior_product_import(&repository, &[&current, &legacy, &legacy]).unwrap(),
            (
                current.as_str(),
                ProductImportStatus::Imported {
                    http: true,
                    quick_note_files: true,
                    tool_history: false,
                    tool_favorites: false,
                    json_vault: false,
                    java_database_json: false,
                    java_conversion_history: false,
                    translation_preferences: false,
                    desktop_preferences: false,
                    automation_preferences: false,
                    interaction_preferences: false,
                    runtime_drafts: false,
                    tool_preferences: false,
                    tool_drafts: false,
                }
            )
        );
        let previous_http: i64 = conn.query_row(
            "SELECT json_extract(report_json, '$.httpRequests') FROM product_import_runs WHERE fingerprint = ?1",
            [&current], |row| row.get(0),
        ).unwrap();
        assert_eq!(previous_http, 2);
    }

    #[test]
    fn repairs_json_vault_files_from_an_older_snapshot_once() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().join("source");
        let incoming = root.join("json-vault").join("Project");
        fs::create_dir_all(incoming.join("Empty")).unwrap();
        fs::create_dir_all(root.join("quick-notes").join("Folder")).unwrap();
        let file = incoming.join("draft.JSON");
        let content = "{\r\n  \"key\": 9007199254740993, \"key\": null\r\n}\r\n";
        fs::write(&file, content).unwrap();
        let sources = [SourceFile {
            source: file.clone(),
            relative: PathBuf::from("json-vault")
                .join("Project")
                .join("draft.JSON"),
        }];
        let product = ProductImportSource::NextElectron;
        let previous = fingerprint_with_folders(
            source_fingerprint(product, &sources).unwrap(),
            &[PathBuf::from("Folder")],
            b"\0quick-note-folder\0",
        );
        let database = directory.path().join("target.sqlite");
        let repository = LocalDataRepository::open(database.clone()).unwrap();
        let connection = Connection::open(database).unwrap();
        connection.execute(
            r#"INSERT INTO product_import_runs (fingerprint, source_product, source_path, imported_at, report_json)
               VALUES (?1, 'next-electron', '/backup', 1000, '{"quickNotes":2,"quickNoteAttachments":0,"httpRequests":3,"vaultFiles":0}')"#,
            [&previous],
        ).unwrap();

        let scanned = scan_resolved_source(&root, &repository, product, None, &[]).unwrap();
        assert_ne!(scanned.preview.fingerprint, previous);
        assert_eq!(
            scanned.records.repair_from.as_deref(),
            Some(previous.as_str())
        );
        assert_eq!(scanned.preview.items.vault_files, 1);
        assert_eq!(scanned.preview.items.vault_folders, 2);
        assert_eq!(scanned.preview.total_items, 3);

        let destination = directory.path().join("active");
        let existing = destination.join("Imported Next Electron").join("Project");
        fs::create_dir_all(&existing).unwrap();
        fs::write(existing.join("draft.JSON"), "[]").unwrap();
        let installed =
            json_vault::install(&destination, &scanned.json_vault, product, None).unwrap();
        assert_eq!(installed, destination.join("Imported Next Electron-2"));
        assert!(installed.join("Project/Empty").is_dir());
        assert_eq!(
            fs::read_to_string(existing.join("draft.JSON")).unwrap(),
            "[]"
        );
        assert_eq!(fs::read_to_string(&file).unwrap(), content);
        let active = VaultRepository::default();
        active.configure_without_watcher(destination).unwrap();
        let opened = active
            .read_document("Imported Next Electron-2/Project/draft.JSON")
            .unwrap();
        assert_eq!(opened.content, content);

        let (imported, skipped) = repository
            .import_product_records(
                product.id(),
                &scanned.preview.source_directory,
                &scanned.preview.fingerprint,
                scanned.records,
                500,
                1001,
            )
            .unwrap();
        assert_eq!(imported, scanned.preview.items);
        assert_eq!(skipped.total(), 0);
        let http_count: i64 = connection.query_row(
            "SELECT json_extract(report_json, '$.httpRequests') FROM product_import_runs WHERE fingerprint = ?1",
            [&scanned.preview.fingerprint], |row| row.get(0),
        ).unwrap();
        assert_eq!(http_count, 3);
        assert!(
            scan_resolved_source(&root, &repository, product, None, &[])
                .unwrap()
                .preview
                .already_imported
        );
    }

    #[test]
    fn imports_electron_http_from_a_backup_and_relinks_history_without_replacing_local_requests() {
        let source = tempfile::tempdir().expect("source");
        let backup_database = source.path().join("database");
        fs::create_dir(&backup_database).unwrap();
        let database_path = backup_database.join("MooToolNext.db");
        let source_db = Connection::open(&database_path).unwrap();
        source_db.execute_batch(
            r#"CREATE TABLE t_msg_http (id INTEGER PRIMARY KEY, msg_name TEXT UNIQUE, method TEXT, url TEXT,
                 params TEXT, headers TEXT, cookies TEXT, body TEXT, body_type TEXT, create_time TEXT,
                 modified_time TEXT, response_body TEXT, response_headers TEXT, response_cookies TEXT);
             CREATE TABLE t_http_request_history (id INTEGER PRIMARY KEY, request_id INTEGER, title TEXT, method TEXT,
                 url TEXT, params TEXT, headers TEXT, cookies TEXT, body TEXT, body_type TEXT,
                 response_body TEXT, response_headers TEXT, response_cookies TEXT, status TEXT, cost_time INTEGER,
                 create_time TEXT, modified_time TEXT);
             INSERT INTO t_msg_http (id, msg_name, method, url, headers, cookies, create_time, modified_time, response_body)
             VALUES (1, 'Status', 'POST', 'https://source.example/status',
               '[{"name":"Authorization","value":"fixture"}]',
               '[{"name":"session","value":"fixture","domain":"source.example","expiry":"2026-01-01","enabled":false}]',
               '2025-07-01 10:00:00', '2025-07-01 10:00:01', 'saved response');"#,
        ).unwrap();
        source_db.execute_batch(
            "INSERT INTO t_http_request_history (id, request_id, title, method, url, response_body, response_headers, response_cookies, status, cost_time, create_time, modified_time)
             VALUES (1, 1, 'Recorded request', 'POST', 'https://source.example/status', 'first response', 'Content-Type: text/plain', 'test=value', '201 Created', 12, '2025-07-02 12:00:00', '2025-07-02 12:00:00'),
                    (2, 99, '', 'GET', 'https://source.example/other', '', '', '', '404 Not Found', 9, '2025-07-02 12:00:00', '2025-07-02 12:00:00');",
        ).unwrap();
        drop(source_db);
        let source_bytes = fs::read(&database_path).unwrap();
        let resolved = electron_source_file(source.path(), "database", "MooToolNext.db").unwrap();
        assert_eq!(resolved, database_path);

        let target = tempfile::tempdir().expect("target");
        let target_path = target.path().join("target.sqlite3");
        let repo = LocalDataRepository::open(target_path.clone()).unwrap();
        let conn = Connection::open(target_path).unwrap();
        conn.execute_batch(
            "INSERT INTO t_msg_http (id, msg_name, method, url, params, headers, cookies, body, body_type, create_time, modified_time, response_body, response_headers, response_cookies) VALUES
               (1, 'Status', 'GET', 'https://local.example/status', '[]', '[]', '[]',
                '', 'text/plain', '2025-09-01 12:00:00', '2025-09-01 12:00:00', '', '', '');
             INSERT INTO t_http_request_history (id, request_id, title, method, url, params, headers, cookies, body, body_type, response_body, response_headers, response_cookies, status, cost_time, create_time, modified_time) VALUES
               (1, 1, 'Local history', 'GET', 'https://local.example/status', '[]', '[]', '[]',
                '', 'text/plain', '', '', '', '200 OK', 2, '2025-09-01 12:00:00', '2025-09-01 12:00:00');",
        ).unwrap();
        let fingerprint = "a".repeat(64);
        conn.execute(
            r#"INSERT INTO product_import_runs (fingerprint, source_product, source_path, imported_at, report_json)
             VALUES (?1, 'next-electron', '/backup', 1000, '{"quickNotes":2}')"#,
            [&fingerprint],
        ).unwrap();
        assert_eq!(
            repo.product_import_status(&fingerprint).unwrap(),
            ProductImportStatus::Imported {
                http: false,
                quick_note_files: false,
                tool_history: false,
                tool_favorites: false,
                json_vault: false,
                java_database_json: false,
                java_conversion_history: false,
                translation_preferences: false,
                desktop_preferences: false,
                automation_preferences: false,
                interaction_preferences: false,
                runtime_drafts: false,
                tool_preferences: false,
                tool_drafts: false,
            }
        );

        let mut records = scan_database(
            &resolved,
            ProductImportSource::NextElectron,
            &fingerprint,
            1000,
            false,
        )
        .unwrap();
        assert_eq!(
            (
                records.counts().http_requests,
                records.counts().http_history
            ),
            (1, 2)
        );
        records.repair_from = Some(fingerprint.clone());
        let (imported, skipped) = repo
            .import_product_records("next-electron", "/backup", &fingerprint, records, 500, 1000)
            .unwrap();
        assert_eq!(
            (
                imported.http_requests,
                imported.http_history,
                skipped.total()
            ),
            (1, 2, 0)
        );
        let requests = repo.list_http_requests("").unwrap();
        assert_eq!(requests[0].url, "https://local.example/status");
        assert_eq!(requests[1].name, "Status (2)");
        assert_eq!(requests[1].headers[0].name, "Authorization");
        assert_eq!(requests[1].headers[0].id, "entry-0");
        assert!(requests[1].headers[0].enabled);
        assert!(!requests[1].cookies[0].enabled);
        assert_eq!(requests[1].cookies[0].expires, "2026-01-01");
        assert_eq!(requests[1].response_body, "saved response");
        let history = repo.list_http_history("").unwrap();
        // Import adds records oldest first. The HTTP pane orders by insertion ID,
        // even when the source workspace clock predates the local workspace.
        assert_eq!(history[0].request_id_value, None);
        assert_eq!(history[1].request_id_value, Some(requests[1].id));
        assert_eq!(history[1].status, "201");
        assert_eq!(history[1].cost_time, 12);
        assert!(history[1].response_cookies.is_empty());
        assert!(history[2].title.is_empty());
        assert_eq!(history[2].id, 1);
        assert_eq!(
            repo.product_import_status(&fingerprint).unwrap(),
            ProductImportStatus::Imported {
                http: true,
                quick_note_files: false,
                tool_history: false,
                tool_favorites: false,
                json_vault: false,
                java_database_json: false,
                java_conversion_history: false,
                translation_preferences: false,
                desktop_preferences: false,
                automation_preferences: false,
                interaction_preferences: false,
                runtime_drafts: false,
                tool_preferences: false,
                tool_drafts: false,
            }
        );
        let quick_notes: i64 = conn.query_row(
            "SELECT json_extract(report_json, '$.quickNotes') FROM product_import_runs WHERE fingerprint = ?1",
            [&fingerprint], |row| row.get(0),
        ).unwrap();
        assert_eq!(quick_notes, 2);

        let refreshed_fingerprint = "b".repeat(64);
        let records = scan_database(
            &resolved,
            ProductImportSource::NextElectron,
            &refreshed_fingerprint,
            2000,
            false,
        )
        .unwrap();
        let (imported, skipped) = repo
            .import_product_records(
                "next-electron",
                "/backup",
                &refreshed_fingerprint,
                records,
                500,
                2000,
            )
            .unwrap();
        assert_eq!((imported.http_requests, imported.http_history), (0, 0));
        assert_eq!((skipped.http_requests, skipped.http_history), (1, 2));
        assert_eq!(fs::read(&resolved).unwrap(), source_bytes);
    }

    #[test]
    fn scans_source_database_without_changing_a_byte() {
        let directory = tempfile::TempDir::new().expect("source product directory");
        let database_path = directory.path().join("MooTool.db");
        let connection = Connection::open(&database_path).expect("source database");
        connection
            .execute_batch(
                "CREATE TABLE t_quick_note (
                    id INTEGER PRIMARY KEY,
                    name TEXT,
                    content TEXT
                 );
                 INSERT INTO t_quick_note VALUES (1, 'Source note', 'read only');",
            )
            .expect("source fixture");
        drop(connection);
        let before = fs::read(&database_path).expect("source bytes before scan");

        let records = scan_database(
            &database_path,
            ProductImportSource::Java,
            &"a".repeat(64),
            1_000,
            false,
        )
        .expect("read-only scan");

        assert_eq!(records.quick_notes.len(), 1);
        assert_eq!(records.quick_notes[0].title, "Source note");
        assert_eq!(
            fs::read(&database_path).expect("source bytes after scan"),
            before
        );
    }

    #[test]
    fn parses_only_safe_settings_and_skips_secrets() {
        let patch = parse_java_settings(&parse_sectioned_settings(
            "[setting.common]\nlocale=ja_JP\nautoCheckUpdate=false\nautoDownloadUpdate=false\n\
             [setting.http]\nhttpProxyPassword=secret\n\
             [setting.custom]\ntabCompact=true\n\
             [func.jsonBeauty]\njsonBeautyFontSize=16",
        ));
        assert_eq!(patch.language, Some(AppLanguage::Japanese));
        assert_eq!(patch.auto_check_updates, Some(false));
        let mut imported = AppSettings::default();
        patch.apply(&mut imported);
        assert!(!imported.general.auto_check_updates);
        assert!(!imported.general.auto_download_updates);
        assert_eq!(patch.hide_navigation_titles, Some(true));
        assert_eq!(patch.editor_font_size, Some(16));

        let electron = parse_electron_settings(
            br#"{"settings":{"general":{"language":"en-US"},"appearance":{"theme":"dark"},"secrets":{"gitToken":"secret"}}}"#,
        )
        .expect("Electron settings");
        assert_eq!(electron.language, Some(AppLanguage::English));
        assert_eq!(electron.theme, Some(ThemePreference::Dark));

        let layout = parse_electron_settings(
            br#"{"settings":{"layout":{"navigationStyle":"card","compactNavigation":true,"showSeparators":true,"hideNavigationTitles":true,"showRecent":false,"favoriteToolIds":["quickNote","mootool","colorBoard","quickNote","unknown"],"hiddenNavigationToolIds":["quickNote","hardware","unknown"]}}}"#,
        )
        .expect("Electron layout settings");
        let mut settings = AppSettings::default();
        settings.layout.favorite_tool_ids.push("json".into());
        layout.apply(&mut settings);
        layout.apply(&mut settings);
        assert_eq!(
            settings.layout.favorite_tool_ids,
            ["json", "quick-note", "color"]
        );
        assert_eq!(layout.navigation_style, Some(NavigationStyle::Card));
        assert_eq!(layout.compact_navigation, Some(true));
        assert_eq!(layout.show_separators, Some(true));
        assert_eq!(layout.hide_navigation_titles, Some(true));
        assert_eq!(layout.show_recent, Some(false));
        assert_eq!(
            layout.hidden_navigation_tool_ids,
            Some(vec!["quick-note".into(), "system".into()])
        );
    }

    #[test]
    fn imports_navigation_spacing_and_titles_independently() {
        let mut settings = AppSettings::default();
        let compact = parse_electron_settings(br#"{"layout":{"compactNavigation":true}}"#).unwrap();
        assert_eq!(compact.hide_navigation_titles, None);
        compact.apply(&mut settings);
        assert!(settings.layout.compact_navigation);
        assert!(!settings.layout.hide_navigation_titles);

        parse_electron_settings(br#"{"layout":{"sidebarCompact":true}}"#)
            .unwrap()
            .apply(&mut settings);
        assert!(settings.layout.hide_navigation_titles);

        parse_electron_settings(
            br#"{"layout":{"sidebarCompact":true,"hideNavigationTitles":false}}"#,
        )
        .unwrap()
        .apply(&mut settings);
        assert!(!settings.layout.hide_navigation_titles);
        assert!(settings.layout.compact_navigation);
    }

    #[test]
    fn imports_electron_appearance_without_replacing_preferences_with_unknown_values() {
        let mut settings = AppSettings::default();
        let patch = parse_electron_settings(
            br#"{"appearance":{
            "interfaceStyle":"miui-v5","windowMaterial":"liquid-glass",
            "fontFamily":"mono","fontSize":17,"unifiedBackground":false
        }}"#,
        )
        .unwrap();
        assert!(!patch.preferences_are_empty());
        patch.apply(&mut settings);
        assert_eq!(settings.appearance.interface_style, InterfaceStyle::MiuiV5);
        assert_eq!(
            settings.appearance.window_material,
            WindowMaterial::LiquidGlass
        );
        assert_eq!(settings.appearance.font_family, "ui-monospace");
        assert_eq!(settings.appearance.font_size, 17);
        assert!(!settings.appearance.unified_background);
        let invalid = parse_electron_settings(
            br#"{"appearance":{
            "interfaceStyle":"future","windowMaterial":"unknown",
            "fontFamily":"bad\nname","fontSize":240,"unifiedBackground":1
        }}"#,
        )
        .unwrap();
        assert!(invalid.preferences_are_empty());
    }

    #[test]
    fn imports_window_preferences_once_and_preserves_system_shortcuts() {
        let source = tempfile::tempdir().unwrap();
        let input = r#"{"settings":{
            "general":{"trayEnabled":false,"closeBehavior":"hide","startMaximized":true},
            "shortcuts":{"search":"CmdOrCtrl+,","settings":"CmdOrCtrl+K",
                         "globalSearch":"Control+U","globalSearchEnabled":true}
        }}"#;
        let file = source.path().join("mootool-next.json");
        fs::write(&file, input).unwrap();
        let target = tempfile::tempdir().unwrap();
        let db = target.path().join("import.sqlite");
        let repo = LocalDataRepository::open(db.clone()).unwrap();
        let product = ProductImportSource::NextElectron;
        let scan = || scan_resolved_source(source.path(), &repo, product, None, &[]).unwrap();
        let fingerprint = scan().preview.fingerprint;
        Connection::open(db).unwrap().execute(
            r#"INSERT INTO product_import_runs (fingerprint, source_product, source_path, imported_at, report_json)
               VALUES (?1, 'next-electron', '/source', 1000, '{"desktopPreferences":true}')"#,
            [&fingerprint],
        ).unwrap();

        let repair = scan();
        let stale = scan();
        assert_eq!(repair.preview.total_items, 1);
        assert!(
            repair
                .preview
                .warnings
                .iter()
                .any(|warning| warning == "interactionPreferences")
        );
        let mut actual = AppSettings::default();
        let mut expected = actual.clone();
        expected.general.tray_enabled = false;
        expected.general.close_behavior = CloseBehavior::Hide;
        expected.shortcuts.search = "CmdOrCtrl+,".into();
        expected.shortcuts.settings = "CmdOrCtrl+K".into();
        repair.settings_patch.apply(&mut actual);
        assert_eq!(actual, expected);
        actual.validate().unwrap();
        let import = |records| {
            repo.import_product_records(product.id(), "/source", &fingerprint, records, 500, 2)
        };
        import(repair.records).unwrap();
        assert!(scan().preview.already_imported);
        assert!(import(stale.records).is_err());
        assert_eq!(fs::read_to_string(file).unwrap(), input);
    }

    #[test]
    fn invalid_and_conflicting_shortcuts_do_not_displace_usable_bindings() {
        for input in [
            r#"{"shortcuts":{"search":"CmdOrCtrl+Shift+Space","settings":"Ctrl+I"}}"#,
            r#"{"shortcuts":{"settings":"CmdOrCtrl+K"}}"#,
            r#"{"shortcuts":{"settings":"CmdOrCtrl+="}}"#,
            r#"{"shortcuts":{"search":"CmdOrCtrl+Q"}}"#,
            r#"{"shortcuts":{"search":"Ctrl+P","settings":"Control+p"}}"#,
            r#"{"shortcuts":{"search":"Ctrl+Ctrl+P","settings":"Z"}}"#,
            r#"{"shortcuts":{"globalSearch":"Ctrl+E","globalSearchEnabled":true}}"#,
            r#"{"general":{"closeBehavior":"unknown","trayEnabled":"false"}}"#,
        ] {
            let patch = parse_electron_settings(input.as_bytes()).unwrap();
            let mut actual = AppSettings::default();
            patch.apply(&mut actual);
            assert_eq!(actual, AppSettings::default(), "{input}");
        }
        let mut actual = AppSettings::default();
        parse_electron_settings(
            br#"{"general":{"closeBehavior":"minimizeToTray"},"shortcuts":{"search":"Alt+P"}}"#,
        )
        .unwrap()
        .apply(&mut actual);
        assert_eq!(actual.general.close_behavior, CloseBehavior::Hide);
        assert_eq!(actual.shortcuts.search, "Alt+P");
        actual.validate().unwrap();
    }

    #[test]
    fn repairs_update_and_commit_timing_once_without_enabling_remote_access() {
        let source = tempfile::tempdir().unwrap();
        let config = source.path().join("mootool-next.json");
        let input = r#"{"settings":{
            "general":{"autoCheckUpdates":false,"autoDownloadUpdates":false,"startMaximized":true},
            "vault":{"autoCommit":false,"autoCommitIdleSeconds":0,"autoCommitInactiveSeconds":5000,
                     "autoPullMinutes":1,"gitRemote":"https://example.org/other.git"}
        }}"#;
        fs::write(&config, input).unwrap();
        let target = tempfile::tempdir().unwrap();
        let db = target.path().join("import.sqlite");
        let repository = LocalDataRepository::open(db.clone()).unwrap();
        let product = ProductImportSource::NextElectron;
        let scan = || scan_resolved_source(source.path(), &repository, product, None, &[]).unwrap();
        let initial = scan();
        assert_eq!(initial.preview.items.settings, 1);
        let fingerprint = initial.preview.fingerprint;
        let conn = Connection::open(db).unwrap();
        conn.execute(
            r#"INSERT INTO product_import_runs (fingerprint, source_product, source_path, imported_at, report_json)
               VALUES (?1, 'next-electron', '/source', 1000, '{"desktopPreferences":true}')"#,
            [&fingerprint],
        ).unwrap();
        let repair = scan();
        let stale = scan();
        assert_eq!(repair.preview.total_items, 1);
        assert!(
            repair
                .preview
                .warnings
                .iter()
                .any(|s| s == "automationPreferences")
        );
        assert!(
            !repair
                .preview
                .warnings
                .iter()
                .any(|s| s == "desktopPreferences")
        );
        let mut settings = AppSettings::default();
        let mut expected = settings.clone();
        expected.general.auto_download_updates = false;
        expected.vault.auto_commit_idle_seconds = 5;
        expected.vault.auto_commit_inactive_seconds = 3600;
        repair.settings_patch.apply(&mut settings);
        assert_eq!(settings, expected);
        settings.validate().unwrap();
        let import = |records| {
            repository.import_product_records(
                product.id(),
                "/source",
                &fingerprint,
                records,
                500,
                2,
            )
        };
        import(repair.records).unwrap();
        assert!(scan().preview.already_imported);
        assert!(import(stale.records).is_err());
        assert_eq!(fs::read_to_string(config).unwrap(), input);
    }

    #[test]
    fn automation_import_ignores_wrong_types_and_rounds_like_electron() {
        let patch = parse_electron_settings(
            br#"{"general":{"autoDownloadUpdates":"false"},"vault":{"autoCommitIdleSeconds":null,"autoCommitInactiveSeconds":42.5}}"#
        ).unwrap();
        let mut settings = AppSettings::default();
        let mut expected = settings.clone();
        expected.vault.auto_commit_inactive_seconds = 43;
        patch.apply(&mut settings);
        assert_eq!(settings, expected);
    }

    #[test]
    fn repairs_desktop_and_runtime_once_preserving_local_code_and_unrelated_settings() {
        let source = tempfile::tempdir().unwrap();
        let config = source.path().join("mootool-next.json");
        let input = r#"{"settings":{
            "general":{"startMaximized":true,"escapeHidesWindow":false,"trayEnabled":false},
            "layout":{"paneSizes":{"settings-page":[1,3]}},
            "vault":{"hideGitignoredFiles":false,"jsonPath":"/foreign"},
            "network":{"requestTimeoutMs":125000,"translationTimeoutMs":3210,"proxyEnabled":true},
            "runtime":{
                "javaPath":"/foreign/java","environment":{"FOO":"secret"},
                "options":{"java":{"arguments":"foreign","workingDirectory":"/foreign"}},
                "drafts":{"java":"local wins","groovy":"println 1\n","python":"print(2)","node":"console.log(3)","ruby":"ignored"}
            }
        }}"#;
        fs::write(&config, input).unwrap();
        let target = tempfile::tempdir().unwrap();
        let db = target.path().join("import.sqlite");
        let repository = LocalDataRepository::open(db.clone()).unwrap();
        let product = ProductImportSource::NextElectron;
        let scan = || scan_resolved_source(source.path(), &repository, product, None, &[]).unwrap();
        let fingerprint = scan().preview.fingerprint;
        let conn = Connection::open(db).unwrap();
        conn.execute(
            r#"INSERT INTO product_import_runs (fingerprint, source_product, source_path, imported_at, report_json)
               VALUES (?1, 'next-electron', '/source', 1000, '{"translationPreferences":true,"toolDrafts":2}')"#,
            [&fingerprint],
        ).unwrap();
        let mut repair = scan();
        let stale = scan();
        assert!(!repair.preview.already_imported);
        assert_eq!(repair.preview.total_items, 5);
        assert_eq!(repair.preview.items.settings, 1);
        assert_eq!(repair.preview.items.runtime_drafts, 4);
        for warning in [
            "missingDataOnly",
            "desktopPreferences",
            "interactionPreferences",
            "runtimeDrafts",
        ] {
            assert!(repair.preview.warnings.contains(&warning.to_owned()));
        }
        let mut settings = AppSettings::default();
        settings
            .runtime
            .drafts
            .insert("java".into(), "my code".into());
        let mut expected = settings.clone();
        expected.general.start_maximized = true;
        expected.general.tray_enabled = false;
        expected.general.escape_hides_window = false;
        expected.vault.hide_gitignored_files = false;
        expected.network.request_timeout_ms = 120_000;
        repair.settings_patch.apply(&mut settings);
        assert_eq!(settings, expected);
        repair.records.imported_runtime_drafts =
            repair.settings_patch.runtime_drafts.merge(&mut settings);
        settings.validate().unwrap();
        assert_eq!(settings.runtime.drafts["java"], "my code");
        assert_eq!(settings.runtime.drafts["groovy"], "println 1\n");
        assert_eq!(settings.runtime.drafts["python"], "print(2)");
        assert_eq!(settings.runtime.drafts["node"], "console.log(3)");
        let (imported, skipped) = repository
            .import_product_records(
                product.id(),
                "/source",
                &fingerprint,
                repair.records,
                500,
                2,
            )
            .unwrap();
        assert_eq!((imported.runtime_drafts, skipped.runtime_drafts), (3, 1));
        assert!(scan().preview.already_imported);
        assert!(
            repository
                .import_product_records(
                    product.id(),
                    "/source",
                    &fingerprint,
                    stale.records,
                    500,
                    3,
                )
                .is_err()
        );
        let report: String = conn
            .query_row(
                "SELECT report_json FROM product_import_runs WHERE fingerprint = ?1",
                [&fingerprint],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&report).unwrap(),
            serde_json::json!({
                "toolDrafts":2, "runtimeDrafts":3, "translationPreferences":true, "desktopPreferences":true,
                "interactionPreferences":true
            })
        );
        assert_eq!(fs::read_to_string(config).unwrap(), input);
    }

    #[test]
    fn imports_large_unicode_runtime_drafts_and_skips_invalid_entries_individually() {
        let source = tempfile::tempdir().unwrap();
        let config = source.path().join("mootool-next.json");
        let code = "中😀".repeat(349_525) + "\n";
        let input = serde_json::json!({"runtime":{"drafts":{
            "java":code, "groovy":format!("{code}x"), "python":false, "node":"", "unknown":"skip"
        }}});
        fs::write(&config, input.to_string()).unwrap();
        assert!(fs::metadata(&config).unwrap().len() > MAX_JAVA_SETTINGS_BYTES);
        let repository = LocalDataRepository::open_in_memory().unwrap();
        let product = ProductImportSource::NextElectron;
        let scan = || scan_resolved_source(source.path(), &repository, product, None, &[]).unwrap();
        let mut source = scan();
        assert_eq!(source.preview.items.settings, 0);
        assert_eq!(source.preview.total_items, 3);
        assert!(
            source
                .preview
                .warnings
                .contains(&"invalidRuntimeDraft".into())
        );
        let mut settings = AppSettings::default();
        source.records.imported_runtime_drafts =
            source.settings_patch.runtime_drafts.merge(&mut settings);
        assert_eq!(settings.runtime.drafts["java"], code);
        assert!(settings.runtime.drafts["groovy"].is_empty());
        settings.validate().unwrap();
        let (imported, skipped) = repository
            .import_product_records(
                product.id(),
                "/source",
                &source.preview.fingerprint,
                source.records,
                500,
                1,
            )
            .unwrap();
        assert_eq!((imported.runtime_drafts, skipped.runtime_drafts), (1, 2));
        assert!(scan().preview.already_imported);
    }

    #[test]
    fn normalizes_imported_timeouts_and_legacy_editor_sizes_before_saving() {
        let patch = parse_electron_settings(
            br#"{
            "general":{"startMaximized":1,"escapeHidesWindow":"false"},
            "vault":{"hideGitignoredFiles":0},
            "network":{"requestTimeoutMs":-1,"translationTimeoutMs":1743.6},
            "editor":{"fontSize":10,"quickNoteFontSize":10}
        }"#,
        )
        .unwrap();
        let mut settings = AppSettings::default();
        patch.apply(&mut settings);
        assert_eq!(settings.general, AppSettings::default().general);
        assert!(settings.vault.hide_gitignored_files);
        assert_eq!(settings.network.request_timeout_ms, 1000);
        assert_eq!(settings.network.translation_timeout_ms, 1744);
        assert_eq!(settings.editor.json_font_size, 11);
        assert_eq!(settings.editor.quick_note_font_size, 11);
        assert_eq!(parse_font_size("10"), Some(11));
        assert_eq!(parse_font_size("255"), None);
        let restored: AppSettings =
            serde_json::from_value(serde_json::to_value(&settings).unwrap()).unwrap();
        assert_eq!(settings, restored);
    }

    #[test]
    fn supplements_translation_preferences_once_without_replaying_other_settings_or_records() {
        let source = tempfile::tempdir().unwrap();
        let config = source.path().join("mootool-next.json");
        let input = r#"{"settings":{
            "tools":{"translationProvider":"bing","translationSourceLang":" 英語 ","translationTargetLang":"ja","qrCodeSize":480,"deeplApiKey":"secret"},
            "network":{"translationTimeoutMs":125000,"proxyEnabled":true,"proxyHost":"foreign","proxyPassword":"secret"}
        }}"#;
        fs::write(&config, input).unwrap();
        let database = source.path().join("MooToolNext.db");
        Connection::open(&database).unwrap().execute_batch("
            CREATE TABLE t_translation_word(id INTEGER PRIMARY KEY, source_text, target_text, source_lang, target_lang, remark, create_time, modified_time);
            INSERT INTO t_translation_word VALUES (1, 'hello', 'こんにちは', '英语', '日本語', '', NULL, NULL);
            CREATE TABLE t_translation_history(id INTEGER PRIMARY KEY, source_text, target_text, source_lang, target_lang, translator_type, create_time);
            INSERT INTO t_translation_history VALUES (2, 'a', 'b', 'English', '英语', 'BING', NULL);
        ").unwrap();
        let before = fs::read(&database).unwrap();
        let repository = LocalDataRepository::open_in_memory().unwrap();
        let product = ProductImportSource::NextElectron;
        let scan = || scan_resolved_source(source.path(), &repository, product, None, &[]).unwrap();
        let mut old = scan();
        assert!(old.records.translation_preferences);
        assert!(old.records.tool_preferences);
        let word = &old.records.translation_words[0];
        assert_eq!(
            (word.source_lang.as_str(), word.target_lang.as_str()),
            ("en", "jp")
        );
        let history = &old.records.translation_history[0];
        assert_eq!(
            (history.source_lang.as_str(), history.target_lang.as_str()),
            ("auto", "en")
        );

        // Simulate the release that only recorded toolPreferences.
        old.records.translation_preferences = false;
        let fingerprint = &old.preview.fingerprint;
        repository
            .import_product_records(product.id(), "/source", fingerprint, old.records, 500, 1)
            .unwrap();
        let repair = scan();
        assert!(!repair.preview.already_imported);
        assert_eq!(repair.preview.items.total(), 1);
        assert_eq!(repair.preview.items.settings, 1);
        assert!(
            repair
                .preview
                .warnings
                .iter()
                .any(|value| value == "translationPreferences")
        );
        assert!(!repair.records.tool_preferences);
        let mut target = AppSettings::default();
        target.tools.qr_code_size = 640;
        repair.settings_patch.apply(&mut target);
        target.validate().unwrap();
        assert_eq!(target.tools.qr_code_size, 640);
        assert_eq!(target.tools.translation_provider, "bing");
        assert_eq!(target.tools.translation_source_lang, "en");
        assert_eq!(target.tools.translation_target_lang, "jp");
        assert_eq!(target.network.translation_timeout_ms, 120_000);
        assert!(!target.network.proxy_enabled);
        assert!(target.network.proxy_host.is_empty());
        assert!(!serde_json::to_string(&target).unwrap().contains("secret"));
        let stale = scan();
        repository
            .import_product_records(product.id(), "/source", fingerprint, repair.records, 500, 2)
            .unwrap();
        assert!(scan().preview.already_imported);
        assert!(
            repository
                .import_product_records(product.id(), "/source", fingerprint, stale.records, 500, 3)
                .is_err()
        );
        assert_eq!(repository.list_translation_words("").unwrap().len(), 1);
        assert_eq!(repository.list_translation_history("").unwrap().len(), 1);
        assert_eq!(fs::read_to_string(config).unwrap(), input);
        assert_eq!(fs::read(database).unwrap(), before);
    }

    #[test]
    fn ignores_unknown_translation_preferences_and_preserves_missing_fields() {
        let invalid = parse_electron_settings(br#"{"tools":{"translationProvider":"unknown","translationSourceLang":"bad","translationTargetLang":"auto","deeplApiKey":"secret"}} "#).unwrap();
        assert!(invalid.preferences_are_empty());
        let patch =
            parse_electron_settings(br#"{"tools":{"translationTargetLang":"zh-Hant"}}"#).unwrap();
        let mut settings = AppSettings::default();
        settings.tools.translation_provider = "bing".into();
        settings.tools.translation_source_lang = "en".into();
        patch.apply(&mut settings);
        assert_eq!(settings.tools.translation_provider, "bing");
        assert_eq!(settings.tools.translation_source_lang, "en");
        assert_eq!(settings.tools.translation_target_lang, "cht");
    }

    #[test]
    fn supplements_an_imported_electron_snapshot_with_tool_preferences_once() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().join("source");
        fs::create_dir_all(&root).unwrap();
        let input = br#"{
            "commandPalette":{"pinnedActionIds":["uuid","unknown","base64-encode","uuid"],"recentActionIds":["json-format","timestamp","url-decode","uuid","json-minify","url-encode"]},
            "settings":{"appearance":{"theme":"dark"},"tools":{"qrCodeSize":480,"qrErrorCorrection":"Q","randomStringLength":64,"exportDirectory":"/foreign"},"layout":{"favoriteToolIds":["quickNote"]}}
        }"#;
        fs::write(root.join("mootool-next.json"), input).unwrap();
        let repository = LocalDataRepository::open(directory.path().join("target.sqlite")).unwrap();
        let product = ProductImportSource::NextElectron;
        let scan = || scan_resolved_source(&root, &repository, product, None, &[]).unwrap();
        let original = scan();
        assert!(original.records.tool_preferences);
        let fingerprint = &original.preview.fingerprint;
        repository
            .import_product_records(
                product.id(),
                "/source",
                fingerprint,
                ProductImportRecords::default(),
                500,
                1,
            )
            .unwrap();
        let repair = scan();
        assert!(!repair.preview.already_imported);
        assert_eq!(repair.preview.items.total(), 1);
        assert!(repair.settings_patch.theme.is_none());
        let mut target = AppSettings {
            command_palette: Some(CommandPaletteState::from(
                serde_json::json!({"pinnedActionIds":["json-format"],"recentActionIds":["uuid"]}),
            )),
            ..Default::default()
        };
        repair.settings_patch.apply(&mut target);
        target.validate().unwrap();
        assert_eq!(target.layout.favorite_tool_ids, ["quick-note"]);
        let palette = target.command_palette.unwrap();
        assert_eq!(
            palette.pinned_action_ids,
            ["json-format", "uuid", "base64-encode"]
        );
        assert_eq!(
            palette.recent_action_ids,
            [
                "uuid",
                "json-format",
                "timestamp",
                "url-decode",
                "json-minify"
            ]
        );
        assert_eq!(target.tools.qr_code_size, 480);
        assert_eq!(target.tools.qr_error_correction, "Q");
        assert_eq!(target.tools.random_string_length, 64);
        assert!(target.tools.export_directory.is_empty());
        repository
            .import_product_records(product.id(), "/source", fingerprint, repair.records, 500, 2)
            .unwrap();
        assert!(scan().preview.already_imported);
        assert_eq!(fs::read(root.join("mootool-next.json")).unwrap(), input);
    }

    #[test]
    fn imports_workspace_preferences_and_keeps_unrelated_local_state() {
        let mut settings = AppSettings::default();
        settings.tools.recent = vec!["image".into(), "json".into(), "pdf".into()];
        settings
            .layout
            .pane_sizes
            .insert("settings-page".into(), vec![0.22, 0.78]);
        let patch = parse_electron_settings(br#"{
            "workspace":{"activeToolId":"hardware","recentToolIds":["mootool","quickNote","json","quickNote","unknown","java"]},
            "settings":{
                "layout":{"paneSizes":{"json-three-pane":[200,600,200],"settings-page":[1,2,3],"quick-note-tree-no-replace":[300,700],"../bad":[2,1]}},
                "editor":{"jsonFontName":"mono","jsonFontSize":16,"fontSize":12,"quickNoteFontFamily":"system","quickNoteFontSize":18,"sqlDialect":"Spark","softWrap":false},
                "vault":{"quickNoteTreeExpandMode":"collapseAll","jsonTreeExpandMode":"collapseAll","quickNotePath":"/private","gitRemote":"https://example.test"},
                "runtime":{"nodePath":"/foreign/node"},
                "data":{"directory":"/foreign/database"}
            }
        }"#).unwrap();
        patch.apply(&mut settings);
        settings.validate().unwrap();
        assert_eq!(settings.layout.pane_sizes.len(), 3);
        assert_eq!(settings.layout.pane_sizes["settings-page"], [0.22, 0.78]);
        assert_eq!(
            settings.layout.pane_sizes["json-three-pane"],
            [0.2, 0.6, 0.2]
        );
        assert_eq!(
            settings.layout.pane_sizes["quick-note-tree-no-replace"],
            [0.3, 0.7]
        );
        assert_eq!(
            settings.tools.recent,
            ["quick-note", "json", "runtime", "image", "pdf"]
        );
        assert_eq!(settings.editor.json_font_size, 16);
        assert_eq!(settings.editor.json_font_name, "ui-monospace");
        assert_eq!(settings.editor.quick_note_font_size, 18);
        assert_eq!(settings.editor.quick_note_font_name, "system-ui");
        assert_eq!(settings.editor.sql_dialect, "Spark");
        assert!(!settings.editor.soft_wrap);
        assert_eq!(
            settings.vault.quick_note_tree_expand_mode,
            VaultTreeExpandMode::CollapseAll
        );
        assert_eq!(
            settings.vault.json_tree_expand_mode,
            VaultTreeExpandMode::CollapseAll
        );
        assert!(settings.vault.quick_note_path.is_empty());
        assert!(settings.vault.git_remote.is_empty());
        assert!(settings.runtime.node_path.is_empty());
        assert!(settings.data.directory.is_empty());
    }

    #[test]
    fn ignores_invalid_workspace_preferences_and_limits_merged_layouts() {
        let invalid = parse_electron_settings(br#"{
            "layout":{"paneSizes":{"json-two-pane":[1,1e20],"crypto-base":[2,1],"unknown":[2,1]}},
            "editor":{"sqlDialect":"other","quickNoteFontName":"bad\nfont","quickNoteFontSize":255,"softWrap":"no"},
            "vault":{"jsonTreeExpandMode":"other"}
        }"#).unwrap();
        assert!(invalid.preferences_are_empty());
        let mut settings = AppSettings::default();
        for index in 1..MAX_PANE_LAYOUTS {
            settings
                .layout
                .pane_sizes
                .insert(format!("local-{index}"), vec![0.1, 0.9]);
        }
        settings
            .layout
            .pane_sizes
            .insert("settings-page".into(), vec![0.3, 0.7]);
        let patch = parse_electron_settings(
            br#"{"layout":{"paneSizes":{"settings-page":[1,3],"color-board":[1,1]}}}"#,
        )
        .unwrap();
        assert!(!patch.preferences_are_empty());
        patch.apply(&mut settings);
        settings.validate().unwrap();
        assert_eq!(settings.layout.pane_sizes["settings-page"], [0.25, 0.75]);
        assert!(!settings.layout.pane_sizes.contains_key("color-board"));
    }

    #[test]
    fn imports_electron_custom_groups_in_order_without_replacing_local_groups() {
        let id = format!("Workspace_{}", "X".repeat(70));
        let long_name = "组".repeat(64);
        let source = serde_json::json!({"settings":{"layout":{"customGroups":[
            {"id": id, "name": format!(" {long_name} "), "toolIds": ["quickNote", "java", "quickNote", "mootool"]},
            {"id": "../unsafe", "name": "Daily", "toolIds": ["filePreview", "unknown", "hardware"]},
            {"id": "empty", "name": "Empty", "toolIds": ["mootool", "unknown"]}
        ]}}});
        let patch = parse_electron_settings(&serde_json::to_vec(&source).unwrap()).unwrap();
        assert!(patch.preferences_are_empty());
        assert_eq!(patch.custom_groups.len(), 2);
        assert_eq!(patch.custom_groups[0].name, long_name);
        assert_eq!(
            patch.custom_groups[0].tool_ids,
            vec!["quick-note", "runtime"]
        );
        assert_eq!(patch.custom_groups[1].id, "custom-2");
        assert_eq!(
            patch.custom_groups[1].tool_ids,
            vec!["file-preview", "system"]
        );
        let mut settings = AppSettings::default();
        let local = CustomToolGroup {
            id,
            name: "Local".into(),
            tool_ids: vec!["json".into()],
        };
        let destination = &mut settings.layout.custom_groups;
        destination.push(local.clone());
        assert_eq!(merge_custom_groups(destination, &patch.custom_groups), 2);
        assert_eq!(destination[0], local);
        assert_eq!(destination[1].id.len(), MAX_CUSTOM_GROUP_ID);
        assert!(destination[1].id.ends_with("-2"));
        assert_eq!(destination[2], patch.custom_groups[1]);
        assert_eq!(merge_custom_groups(destination, &patch.custom_groups), 0);
        settings.validate().unwrap();
    }

    #[test]
    fn reads_supported_image_dimensions_without_decoding_pixels() {
        let mut png = vec![0_u8; 24];
        png[..8].copy_from_slice(b"\x89PNG\r\n\x1a\n");
        png[16..20].copy_from_slice(&640_u32.to_be_bytes());
        png[20..24].copy_from_slice(&480_u32.to_be_bytes());
        assert_eq!(image_info(&png), Some(("image/png", 640, 480)));

        let mut gif = b"GIF89a".to_vec();
        gif.extend_from_slice(&320_u16.to_le_bytes());
        gif.extend_from_slice(&200_u16.to_le_bytes());
        assert_eq!(image_info(&gif), Some(("image/gif", 320, 200)));
    }

    #[test]
    fn creates_stable_safe_record_ids_and_truncates_unicode() {
        let id = imported_id(&"a".repeat(64), "note", "1");
        assert!(id.starts_with("import-"));
        assert_eq!(id.len(), 39);
        assert_eq!(truncate_utf8_bytes("中文abc", 5), "中");
        assert!(is_valid_fingerprint(&"f".repeat(64)));
        assert!(!is_valid_fingerprint(&"F".repeat(64)));
        assert!(!is_valid_fingerprint("short"));
    }
}
