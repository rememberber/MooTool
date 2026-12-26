use std::{
    fs,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use rusqlite::{Connection, OpenFlags};
use tauri::{Emitter, Manager};

use crate::{
    commands::{
        history::HISTORY_CHANGED_EVENT, local_data::LOCAL_DATA_CHANGED_EVENT,
        settings::SETTINGS_CHANGED_EVENT,
    },
    contracts::{
        backup::{
            BACKUP_FORMAT_VERSION, BACKUP_PRODUCT_ID, BackupExportResult, BackupImportResult,
            BackupInfo, BackupKind, BackupLocation, BackupManifest, DATABASE_SCHEMA_VERSION,
            LEGACY_BACKUP_FORMAT_VERSION,
        },
        error::AppResult,
        local_data::OperationHistory,
        settings::{AppSettings, OPERATION_HISTORY_LIMIT, SETTINGS_SCHEMA_VERSION},
    },
    repositories::{
        local_data::{DATABASE_FILE_NAME, LocalDataRepository},
        settings::{SETTINGS_FILE_NAME, SettingsRepository},
        vault::VaultRepository,
    },
};

mod quick_notes;

const MAX_DATABASE_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const MAX_MANIFEST_BYTES: u64 = 2 * 1024 * 1024;
// Four runtime drafts can each contain 1 Mi UTF-16 units. A JSON escape
// needs up to six bytes per unit, before the other settings and whitespace.
pub(super) const MAX_SETTINGS_BYTES: u64 = 32 * 1024 * 1024;
const MAX_IMAGE_BYTES: u64 = 20 * 1024 * 1024;
const MANIFEST_FILE_NAME: &str = "manifest.json";

#[tauri::command]
pub fn get_backup_info(
    app: tauri::AppHandle,
    settings: tauri::State<'_, SettingsRepository>,
) -> AppResult<BackupInfo> {
    let snapshot = settings.snapshot();
    Ok(BackupInfo {
        default_data_directory: super::settings::data_directory(&app, &AppSettings::default())?
            .to_string_lossy()
            .into_owned(),
        database_path: super::settings::database_file(&app, &snapshot)?
            .to_string_lossy()
            .into_owned(),
        settings_path: settings.file_path().to_string_lossy().into_owned(),
        images_path: super::settings::images_directory(&app, &snapshot)?
            .to_string_lossy()
            .into_owned(),
    })
}

#[tauri::command]
pub fn open_backup_location(
    app: tauri::AppHandle,
    settings: tauri::State<'_, SettingsRepository>,
    location: BackupLocation,
) -> AppResult<()> {
    let snapshot = settings.snapshot();
    let directory = match location {
        BackupLocation::Data => super::settings::data_directory(&app, &snapshot)?,
        BackupLocation::Settings => settings
            .file_path()
            .parent()
            .ok_or("settings directory is unavailable")?
            .to_path_buf(),
        BackupLocation::Images => super::settings::images_directory(&app, &snapshot)?,
    };
    fs::create_dir_all(&directory)
        .map_err(|error| format!("failed to create backup source directory: {error}"))?;
    super::vault::open_directory(&directory)
}

#[tauri::command]
pub fn export_product_backup(
    app: tauri::AppHandle,
    local_data: tauri::State<'_, LocalDataRepository>,
    settings: tauri::State<'_, SettingsRepository>,
    vault: tauri::State<'_, VaultRepository>,
    destination_directory: String,
    kind: Option<BackupKind>,
) -> AppResult<BackupExportResult> {
    let destination = existing_directory(&destination_directory)?;
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve Tauri data directory: {error}"))?;
    fs::create_dir_all(&app_data)
        .map_err(|error| format!("failed to initialize Tauri data directory: {error}"))?;
    let app_data = app_data
        .canonicalize()
        .map_err(|error| format!("failed to canonicalize Tauri data directory: {error}"))?;
    if destination.starts_with(&app_data) {
        return Err(
            "backup destination cannot be inside the Tauri application data directory".into(),
        );
    }
    if vault
        .configured_root()?
        .is_some_and(|root| destination.starts_with(root))
    {
        return Err("backup destination cannot be inside the configured JSON Vault".into());
    }

    let result = write_product_backup(
        &app,
        &local_data,
        &settings,
        &vault,
        &destination,
        kind.unwrap_or_default(),
    )?;
    if let Err(error) = super::vault::open_directory(Path::new(&result.backup_path)) {
        tracing::warn!(%error, "failed to open the exported backup directory");
    }
    Ok(result)
}

pub(crate) fn create_internal_backup(
    app: &tauri::AppHandle,
    local_data: &LocalDataRepository,
    settings: &SettingsRepository,
    vault: &VaultRepository,
    destination: &Path,
) -> AppResult<BackupExportResult> {
    fs::create_dir_all(destination)
        .map_err(|error| format!("failed to create migration backup directory: {error}"))?;
    let destination = destination
        .canonicalize()
        .map_err(|error| format!("failed to canonicalize migration backup directory: {error}"))?;
    write_product_backup(
        app,
        local_data,
        settings,
        vault,
        &destination,
        BackupKind::All,
    )
}

fn write_product_backup(
    app: &tauri::AppHandle,
    local_data: &LocalDataRepository,
    settings: &SettingsRepository,
    vault: &VaultRepository,
    destination: &Path,
    kind: BackupKind,
) -> AppResult<BackupExportResult> {
    let _library = if kind != BackupKind::Settings {
        Some(super::images::lock_library()?)
    } else {
        None
    };
    let snapshot = settings.snapshot();
    let images = super::settings::images_directory(app, &snapshot)?;
    let notes = super::quick_note_files::vault_root(app, &snapshot)?;
    let result = write_backup_contents(
        local_data,
        &snapshot,
        vault,
        &images,
        &notes,
        destination,
        kind,
    )?;
    record_data_operation(app, local_data, "创建备份", &result.backup_path, "success")?;
    Ok(result)
}

fn write_backup_contents(
    local_data: &LocalDataRepository,
    settings: &AppSettings,
    vault: &VaultRepository,
    source_images: &Path,
    source_quick_notes: &Path,
    destination: &Path,
    kind: BackupKind,
) -> Result<BackupExportResult, String> {
    let timestamp = now_millis();
    let backup = tempfile::Builder::new()
        .prefix(&format!("MooTool-Next-Tauri-backup-{timestamp}-"))
        .tempdir_in(destination)
        .map_err(|error| format!("failed to create backup directory: {error}"))?;
    let path = backup.path();
    let mut database_bytes = 0;
    let mut image_count = 0;
    let mut vault_file_count = 0;
    // Snapshot the file index before copying SQLite, even when the image
    // workspace has not been opened since an external edit.
    let assets = if kind == BackupKind::Settings {
        Vec::new()
    } else {
        super::images::library::refresh(source_images, local_data)?
    };

    if matches!(kind, BackupKind::All | BackupKind::Database) {
        let database = path.join("database").join(DATABASE_FILE_NAME);
        local_data.backup_to(&database)?;
        database_bytes = fs::metadata(database)
            .map_err(|error| format!("failed to inspect backup database: {error}"))?
            .len();
    }
    if matches!(kind, BackupKind::All | BackupKind::Settings) {
        let config = path.join("config");
        fs::create_dir(&config)
            .map_err(|error| format!("failed to create backup config directory: {error}"))?;
        let bytes = serde_json::to_vec_pretty(settings)
            .map_err(|error| format!("failed to serialize backup settings: {error}"))?;
        fs::write(config.join(SETTINGS_FILE_NAME), bytes)
            .map_err(|error| format!("failed to write backup settings: {error}"))?;
    }
    if matches!(kind, BackupKind::All | BackupKind::Images) {
        let images = path.join("images");
        fs::create_dir(&images)
            .map_err(|error| format!("failed to create backup image directory: {error}"))?;

        for asset in &assets {
            validate_backup_name(&asset.name)?;
            let source = source_images.join(&asset.name);
            let target = images.join(&asset.name);
            copy_regular_file(&source, &target, MAX_IMAGE_BYTES)?;
            super::images::library::check_version(&source, asset, None)?;
            if fs::metadata(&target)
                .map_err(|error| error.to_string())?
                .len()
                != asset.size_bytes as u64
            {
                return Err(format!(
                    "image changed while creating the backup: {}",
                    asset.name
                ));
            }
        }
        image_count = assets.len();
    }
    if kind == BackupKind::All {
        let (vault_included, count) = export_vault(vault, &path.join("vault"))?;
        vault_file_count = count;
        let quick_notes =
            quick_notes::export(source_quick_notes, &path.join(quick_notes::DIRECTORY))?;
        let manifest = BackupManifest {
            format_version: BACKUP_FORMAT_VERSION,
            product_id: BACKUP_PRODUCT_ID.into(),
            app_version: env!("CARGO_PKG_VERSION").into(),
            settings_schema_version: SETTINGS_SCHEMA_VERSION,
            database_schema_version: DATABASE_SCHEMA_VERSION,
            created_at: timestamp,
            image_count,
            vault_included,
            vault_file_count,
            quick_notes: Some(quick_notes),
        };
        let bytes = serde_json::to_vec_pretty(&manifest)
            .map_err(|error| format!("failed to serialize backup manifest: {error}"))?;
        fs::write(path.join(MANIFEST_FILE_NAME), bytes)
            .map_err(|error| format!("failed to write backup manifest: {error}"))?;
    }

    Ok(BackupExportResult {
        backup_path: backup.keep().to_string_lossy().into_owned(),
        database_bytes,
        image_count,
        vault_file_count,
    })
}

#[tauri::command]
pub fn import_product_backup(
    app: tauri::AppHandle,
    local_data: tauri::State<'_, LocalDataRepository>,
    settings: tauri::State<'_, SettingsRepository>,
    vault: tauri::State<'_, VaultRepository>,
    source_directory: String,
) -> AppResult<BackupImportResult> {
    let source = existing_directory(&source_directory)?;
    let manifest_path = source.join(MANIFEST_FILE_NAME);
    let manifest: BackupManifest = read_json_file(&manifest_path, MAX_MANIFEST_BYTES)?;
    validate_manifest(&manifest)?;
    let mut imported_settings: AppSettings = read_json_file(
        &source.join("config").join(SETTINGS_FILE_NAME),
        MAX_SETTINGS_BYTES,
    )?;
    imported_settings.migrate_favorites();
    imported_settings.schema_version = SETTINGS_SCHEMA_VERSION;
    imported_settings.validate()?;
    let source_database = source.join("database").join(DATABASE_FILE_NAME);
    let database_metadata = fs::metadata(&source_database)
        .map_err(|error| format!("backup database is missing: {error}"))?;
    if !database_metadata.is_file() || database_metadata.len() > MAX_DATABASE_BYTES {
        return Err("backup database is invalid or exceeds 2 GiB".into());
    }
    let image_entries = inspect_backup_database(&source_database)?;
    if image_entries.len() != manifest.image_count {
        return Err("backup image manifest does not match the database".into());
    }
    let vault_entries = if manifest.vault_included {
        inspect_backup_vault(&source.join("vault"))?
    } else {
        Vec::new()
    };
    if vault_entries.len() != manifest.vault_file_count {
        return Err("backup Vault manifest does not match the included JSON files".into());
    }

    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve Tauri data directory: {error}"))?;
    fs::create_dir_all(&app_data)
        .map_err(|error| format!("failed to initialize Tauri data directory: {error}"))?;
    let timestamp = now_millis();
    let temporary = tempfile::Builder::new()
        .prefix(&format!("restore-{timestamp}-"))
        .tempdir_in(&app_data)
        .map_err(|error| format!("failed to create restore staging directory: {error}"))?;
    let staging = temporary.path();
    let restore_name = staging.file_name().ok_or("restore directory has no name")?;
    let staging_images = staging.join("images");
    let staging_vault = staging.join("vault");
    let staging_notes = staging.join(quick_notes::DIRECTORY);
    if let Some(expected) = manifest.quick_notes {
        quick_notes::stage_restore(
            &source.join(quick_notes::DIRECTORY),
            &staging_notes,
            expected,
        )?;
    }
    fs::create_dir_all(&staging_images)
        .map_err(|error| format!("failed to create restore staging directory: {error}"))?;
    if manifest.vault_included {
        fs::create_dir_all(&staging_vault)
            .map_err(|error| format!("failed to create Vault restore staging: {error}"))?;
        for (relative, source_file) in &vault_entries {
            let target = staging_vault.join(relative);
            fs::create_dir_all(
                target
                    .parent()
                    .ok_or_else(|| "staged Vault path has no parent".to_string())?,
            )
            .map_err(|error| format!("failed to create staged Vault directory: {error}"))?;
            copy_regular_file(source_file, &target, MAX_IMAGE_BYTES)?;
        }
    }
    for (name, size_bytes, updated_at) in &image_entries {
        validate_backup_name(name)?;
        let source_file = source.join("images").join(name);
        let target_file = staging_images.join(name);
        // A read-only backup must still be restorable. Create a fresh library
        // file so the backup's permissions do not block setting its timestamp.
        super::images::copy_new_file(&source_file, &target_file)?;
        set_image_time(&target_file, *updated_at)?;
        let actual = fs::metadata(&target_file)
            .map_err(|error| format!("failed to inspect staged image: {error}"))?
            .len();
        if actual != *size_bytes {
            return Err(format!("backup image size mismatch: {name}").into());
        }
    }

    let rollback_root = app_data.join("restore-rollbacks").join(restore_name);
    let rollback_database = rollback_root.join("database").join(DATABASE_FILE_NAME);
    let rollback_images = rollback_root.join("images");
    let _library = super::images::lock_library()?;
    let previous_settings = settings.snapshot();
    imported_settings
        .data
        .directory
        .clone_from(&previous_settings.data.directory);
    let restored_vault = app_data.join("imported-vaults").join(restore_name);
    let restored_notes = manifest
        .quick_notes
        .map(|_| app_data.join("imported-quick-notes").join(restore_name));
    set_restored_quick_note_path(
        &mut imported_settings,
        &previous_settings,
        restored_notes.as_deref(),
    );
    if manifest.vault_included {
        let path = restored_vault.to_string_lossy().into_owned();
        imported_settings.vault.json_path.clone_from(&path);
        imported_settings.vault.root_directory = Some(path);
    } else {
        imported_settings.vault.json_path.clear();
        imported_settings.vault.root_directory = None;
    }
    fs::create_dir_all(rollback_root.join("config"))
        .map_err(|error| format!("failed to create restore rollback directory: {error}"))?;
    local_data.backup_to(&rollback_database)?;
    fs::write(
        rollback_root.join("config").join(SETTINGS_FILE_NAME),
        serde_json::to_vec_pretty(&previous_settings)
            .map_err(|error| format!("failed to serialize rollback settings: {error}"))?,
    )
    .map_err(|error| format!("failed to write rollback settings: {error}"))?;

    let current_images = crate::commands::settings::images_directory(&app, &imported_settings)?;
    let mut current_images_preserved = false;
    let mut staged_images_installed = false;
    let mut staged_vault_installed = false;
    let mut staged_notes_installed = false;
    let restore_result = (|| {
        if current_images.exists() {
            fs::rename(&current_images, &rollback_images)
                .map_err(|error| format!("failed to preserve current images: {error}"))?;
            current_images_preserved = true;
        }
        fs::rename(&staging_images, &current_images)
            .map_err(|error| format!("failed to install restored images: {error}"))?;
        staged_images_installed = true;
        if manifest.vault_included {
            fs::create_dir_all(
                restored_vault
                    .parent()
                    .ok_or_else(|| "restored Vault path has no parent".to_string())?,
            )
            .map_err(|error| format!("failed to create imported Vault directory: {error}"))?;
            fs::rename(&staging_vault, &restored_vault)
                .map_err(|error| format!("failed to install restored JSON Vault: {error}"))?;
            staged_vault_installed = true;
        }
        if let Some(path) = &restored_notes {
            fs::create_dir_all(
                path.parent()
                    .ok_or("restored Quick Note directory has no parent")?,
            )
            .map_err(|error| format!("failed to create imported Quick Note directory: {error}"))?;
            fs::rename(&staging_notes, path)
                .map_err(|error| format!("failed to install restored Quick Note files: {error}"))?;
            staged_notes_installed = true;
        }
        local_data.restore_from(&source_database)?;
        if manifest.vault_included {
            vault.configure(&app, restored_vault.clone())?;
        } else {
            vault.disconnect()?;
        }
        if imported_settings.command_palette.is_none() {
            imported_settings
                .command_palette
                .clone_from(&previous_settings.command_palette);
        }
        settings.restore(imported_settings)?;
        Ok::<_, String>(())
    })();

    if let Err(error) = restore_result {
        let _ = local_data.rollback_restore(&rollback_database);
        let _ = settings.restore(previous_settings.clone());
        super::vault::configure_from_settings(&app, &vault, &previous_settings, None);
        if staged_images_installed {
            let _ = fs::remove_dir_all(&current_images);
        }
        if current_images_preserved && rollback_images.exists() {
            let _ = fs::rename(&rollback_images, &current_images);
        }
        if staged_vault_installed {
            let _ = fs::remove_dir_all(&restored_vault);
        }
        if staged_notes_installed && let Some(path) = &restored_notes {
            let _ = fs::remove_dir_all(path);
        }
        return Err(format!("backup restore failed and rollback was attempted: {error}").into());
    }
    drop(_library);
    let restored_settings = settings.snapshot();
    // The database is already committed. Notify every editor before attempting
    // platform-specific menu and launch-at-login updates.
    for result in [
        app.emit(SETTINGS_CHANGED_EVENT, &restored_settings)
            .map_err(|e| e.to_string()),
        app.emit(LOCAL_DATA_CHANGED_EVENT, "restore")
            .map_err(|e| e.to_string()),
        super::desktop::remember_active_host(&app, None),
        super::desktop::sync_desktop_preferences(&app, &restored_settings),
        super::desktop::sync_autostart(&app, &restored_settings),
    ] {
        if let Err(error) = result {
            tracing::warn!(%error, "backup restored but desktop synchronization failed");
        }
    }
    super::global_shortcut::sync_global_shortcut(&app, &restored_settings);
    record_data_operation(
        &app,
        &local_data,
        "恢复备份",
        &source.display().to_string(),
        "success",
    )?;
    Ok(BackupImportResult {
        source_path: source.display().to_string(),
        rollback_path: rollback_root.display().to_string(),
        image_count: image_entries.len(),
        vault_file_count: vault_entries.len(),
        quick_note_path: restored_notes.map(|path| path.to_string_lossy().into_owned()),
    })
}

fn set_restored_quick_note_path(
    imported: &mut AppSettings,
    previous: &AppSettings,
    restored: Option<&Path>,
) {
    imported.vault.quick_note_path = restored
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_else(|| previous.vault.quick_note_path.clone());
}

fn validate_manifest(manifest: &BackupManifest) -> Result<(), String> {
    if manifest.product_id != BACKUP_PRODUCT_ID {
        return Err("backup belongs to a different product line".into());
    }
    if !matches!(
        (manifest.format_version, manifest.quick_notes),
        (LEGACY_BACKUP_FORMAT_VERSION, None) | (BACKUP_FORMAT_VERSION, Some(_))
    ) || manifest.settings_schema_version == 0
        || manifest.settings_schema_version > SETTINGS_SCHEMA_VERSION
        || !(5..=DATABASE_SCHEMA_VERSION).contains(&manifest.database_schema_version)
    {
        return Err("backup schema is not supported by this Tauri version".into());
    }
    Ok(())
}

fn set_image_time(path: &Path, millis: i64) -> Result<(), String> {
    let time = UNIX_EPOCH
        .checked_add(std::time::Duration::from_millis(millis.max(0) as u64))
        .ok_or("invalid backup image timestamp")?;
    fs::File::options()
        .write(true)
        .open(path)
        .and_then(|file| file.set_modified(time))
        .map_err(|error| format!("failed to restore image timestamp: {error}"))
}

fn inspect_backup_database(path: &Path) -> Result<Vec<(String, u64, i64)>, String> {
    let connection = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|error| format!("failed to inspect backup database: {error}"))?;
    let schema: u32 = connection
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|error| format!("failed to read backup database schema: {error}"))?;
    if !(5..=DATABASE_SCHEMA_VERSION).contains(&schema) {
        return Err(format!(
            "backup database schema {schema} is not supported (expected {DATABASE_SCHEMA_VERSION})"
        ));
    }
    let quick_check: String = connection
        .query_row("PRAGMA quick_check", [], |row| row.get(0))
        .map_err(|error| format!("backup database integrity check failed: {error}"))?;
    if quick_check != "ok" {
        return Err(format!(
            "backup database integrity check failed: {quick_check}"
        ));
    }
    let mut statement = connection
        .prepare("SELECT name, size_bytes, updated_at FROM image_assets ORDER BY name")
        .map_err(|error| format!("failed to inspect backup image index: {error}"))?;
    let rows = statement
        .query_map([], |row| {
            let size: i64 = row.get(1)?;
            Ok((
                row.get(0)?,
                u64::try_from(size).unwrap_or(u64::MAX),
                row.get(2)?,
            ))
        })
        .map_err(|error| format!("failed to inspect backup image index: {error}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("failed to inspect backup image index: {error}"))
}

fn export_vault(vault: &VaultRepository, destination: &Path) -> Result<(bool, usize), String> {
    if vault.configured_root()?.is_none() {
        return Ok((false, 0));
    }
    fs::create_dir_all(destination)
        .map_err(|error| format!("failed to create backup Vault directory: {error}"))?;
    let files = vault.list_files()?;
    for file in &files {
        let relative = validate_vault_relative_path(&file.relative_path)?;
        let target = destination.join(relative);
        fs::create_dir_all(
            target
                .parent()
                .ok_or_else(|| "backup Vault path has no parent".to_string())?,
        )
        .map_err(|error| format!("failed to create backup Vault path: {error}"))?;
        let document = vault.read_document(&file.relative_path)?;
        fs::write(&target, document.content)
            .map_err(|error| format!("failed to write backup Vault document: {error}"))?;
    }
    Ok((true, files.len()))
}

fn inspect_backup_vault(root: &Path) -> Result<Vec<(PathBuf, PathBuf)>, String> {
    let metadata = fs::symlink_metadata(root)
        .map_err(|error| format!("backup Vault is unavailable: {error}"))?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err("backup Vault must be a regular directory".into());
    }
    let mut output = Vec::new();
    let mut directories = vec![(root.to_path_buf(), 0usize)];
    while let Some((directory, depth)) = directories.pop() {
        if depth > 32 {
            return Err("backup Vault nesting exceeds 32 levels".into());
        }
        for entry in fs::read_dir(&directory)
            .map_err(|error| format!("failed to inspect backup Vault: {error}"))?
        {
            let entry =
                entry.map_err(|error| format!("failed to inspect backup Vault: {error}"))?;
            let path = entry.path();
            let metadata = path
                .symlink_metadata()
                .map_err(|error| format!("failed to inspect backup Vault entry: {error}"))?;
            if metadata.file_type().is_symlink() {
                return Err("backup Vault cannot contain symbolic links".into());
            }
            if metadata.is_dir() {
                directories.push((path, depth + 1));
                continue;
            }
            if !metadata.is_file() || metadata.len() > MAX_IMAGE_BYTES {
                return Err("backup Vault contains an invalid file".into());
            }
            let relative_text = path
                .strip_prefix(root)
                .map_err(|_| "backup Vault path escaped its root".to_string())?
                .to_string_lossy()
                .replace(std::path::MAIN_SEPARATOR, "/");
            let relative = validate_vault_relative_path(&relative_text)?;
            output.push((relative, path));
            if output.len() > 10_000 {
                return Err("backup Vault contains more than 10000 files".into());
            }
        }
    }
    output.sort_by(|left, right| left.0.cmp(&right.0));
    Ok(output)
}

fn validate_vault_relative_path(value: &str) -> Result<PathBuf, String> {
    let path = Path::new(value);
    if value.is_empty()
        || value.len() > 1_024
        || !path
            .extension()
            .and_then(|value| value.to_str())
            .is_some_and(|extension| extension.eq_ignore_ascii_case("json"))
        || path
            .components()
            .any(|component| !matches!(component, std::path::Component::Normal(_)))
    {
        return Err("backup contains an invalid Vault path".into());
    }
    Ok(path.to_path_buf())
}

fn record_data_operation(
    app: &tauri::AppHandle,
    local_data: &LocalDataRepository,
    action: &str,
    summary: &str,
    status: &str,
) -> Result<(), String> {
    let timestamp = now_millis();
    local_data.record_operation(
        OperationHistory {
            id: format!("data-{timestamp}"),
            tool_id: "system-data".into(),
            action: action.into(),
            summary: summary.chars().take(2_000).collect(),
            status: status.into(),
            input_text: String::new(),
            output_text: String::new(),
            metadata_json: "{}".into(),
            created_at: timestamp,
        },
        OPERATION_HISTORY_LIMIT,
    )?;
    app.emit(HISTORY_CHANGED_EVENT, ())
        .map_err(|error| format!("operation completed but history synchronization failed: {error}"))
}

fn existing_directory(value: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(value);
    if !path.is_absolute() {
        return Err("backup path must be absolute".into());
    }
    let metadata = fs::symlink_metadata(&path)
        .map_err(|error| format!("backup directory is unavailable: {error}"))?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err("backup path must be a real directory".into());
    }
    path.canonicalize()
        .map_err(|error| format!("failed to canonicalize backup directory: {error}"))
}

fn read_json_file<T: serde::de::DeserializeOwned>(
    path: &Path,
    max_bytes: u64,
) -> Result<T, String> {
    let metadata = fs::symlink_metadata(path)
        .map_err(|error| format!("backup file {} is unavailable: {error}", path.display()))?;
    if !metadata.is_file() || metadata.file_type().is_symlink() || metadata.len() > max_bytes {
        return Err(format!("backup file {} is invalid", path.display()));
    }
    serde_json::from_slice(
        &fs::read(path)
            .map_err(|error| format!("failed to read backup file {}: {error}", path.display()))?,
    )
    .map_err(|error| format!("failed to parse backup file {}: {error}", path.display()))
}

fn copy_regular_file(source: &Path, target: &Path, max_bytes: u64) -> Result<(), String> {
    let metadata = fs::symlink_metadata(source)
        .map_err(|error| format!("backup source {} is unavailable: {error}", source.display()))?;
    if !metadata.is_file() || metadata.file_type().is_symlink() || metadata.len() > max_bytes {
        return Err(format!("backup source {} is invalid", source.display()));
    }
    fs::copy(source, target)
        .map(|_| ())
        .map_err(|error| format!("failed to copy {}: {error}", source.display()))
}

fn validate_backup_name(name: &str) -> Result<(), String> {
    if name.is_empty()
        || name.chars().count() > 180
        || name == "."
        || name == ".."
        || name.starts_with('.')
        || name
            .chars()
            .any(|character| character.is_control() || matches!(character, '/' | '\\' | ':'))
    {
        return Err("backup contains an invalid image file name".into());
    }
    Ok(())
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

    #[test]
    fn rejects_other_product_lines_and_unsafe_names() {
        let manifest = BackupManifest {
            format_version: BACKUP_FORMAT_VERSION,
            product_id: "com.rememberber.mootool.next.electron".into(),
            app_version: "1.0.0".into(),
            settings_schema_version: SETTINGS_SCHEMA_VERSION,
            database_schema_version: DATABASE_SCHEMA_VERSION,
            created_at: 1,
            image_count: 0,
            vault_included: false,
            vault_file_count: 0,
            quick_notes: None,
        };
        assert!(validate_manifest(&manifest).is_err());
        assert!(validate_backup_name("../electron.png").is_err());
        assert!(validate_backup_name("tauri.png").is_ok());

        let mut older_tauri = manifest;
        older_tauri.product_id = BACKUP_PRODUCT_ID.into();
        older_tauri.settings_schema_version = SETTINGS_SCHEMA_VERSION - 1;
        older_tauri.format_version = LEGACY_BACKUP_FORMAT_VERSION;
        assert!(validate_manifest(&older_tauri).is_ok());
        older_tauri.format_version = BACKUP_FORMAT_VERSION;
        assert!(validate_manifest(&older_tauri).is_err());
    }

    #[test]
    fn writes_only_the_requested_backup_sections_and_keeps_the_full_format() {
        let directory = tempfile::tempdir().unwrap();
        let local = LocalDataRepository::open_in_memory().unwrap();
        let file = directory.path().join("fixture.png");
        image::RgbImage::new(1, 1).save(&file).unwrap();
        set_image_time(&file, 1_700_000_000_000).unwrap();
        let image_bytes = fs::read(&file).unwrap();
        let image = crate::contracts::image::ImageAssetSummary {
            name: "fixture.png".into(),
            mime_type: "image/png".into(),
            width: 1,
            height: 1,
            size_bytes: image_bytes.len(),
            updated_at: 1_700_000_000_000,
        };
        // Only the stale row is indexed. The backup must discover fixture.png.
        local
            .save_image_asset(&crate::contracts::image::ImageAssetSummary {
                name: "removed.png".into(),
                ..image.clone()
            })
            .unwrap();
        let vault = VaultRepository::default();
        let mut settings = AppSettings {
            command_palette: Some(crate::contracts::command_palette::CommandPaletteState {
                pinned_action_ids: vec!["json-format".into(), "uuid".into()],
                recent_action_ids: vec!["base64-encode".into()],
            }),
            ..Default::default()
        };
        settings
            .runtime
            .drafts
            .insert("python".into(), "中".repeat(1024 * 1024));
        settings.validate().unwrap();
        let source_notes = directory.path().join("source-notes");
        fs::create_dir_all(source_notes.join("work/empty")).unwrap();
        fs::create_dir_all(source_notes.join("attachments")).unwrap();
        fs::create_dir_all(source_notes.join(".git")).unwrap();
        fs::write(
            source_notes.join(".git/config"),
            "private Git configuration",
        )
        .unwrap();
        fs::write(source_notes.join(".gitignore"), "ignored.md\n").unwrap();
        let body = "---\ntitle: Example\nsyntax: text/markdown\n---\n\n![image](attachments/example.png)\n";
        fs::write(source_notes.join("work/example.md"), body).unwrap();
        fs::write(source_notes.join("attachments/example.png"), b"image").unwrap();
        for (kind, expected) in [
            (BackupKind::Database, &["database"][..]),
            (BackupKind::Settings, &["config"][..]),
            (BackupKind::Images, &["images"][..]),
            (
                BackupKind::All,
                &[
                    "config",
                    "database",
                    "images",
                    MANIFEST_FILE_NAME,
                    "quick-notes",
                ][..],
            ),
        ] {
            let result = write_backup_contents(
                &local,
                &settings,
                &vault,
                directory.path(),
                &source_notes,
                directory.path(),
                kind,
            )
            .unwrap();
            let root = Path::new(&result.backup_path);
            let mut entries: Vec<_> = fs::read_dir(root)
                .unwrap()
                .map(|entry| entry.unwrap().file_name().into_string().unwrap())
                .collect();
            entries.sort();
            assert_eq!(entries, expected);
            if matches!(kind, BackupKind::Database | BackupKind::All) {
                let database = root.join("database").join(DATABASE_FILE_NAME);
                assert!(result.database_bytes > 0);
                assert_eq!(
                    inspect_backup_database(&database).unwrap(),
                    [(
                        image.name.clone(),
                        image_bytes.len() as u64,
                        image.updated_at
                    )]
                );
            }
            if matches!(kind, BackupKind::Settings | BackupKind::All) {
                let saved: AppSettings = read_json_file(
                    &root.join("config").join(SETTINGS_FILE_NAME),
                    MAX_SETTINGS_BYTES,
                )
                .unwrap();
                saved.validate().unwrap();
                assert_eq!(saved, settings);
            }
            if matches!(kind, BackupKind::Images | BackupKind::All) {
                assert_eq!(result.image_count, 1);
                assert_eq!(
                    fs::read(root.join("images").join(&image.name)).unwrap(),
                    image_bytes
                );
            }
            if kind == BackupKind::All {
                let manifest: BackupManifest =
                    read_json_file(&root.join(MANIFEST_FILE_NAME), MAX_MANIFEST_BYTES).unwrap();
                validate_manifest(&manifest).unwrap();
                assert_eq!(manifest.database_schema_version, DATABASE_SCHEMA_VERSION);
                let notes = root.join(quick_notes::DIRECTORY);
                assert!(!notes.join(".git").exists());
                let restored_notes = directory.path().join("restored-notes");
                let manifest_notes = manifest.quick_notes.unwrap();
                assert_eq!(manifest_notes.note_count, 1);
                quick_notes::stage_restore(&notes, &restored_notes, manifest_notes).unwrap();
                assert_eq!(
                    fs::read_to_string(restored_notes.join("work/example.md")).unwrap(),
                    body
                );
                assert_eq!(
                    fs::read(restored_notes.join("attachments/example.png")).unwrap(),
                    b"image"
                );
                assert!(restored_notes.join("work/empty").is_dir());
                assert_eq!(
                    fs::read_to_string(restored_notes.join(".gitignore")).unwrap(),
                    "ignored.md\n"
                );
                assert!(
                    restored_notes
                        .join(crate::commands::quick_note_files::IMPORT_MARKER)
                        .is_file()
                );
                assert!(source_notes.join(".git/config").is_file());

                let mut previous = settings.clone();
                previous.vault.quick_note_path = source_notes.to_string_lossy().into_owned();
                let mut imported = settings.clone();
                set_restored_quick_note_path(&mut imported, &previous, None);
                assert_eq!(
                    imported.vault.quick_note_path,
                    previous.vault.quick_note_path
                );
                set_restored_quick_note_path(&mut imported, &previous, Some(&restored_notes));
                assert_eq!(Path::new(&imported.vault.quick_note_path), restored_notes);

                fs::remove_file(notes.join("work/example.md")).unwrap();
                assert!(
                    quick_notes::stage_restore(
                        &notes,
                        &directory.path().join("incomplete-notes"),
                        manifest_notes
                    )
                    .is_err()
                );
                let restored = LocalDataRepository::open_in_memory().unwrap();
                restored
                    .restore_from(&root.join("database").join(DATABASE_FILE_NAME))
                    .unwrap();
                assert_eq!(
                    restored.get_image_asset(&image.name).unwrap(),
                    Some(image.clone())
                );
            }
        }
    }

    #[test]
    fn inspects_nested_vault_files_without_accepting_unsafe_entries() {
        let directory = tempfile::TempDir::new().expect("backup Vault");
        fs::create_dir(directory.path().join("nested")).expect("nested directory");
        fs::write(
            directory.path().join("nested/example.json"),
            "{\"ok\":true}",
        )
        .expect("JSON file");
        let entries = inspect_backup_vault(directory.path()).expect("inspect Vault");
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].0, PathBuf::from("nested/example.json"));

        fs::write(directory.path().join("unexpected.txt"), "not allowed").expect("unexpected file");
        assert!(inspect_backup_vault(directory.path()).is_err());
    }
}
