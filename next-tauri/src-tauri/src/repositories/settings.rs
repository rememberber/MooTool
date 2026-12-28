pub mod ai_access;
pub mod vault_active_files;

use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

use tempfile::NamedTempFile;

use crate::contracts::command_palette::{CommandPaletteOperation, CommandPaletteState};
use crate::contracts::settings::{AppLanguage, AppSettings, SETTINGS_SCHEMA_VERSION};

pub const SETTINGS_FILE_NAME: &str = "mootool-tauri.json";

pub struct SettingsRepository {
    file_path: PathBuf,
    current: Mutex<AppSettings>,
    pub(crate) active_files: vault_active_files::ActiveFiles,
}

impl SettingsRepository {
    pub fn open(file_path: PathBuf) -> Result<Self, String> {
        let settings = load_or_recover(&file_path)?;
        Ok(Self {
            active_files: vault_active_files::ActiveFiles::open(&file_path),
            file_path,
            current: Mutex::new(settings),
        })
    }

    pub fn snapshot(&self) -> AppSettings {
        self.current
            .lock()
            .expect("settings repository state poisoned")
            .clone()
    }

    pub fn allows_automatic_persistence(&self) -> bool {
        self.current
            .lock()
            .is_ok_and(|settings| !settings.privacy.private_mode)
    }

    pub fn with_automatic_persistence<T>(
        &self,
        operation: impl FnOnce() -> Result<T, String>,
    ) -> Result<Option<T>, String> {
        let current = self.current.lock().map_err(|_| "settings unavailable")?;
        if current.privacy.private_mode {
            return Ok(None);
        }
        operation().map(Some)
    }

    pub fn with_automatic_persistence_at_revision<T>(
        &self,
        revision: u64,
        operation: impl FnOnce() -> Result<T, String>,
    ) -> Result<Option<T>, String> {
        let current = self.current.lock().map_err(|_| "settings unavailable")?;
        if current.privacy.private_mode || current.revision != revision {
            return Ok(None);
        }
        operation().map(Some)
    }

    pub(crate) fn file_path(&self) -> &Path {
        &self.file_path
    }

    pub fn replace(&self, next: AppSettings) -> Result<AppSettings, String> {
        self.persist(next, false)
    }

    pub(crate) fn restore(&self, next: AppSettings) -> Result<AppSettings, String> {
        self.persist(next, true)
    }

    fn persist(&self, mut next: AppSettings, restore_palette: bool) -> Result<AppSettings, String> {
        next.schema_version = SETTINGS_SCHEMA_VERSION;
        next.tools.normalize_translation();
        next.validate()?;

        let mut current = self
            .current
            .lock()
            .map_err(|_| "settings repository state poisoned".to_string())?;
        // Ordinary saves can come from another tool with an older snapshot.
        if !restore_palette {
            next.command_palette.clone_from(&current.command_palette);
            if next.revision != current.revision {
                next.privacy.clone_from(&current.privacy);
            }
            if current.privacy.private_mode || next.privacy.private_mode {
                next.runtime.drafts.clone_from(&current.runtime.drafts);
                next.runtime.options.clone_from(&current.runtime.options);
            }
        }
        next.revision = current.revision.saturating_add(1);
        self.revoke_moved_vaults(&current, &next)?;
        write_atomically(&self.file_path, &next)?;
        *current = next.clone();
        Ok(next)
    }

    pub fn update_command_palette(
        &self,
        operation: CommandPaletteOperation,
        legacy: Option<CommandPaletteState>,
    ) -> Result<Option<AppSettings>, String> {
        let mut current = self
            .current
            .lock()
            .map_err(|_| "settings repository state poisoned")?;
        let mut state = current
            .command_palette
            .clone()
            .or(legacy)
            .unwrap_or_default();
        state.apply(operation)?;
        if current.command_palette.as_ref() == Some(&state) {
            return Ok(None);
        }
        let mut next = current.clone();
        next.command_palette = Some(state);
        next.revision = current.revision.saturating_add(1);
        write_atomically(&self.file_path, &next)?;
        *current = next.clone();
        Ok(Some(next))
    }

    pub fn reset(&self) -> Result<AppSettings, String> {
        let mut next = AppSettings::default();
        let mut current = self
            .current
            .lock()
            .map_err(|_| "settings repository state poisoned".to_string())?;
        next.revision = current.revision.saturating_add(1);
        next.command_palette.clone_from(&current.command_palette);
        ai_access::clear_grants(&self.file_path)?;
        write_atomically(&self.file_path, &next)?;
        *current = next.clone();
        Ok(next)
    }
}

fn load_or_recover(file_path: &Path) -> Result<AppSettings, String> {
    if !file_path.exists() {
        ai_access::clear_grants(file_path)?;
        let mut settings = AppSettings::default();
        settings.general.language = preferred_language(sys_locale::get_locales());
        settings.general.legacy_migration_hint_dismissed = false;
        write_atomically(file_path, &settings)?;
        return Ok(settings);
    }

    let bytes = fs::read(file_path).map_err(|error| {
        format!(
            "failed to read settings file {}: {error}",
            file_path.display()
        )
    })?;
    match serde_json::from_slice::<AppSettings>(&bytes) {
        Ok(settings) if settings.schema_version <= SETTINGS_SCHEMA_VERSION => {
            let (settings, migrated) = migrate_settings(settings)?;
            settings.validate()?;
            if migrated {
                write_atomically(file_path, &settings)?;
            }
            Ok(settings)
        }
        Ok(settings) => Err(format!(
            "settings schema {} is newer than supported schema {}",
            settings.schema_version, SETTINGS_SCHEMA_VERSION
        )),
        Err(error) => {
            ai_access::clear_grants(file_path)?;
            let recovered_path = corrupt_backup_path(file_path);
            fs::rename(file_path, &recovered_path).map_err(|rename_error| {
                format!(
                    "settings are invalid ({error}) and could not be preserved as {}: {rename_error}",
                    recovered_path.display()
                )
            })?;
            let mut settings = AppSettings::default();
            settings.privacy.private_mode = true;
            write_atomically(file_path, &settings)?;
            Ok(settings)
        }
    }
}

fn preferred_language(locales: impl IntoIterator<Item = impl AsRef<str>>) -> AppLanguage {
    locales
        .into_iter()
        .find_map(|locale| {
            let normalized = locale.as_ref().trim().to_ascii_lowercase();
            match normalized.split(['-', '_']).next() {
                Some("zh") => Some(AppLanguage::SimplifiedChinese),
                Some("en") => Some(AppLanguage::English),
                Some("ja") => Some(AppLanguage::Japanese),
                _ => None,
            }
        })
        .unwrap_or(AppLanguage::English)
}

fn migrate_settings(mut settings: AppSettings) -> Result<(AppSettings, bool), String> {
    let migrated = match settings.schema_version {
        SETTINGS_SCHEMA_VERSION => false,
        0..=12 => {
            settings.migrate_favorites();
            settings.schema_version = SETTINGS_SCHEMA_VERSION;
            true
        }
        version => {
            return Err(format!(
                "unsupported settings migration from schema {version}"
            ));
        }
    };
    let previous = settings.tools.clone();
    settings.tools.normalize_translation();
    let migrated = migrated || previous != settings.tools;
    Ok((settings, migrated))
}

fn corrupt_backup_path(file_path: &Path) -> PathBuf {
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    file_path.with_file_name(format!("mootool-tauri.corrupt-{timestamp}.json"))
}

fn write_atomically(file_path: &Path, settings: &impl serde::Serialize) -> Result<(), String> {
    let parent = file_path
        .parent()
        .ok_or_else(|| "settings file has no parent directory".to_string())?;
    fs::create_dir_all(parent).map_err(|error| {
        format!(
            "failed to create settings directory {}: {error}",
            parent.display()
        )
    })?;

    let bytes = serde_json::to_vec_pretty(settings)
        .map_err(|error| format!("failed to serialize settings: {error}"))?;
    let mut temporary = NamedTempFile::new_in(parent)
        .map_err(|error| format!("failed to create temporary settings file: {error}"))?;
    temporary
        .write_all(&bytes)
        .and_then(|_| temporary.write_all(b"\n"))
        .and_then(|_| temporary.flush())
        .map_err(|error| format!("failed to write temporary settings file: {error}"))?;
    temporary
        .as_file()
        .sync_all()
        .map_err(|error| format!("failed to sync temporary settings file: {error}"))?;
    temporary
        .persist(file_path)
        .map_err(|error| format!("failed to replace settings file atomically: {error}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contracts::settings::ThemePreference;
    use tempfile::TempDir;

    #[test]
    fn selects_first_supported_system_language() {
        assert_eq!(
            preferred_language(["fr-FR", " JA_jp ", "zh-CN"]),
            AppLanguage::Japanese
        );
        assert_eq!(
            preferred_language(["zh-Hant-TW", "en-SG"]),
            AppLanguage::SimplifiedChinese
        );
        assert_eq!(preferred_language(["en-AU", "zh-SG"]), AppLanguage::English);
        assert_eq!(preferred_language(["fr-FR", "de-DE"]), AppLanguage::English);
        assert_eq!(preferred_language([] as [&str; 0]), AppLanguage::English);
    }

    #[test]
    fn persists_the_system_language_on_first_launch() {
        let directory = TempDir::new().expect("temporary directory");
        let path = directory.path().join(SETTINGS_FILE_NAME);
        let repository = SettingsRepository::open(path.clone()).expect("open repository");
        let mut expected = AppSettings::default();
        expected.general.language = preferred_language(sys_locale::get_locales());
        expected.general.legacy_migration_hint_dismissed = false;
        assert_eq!(repository.snapshot(), expected);
        let saved: AppSettings = serde_json::from_slice(&fs::read(path).expect("read settings"))
            .expect("decode settings");
        assert_eq!(saved, expected);
    }

    #[test]
    fn keeps_the_java_migration_hint_dismissed_after_acknowledgement_or_upgrade() {
        let directory = TempDir::new().unwrap();
        let path = directory.path().join(SETTINGS_FILE_NAME);
        let fresh = SettingsRepository::open(path.clone()).unwrap();
        assert!(!fresh.snapshot().general.legacy_migration_hint_dismissed);
        let mut settings = fresh.snapshot();
        settings.general.legacy_migration_hint_dismissed = true;
        fresh.replace(settings).unwrap();
        let reopened = SettingsRepository::open(path.clone()).unwrap();
        assert!(reopened.snapshot().general.legacy_migration_hint_dismissed);

        let mut existing = serde_json::to_value(reopened.snapshot()).unwrap();
        existing["general"]
            .as_object_mut()
            .unwrap()
            .remove("legacyMigrationHintDismissed");
        fs::write(&path, serde_json::to_vec(&existing).unwrap()).unwrap();
        let upgraded = SettingsRepository::open(path).unwrap();
        assert!(upgraded.snapshot().general.legacy_migration_hint_dismissed);
    }

    #[test]
    fn update_defaults_and_saved_opt_outs_are_independent() {
        let directory = TempDir::new().expect("temporary directory");
        let path = directory.path().join(SETTINGS_FILE_NAME);
        let repository = SettingsRepository::open(path.clone()).expect("fresh settings");
        let mut settings = repository.snapshot();
        assert!(settings.general.auto_check_updates);
        assert!(settings.general.auto_download_updates);
        settings.general.auto_check_updates = false;
        settings.general.auto_download_updates = false;
        repository.replace(settings).expect("save opt-outs");
        drop(repository);
        let repository = SettingsRepository::open(path.clone()).expect("reopen");
        let saved = repository.snapshot();
        assert!(!saved.general.auto_check_updates);
        assert!(!saved.general.auto_download_updates);
        drop(repository);
        fs::write(
            &path,
            br#"{"general":{"autoDownloadUpdates":false,"language":"en-US"}}"#,
        )
        .expect("older preferences");
        let repository = SettingsRepository::open(path.clone()).expect("migrate");
        let saved = repository.snapshot();
        assert!(saved.general.auto_check_updates);
        assert!(!saved.general.auto_download_updates);
        assert_eq!(saved.general.language, AppLanguage::English);
        drop(repository);
        fs::write(&path, br#"{"general":{"autoCheckUpdates":null,"autoDownloadUpdates":false,"language":"en-US"}}"#)
            .expect("partially malformed preferences");
        let saved = SettingsRepository::open(path).expect("repair").snapshot();
        assert!(saved.general.auto_check_updates);
        assert!(!saved.general.auto_download_updates);
        assert_eq!(saved.general.language, AppLanguage::English);
    }

    #[test]
    fn private_mode_blocks_automatic_persistence_and_stale_settings_cannot_disable_it() {
        let directory = TempDir::new().unwrap();
        let path = directory.path().join(SETTINGS_FILE_NAME);
        let repo = SettingsRepository::open(path.clone()).unwrap();
        let stale = repo.snapshot();
        assert!(repo.allows_automatic_persistence());
        let mut next = stale.clone();
        next.privacy.private_mode = true;
        repo.replace(next).unwrap();
        assert!(!repo.allows_automatic_persistence());
        assert_eq!(repo.with_automatic_persistence(|| Ok(42)).unwrap(), None);
        let mut outdated = stale.clone();
        outdated
            .runtime
            .drafts
            .insert("java".into(), "SYNTHETIC_PRIVATE_DRAFT".into());
        let saved = repo.replace(outdated).unwrap();
        assert!(saved.privacy.private_mode);
        assert_ne!(
            saved.runtime.drafts.get("java").map(String::as_str),
            Some("SYNTHETIC_PRIVATE_DRAFT")
        );
        let mut next = saved;
        next.privacy.private_mode = false;
        let newer = repo.replace(next).unwrap();
        assert_eq!(
            repo.with_automatic_persistence_at_revision(stale.revision, || Ok(42))
                .unwrap(),
            None
        );
        assert_eq!(
            repo.with_automatic_persistence_at_revision(newer.revision, || Ok(42))
                .unwrap(),
            Some(42)
        );
    }

    #[test]
    fn persists_settings_and_restores_them_after_reopen() {
        let directory = TempDir::new().expect("temporary directory");
        let path = directory.path().join(SETTINGS_FILE_NAME);
        let repository = SettingsRepository::open(path.clone()).expect("open repository");
        let mut settings = repository.snapshot();
        settings.general.language = AppLanguage::Japanese;
        settings.appearance.theme = ThemePreference::Dark;
        settings.tools.recent = vec!["json".into(), "calculator".into()];

        let saved = repository.replace(settings).expect("save settings");
        assert_eq!(saved.revision, 1);
        drop(repository);

        let reopened = SettingsRepository::open(path).expect("reopen repository");
        let restored = reopened.snapshot();
        assert_eq!(restored.general.language, AppLanguage::Japanese);
        assert_eq!(restored.appearance.theme, ThemePreference::Dark);
        assert_eq!(restored.tools.recent, ["json", "calculator"]);
    }

    #[test]
    fn repairs_individual_preferences_without_losing_layout_or_runtime_drafts() {
        let directory = TempDir::new().unwrap();
        let path = directory.path().join(SETTINGS_FILE_NAME);
        fs::write(&path, r#"{
            "revision":12,
            "general":{"language":"ja-JP","closeBehavior":"obsolete","escapeHidesWindow":0},
            "appearance":{"accentColor":"future","interfaceStyle":"other","theme":"dark","fontFamily":null},
            "editor":{"jsonFontName":42,"quickNoteFontName":"bad\nfont","sqlDialect":"unknown","softWrap":false},
            "network":{"requestTimeoutMs":-5,"translationTimeoutMs":"bad","translationTimeoutSeconds":2.1255},
            "vault":{"autoCommitIdleSeconds":-5,"autoCommitInactiveSeconds":4000,"autoPullMinutes":0,
                "jsonTreeExpandMode":"unknown","quickNoteTreeExpandMode":"collapseAll"},
            "tools":{"qrCodeSize":999999,"qrErrorCorrection":"?","randomStringLength":20.5},
            "layout":{"navigationStyle":"unknown","favoriteToolIds":["http","json"],"paneSizes":{"settings-page":[1,3]}},
            "runtime":{"drafts":{"python":"print(1)","node":123,"other":"skip"},
                "options":{"node":{"argumentsText":"--local","workingDirectory":false},"java":null}}
        }"#).unwrap();
        let repository = SettingsRepository::open(path.clone()).unwrap();
        let settings = repository.snapshot();
        let defaults = AppSettings::default();
        assert_eq!(settings.revision, 12);
        assert_eq!(settings.general.language, AppLanguage::Japanese);
        assert!(settings.general.escape_hides_window);
        assert_eq!(
            settings.general.close_behavior,
            defaults.general.close_behavior
        );
        assert_eq!(settings.appearance.theme, ThemePreference::Dark);
        assert_eq!(
            settings.appearance.accent_color,
            defaults.appearance.accent_color
        );
        assert_eq!(
            settings.appearance.interface_style,
            defaults.appearance.interface_style
        );
        assert_eq!(settings.appearance.font_family, "system-ui");
        assert_eq!(settings.editor.json_font_name, "ui-monospace");
        assert_eq!(settings.editor.quick_note_font_name, "ui-monospace");
        assert_eq!(settings.editor.sql_dialect, "Standard SQL");
        assert!(!settings.editor.soft_wrap);
        assert_eq!(settings.network.request_timeout_ms, 1000);
        assert_eq!(settings.network.translation_timeout_ms, 2126);
        assert_eq!(settings.vault.auto_commit_idle_seconds, 5);
        assert_eq!(settings.vault.auto_commit_inactive_seconds, 3600);
        assert_eq!(settings.vault.auto_pull_minutes, 0);
        assert_eq!(
            settings.vault.json_tree_expand_mode,
            defaults.vault.json_tree_expand_mode
        );
        assert_ne!(
            settings.vault.quick_note_tree_expand_mode,
            defaults.vault.quick_note_tree_expand_mode
        );
        assert_eq!(settings.tools.qr_code_size, 2000);
        assert_eq!(settings.tools.qr_error_correction, "M");
        assert_eq!(settings.tools.random_string_length, 21);
        assert_eq!(settings.layout.favorite_tool_ids, ["http", "json"]);
        assert_eq!(settings.layout.pane_sizes["settings-page"], [0.25, 0.75]);
        assert_eq!(settings.runtime.drafts["python"], "print(1)");
        assert_eq!(settings.runtime.drafts["node"], "");
        assert_eq!(settings.runtime.options["node"].arguments_text, "--local");
        assert_eq!(
            settings.runtime.options["java"],
            defaults.runtime.options["java"]
        );
        assert_eq!(settings.runtime.drafts.len(), 4);
        assert_eq!(settings.runtime.options.len(), 4);
        let saved = repository.replace(settings).unwrap();
        drop(repository);
        assert_eq!(SettingsRepository::open(path).unwrap().snapshot(), saved);
        assert_eq!(fs::read_dir(directory.path()).unwrap().count(), 1);
    }

    #[test]
    fn preserves_invalid_json_and_recovers_defaults() {
        let directory = TempDir::new().expect("temporary directory");
        let path = directory.path().join(SETTINGS_FILE_NAME);
        fs::write(&path, b"{not-json").expect("write broken settings");

        let repository = SettingsRepository::open(path.clone()).expect("recover repository");

        let mut expected = AppSettings::default();
        expected.privacy.private_mode = true;
        assert_eq!(repository.snapshot(), expected);
        assert!(path.exists());
        assert!(
            fs::read_dir(directory.path())
                .expect("read directory")
                .filter_map(Result::ok)
                .any(|entry| entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with("mootool-tauri.corrupt-"))
        );
    }

    #[test]
    fn reset_advances_revision_and_restores_defaults() {
        let directory = TempDir::new().expect("temporary directory");
        let path = directory.path().join(SETTINGS_FILE_NAME);
        let repository = SettingsRepository::open(path).expect("open repository");
        let mut settings = repository.snapshot();
        settings.editor.soft_wrap = false;
        repository.replace(settings).expect("save settings");

        let reset = repository.reset().expect("reset settings");

        assert_eq!(reset.revision, 2);
        assert!(reset.editor.soft_wrap);
    }

    #[test]
    fn command_preferences_keep_ids_only_and_survive_stale_tool_saves() {
        use crate::contracts::command_palette::{CommandPaletteOperation::*, CommandPaletteState};
        let directory = TempDir::new().unwrap();
        let path = directory.path().join(SETTINGS_FILE_NAME);
        let repository = SettingsRepository::open(path.clone()).unwrap();
        let stale = repository.snapshot();
        let old = CommandPaletteState::from(serde_json::json!({
            "pinnedActionIds":["unknown",42,"uuid","uuid","timestamp"],
            "recentActionIds":["json-format","timestamp","uuid","url-decode","base64-encode","table-json"],
            "secret":"private-command-input"
        }));
        repository
            .update_command_palette(Initialize, Some(old.clone()))
            .unwrap();
        repository
            .update_command_palette(
                Record {
                    action_id: "base64-encode".into(),
                },
                None,
            )
            .unwrap();
        let pin =
            serde_json::from_str(r#"{"type":"pin","actionId":"uuid","pinned":false}"#).unwrap();
        repository.update_command_palette(pin, None).unwrap();
        assert!(
            repository
                .update_command_palette(
                    Record {
                        action_id: "private-command-input".into()
                    },
                    None
                )
                .is_err()
        );
        assert!(
            repository
                .update_command_palette(Initialize, Some(old))
                .unwrap()
                .is_none()
        );
        repository.replace(stale).unwrap();
        let bytes = fs::read_to_string(&path).unwrap();
        assert!(!bytes.contains("private-command-input"));
        let reopened = SettingsRepository::open(path).unwrap();
        let saved = reopened.snapshot().command_palette.unwrap();
        assert_eq!(saved.pinned_action_ids, ["timestamp"]);
        assert_eq!(
            saved.recent_action_ids,
            [
                "base64-encode",
                "json-format",
                "timestamp",
                "uuid",
                "url-decode"
            ]
        );
        reopened.update_command_palette(ClearRecent, None).unwrap();
        let cleared = reopened.snapshot().command_palette.unwrap();
        assert!(cleared.recent_action_ids.is_empty());
        assert_eq!(cleared.pinned_action_ids, ["timestamp"]);
    }

    #[test]
    fn normalizes_legacy_translation_names_in_current_settings_and_on_save() {
        let directory = TempDir::new().unwrap();
        let path = directory.path().join(SETTINGS_FILE_NAME);
        fs::write(&path, r#"{"schemaVersion":13,"tools":{"translationProvider":"bing","translationSourceLang":"English","translationTargetLang":"英语"}}"#).unwrap();
        let repository = SettingsRepository::open(path.clone()).unwrap();
        let mut settings = repository.snapshot();
        assert_eq!(settings.tools.translation_source_lang, "auto");
        assert_eq!(settings.tools.translation_target_lang, "en");
        let saved: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(saved["tools"]["translationTargetLang"], "en");
        settings.tools.translation_provider = "deepl".into();
        settings.tools.translation_source_lang = "en".into();
        settings.tools.translation_target_lang = "粤语".into();
        let next = repository.replace(settings).unwrap();
        assert_eq!(next.tools.translation_source_lang, "auto");
        assert_eq!(next.tools.translation_target_lang, "en");
    }

    #[test]
    fn migrates_sidebar_favorites_in_order_and_writes_only_the_layout_field() {
        let directory = TempDir::new().unwrap();
        let path = directory.path().join(SETTINGS_FILE_NAME);
        fs::write(&path, r#"{"schemaVersion":12,"tools":{"favorites":["json","home","json","quick-note","editor-lab"]}}"#).unwrap();
        let repository = SettingsRepository::open(path.clone()).unwrap();
        assert_eq!(
            repository.snapshot().layout.favorite_tool_ids,
            ["json", "quick-note"]
        );
        let saved: serde_json::Value = serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
        assert_eq!(
            saved["layout"]["favoriteToolIds"],
            serde_json::json!(["json", "quick-note"])
        );
        assert!(saved["tools"].get("favorites").is_none());
    }

    #[test]
    fn migrates_an_older_schema_without_reading_another_product() {
        let directory = TempDir::new().expect("temporary directory");
        let path = directory.path().join(SETTINGS_FILE_NAME);
        let mut old = serde_json::to_value(AppSettings::default()).expect("serialize settings");
        old["schemaVersion"] = serde_json::json!(0);
        old["general"]["language"] = serde_json::json!("en-US");
        fs::write(
            &path,
            serde_json::to_vec_pretty(&old).expect("serialize old settings"),
        )
        .expect("write old settings");

        let repository = SettingsRepository::open(path.clone()).expect("migrate repository");

        assert_eq!(repository.snapshot().general.language, AppLanguage::English);
        assert!(repository.snapshot().general.auto_check_updates);
        let migrated: AppSettings =
            serde_json::from_slice(&fs::read(path).expect("read migrated settings"))
                .expect("parse migrated settings");
        assert_eq!(migrated.schema_version, SETTINGS_SCHEMA_VERSION);
    }
}
