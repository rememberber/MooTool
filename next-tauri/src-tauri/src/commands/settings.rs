use std::path::PathBuf;

use tauri::{Emitter, Manager};

use crate::contracts::command_palette::{CommandPaletteOperation, CommandPaletteState};
use crate::{
    contracts::{error::AppResult, settings::AppSettings},
    repositories::{settings::SettingsRepository, vault::VaultRepository},
};

pub const SETTINGS_CHANGED_EVENT: &str = "mootool://settings-changed";
const OPEN_SETTINGS_EVENT: &str = "mootool://open-settings";

fn reopen_data_directory(
    app: &tauri::AppHandle,
    previous: &AppSettings,
    saved: &AppSettings,
) -> Result<(), String> {
    if previous.data.directory.trim() == saved.data.directory.trim()
        || app
            .try_state::<crate::commands::native_acceptance::NativeAcceptanceConfig>()
            .is_some()
    {
        return Ok(());
    }
    let Some(local_data) = app.try_state::<crate::repositories::local_data::LocalDataRepository>()
    else {
        return Ok(());
    };
    let database = database_file(app, saved)?;
    if database_file(app, previous)? == database {
        return Ok(());
    }
    local_data.reopen(database)?;
    crate::commands::desktop::remember_active_host(app, None)?;
    crate::commands::desktop::refresh_tray(app)?;
    if saved.vault.json_vault_root().is_none()
        && let Some(repository) = app.try_state::<VaultRepository>()
    {
        super::vault::try_configure_from_settings(app, &repository, saved, None)?;
    }
    Ok(())
}

pub fn database_file(app: &tauri::AppHandle, settings: &AppSettings) -> Result<PathBuf, String> {
    Ok(data_directory(app, settings)?.join(crate::repositories::local_data::DATABASE_FILE_NAME))
}

pub fn images_directory(app: &tauri::AppHandle, settings: &AppSettings) -> Result<PathBuf, String> {
    Ok(data_directory(app, settings)?.join("images"))
}

pub fn data_directory(app: &tauri::AppHandle, settings: &AppSettings) -> Result<PathBuf, String> {
    let configured = settings.data.directory.trim();
    if configured.is_empty() {
        if let Some(acceptance) =
            app.try_state::<crate::commands::native_acceptance::NativeAcceptanceConfig>()
        {
            return Ok(acceptance.data_root.join("data"));
        }
        app.path()
            .app_data_dir()
            .map_err(|error| format!("failed to resolve Tauri data directory: {error}"))
    } else {
        Ok(PathBuf::from(configured))
    }
}

pub fn configured_export_directory(repository: &SettingsRepository) -> Option<PathBuf> {
    let value = repository.snapshot().tools.export_directory;
    if value.is_empty() {
        return None;
    }
    let path = PathBuf::from(value);
    path.is_dir().then_some(path)
}

#[tauri::command]
pub fn get_settings(repository: tauri::State<'_, SettingsRepository>) -> AppSettings {
    repository.snapshot()
}

#[tauri::command]
pub fn update_command_palette(
    caller: tauri::Webview,
    repository: tauri::State<'_, SettingsRepository>,
    operation: CommandPaletteOperation,
    legacy: Option<CommandPaletteState>,
) -> AppResult<AppSettings> {
    super::tool_webview::require_shell(&caller)?;
    Ok(repository
        .update_command_palette(operation, legacy)?
        .unwrap_or_else(|| repository.snapshot()))
}

#[tauri::command]
pub fn update_settings(
    app: tauri::AppHandle,
    repository: tauri::State<'_, SettingsRepository>,
    settings: AppSettings,
) -> AppResult<AppSettings> {
    let previous = repository.snapshot();
    let library = (previous.data.directory != settings.data.directory)
        .then(super::images::lock_library)
        .transpose()?;
    let saved = repository.replace(settings)?;
    if let Err(error) = reopen_data_directory(&app, &previous, &saved) {
        let _ = repository.replace(previous.clone());
        let _ = reopen_data_directory(&app, &saved, &previous);
        return Err(error.into());
    }
    if let Err(error) = sync_changed_vault_paths(&app, &previous, &saved) {
        let _ = repository.replace(previous.clone());
        let _ = reopen_data_directory(&app, &saved, &previous);
        return Err(error.into());
    }
    drop(library);
    if previous.data.directory != saved.data.directory {
        let _ = app.emit(super::history::HISTORY_CHANGED_EVENT, ());
    }
    app.emit(SETTINGS_CHANGED_EVENT, &saved)
        .map_err(|error| format!("settings were saved but synchronization failed: {error}"))?;
    super::desktop::sync_autostart(&app, &saved)
        .map_err(|error| format!("settings were saved but launch-at-login sync failed: {error}"))?;
    super::desktop::sync_desktop_preferences(&app, &saved).map_err(|error| {
        format!("settings were saved but desktop preferences sync failed: {error}")
    })?;
    super::global_shortcut::sync_global_shortcut(&app, &saved);
    Ok(saved)
}

#[tauri::command]
pub fn reset_settings(
    app: tauri::AppHandle,
    repository: tauri::State<'_, SettingsRepository>,
) -> AppResult<AppSettings> {
    let previous = repository.snapshot();
    let library = super::images::lock_library()?;
    let saved = repository.reset()?;
    if let Err(error) = reopen_data_directory(&app, &previous, &saved) {
        let _ = repository.replace(previous.clone());
        let _ = reopen_data_directory(&app, &saved, &previous);
        return Err(error.into());
    }
    sync_json_vault(&app, &saved);
    drop(library);
    if previous.data.directory != saved.data.directory {
        let _ = app.emit(super::history::HISTORY_CHANGED_EVENT, ());
    }
    app.emit(SETTINGS_CHANGED_EVENT, &saved)
        .map_err(|error| format!("settings were reset but synchronization failed: {error}"))?;
    super::desktop::sync_autostart(&app, &saved)
        .map_err(|error| format!("settings were reset but launch-at-login sync failed: {error}"))?;
    super::desktop::sync_desktop_preferences(&app, &saved).map_err(|error| {
        format!("settings were reset but desktop preferences sync failed: {error}")
    })?;
    super::global_shortcut::sync_global_shortcut(&app, &saved);
    Ok(saved)
}

fn sync_json_vault(app: &tauri::AppHandle, settings: &AppSettings) {
    if let Some(repository) = app.try_state::<crate::repositories::vault::VaultRepository>() {
        crate::commands::vault::configure_from_settings(app, &repository, settings, None);
    }
}

fn sync_changed_vault_paths(
    app: &tauri::AppHandle,
    previous: &AppSettings,
    saved: &AppSettings,
) -> Result<(), String> {
    if previous.vault.quick_note_path.trim() != saved.vault.quick_note_path.trim() {
        super::quick_note_files::open_vault(app)?;
    }
    if previous.vault.json_vault_root() != saved.vault.json_vault_root()
        && let Some(vault) = app.try_state::<VaultRepository>()
    {
        super::vault::try_configure_from_settings(app, &vault, saved, None)?;
    }
    Ok(())
}

#[tauri::command]
pub fn open_settings_window(app: tauri::AppHandle, category: Option<String>) -> AppResult<()> {
    super::desktop::focus_main_shell(&app)?;
    app.emit_to("main", OPEN_SETTINGS_EVENT, category)
        .map_err(|error| format!("failed to open settings: {error}"))?;
    Ok(())
}
