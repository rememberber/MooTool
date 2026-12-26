use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ProductImportSource {
    Java,
    NextElectron,
}

impl ProductImportSource {
    pub fn id(self) -> &'static str {
        match self {
            Self::Java => "java",
            Self::NextElectron => "next-electron",
        }
    }
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ProductImportCounts {
    pub quick_notes: usize,
    pub quick_note_folders: usize,
    pub quick_note_attachments: usize,
    pub host_profiles: usize,
    pub translation_words: usize,
    pub translation_history: usize,
    pub operation_history: usize,
    pub tool_history: usize,
    pub tool_drafts: usize,
    pub runtime_drafts: usize,
    pub tool_favorite_folders: usize,
    pub tool_favorites: usize,
    pub http_requests: usize,
    pub http_history: usize,
    pub vault_files: usize,
    pub vault_folders: usize,
    pub images: usize,
    pub settings: usize,
    pub custom_groups: usize,
}

impl ProductImportCounts {
    pub fn total(&self) -> usize {
        self.quick_notes
            + self.quick_note_folders
            + self.quick_note_attachments
            + self.host_profiles
            + self.translation_words
            + self.translation_history
            + self.operation_history
            + self.tool_history
            + self.tool_drafts
            + self.runtime_drafts
            + self.tool_favorite_folders
            + self.tool_favorites
            + self.http_requests
            + self.http_history
            + self.vault_files
            + self.vault_folders
            + self.images
            + self.settings
            + self.custom_groups
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductImportLocations {
    pub database: String,
    pub quick_notes: String,
    pub json_vault: String,
    #[serde(default)]
    pub images: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductImportTarget {
    pub locations: ProductImportLocations,
    pub confirmation: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductImportPreview {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<ProductImportTarget>,
    #[serde(
        default,
        skip_serializing_if = "super::vault::VaultSelections::is_empty"
    )]
    pub active_files: super::vault::VaultSelections,
    pub source_product: ProductImportSource,
    pub source_directory: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_locations: Option<ProductImportLocations>,
    pub fingerprint: String,
    pub database_found: bool,
    pub settings_found: bool,
    pub already_imported: bool,
    pub items: ProductImportCounts,
    pub total_items: usize,
    pub warnings: Vec<String>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductImportResult {
    #[serde(
        default,
        skip_serializing_if = "super::vault::VaultSelections::is_empty"
    )]
    pub imported_files: super::vault::VaultSelections,
    pub preview: ProductImportPreview,
    pub imported: ProductImportCounts,
    pub skipped: ProductImportCounts,
    pub backup_path: String,
    pub report_path: String,
    pub imported_vault_path: Option<String>,
    pub imported_quick_note_path: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum ProductImportStatus {
    New,
    Imported {
        http: bool,
        quick_note_files: bool,
        tool_history: bool,
        tool_drafts: bool,
        tool_favorites: bool,
        json_vault: bool,
        java_database_json: bool,
        java_conversion_history: bool,
        tool_preferences: bool,
        translation_preferences: bool,
        desktop_preferences: bool,
        automation_preferences: bool,
        interaction_preferences: bool,
        runtime_drafts: bool,
    },
}
