use std::{
    fs,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use rusqlite::{Connection, OpenFlags};
use sha2::{Digest, Sha256};
use tauri::{Emitter, Manager};

use crate::{
    commands::{
        history::HISTORY_CHANGED_EVENT, local_data::LOCAL_DATA_CHANGED_EVENT,
        settings::SETTINGS_CHANGED_EVENT,
    },
    contracts::{
        backup::{
            BACKUP_FORMAT_VERSION, BACKUP_PRODUCT_ID, BackupExportResult, BackupImportResult,
            BackupInfo, BackupKind, BackupLocation, BackupManifest, BackupPreview,
            DATABASE_SCHEMA_VERSION, LEGACY_BACKUP_FORMAT_VERSION, NOTES_BACKUP_FORMAT_VERSION,
        },
        error::AppResult,
        local_data::OperationHistory,
        settings::{AppSettings, OPERATION_HISTORY_LIMIT, SETTINGS_SCHEMA_VERSION},
        vault::VaultSelections,
    },
    repositories::{
        local_data::{DATABASE_FILE_NAME, LocalDataRepository},
        settings::{
            SETTINGS_FILE_NAME, SettingsRepository,
            vault_active_files::{ActiveFiles, VaultKind},
        },
        vault::VaultRepository,
    },
};

mod integrity;
mod json_vault;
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
pub async fn export_product_backup(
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
        BackupLibraries {
            json: vault.configured_root()?,
            images: &images,
            notes: &notes,
            selections: Some(&settings.active_files),
        },
        destination,
        kind,
    )?;
    if let Err(error) =
        record_data_operation(app, local_data, "创建备份", &result.backup_path, "success")
    {
        tracing::warn!(%error, "backup created but history synchronization failed");
    }
    Ok(result)
}

struct BackupLibraries<'a> {
    json: Option<PathBuf>,
    images: &'a Path,
    notes: &'a Path,
    selections: Option<&'a ActiveFiles>,
}

fn write_backup_contents(
    local_data: &LocalDataRepository,
    settings: &AppSettings,
    libraries: BackupLibraries<'_>,
    destination: &Path,
    kind: BackupKind,
) -> Result<BackupExportResult, String> {
    // Mirror Electron's destination guard for every export kind, including
    // custom library locations outside the application data directory.
    let BackupLibraries {
        json: vault_root,
        images: source_images,
        notes: source_quick_notes,
        selections,
    } = libraries;
    if kind == BackupKind::All && vault_root.is_none() && settings.vault.json_vault_root().is_some()
    {
        return Err("configured JSON Vault is unavailable".into());
    }
    for source in [
        Some(source_images),
        Some(source_quick_notes),
        vault_root.as_deref(),
    ]
    .into_iter()
    .flatten()
    {
        match source.canonicalize() {
            Ok(root) if destination.starts_with(&root) => {
                return Err(format!(
                    "backup destination cannot be inside {}",
                    root.display()
                ));
            }
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.to_string()),
            _ => {}
        }
    }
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
        if kind == BackupKind::All && database_bytes > MAX_DATABASE_BYTES {
            return Err("backup database exceeds 2 GiB".into());
        }
    }
    if matches!(kind, BackupKind::All | BackupKind::Settings) {
        let config = path.join("config");
        fs::create_dir(&config)
            .map_err(|error| format!("failed to create backup config directory: {error}"))?;
        let bytes = serde_json::to_vec_pretty(settings)
            .map_err(|error| format!("failed to serialize backup settings: {error}"))?;
        if kind == BackupKind::All && bytes.len() as u64 > MAX_SETTINGS_BYTES {
            return Err("backup settings exceed 32 MiB".into());
        }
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
        let vault_included = vault_root.is_some();
        if let Some(root) = &vault_root {
            vault_file_count = json_vault::copy_tree(root, &path.join("vault"), false)?;
        }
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
            active_files: selections
                .map(|files| VaultSelections {
                    json: vault_root
                        .as_ref()
                        .and_then(|root| files.get(VaultKind::Json, root))
                        .filter(|name| {
                            included_document(&path.join("vault"), name, VaultKind::Json)
                        }),
                    quick_note: files.get(VaultKind::QuickNote, source_quick_notes).filter(
                        |name| {
                            included_document(
                                &path.join(quick_notes::DIRECTORY),
                                name,
                                VaultKind::QuickNote,
                            )
                        },
                    ),
                })
                .unwrap_or_default(),
            quick_notes: Some(quick_notes),
            content_sha256: Some(integrity::checksum(
                path,
                &path.join("images"),
                vault_included,
            )?),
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

// Check paths before displaying any untrusted selection in a confirmation.
fn valid_selection(path: &str, kind: VaultKind) -> bool {
    if path
        .chars()
        .any(|c| c.is_control() || matches!(c, ':' | '\\'))
        || path
            .split('/')
            .any(|part| part.is_empty() || part == "." || part == "..")
    {
        return false;
    }
    match kind {
        VaultKind::Json => crate::repositories::vault::normalize_relative_entry_path(path)
            .is_ok_and(|p| {
                p.extension()
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
            }),
        VaultKind::QuickNote => crate::repositories::quick_note_vault::normalize_entry(path)
            .is_ok_and(|p| p == path && crate::repositories::quick_note_vault::is_note_file(&p)),
    }
}

// Only inspect our freshly copied tree, never paths on the original machine.
fn included_document(root: &Path, path: &str, kind: VaultKind) -> bool {
    if !valid_selection(path, kind) || !root.is_dir() {
        return false;
    }
    match kind {
        VaultKind::Json => crate::repositories::vault::check_document(root, path).is_ok(),
        VaultKind::QuickNote => {
            crate::repositories::quick_note_vault::QuickNoteVault::open(root.to_owned())
                .and_then(|vault| vault.check_document(path))
                .is_ok()
        }
    }
}

fn require_directory(path: &Path) -> Result<(), String> {
    if !path.symlink_metadata().is_ok_and(|m| m.is_dir()) {
        return Err(format!(
            "backup requires a regular directory: {}",
            path.display()
        ));
    }
    Ok(())
}

fn backup_preview(source: &Path, data: &Path, workspace: &str) -> Result<BackupPreview, String> {
    let manifest: BackupManifest =
        read_json_file(&source.join(MANIFEST_FILE_NAME), MAX_MANIFEST_BYTES)?;
    validate_manifest(&manifest)?;
    // Bind the confirmation to the selected backup and the live database,
    // including same-path restores that happened in another window.
    let source_path = source.to_string_lossy().into_owned();
    let data_directory = data.to_string_lossy().into_owned();
    let encoded = serde_json::to_vec(&(&source_path, &data_directory, workspace, &manifest))
        .map_err(|e| e.to_string())?;
    Ok(BackupPreview {
        source_path,
        data_directory,
        manifest,
        confirmation: format!("{:x}", Sha256::digest(encoded)),
    })
}

#[tauri::command]
pub fn preview_product_backup(
    app: tauri::AppHandle,
    local_data: tauri::State<'_, LocalDataRepository>,
    settings: tauri::State<'_, SettingsRepository>,
    source_directory: String,
) -> AppResult<BackupPreview> {
    let data = super::settings::data_directory(&app, &settings.snapshot())?;
    Ok(backup_preview(
        &existing_directory(&source_directory)?,
        &data,
        &local_data.workspace()?.key,
    )?)
}

fn stage_backup(
    source: &Path,
    manifest: &BackupManifest,
    staging: &Path,
    staging_images: &Path,
) -> Result<AppSettings, String> {
    for (section, name, limit) in [
        ("database", DATABASE_FILE_NAME, MAX_DATABASE_BYTES),
        ("config", SETTINGS_FILE_NAME, MAX_SETTINGS_BYTES),
    ] {
        require_directory(&source.join(section))?;
        fs::create_dir(staging.join(section)).map_err(|e| e.to_string())?;
        copy_regular_file(
            &source.join(section).join(name),
            &staging.join(section).join(name),
            limit,
        )?;
    }
    let mut imported_settings: AppSettings = read_json_file(
        &staging.join("config").join(SETTINGS_FILE_NAME),
        MAX_SETTINGS_BYTES,
    )?;
    imported_settings.migrate_favorites();
    imported_settings.schema_version = SETTINGS_SCHEMA_VERSION;
    imported_settings.validate()?;
    let database = staging.join("database").join(DATABASE_FILE_NAME);
    let image_entries = inspect_backup_database(&database, manifest.database_schema_version)?;
    if image_entries.len() != manifest.image_count {
        return Err("backup image manifest does not match the database".into());
    }
    let vault_count = if manifest.vault_included {
        json_vault::copy_tree(&source.join("vault"), &staging.join("vault"), true)?
    } else {
        0
    };
    if vault_count != manifest.vault_file_count {
        return Err("backup Vault manifest does not match the included JSON files".into());
    }
    let staging_notes = staging.join(quick_notes::DIRECTORY);
    if let Some(expected) = manifest.quick_notes {
        quick_notes::stage_restore(
            &source.join(quick_notes::DIRECTORY),
            &staging_notes,
            expected,
        )?;
    }
    if !image_entries.is_empty() {
        require_directory(&source.join("images"))?;
    }
    fs::create_dir(staging_images).map_err(|e| e.to_string())?;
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
            return Err(format!("backup image size mismatch: {name}"));
        }
    }

    if let Some(expected) = &manifest.content_sha256
        && integrity::checksum(staging, staging_images, manifest.vault_included)? != *expected
    {
        return Err("backup content checksum mismatch".into());
    }
    if manifest
        .active_files
        .json
        .as_deref()
        .is_some_and(|name| !included_document(&staging.join("vault"), name, VaultKind::Json))
        || manifest
            .active_files
            .quick_note
            .as_deref()
            .is_some_and(|name| !included_document(&staging_notes, name, VaultKind::QuickNote))
    {
        return Err("backup workspace selection is not an included document".into());
    }
    if let Some(expected) = manifest.quick_notes {
        quick_notes::mark_restored(&staging_notes, expected)?;
    }
    Ok(imported_settings)
}

#[tauri::command]
pub async fn import_product_backup(
    app: tauri::AppHandle,
    local_data: tauri::State<'_, LocalDataRepository>,
    settings: tauri::State<'_, SettingsRepository>,
    vault: tauri::State<'_, VaultRepository>,
    source_directory: String,
    confirmation: String,
) -> AppResult<BackupImportResult> {
    let source = existing_directory(&source_directory)?;
    let data = super::settings::data_directory(&app, &settings.snapshot())?;
    let workspace = local_data.workspace()?.key;
    let preview = backup_preview(&source, &data, &workspace)?;
    if preview.confirmation != confirmation {
        return Err("backup or restore destination changed; preview the backup again".into());
    }
    let manifest = preview.manifest;
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve Tauri data directory: {error}"))?;
    fs::create_dir_all(&app_data)
        .map_err(|error| format!("failed to initialize Tauri data directory: {error}"))?;
    let timestamp = now_millis();
    if let Ok(images) = data.join("images").canonicalize()
        && source.starts_with(images)
    {
        return Err("move the backup outside the current image library before restoring".into());
    }
    let temporary = tempfile::Builder::new()
        .prefix(&format!("restore-{timestamp}-"))
        .tempdir_in(&app_data)
        .map_err(|error| format!("failed to create restore staging directory: {error}"))?;
    let staging = temporary.path();
    let restore_name = staging.file_name().ok_or("restore directory has no name")?;
    // Keep both sides of each rename on the same filesystem, even when
    // the user's database and gallery live on an external drive.
    let image_stage = tempfile::Builder::new()
        .prefix(".restore-images-")
        .tempdir_in(&data)
        .map_err(|e| format!("cannot stage image library: {e}"))?;
    let staging_images = image_stage.path().join("images");
    let staging_vault = staging.join("vault");
    let staging_notes = staging.join(quick_notes::DIRECTORY);
    let mut imported_settings = stage_backup(&source, &manifest, staging, &staging_images)?;
    let source_database = staging.join("database").join(DATABASE_FILE_NAME);
    let _library = super::images::lock_library()?;
    let previous_settings = settings.snapshot();
    if local_data.workspace()?.key != workspace
        || super::settings::data_directory(&app, &previous_settings)? != data
    {
        return Err("restore destination changed during preparation".into());
    }
    let rollback_parent = data.join("restore-rollbacks");
    fs::create_dir_all(&rollback_parent).map_err(|e| e.to_string())?;
    require_directory(&rollback_parent)?;
    let rollback_root = rollback_parent.join(restore_name);
    fs::create_dir(&rollback_root).map_err(|e| e.to_string())?;
    let rollback_database = rollback_root.join("database").join(DATABASE_FILE_NAME);
    let rollback_images = rollback_root.join("images");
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
    set_restored_json_path(
        &mut imported_settings,
        &previous_settings,
        manifest.vault_included.then_some(&restored_vault),
    );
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
    let mut database_started = false;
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
        database_started = true;
        local_data.restore_from(&source_database)?;
        if manifest.vault_included {
            vault.configure(&app, restored_vault.clone())?;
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
        if database_started {
            let _ = local_data.rollback_restore(&rollback_database);
            let _ = settings.restore(previous_settings.clone());
            super::vault::configure_from_settings(&app, &vault, &previous_settings, None);
        }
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
        return Err(format!(
            "backup restore failed and rollback was attempted: {error}. Rollback files: {}",
            rollback_root.display()
        )
        .into());
    }
    // Persist before notifying open editors, which immediately load their new selection.
    if let Some(path) = &manifest.active_files.json
        && let Ok(root) = vault.root()
    {
        settings.active_files.remember(VaultKind::Json, &root, path);
    }
    if let (Some(path), Some(root)) = (&manifest.active_files.quick_note, &restored_notes) {
        settings
            .active_files
            .remember(VaultKind::QuickNote, root, path);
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
    if let Err(error) = record_data_operation(
        &app,
        &local_data,
        "恢复备份",
        &source.display().to_string(),
        "success",
    ) {
        tracing::warn!(%error, "backup restored but history synchronization failed");
    }
    Ok(BackupImportResult {
        source_path: source.display().to_string(),
        rollback_path: rollback_root.display().to_string(),
        image_count: manifest.image_count,
        vault_file_count: manifest.vault_file_count,
        quick_note_path: restored_notes.map(|path| path.to_string_lossy().into_owned()),
    })
}

fn set_restored_json_path(
    imported: &mut AppSettings,
    previous: &AppSettings,
    restored: Option<&Path>,
) {
    if let Some(root) = restored {
        let path = root.to_string_lossy().into_owned();
        imported.vault.json_path.clone_from(&path);
        imported.vault.root_directory = Some(path);
    } else {
        imported
            .vault
            .json_path
            .clone_from(&previous.vault.json_path);
        imported
            .vault
            .root_directory
            .clone_from(&previous.vault.root_directory);
    }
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
    if manifest
        .active_files
        .json
        .as_deref()
        .is_some_and(|path| !manifest.vault_included || !valid_selection(path, VaultKind::Json))
        || manifest
            .active_files
            .quick_note
            .as_deref()
            .is_some_and(|path| {
                manifest.quick_notes.is_none() || !valid_selection(path, VaultKind::QuickNote)
            })
    {
        return Err("invalid backup workspace selection".into());
    }
    if !matches!(
        (manifest.format_version, manifest.quick_notes),
        (LEGACY_BACKUP_FORMAT_VERSION, None)
            | (NOTES_BACKUP_FORMAT_VERSION | BACKUP_FORMAT_VERSION, Some(_))
    ) || match (manifest.format_version, manifest.content_sha256.as_deref()) {
        (BACKUP_FORMAT_VERSION, Some(hash)) => {
            hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit())
        }
        (BACKUP_FORMAT_VERSION, None) | (_, Some(_)) => true,
        (_, None) => false,
    } || manifest.settings_schema_version == 0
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

fn inspect_backup_database(
    path: &Path,
    expected_schema: u32,
) -> Result<Vec<(String, u64, i64)>, String> {
    let connection = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|error| format!("failed to inspect backup database: {error}"))?;
    let schema: u32 = connection
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|error| format!("failed to read backup database schema: {error}"))?;
    if schema != expected_schema || !(5..=DATABASE_SCHEMA_VERSION).contains(&schema) {
        return Err(format!(
            "backup database schema {schema} is not supported (expected {expected_schema})"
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
    // Never inherit read-only permissions from removable media. Create-new
    // also prevents case collisions from overwriting a file on another OS.
    use std::io::Read;
    let copy = || -> std::io::Result<()> {
        let mut input = fs::File::open(source)?.take(max_bytes + 1);
        let mut output = fs::File::create_new(target)?;
        if std::io::copy(&mut input, &mut output)? != metadata.len() {
            return Err(std::io::Error::other("source size changed during copy"));
        }
        output.set_modified(metadata.modified()?)
    };
    copy().map_err(|e| format!("failed to copy {}: {e}", source.display()))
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
            active_files: VaultSelections::default(),
            quick_notes: None,
            content_sha256: None,
        };
        assert!(validate_manifest(&manifest).is_err());
        assert!(validate_backup_name("../electron.png").is_err());
        assert!(validate_backup_name("tauri.png").is_ok());

        let mut older_tauri = manifest;
        older_tauri.product_id = BACKUP_PRODUCT_ID.into();
        older_tauri.settings_schema_version = SETTINGS_SCHEMA_VERSION - 1;
        older_tauri.database_schema_version = 17;
        older_tauri.format_version = LEGACY_BACKUP_FORMAT_VERSION;
        assert!(validate_manifest(&older_tauri).is_ok());
        older_tauri.format_version = BACKUP_FORMAT_VERSION;
        assert!(validate_manifest(&older_tauri).is_err());
    }

    #[test]
    fn writes_only_the_requested_backup_sections_and_keeps_the_full_format() {
        let directory = tempfile::tempdir().unwrap();
        let local = LocalDataRepository::open_in_memory().unwrap();
        let images = directory.path().join("images");
        fs::create_dir(&images).unwrap();
        let file = images.join("fixture.png");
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
        let mut settings = AppSettings {
            command_palette: Some(crate::contracts::command_palette::CommandPaletteState {
                pinned_action_ids: vec!["json-format".into(), "uuid".into()],
                recent_action_ids: vec!["base64-encode".into()],
                recipes: Vec::new(),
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
                BackupLibraries {
                    json: None,
                    images: &images,
                    notes: &source_notes,
                    selections: None,
                },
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
                    inspect_backup_database(&database, DATABASE_SCHEMA_VERSION).unwrap(),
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
                assert_eq!(
                    manifest.content_sha256.as_ref().unwrap(),
                    &integrity::checksum(root, &root.join("images"), false).unwrap()
                );
                let notes = root.join(quick_notes::DIRECTORY);
                assert!(!notes.join(".git").exists());
                let restored_notes = directory.path().join("restored-notes");
                let manifest_notes = manifest.quick_notes.unwrap();
                assert_eq!(manifest_notes.note_count, 1);
                quick_notes::stage_restore(&notes, &restored_notes, manifest_notes).unwrap();
                quick_notes::mark_restored(&restored_notes, manifest_notes).unwrap();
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
                previous.vault.json_path = "/local/json".into();
                previous.vault.root_directory = Some("/local/legacy".into());
                imported.vault.json_path = "/other-machine/json".into();
                set_restored_json_path(&mut imported, &previous, None);
                assert_eq!(imported.vault.json_path, previous.vault.json_path);
                assert_eq!(imported.vault.root_directory, previous.vault.root_directory);
                set_restored_json_path(&mut imported, &previous, Some(Path::new("new-vault")));
                assert_eq!(imported.vault.json_path, "new-vault");
                assert_eq!(imported.vault.root_directory.as_deref(), Some("new-vault"));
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
    fn verifies_full_restore_with_separate_image_staging_before_install() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().canonicalize().unwrap();
        let notes = home.join("notes");
        let images = home.join("images");
        let json = home.join("json");
        fs::create_dir_all(json.join("empty")).unwrap();
        fs::create_dir(&notes).unwrap();
        fs::create_dir(&images).unwrap();
        fs::write(json.join("one.json"), b"{ }").unwrap();
        fs::write(notes.join("one.md"), b"hello").unwrap();
        image::RgbImage::new(1, 1)
            .save(images.join("one.png"))
            .unwrap();
        let local = LocalDataRepository::open_in_memory().unwrap();
        let settings = SettingsRepository::open(home.join("settings.json")).unwrap();
        settings
            .active_files
            .remember(VaultKind::Json, &json, "one.json");
        settings
            .active_files
            .remember(VaultKind::QuickNote, &notes, "one.md");
        let export = |destination: &Path| {
            write_backup_contents(
                &local,
                &AppSettings::default(),
                BackupLibraries {
                    json: Some(json.clone()),
                    images: &images,
                    notes: &notes,
                    selections: Some(&settings.active_files),
                },
                destination,
                BackupKind::All,
            )
        };
        for source in [&notes, &images, &json] {
            assert!(export(source).is_err());
        }
        let path = PathBuf::from(export(&home).unwrap().backup_path);
        let preview = backup_preview(&path, &home, "A").unwrap();
        assert_ne!(
            preview.confirmation,
            backup_preview(&path, &home, "B").unwrap().confirmation
        );
        assert_ne!(
            preview.confirmation,
            backup_preview(&path, &json, "A").unwrap().confirmation
        );
        let manifest = preview.manifest;
        let stage = |expected: &BackupManifest| -> Result<(), String> {
            let app_stage = tempfile::tempdir_in(&home).unwrap();
            let image_stage = tempfile::tempdir_in(&images).unwrap();
            let gallery = image_stage.path().join("images");
            stage_backup(&path, expected, app_stage.path(), &gallery)?;
            assert!(app_stage.path().join("vault/empty").is_dir());
            assert_eq!(
                fs::read(gallery.join("one.png")).unwrap(),
                fs::read(images.join("one.png")).unwrap()
            );
            assert!(
                app_stage
                    .path()
                    .join("quick-notes")
                    .join(crate::commands::quick_note_files::IMPORT_MARKER)
                    .exists()
            );
            Ok(())
        };
        stage(&manifest).unwrap();
        assert!(
            !path
                .join("quick-notes")
                .join(crate::commands::quick_note_files::IMPORT_MARKER)
                .exists()
        );
        assert_eq!(manifest.active_files.json.as_deref(), Some("one.json"));
        assert_eq!(manifest.active_files.quick_note.as_deref(), Some("one.md"));
        let mut wrong = manifest.clone();
        wrong.active_files.json = Some("../settings.json".into());
        assert!(validate_manifest(&wrong).is_err());
        assert!(stage(&wrong).unwrap_err().contains("selection"));
        wrong.active_files = VaultSelections {
            json: None,
            quick_note: Some("missing.md".into()),
        };
        assert!(stage(&wrong).unwrap_err().contains("selection"));
        let mut old = manifest.clone();
        old.active_files = VaultSelections::default();
        old.format_version = NOTES_BACKUP_FORMAT_VERSION;
        old.content_sha256 = None;
        validate_manifest(&old).unwrap();
        stage(&old).unwrap();
        old.format_version = LEGACY_BACKUP_FORMAT_VERSION;
        old.quick_notes = None;
        validate_manifest(&old).unwrap();
        let v2 = tempfile::tempdir_in(&home).unwrap();
        stage_backup(&path, &old, v2.path(), &v2.path().join("images")).unwrap();
        assert!(!v2.path().join("quick-notes").exists());
        for name in ["quick-notes/one.md", "vault/one.json", "images/one.png"] {
            let file = path.join(name);
            let original = fs::read(&file).unwrap();
            let mut modified = original.clone();
            modified[0] ^= 1;
            fs::write(&file, modified).unwrap();
            assert!(stage(&manifest).unwrap_err().contains("checksum"));
            fs::write(file, original).unwrap();
        }
        let settings_file = path.join("config").join(SETTINGS_FILE_NAME);
        let original = fs::read(&settings_file).unwrap();
        let mut edited = original.clone();
        edited.push(b' ');
        fs::write(&settings_file, edited).unwrap();
        assert!(stage(&manifest).unwrap_err().contains("checksum"));
        fs::write(settings_file, original).unwrap();

        let database = path.join("database").join(DATABASE_FILE_NAME);
        let original = fs::read(&database).unwrap();
        // A valid SQLite database with the same schema and image index still
        // must not be interchangeable with the confirmed snapshot.
        Connection::open(&database)
            .unwrap()
            .execute_batch("CREATE TABLE unrelated(value INTEGER)")
            .unwrap();
        assert!(stage(&manifest).unwrap_err().contains("checksum"));
        fs::write(database, original).unwrap();
        stage(&manifest).unwrap();
        fs::remove_dir(path.join("vault/empty")).unwrap();
        assert!(stage(&manifest).unwrap_err().contains("checksum"));
    }

    #[test]
    fn stages_legacy_database_without_writing_to_the_source() {
        let home = tempfile::tempdir().unwrap();
        let local = LocalDataRepository::open_in_memory().unwrap();
        local
            .save_tool_draft("calculator", r#"{"expression":"25+8"}"#)
            .unwrap();
        let output = write_backup_contents(
            &local,
            &AppSettings::default(),
            BackupLibraries {
                json: None,
                images: &home.path().join("images"),
                notes: &home.path().join("notes"),
                selections: None,
            },
            home.path(),
            BackupKind::All,
        )
        .unwrap();
        let root = PathBuf::from(output.backup_path);
        let db = root.join("database").join(DATABASE_FILE_NAME);
        Connection::open(&db)
            .unwrap()
            .execute_batch("DROP TABLE local_workspace; PRAGMA user_version = 16;")
            .unwrap();
        let original = fs::read(&db).unwrap();
        let manifest_path = root.join(MANIFEST_FILE_NAME);
        let mut manifest: BackupManifest =
            read_json_file(&manifest_path, MAX_MANIFEST_BYTES).unwrap();
        manifest.format_version = LEGACY_BACKUP_FORMAT_VERSION;
        manifest.database_schema_version = 16;
        manifest.content_sha256 = None;
        manifest.quick_notes = None;
        fs::remove_dir(root.join(quick_notes::DIRECTORY)).unwrap();
        fs::write(&manifest_path, serde_json::to_vec(&manifest).unwrap()).unwrap();
        let old = backup_preview(&root, home.path(), "current").unwrap();
        let stage = tempfile::tempdir_in(home.path()).unwrap();
        stage_backup(
            &root,
            &old.manifest,
            stage.path(),
            &stage.path().join("images"),
        )
        .unwrap();
        let restored = LocalDataRepository::open_in_memory().unwrap();
        restored
            .restore_from(&stage.path().join("database").join(DATABASE_FILE_NAME))
            .unwrap();
        assert!(restored.workspace().unwrap().restored);
        assert_eq!(
            restored.get_tool_draft("calculator").unwrap(),
            local.get_tool_draft("calculator").unwrap()
        );
        assert_eq!(original, fs::read(&db).unwrap());
        assert_eq!(fs::read_dir(root.join("database")).unwrap().count(), 1);
        manifest.created_at += 1;
        fs::write(manifest_path, serde_json::to_vec(&manifest).unwrap()).unwrap();
        assert_ne!(
            backup_preview(&root, home.path(), "current")
                .unwrap()
                .confirmation,
            old.confirmation
        );
    }
}
