use super::vault::VaultSelections;
use serde::{Deserialize, Serialize};

pub const BACKUP_FORMAT_VERSION: u32 = 4;
pub const NOTES_BACKUP_FORMAT_VERSION: u32 = 3;
pub const LEGACY_BACKUP_FORMAT_VERSION: u32 = 2;
pub const BACKUP_PRODUCT_ID: &str = "com.rememberber.mootool.next.tauri";
pub const DATABASE_SCHEMA_VERSION: u32 = 17;

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum BackupKind {
    #[default]
    All,
    Database,
    Settings,
    Images,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub default_data_directory: String,
    pub database_path: String,
    pub settings_path: String,
    pub images_path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BackupLocation {
    Data,
    Settings,
    Images,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupManifest {
    pub format_version: u32,
    pub product_id: String,
    pub app_version: String,
    pub settings_schema_version: u32,
    pub database_schema_version: u32,
    pub created_at: i64,
    pub image_count: usize,
    pub vault_included: bool,
    pub vault_file_count: usize,
    #[serde(default, skip_serializing_if = "VaultSelections::is_empty")]
    pub active_files: VaultSelections,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quick_notes: Option<QuickNoteBackup>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content_sha256: Option<String>,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickNoteBackup {
    pub file_count: usize,
    pub directory_count: usize,
    pub note_count: usize,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupExportResult {
    pub backup_path: String,
    pub image_count: usize,
    pub database_bytes: u64,
    pub vault_file_count: usize,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupImportResult {
    pub source_path: String,
    pub rollback_path: String,
    pub image_count: usize,
    pub vault_file_count: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quick_note_path: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupPreview {
    pub source_path: String,
    pub data_directory: String,
    pub manifest: BackupManifest,
    pub confirmation: String,
}
