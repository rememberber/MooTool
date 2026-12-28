#[cfg(test)]
use crate::contracts::local_data::QuickNoteAttachment;

use std::{
    fs,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};

use rusqlite::{Connection, OptionalExtension, TransactionBehavior, backup::Backup, params};

pub(crate) mod database_import;
mod favorite_import;
mod http_import;
pub(crate) mod tool_draft;

use crate::contracts::{
    backup::{DATABASE_SCHEMA_VERSION, QuickNoteBackup},
    image::ImageAssetSummary,
    local_data::{
        BoardMessage, HostProfile, OperationHistory, QuickNote, QuickNoteFolder,
        SaveHostProfileInput, SaveTranslationHistoryInput, SaveTranslationWordInput, ToolFavorite,
        TranslationHistory, TranslationWord, validate_host_content, validate_host_name,
        validate_note_folder_path, validate_note_id, validate_translation_word_fields,
    },
    network::{
        HttpRequestHistory, HttpRequestSpec, HttpResponseData, SaveHttpRequestInput,
        SavedHttpRequest,
    },
    product_import::{ProductImportCounts, ProductImportSource, ProductImportStatus},
    translation::{TranslationProvider, normalize_language_pair},
};

pub const DATABASE_FILE_NAME: &str = "mootool-tauri.sqlite3";
const FUNC_HISTORY_LIMIT: u32 = 200;
const DEFAULT_FAVORITE_FOLDER: &str = "默认收藏夹";
const FAVORITE_LABEL_LIMIT: usize = 120;

pub struct LocalDataRepository {
    connection: Arc<Mutex<Connection>>,
    expected_workspace: Option<String>,
}

#[derive(Debug, Default)]
pub struct ProductImportRecords {
    pub quick_notes: Vec<QuickNote>,
    pub host_profiles: Vec<HostProfile>,
    pub translation_words: Vec<TranslationWord>,
    pub translation_history: Vec<TranslationHistory>,
    pub operation_history: Vec<OperationHistory>,
    pub database: database_import::DatabaseImportSource,
    pub(crate) tool_drafts: Vec<tool_draft::Draft>,
    pub repair_from: Option<String>,
    pub tool_preferences: bool,
    pub translation_preferences: bool,
    pub desktop_preferences: bool,
    pub automation_preferences: bool,
    pub interaction_preferences: bool,
    pub runtime_drafts: usize,
    pub imported_runtime_drafts: usize,
    pub quick_note_files: QuickNoteBackup,
    pub vault_files: usize,
    pub vault_folders: usize,
    pub java_database_json_files: usize,
    pub images: Vec<ImageAssetSummary>,
}

impl ProductImportRecords {
    pub fn counts(&self) -> ProductImportCounts {
        ProductImportCounts {
            quick_notes: self.quick_notes.len() + self.quick_note_files.note_count,
            quick_note_folders: self.quick_note_files.directory_count,
            quick_note_attachments: self
                .quick_note_files
                .file_count
                .saturating_sub(self.quick_note_files.note_count),
            host_profiles: self.host_profiles.len(),
            translation_words: self.translation_words.len(),
            translation_history: self.translation_history.len(),
            operation_history: self.operation_history.len(),
            http_requests: self.database.http.request_count,
            http_history: self.database.http.history_count,
            tool_history: self.database.tool_history_count(),
            tool_drafts: self.tool_drafts.len(),
            runtime_drafts: self.runtime_drafts,
            tool_favorite_folders: self.database.favorites.folder_count(),
            tool_favorites: self.database.favorites.favorite_count(),
            vault_files: self.vault_files + self.java_database_json_files,
            vault_folders: self.vault_folders,
            images: self.images.len(),
            ..ProductImportCounts::default()
        }
    }
}

#[derive(serde::Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DataWorkspace {
    pub key: String,
    pub restored: bool,
}

fn read_workspace(connection: &Connection) -> Result<DataWorkspace, String> {
    use sha2::{Digest, Sha256};
    let (identity, restored): (String, bool) = connection
        .query_row(
            "SELECT identity, restored FROM local_workspace WHERE id = 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(database_error)?;
    // Even a byte-for-byte copy opened in another directory has its own drafts.
    let key = Sha256::new()
        .chain_update(connection.path().unwrap_or_default())
        .chain_update([0])
        .chain_update(identity)
        .finalize();
    Ok(DataWorkspace {
        key: format!("{key:x}"),
        restored,
    })
}

impl LocalDataRepository {
    pub fn workspace(&self) -> Result<DataWorkspace, String> {
        let connection = self.lock()?;
        read_workspace(&connection)
    }

    // Validate the caller's database identity under the same lock as the query.
    // Reopening a directory or restoring a backup can happen while a dialog,
    // autosave, translation or HTTP exchange is still pending.
    pub fn for_workspace(&self, key: Option<String>) -> Self {
        Self {
            connection: Arc::clone(&self.connection),
            expected_workspace: key,
        }
    }

    pub fn open(file_path: PathBuf) -> Result<Self, String> {
        if let Some(parent) = file_path.parent() {
            fs::create_dir_all(parent).map_err(|error| {
                format!(
                    "failed to create local data directory {}: {error}",
                    parent.display()
                )
            })?;
        }
        let connection = Connection::open(&file_path).map_err(|error| {
            format!(
                "failed to open local database {}: {error}",
                file_path.display()
            )
        })?;
        initialize(&connection)?;
        Ok(Self {
            connection: Arc::new(Mutex::new(connection)),
            expected_workspace: None,
        })
    }

    pub fn reopen(&self, file_path: PathBuf) -> Result<(), String> {
        if let Some(parent) = file_path.parent() {
            fs::create_dir_all(parent).map_err(|error| {
                format!(
                    "failed to create local data directory {}: {error}",
                    parent.display()
                )
            })?;
        }
        let connection = Connection::open(&file_path).map_err(|error| {
            format!(
                "failed to open local database {}: {error}",
                file_path.display()
            )
        })?;
        initialize(&connection)?;
        *self.lock()? = connection;
        Ok(())
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self, String> {
        let connection = Connection::open_in_memory()
            .map_err(|error| format!("failed to open in-memory database: {error}"))?;
        initialize(&connection)?;
        Ok(Self {
            connection: Arc::new(Mutex::new(connection)),
            expected_workspace: None,
        })
    }

    pub fn list_notes(&self) -> Result<Vec<QuickNote>, String> {
        let connection = self.lock()?;
        let mut statement = connection
            .prepare(
                "SELECT id, title, content, tags_json, color, folder_path, editor_font, line_height, line_wrapping, syntax, pinned, created_at, updated_at, relative_path, style, font_name, font_size, line_spacing
                 FROM quick_notes
                 ORDER BY pinned DESC, updated_at DESC, id ASC",
            )
            .map_err(database_error)?;
        let rows = statement
            .query_map([], |row| {
                Ok(QuickNote {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    content: row.get(2)?,
                    tags: serde_json::from_str(&row.get::<_, String>(3)?).unwrap_or_default(),
                    color: row.get(4)?,
                    folder_path: row.get(5)?,
                    relative_path: row.get(13)?,
                    style: row.get(14)?,
                    editor_font: row.get(6)?,
                    line_height: row.get(7)?,
                    font_size: row.get(16)?,
                    font_name: row.get(15)?,
                    line_spacing: row.get(17)?,
                    line_wrapping: row.get(8)?,
                    syntax: row.get(9)?,
                    pinned: row.get(10)?,
                    created_at: row.get(11)?,
                    updated_at: row.get(12)?,
                })
            })
            .map_err(database_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(database_error)
    }

    pub fn save_note(&self, note: QuickNote) -> Result<QuickNote, String> {
        note.validate()?;
        let tags_json = serde_json::to_string(&note.tags)
            .map_err(|error| format!("failed to encode note tags: {error}"))?;
        let connection = self.lock()?;
        connection
            .execute(
                "INSERT INTO quick_notes (id, title, content, tags_json, color, folder_path, editor_font, line_height, line_wrapping, syntax, pinned, created_at, updated_at, relative_path, style, font_name, font_size, line_spacing)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
                 ON CONFLICT(id) DO UPDATE SET
                   title = excluded.title,
                   content = excluded.content,
                   tags_json = excluded.tags_json,
                   color = excluded.color,
                   folder_path = excluded.folder_path,
                   relative_path = excluded.relative_path,
                   style = excluded.style,
                   font_name = excluded.font_name,
                   font_size = excluded.font_size,
                   line_spacing = excluded.line_spacing,
                   editor_font = excluded.editor_font,
                   line_height = excluded.line_height,
                   line_wrapping = excluded.line_wrapping,
                   syntax = excluded.syntax,
                   pinned = excluded.pinned,
                   updated_at = excluded.updated_at",
                params![
                    note.id,
                    note.title,
                    note.content,
                    tags_json,
                    note.color,
                    note.folder_path,
                    note.editor_font,
                    note.line_height,
                    note.line_wrapping,
                    note.syntax,
                    note.pinned,
                    note.created_at,
                    note.updated_at,
                    note.relative_path,
                    note.style,
                    note.font_name,
                    note.font_size,
                    note.line_spacing
                ],
            )
            .map_err(database_error)?;
        Ok(note)
    }

    pub fn list_note_folders(&self) -> Result<Vec<QuickNoteFolder>, String> {
        let connection = self.lock()?;
        let mut statement = connection
            .prepare(
                "SELECT path, MIN(created_at), MAX(updated_at) FROM (
                   SELECT path, created_at, updated_at FROM quick_note_folders
                   UNION ALL
                   SELECT folder_path AS path, created_at, updated_at FROM quick_notes WHERE folder_path <> ''
                 ) GROUP BY path ORDER BY path COLLATE NOCASE ASC",
            )
            .map_err(database_error)?;
        let rows = statement
            .query_map([], |row| {
                Ok(QuickNoteFolder {
                    path: row.get(0)?,
                    created_at: row.get(1)?,
                    updated_at: row.get(2)?,
                })
            })
            .map_err(database_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(database_error)
    }

    pub fn save_note_folder(&self, folder: QuickNoteFolder) -> Result<QuickNoteFolder, String> {
        folder.validate()?;
        self.lock()?
            .execute(
                "INSERT INTO quick_note_folders (path, created_at, updated_at)
                 VALUES (?1, ?2, ?3)
                 ON CONFLICT(path) DO UPDATE SET updated_at = excluded.updated_at",
                params![folder.path, folder.created_at, folder.updated_at],
            )
            .map_err(database_error)?;
        Ok(folder)
    }

    pub fn rename_note_folder(
        &self,
        path: &str,
        next_path: &str,
        updated_at: i64,
    ) -> Result<Vec<QuickNoteFolder>, String> {
        validate_note_folder_path(path, false)?;
        validate_note_folder_path(next_path, false)?;
        if path == next_path || updated_at < 0 {
            return Err("invalid note folder rename".into());
        }
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(database_error)?;
        let sources = {
            let mut statement = transaction
                .prepare(
                    "SELECT path, MIN(created_at), MAX(updated_at) FROM (
                       SELECT path, created_at, updated_at FROM quick_note_folders
                       UNION ALL SELECT folder_path, created_at, updated_at FROM quick_notes WHERE folder_path <> ''
                     ) WHERE path = ?1 OR substr(path, 1, length(?1) + 1) = ?1 || '/'
                     GROUP BY path ORDER BY length(path) ASC",
                )
                .map_err(database_error)?;
            statement
                .query_map([path], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, i64>(1)?,
                        row.get::<_, i64>(2)?,
                    ))
                })
                .map_err(database_error)?
                .collect::<Result<Vec<_>, _>>()
                .map_err(database_error)?
        };
        if sources.is_empty() {
            return Err("note folder not found".into());
        }
        let source_paths = sources
            .iter()
            .map(|item| item.0.as_str())
            .collect::<Vec<_>>();
        let mut renamed = Vec::with_capacity(sources.len());
        for (source, created_at, _) in &sources {
            let target = format!("{next_path}{}", &source[path.len()..]);
            let collision: bool = transaction
                .query_row(
                    "SELECT EXISTS(
                       SELECT 1 FROM quick_note_folders WHERE path = ?1
                       UNION ALL SELECT 1 FROM quick_notes WHERE folder_path = ?1
                     )",
                    [&target],
                    |row| row.get(0),
                )
                .map_err(database_error)?;
            if collision && !source_paths.contains(&target.as_str()) {
                return Err(format!("note folder already exists: {target}"));
            }
            renamed.push(QuickNoteFolder {
                path: target,
                created_at: *created_at,
                updated_at,
            });
        }
        transaction
            .execute(
                "UPDATE quick_notes SET
                   folder_path = ?2 || substr(folder_path, length(?1) + 1), updated_at = ?3
                 WHERE folder_path = ?1 OR substr(folder_path, 1, length(?1) + 1) = ?1 || '/'",
                params![path, next_path, updated_at],
            )
            .map_err(database_error)?;
        transaction
            .execute(
                "DELETE FROM quick_note_folders
                 WHERE path = ?1 OR substr(path, 1, length(?1) + 1) = ?1 || '/'",
                [path],
            )
            .map_err(database_error)?;
        let target_parts = next_path.split('/').collect::<Vec<_>>();
        for index in 1..target_parts.len() {
            let parent = target_parts[..index].join("/");
            transaction
                .execute(
                    "INSERT OR IGNORE INTO quick_note_folders (path, created_at, updated_at)
                     VALUES (?1, ?2, ?2)",
                    params![parent, updated_at],
                )
                .map_err(database_error)?;
        }
        for folder in &renamed {
            transaction
                .execute(
                    "INSERT INTO quick_note_folders (path, created_at, updated_at) VALUES (?1, ?2, ?3)",
                    params![folder.path, folder.created_at, folder.updated_at],
                )
                .map_err(database_error)?;
        }
        transaction.commit().map_err(database_error)?;
        Ok(renamed)
    }

    pub fn delete_note_folder(&self, path: &str, updated_at: i64) -> Result<usize, String> {
        validate_note_folder_path(path, false)?;
        if updated_at < 0 {
            return Err("invalid note folder update timestamp".into());
        }
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(database_error)?;
        let moved = transaction
            .execute(
                "DELETE FROM quick_notes
                 WHERE folder_path = ?1 OR substr(folder_path, 1, length(?1) + 1) = ?1 || '/'",
                [path],
            )
            .map_err(database_error)?;
        transaction
            .execute(
                "DELETE FROM quick_note_folders
                 WHERE path = ?1 OR substr(path, 1, length(?1) + 1) = ?1 || '/'",
                [path],
            )
            .map_err(database_error)?;
        transaction.commit().map_err(database_error)?;
        Ok(moved)
    }

    pub fn list_tool_favorites(&self, tool_id: &str) -> Result<Vec<ToolFavorite>, String> {
        validate_tool_id(tool_id)?;
        let connection = self.lock()?;
        let mut statement = connection
            .prepare(
                "SELECT id, tool_id, name, payload_json, created_at, updated_at
                 FROM tool_favorites WHERE tool_id = ?1
                 ORDER BY updated_at DESC, name COLLATE NOCASE ASC, id ASC",
            )
            .map_err(database_error)?;
        let rows = statement
            .query_map([tool_id], |row| {
                Ok(ToolFavorite {
                    id: row.get(0)?,
                    tool_id: row.get(1)?,
                    name: row.get(2)?,
                    payload_json: row.get(3)?,
                    created_at: row.get(4)?,
                    updated_at: row.get(5)?,
                })
            })
            .map_err(database_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(database_error)
    }

    pub fn save_tool_favorite(&self, mut favorite: ToolFavorite) -> Result<ToolFavorite, String> {
        favorite.name = favorite.name.trim().to_string();
        favorite.validate()?;
        let connection = self.lock()?;
        let existing = connection
            .query_row(
                "SELECT id, created_at FROM tool_favorites WHERE tool_id = ?1 AND name = ?2",
                params![favorite.tool_id, favorite.name],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?)),
            )
            .optional()
            .map_err(database_error)?;
        if let Some((id, created_at)) = existing {
            favorite.id = id;
            favorite.created_at = created_at;
        }
        connection
            .execute(
                "INSERT INTO tool_favorites (id, tool_id, name, payload_json, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT(id) DO UPDATE SET name = excluded.name, payload_json = excluded.payload_json, updated_at = excluded.updated_at",
                params![favorite.id, favorite.tool_id, favorite.name, favorite.payload_json, favorite.created_at, favorite.updated_at],
            )
            .map_err(database_error)?;
        Ok(favorite)
    }

    pub fn delete_tool_favorite(&self, id: &str) -> Result<bool, String> {
        validate_delete_id(id)?;
        self.lock()?
            .execute("DELETE FROM tool_favorites WHERE id = ?1", [id])
            .map(|affected| affected > 0)
            .map_err(database_error)
    }

    pub fn delete_note(&self, id: &str) -> Result<bool, String> {
        validate_note_id(id)?;
        self.lock()?
            .execute("DELETE FROM quick_notes WHERE id = ?1", [id])
            .map(|affected| affected > 0)
            .map_err(database_error)
    }

    #[cfg(test)]
    pub fn list_note_attachments(&self, note_id: &str) -> Result<Vec<QuickNoteAttachment>, String> {
        validate_note_id(note_id)?;
        let connection = self.lock()?;
        let mut statement = connection
            .prepare(
                "SELECT id, note_id, name, mime_type, size_bytes, created_at
                 FROM quick_note_attachments WHERE note_id = ?1
                 ORDER BY created_at DESC, id ASC",
            )
            .map_err(database_error)?;
        let rows = statement
            .query_map([note_id], |row| {
                Ok(QuickNoteAttachment {
                    id: row.get(0)?,
                    note_id: row.get(1)?,
                    name: row.get(2)?,
                    mime_type: row.get(3)?,
                    size_bytes: row.get::<_, i64>(4)?.try_into().unwrap_or_default(),
                    created_at: row.get(5)?,
                    relative_path: String::new(),
                    markdown: String::new(),
                    data_url: String::new(),
                })
            })
            .map_err(database_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(database_error)
    }

    #[cfg(test)]
    pub fn save_note_attachment(
        &self,
        attachment: QuickNoteAttachment,
        data: &[u8],
    ) -> Result<QuickNoteAttachment, String> {
        attachment.validate()?;
        if data.len() as u64 != attachment.size_bytes {
            return Err("attachment byte count does not match its metadata".into());
        }
        let connection = self.lock()?;
        let note_exists: bool = connection
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM quick_notes WHERE id = ?1)",
                [&attachment.note_id],
                |row| row.get(0),
            )
            .map_err(database_error)?;
        if !note_exists {
            return Err("attachment note does not exist".into());
        }
        let current_bytes: i64 = connection
            .query_row(
                "SELECT COALESCE(SUM(size_bytes), 0) FROM quick_note_attachments WHERE note_id = ?1",
                [&attachment.note_id],
                |row| row.get(0),
            )
            .map_err(database_error)?;
        if current_bytes.saturating_add(i64::try_from(data.len()).unwrap_or(i64::MAX))
            > 50 * 1024 * 1024
        {
            return Err("note attachments cannot exceed 50 MiB in total".into());
        }
        connection
            .execute(
                "INSERT INTO quick_note_attachments
                   (id, note_id, name, mime_type, size_bytes, data, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![
                    attachment.id,
                    attachment.note_id,
                    attachment.name,
                    attachment.mime_type,
                    i64::try_from(attachment.size_bytes).unwrap_or(i64::MAX),
                    data,
                    attachment.created_at
                ],
            )
            .map_err(database_error)?;
        Ok(attachment)
    }

    #[cfg(test)]
    pub fn note_attachment_data(&self, id: &str) -> Result<(QuickNoteAttachment, Vec<u8>), String> {
        validate_delete_id(id)?;
        self.lock()?
            .query_row(
                "SELECT id, note_id, name, mime_type, size_bytes, created_at, data
                 FROM quick_note_attachments WHERE id = ?1",
                [id],
                |row| {
                    Ok((
                        QuickNoteAttachment {
                            id: row.get(0)?,
                            note_id: row.get(1)?,
                            name: row.get(2)?,
                            mime_type: row.get(3)?,
                            size_bytes: row.get::<_, i64>(4)?.try_into().unwrap_or_default(),
                            created_at: row.get(5)?,
                            relative_path: String::new(),
                            markdown: String::new(),
                            data_url: String::new(),
                        },
                        row.get(6)?,
                    ))
                },
            )
            .map_err(database_error)
    }

    pub fn list_messages(&self) -> Result<Vec<BoardMessage>, String> {
        let connection = self.lock()?;
        let mut statement = connection
            .prepare(
                "SELECT id, content, color, pinned, created_at, updated_at
                 FROM board_messages
                 ORDER BY pinned DESC, updated_at DESC, id ASC",
            )
            .map_err(database_error)?;
        let rows = statement
            .query_map([], |row| {
                Ok(BoardMessage {
                    id: row.get(0)?,
                    content: row.get(1)?,
                    color: row.get(2)?,
                    pinned: row.get(3)?,
                    created_at: row.get(4)?,
                    updated_at: row.get(5)?,
                })
            })
            .map_err(database_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(database_error)
    }

    pub fn save_message(&self, message: BoardMessage) -> Result<BoardMessage, String> {
        message.validate()?;
        let connection = self.lock()?;
        connection
            .execute(
                "INSERT INTO board_messages (id, content, color, pinned, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT(id) DO UPDATE SET
                   content = excluded.content,
                   color = excluded.color,
                   pinned = excluded.pinned,
                   updated_at = excluded.updated_at",
                params![
                    message.id,
                    message.content,
                    message.color,
                    message.pinned,
                    message.created_at,
                    message.updated_at
                ],
            )
            .map_err(database_error)?;
        Ok(message)
    }

    pub fn delete_message(&self, id: &str) -> Result<bool, String> {
        validate_delete_id(id)?;
        self.lock()?
            .execute("DELETE FROM board_messages WHERE id = ?1", [id])
            .map(|affected| affected > 0)
            .map_err(database_error)
    }

    pub fn get_tool_draft(&self, kind: &str) -> Result<Option<String>, String> {
        let connection = self.lock()?;
        tool_draft::read(&connection, kind)
    }

    pub fn save_tool_draft(&self, kind: &str, value: &str) -> Result<(), String> {
        let kind = tool_draft::validate_kind(kind)?;
        if !tool_draft::valid(kind, value) {
            return Err("Invalid draft".into());
        }
        self.lock()?
            .execute(
                "INSERT INTO t_tool_draft (kind, value) VALUES (?1, ?2)
                 ON CONFLICT(kind) DO UPDATE SET value = excluded.value",
                params![kind, value],
            )
            .map(|_| ())
            .map_err(database_error)
    }

    pub fn list_func_history(
        &self,
        func_type: &str,
        keyword: &str,
    ) -> Result<Vec<crate::contracts::local_data::FuncHistoryRecord>, String> {
        let func_type = normalize_func_type(func_type)?;
        let keyword = history_prefix(keyword, 200);
        let connection = self.lock()?;
        let mut statement = if keyword.trim().is_empty() {
            connection
                .prepare(
                    "SELECT id, func_type, summary, input_text, output_text, extra_data, create_time
                     FROM t_func_history
                     WHERE lower(func_type) = lower(?1)
                     ORDER BY create_time DESC, id DESC",
                )
                .map_err(database_error)?
        } else {
            connection
                .prepare(
                    "SELECT id, func_type, summary, input_text, output_text, extra_data, create_time
                     FROM t_func_history
                     WHERE lower(func_type) = lower(?1) AND (
                       lower(func_type) <> 'crypto' OR extra_data IN ('random|uuid','digest|file')
                     ) AND (
                       summary LIKE ?2 OR input_text LIKE ?3 OR output_text LIKE ?4 OR extra_data LIKE ?5
                     )
                     ORDER BY create_time DESC, id DESC",
                )
                .map_err(database_error)?
        };
        let pattern = format!("%{}%", keyword.trim());
        let rows = if keyword.trim().is_empty() {
            statement.query_map(params![func_type], map_func_history)
        } else {
            statement.query_map(
                params![func_type, pattern, pattern, pattern, pattern],
                map_func_history,
            )
        }
        .map_err(database_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(database_error)
    }

    pub fn save_func_history(
        &self,
        input: crate::contracts::local_data::SaveFuncHistoryInput,
    ) -> Result<Option<crate::contracts::local_data::FuncHistoryRecord>, String> {
        let func_type = normalize_func_type(&input.func_type)?;
        if func_type.eq_ignore_ascii_case("crypto")
            && !matches!(
                input.extra_data.as_deref(),
                Some("random|uuid" | "digest|file")
            )
        {
            return Ok(None);
        }
        let input_text = history_prefix(&input.input_text, 20 * 1024 * 1024);
        let output_text = history_prefix(&input.output_text, 20 * 1024 * 1024);
        if input_text.trim().is_empty() && output_text.trim().is_empty() {
            return Ok(None);
        }
        let summary = input
            .summary
            .as_deref()
            .map(|value| history_prefix(value, 200))
            .unwrap_or_default();
        let summary = {
            let trimmed = summary.trim();
            if trimmed.is_empty() {
                preview_history_text(input_text, 40)
            } else {
                trimmed.to_string()
            }
        };
        let extra_data = input
            .extra_data
            .as_deref()
            .map(|value| history_prefix(value, 100_000));
        let connection = self.lock()?;
        connection
            .execute(
                "INSERT INTO t_func_history (func_type, summary, input_text, output_text, extra_data, create_time)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    func_type,
                    summary,
                    input_text,
                    output_text,
                    extra_data,
                    sqlite_date_now()
                ],
            )
            .map_err(database_error)?;
        let id = connection.last_insert_rowid();
        connection
            .execute(
                "DELETE FROM t_func_history
                 WHERE lower(func_type) = lower(?1) AND (lower(func_type) <> 'crypto' OR extra_data IN ('random|uuid','digest|file')) AND id NOT IN (
                   SELECT id FROM t_func_history
                   WHERE lower(func_type) = lower(?1) AND (lower(func_type) <> 'crypto' OR extra_data IN ('random|uuid','digest|file'))
                   ORDER BY create_time DESC, id DESC
                   LIMIT ?2
                 )",
                params![func_type, FUNC_HISTORY_LIMIT],
            )
            .map_err(database_error)?;
        connection
            .query_row(
                "SELECT id, func_type, summary, input_text, output_text, extra_data, create_time
                 FROM t_func_history WHERE id = ?1",
                params![id],
                map_func_history,
            )
            .optional()
            .map_err(database_error)
    }

    pub fn delete_func_history(&self, id: i64) -> Result<bool, String> {
        if id <= 0 {
            return Err("Invalid history id".into());
        }
        self.lock()?
            .execute("DELETE FROM t_func_history WHERE id = ?1", params![id])
            .map(|affected| affected > 0)
            .map_err(database_error)
    }

    pub fn list_favorite_folders(
        &self,
        kind: &str,
    ) -> Result<Vec<crate::contracts::local_data::FavoriteFolder>, String> {
        let kind = normalize_favorite_kind(kind)?;
        let connection = self.lock()?;
        ensure_default_favorite_folder(&connection, &kind)?;
        let mut statement = connection
            .prepare(
                "SELECT id, kind, title, create_time
                 FROM t_next_favorite_folder WHERE kind = ?1 ORDER BY id",
            )
            .map_err(database_error)?;
        let rows = statement
            .query_map(params![kind], map_favorite_folder)
            .map_err(database_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(database_error)
    }

    pub fn create_favorite_folder(
        &self,
        kind: &str,
        title: &str,
    ) -> Result<crate::contracts::local_data::FavoriteFolder, String> {
        let kind = normalize_favorite_kind(kind)?;
        let title = normalize_folder_title(title)?;
        let connection = self.lock()?;
        connection
            .execute(
                "INSERT INTO t_next_favorite_folder (kind, title, create_time) VALUES (?1, ?2, ?3)",
                params![kind, title, sqlite_date_now()],
            )
            .map_err(database_error)?;
        connection
            .query_row(
                "SELECT id, kind, title, create_time FROM t_next_favorite_folder WHERE id = ?1",
                params![connection.last_insert_rowid()],
                map_favorite_folder,
            )
            .map_err(database_error)
    }

    pub fn rename_favorite_folder(
        &self,
        id: i64,
        title: &str,
    ) -> Result<crate::contracts::local_data::FavoriteFolder, String> {
        let title = normalize_folder_title(title)?;
        let connection = self.lock()?;
        let changed = connection
            .execute(
                "UPDATE t_next_favorite_folder SET title = ?1 WHERE id = ?2",
                params![title, id],
            )
            .map_err(database_error)?;
        if changed == 0 {
            return Err("Favorite folder was not found".into());
        }
        connection
            .query_row(
                "SELECT id, kind, title, create_time FROM t_next_favorite_folder WHERE id = ?1",
                params![id],
                map_favorite_folder,
            )
            .map_err(database_error)
    }

    pub fn delete_favorite_folder(&self, id: i64) -> Result<(), String> {
        let connection = self.lock()?;
        let kind: Option<String> = connection
            .query_row(
                "SELECT kind FROM t_next_favorite_folder WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .optional()
            .map_err(database_error)?;
        let Some(kind) = kind else { return Ok(()) };
        connection
            .execute(
                "DELETE FROM t_next_favorite_folder WHERE id = ?1",
                params![id],
            )
            .map_err(database_error)?;
        ensure_default_favorite_folder(&connection, &kind)?;
        Ok(())
    }

    pub fn list_named_favorites(
        &self,
        kind: &str,
        folder_id: Option<i64>,
    ) -> Result<Vec<crate::contracts::local_data::NamedFavorite>, String> {
        let kind = normalize_favorite_kind(kind)?;
        let connection = self.lock()?;
        ensure_default_favorite_folder(&connection, &kind)?;
        let mut statement = if folder_id.is_some() {
            connection.prepare(
                "SELECT id, kind, folder_id, name, value, description, create_time
                 FROM t_next_favorite
                 WHERE kind = ?1 AND folder_id = ?2
                 ORDER BY sort_order, name COLLATE NOCASE, id",
            )
        } else {
            connection.prepare(
                "SELECT id, kind, folder_id, name, value, description, create_time
                 FROM t_next_favorite
                 WHERE kind = ?1
                 ORDER BY sort_order, name COLLATE NOCASE, id",
            )
        }
        .map_err(database_error)?;
        let rows = match folder_id {
            Some(folder_id) => statement.query_map(params![kind, folder_id], map_named_favorite),
            None => statement.query_map(params![kind], map_named_favorite),
        }
        .map_err(database_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(database_error)
    }

    pub fn save_named_favorite(
        &self,
        input: crate::contracts::local_data::SaveNamedFavoriteInput,
    ) -> Result<crate::contracts::local_data::NamedFavorite, String> {
        let kind = normalize_favorite_kind(&input.kind)?;
        let name = trim_favorite_field(&input.name, FAVORITE_LABEL_LIMIT);
        let value = trim_favorite_field(&input.value, 100_000);
        if name.is_empty() || value.is_empty() {
            return Err("Invalid favorite".into());
        }
        let description =
            trim_favorite_field(input.description.as_deref().unwrap_or_default(), 1000);
        let connection = self.lock()?;
        let folder_id = match input.folder_id {
            Some(folder_id) => favorite_folder_for_kind(&connection, folder_id, &kind)?,
            None => ensure_default_favorite_folder(&connection, &kind)?,
        };
        if let Some(id) = input.id {
            let changed = connection
                .execute(
                    "UPDATE t_next_favorite
                     SET folder_id = ?1, name = ?2, value = ?3, description = ?4
                     WHERE id = ?5 AND kind = ?6",
                    params![folder_id, name, value, description, id, kind],
                )
                .map_err(database_error)?;
            if changed == 0 {
                return Err("Favorite was not found".into());
            }
            return connection
                .query_row(
                    "SELECT id, kind, folder_id, name, value, description, create_time
                     FROM t_next_favorite WHERE id = ?1",
                    params![id],
                    map_named_favorite,
                )
                .map_err(database_error);
        }
        let created = sqlite_date_now();
        connection
            .execute(
                "INSERT INTO t_next_favorite (kind, folder_id, name, value, description, create_time)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT(kind, folder_id, name) DO UPDATE SET
                   value = excluded.value,
                   description = excluded.description,
                   create_time = excluded.create_time",
                params![kind, folder_id, name, value, description, created],
            )
            .map_err(database_error)?;
        connection
            .query_row(
                "SELECT id, kind, folder_id, name, value, description, create_time
                 FROM t_next_favorite WHERE kind = ?1 AND folder_id = ?2 AND name = ?3",
                params![kind, folder_id, name],
                map_named_favorite,
            )
            .map_err(database_error)
    }

    pub fn move_named_favorite(&self, id: i64, direction: i64) -> Result<(), String> {
        if direction != -1 && direction != 1 {
            return Err("Invalid favorite move".into());
        }
        let connection = self.lock()?;
        let located: Option<(String, i64)> = connection
            .query_row(
                "SELECT kind, folder_id FROM t_next_favorite WHERE id = ?1",
                params![id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(database_error)?;
        let Some((_, folder_id)) = located else {
            return Err("Favorite was not found".into());
        };
        let mut statement = connection
            .prepare(
                "SELECT id FROM t_next_favorite WHERE folder_id = ?1 ORDER BY sort_order, name COLLATE NOCASE, id",
            )
            .map_err(database_error)?;
        let items = statement
            .query_map(params![folder_id], |row| row.get::<_, i64>(0))
            .map_err(database_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(database_error)?;
        let Some(index) = items.iter().position(|item| *item == id) else {
            return Err("Favorite was not found".into());
        };
        let target = index as i64 + direction;
        if target < 0 || target >= items.len() as i64 {
            return Ok(());
        }
        let mut items = items;
        items.swap(index, target as usize);
        connection
            .execute("BEGIN IMMEDIATE", [])
            .map_err(database_error)?;
        for (position, item_id) in items.iter().enumerate() {
            if let Err(error) = connection.execute(
                "UPDATE t_next_favorite SET sort_order = ?1 WHERE id = ?2",
                params![position as i64, item_id],
            ) {
                let _ = connection.execute("ROLLBACK", []);
                return Err(database_error(error));
            }
        }
        connection.execute("COMMIT", []).map_err(database_error)?;
        Ok(())
    }

    pub fn delete_named_favorite(&self, id: i64) -> Result<bool, String> {
        if id <= 0 {
            return Err("Invalid favorite id".into());
        }
        self.lock()?
            .execute("DELETE FROM t_next_favorite WHERE id = ?1", params![id])
            .map(|affected| affected > 0)
            .map_err(database_error)
    }

    pub fn clear_func_history(&self, func_type: &str) -> Result<usize, String> {
        let func_type = normalize_func_type(func_type)?;
        self.lock()?
            .execute(
                "DELETE FROM t_func_history WHERE lower(func_type) = lower(?1)",
                params![func_type],
            )
            .map_err(database_error)
    }

    pub fn list_host_profiles(
        &self,
        keyword: &str,
        include_content: bool,
    ) -> Result<Vec<HostProfile>, String> {
        if keyword.chars().count() > 200 {
            return Err("Invalid string value".into());
        }
        let connection = self.lock()?;
        let pattern = format!("%{}%", keyword.trim());
        let (sql, values): (&str, Vec<String>) = if keyword.trim().is_empty() {
            (
                "SELECT id, name, content, create_time, modified_time
                 FROM t_host ORDER BY modified_time DESC, id DESC",
                Vec::new(),
            )
        } else if include_content {
            (
                "SELECT id, name, content, create_time, modified_time
                 FROM t_host WHERE name LIKE ?1 OR content LIKE ?2
                 ORDER BY modified_time DESC, id DESC",
                vec![pattern.clone(), pattern],
            )
        } else {
            (
                "SELECT id, name, content, create_time, modified_time
                 FROM t_host WHERE name LIKE ?1
                 ORDER BY modified_time DESC, id DESC",
                vec![pattern],
            )
        };
        let mut statement = connection.prepare(sql).map_err(database_error)?;
        let rows = statement
            .query_map(rusqlite::params_from_iter(values.iter()), |row| {
                Ok(HostProfile {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    content: row.get(2)?,
                    create_time: row.get(3)?,
                    modified_time: row.get(4)?,
                })
            })
            .map_err(database_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(database_error)
    }

    pub fn save_host_profile(&self, input: SaveHostProfileInput) -> Result<HostProfile, String> {
        let name = input.name.trim();
        validate_host_name(name)?;
        validate_host_content(&input.content)?;
        let id = input.id.filter(|id| *id > 0);
        let connection = self.lock()?;
        let existing = match id {
            Some(id) => connection
                .query_row("SELECT id FROM t_host WHERE id = ?1", [id], |row| {
                    row.get::<_, i64>(0)
                })
                .optional()
                .map_err(database_error)?,
            None => connection
                .query_row("SELECT id FROM t_host WHERE name = ?1", [name], |row| {
                    row.get::<_, i64>(0)
                })
                .optional()
                .map_err(database_error)?,
        };
        let now = sqlite_date_now();
        let saved_id = if let Some(id) = existing {
            connection
                .execute(
                    "UPDATE t_host SET name = ?1, content = ?2, modified_time = ?3 WHERE id = ?4",
                    params![name, input.content, now, id],
                )
                .map_err(database_error)?;
            id
        } else {
            connection
                .execute(
                    "INSERT INTO t_host (name, content, create_time, modified_time) VALUES (?1, ?2, ?3, ?3)",
                    params![name, input.content, now],
                )
                .map_err(database_error)?;
            connection.last_insert_rowid()
        };
        connection
            .query_row(
                "SELECT id, name, content, create_time, modified_time FROM t_host WHERE id = ?1",
                [saved_id],
                |row| {
                    Ok(HostProfile {
                        id: row.get(0)?,
                        name: row.get(1)?,
                        content: row.get(2)?,
                        create_time: row.get(3)?,
                        modified_time: row.get(4)?,
                    })
                },
            )
            .map_err(database_error)
    }

    pub fn delete_host_profile(&self, id: i64) -> Result<bool, String> {
        if id <= 0 {
            return Err("Invalid host profile".into());
        }
        self.lock()?
            .execute("DELETE FROM t_host WHERE id = ?1", [id])
            .map(|affected| affected > 0)
            .map_err(database_error)
    }

    pub fn list_http_requests(&self, query: &str) -> Result<Vec<SavedHttpRequest>, String> {
        let connection = self.lock()?;
        let trimmed = query.trim();
        let mut statement = connection
            .prepare(if trimmed.is_empty() {
                "SELECT id, msg_name, method, url, params, headers, cookies, body, body_type, create_time, modified_time, response_body, response_headers, response_cookies, folder, profile_id
                 FROM t_msg_http ORDER BY modified_time DESC, id DESC"
            } else {
                "SELECT id, msg_name, method, url, params, headers, cookies, body, body_type, create_time, modified_time, response_body, response_headers, response_cookies, folder, profile_id
                 FROM t_msg_http WHERE msg_name LIKE ?1 ORDER BY modified_time DESC, id DESC"
            })
            .map_err(database_error)?;
        let pattern = format!("%{trimmed}%");
        let rows = if trimmed.is_empty() {
            statement.query_map([], map_saved_http_request)
        } else {
            statement.query_map(params![pattern], map_saved_http_request)
        }
        .map_err(database_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(database_error)
    }

    #[cfg(test)]
    pub fn save_http_request(
        &self,
        mut input: SaveHttpRequestInput,
    ) -> Result<SavedHttpRequest, String> {
        input.normalize()?;
        self.save_http_record(input)
    }

    pub fn save_http_record(
        &self,
        input: SaveHttpRequestInput,
    ) -> Result<SavedHttpRequest, String> {
        let name = &input.name;
        let body_type = &input.body_type;
        let id = input.id.filter(|id| *id > 0);
        let connection = self.lock()?;
        let existing = match id {
            Some(id) => connection
                .query_row("SELECT id FROM t_msg_http WHERE id = ?1", [id], |row| {
                    row.get::<_, i64>(0)
                })
                .optional()
                .map_err(database_error)?,
            None => connection
                .query_row(
                    "SELECT id FROM t_msg_http WHERE msg_name = ?1 AND folder = ?2",
                    params![name, input.folder],
                    |row| row.get::<_, i64>(0),
                )
                .optional()
                .map_err(database_error)?,
        };
        let now = sqlite_date_now();
        let params_json = json_text(&input.params)?;
        let headers_json = json_text(&input.headers)?;
        let cookies_json = json_text(&input.cookies)?;
        let saved_id = if let Some(id) = existing {
            connection.execute(
                "UPDATE t_msg_http SET msg_name = ?1, method = ?2, url = ?3, params = ?4, headers = ?5, cookies = ?6, body = ?7, body_type = ?8, modified_time = ?9, response_body = ?10, response_headers = ?11, response_cookies = ?12, folder = ?14, profile_id = ?15 WHERE id = ?13",
                params![name, input.method, input.url, params_json, headers_json, cookies_json, input.body, body_type, now, input.response_body, input.response_headers, input.response_cookies, id,input.folder,input.profile_id],
            ).map_err(database_error)?;
            id
        } else {
            connection.execute(
                "INSERT INTO t_msg_http (msg_name, method, url, params, headers, cookies, body, body_type, create_time, modified_time, response_body, response_headers, response_cookies, folder, profile_id)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9, ?10, ?11, ?12, ?13, ?14)",
                params![name, input.method, input.url, params_json, headers_json, cookies_json, input.body, body_type, now, input.response_body, input.response_headers, input.response_cookies,input.folder,input.profile_id],
            ).map_err(database_error)?;
            connection.last_insert_rowid()
        };
        connection.query_row(
            "SELECT id, msg_name, method, url, params, headers, cookies, body, body_type, create_time, modified_time, response_body, response_headers, response_cookies, folder, profile_id FROM t_msg_http WHERE id = ?1",
            [saved_id],
            map_saved_http_request,
        ).map_err(database_error)
    }

    pub fn http_profiles(&self) -> Result<Vec<(String, String)>, String> {
        let connection = self.lock()?;
        let mut statement = connection
            .prepare("SELECT id,payload FROM http_profiles ORDER BY id")
            .map_err(database_error)?;
        let rows = statement
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .map_err(database_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(database_error)
    }
    pub fn put_http_profile(&self, id: &str, payload: &str) -> Result<(), String> {
        self.lock()?.execute("INSERT INTO http_profiles(id,payload) VALUES(?1,?2) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",params![id,payload]).map_err(database_error)?;
        Ok(())
    }
    pub fn delete_http_profile(&self, id: &str) -> Result<bool, String> {
        self.lock()?
            .execute("DELETE FROM http_profiles WHERE id=?1", [id])
            .map(|n| n > 0)
            .map_err(database_error)
    }
    pub fn delete_http_request(&self, id: i64) -> Result<bool, String> {
        if id <= 0 {
            return Err("Invalid HTTP request".into());
        }
        self.lock()?
            .execute("DELETE FROM t_msg_http WHERE id = ?1", [id])
            .map(|affected| affected > 0)
            .map_err(database_error)
    }

    pub fn record_http_history(
        &self,
        request: &HttpRequestSpec,
        response: &HttpResponseData,
    ) -> Result<(), String> {
        let connection = self.lock()?;
        let now = sqlite_date_now();
        let title = "";
        let status = sanitised_http_status(response.status, &response.status_text);
        let status = status.trim();
        connection.execute(
            "INSERT INTO t_http_request_history (request_id, title, method, url, params, headers, cookies, body, body_type, response_body, response_headers, response_cookies, status, cost_time, create_time, modified_time, metadata_only)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?15, 1)",
            params![
                request.saved_id.filter(|id| *id > 0),
                title,
                request.method,
                http_origin(&request.url),
                "[]", "[]", "[]", "", "", "", "", "",
                status,
                i64::try_from(response.duration_ms).unwrap_or(i64::MAX),
                now
            ],
        ).map_err(database_error)?;
        connection.execute(
            "DELETE FROM t_http_request_history WHERE metadata_only = 1 AND id NOT IN (SELECT id FROM t_http_request_history WHERE metadata_only = 1 ORDER BY id DESC LIMIT 500)",
            [],
        ).map_err(database_error)?;
        Ok(())
    }

    pub fn list_http_history(&self, query: &str) -> Result<Vec<HttpRequestHistory>, String> {
        let connection = self.lock()?;
        let trimmed = query.trim();
        let mut statement = connection.prepare("SELECT id, request_id, title, method, url, params, headers, cookies, body, body_type, response_body, response_headers, response_cookies, status, cost_time, create_time, modified_time FROM t_http_request_history ORDER BY id DESC LIMIT 500").map_err(database_error)?;
        let rows = statement
            .query_map([], masked_http_history)
            .map_err(database_error)?;
        let mut rows = rows
            .collect::<Result<Vec<_>, _>>()
            .map_err(database_error)?;
        rows.retain(|item| {
            trimmed.is_empty() || item.url.to_lowercase().contains(&trimmed.to_lowercase())
        });
        Ok(rows)
    }

    pub fn delete_http_history(&self, id: i64) -> Result<bool, String> {
        if id <= 0 {
            return Err("Invalid HTTP request".into());
        }
        self.lock()?
            .execute("DELETE FROM t_http_request_history WHERE id = ?1", [id])
            .map(|affected| affected > 0)
            .map_err(database_error)
    }

    pub fn clear_http_history(&self) -> Result<usize, String> {
        self.lock()?
            .execute("DELETE FROM t_http_request_history", [])
            .map_err(database_error)
    }

    pub fn list_translation_words(&self, keyword: &str) -> Result<Vec<TranslationWord>, String> {
        let connection = self.lock()?;
        let trimmed = keyword.trim();
        let mut statement = connection
            .prepare(if trimmed.is_empty() {
                "SELECT id, source_text, target_text, source_lang, target_lang, remark, create_time, modified_time
                 FROM t_translation_word ORDER BY modified_time DESC, id DESC"
            } else {
                "SELECT id, source_text, target_text, source_lang, target_lang, remark, create_time, modified_time
                 FROM t_translation_word
                 WHERE source_text LIKE ?1 OR target_text LIKE ?1 OR remark LIKE ?1
                 ORDER BY modified_time DESC, id DESC"
            })
            .map_err(database_error)?;
        let pattern = format!("%{trimmed}%");
        let rows = if trimmed.is_empty() {
            statement.query_map([], map_translation_word)
        } else {
            statement.query_map(params![pattern], map_translation_word)
        }
        .map_err(database_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(database_error)
    }

    pub fn save_translation_word(
        &self,
        mut input: SaveTranslationWordInput,
    ) -> Result<TranslationWord, String> {
        (input.source_lang, input.target_lang) =
            normalize_language_pair(&input.source_lang, &input.target_lang);
        let source_text = input.source_text.trim();
        validate_translation_word_fields(
            source_text,
            &input.target_text,
            &input.source_lang,
            &input.target_lang,
            &input.remark,
        )?;
        let id = input.id.filter(|id| *id > 0);
        let connection = self.lock()?;
        let existing = match id {
            Some(id) => connection
                .query_row(
                    "SELECT id FROM t_translation_word WHERE id = ?1",
                    [id],
                    |row| row.get::<_, i64>(0),
                )
                .optional()
                .map_err(database_error)?,
            None => {
                // A legacy entry may store a localized name or an ISO alias.
                let mut statement = connection.prepare(
                    "SELECT id, source_lang, target_lang FROM t_translation_word WHERE source_text = ?1 ORDER BY id DESC",
                ).map_err(database_error)?;
                let mut rows = statement.query([source_text]).map_err(database_error)?;
                let mut found = None;
                while let Some(row) = rows.next().map_err(database_error)? {
                    let (source, target) = row_language_pair(row, 1).map_err(database_error)?;
                    if source == input.source_lang && target == input.target_lang {
                        found = Some(row.get::<_, i64>(0).map_err(database_error)?);
                        break;
                    }
                }
                found
            }
        };
        let now = sqlite_date_now();
        let saved_id = if let Some(id) = existing {
            connection
                .execute(
                    "UPDATE t_translation_word
                     SET source_text = ?1, target_text = ?2, source_lang = ?3, target_lang = ?4, remark = ?5, modified_time = ?6
                     WHERE id = ?7",
                    params![source_text, input.target_text, input.source_lang, input.target_lang, input.remark, now, id],
                )
                .map_err(database_error)?;
            id
        } else {
            connection
                .execute(
                    "INSERT INTO t_translation_word
                       (source_text, target_text, source_lang, target_lang, remark, create_time, modified_time)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
                    params![source_text, input.target_text, input.source_lang, input.target_lang, input.remark, now],
                )
                .map_err(database_error)?;
            connection.last_insert_rowid()
        };
        connection
            .query_row(
                "SELECT id, source_text, target_text, source_lang, target_lang, remark, create_time, modified_time
                 FROM t_translation_word WHERE id = ?1",
                [saved_id],
                map_translation_word,
            )
            .map_err(database_error)
    }

    pub fn delete_translation_word(&self, id: i64) -> Result<bool, String> {
        if id <= 0 {
            return Err("Invalid word".into());
        }
        self.lock()?
            .execute("DELETE FROM t_translation_word WHERE id = ?1", [id])
            .map(|affected| affected > 0)
            .map_err(database_error)
    }

    pub fn list_translation_history(
        &self,
        keyword: &str,
    ) -> Result<Vec<TranslationHistory>, String> {
        let connection = self.lock()?;
        let trimmed = keyword.trim();
        let mut statement = connection
            .prepare(if trimmed.is_empty() {
                "SELECT id, source_text, target_text, source_lang, target_lang, translator_type, create_time
                 FROM t_translation_history ORDER BY id DESC LIMIT 500"
            } else {
                "SELECT id, source_text, target_text, source_lang, target_lang, translator_type, create_time
                 FROM t_translation_history
                 WHERE source_text LIKE ?1 OR target_text LIKE ?1 OR source_lang LIKE ?1 OR target_lang LIKE ?1
                 ORDER BY id DESC LIMIT 500"
            })
            .map_err(database_error)?;
        let pattern = format!("%{trimmed}%");
        let rows = if trimmed.is_empty() {
            statement.query_map([], map_translation_history)
        } else {
            statement.query_map(params![pattern], map_translation_history)
        }
        .map_err(database_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(database_error)
    }

    pub fn save_translation_history(
        &self,
        mut input: SaveTranslationHistoryInput,
    ) -> Result<TranslationHistory, String> {
        (input.source_lang, input.target_lang) =
            normalize_language_pair(&input.source_lang, &input.target_lang);
        validate_translation_word_fields(
            &input.source_text,
            &input.target_text,
            &input.source_lang,
            &input.target_lang,
            "",
        )?;
        let connection = self.lock()?;
        let now = sqlite_date_now();
        connection
            .execute(
                "INSERT INTO t_translation_history
                   (source_text, target_text, source_lang, target_lang, translator_type, create_time)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    input.source_text.trim(),
                    input.target_text,
                    input.source_lang,
                    input.target_lang,
                    translator_type_name(input.translator_type),
                    now
                ],
            )
            .map_err(database_error)?;
        let id = connection.last_insert_rowid();
        connection
            .execute(
                "DELETE FROM t_translation_history WHERE id NOT IN (
                   SELECT id FROM t_translation_history ORDER BY id DESC LIMIT 500
                 )",
                [],
            )
            .map_err(database_error)?;
        connection
            .query_row(
                "SELECT id, source_text, target_text, source_lang, target_lang, translator_type, create_time
                 FROM t_translation_history WHERE id = ?1",
                [id],
                map_translation_history,
            )
            .map_err(database_error)
    }

    pub fn delete_translation_history(&self, id: i64) -> Result<bool, String> {
        if id <= 0 {
            return Err("Invalid word".into());
        }
        self.lock()?
            .execute("DELETE FROM t_translation_history WHERE id = ?1", [id])
            .map(|affected| affected > 0)
            .map_err(database_error)
    }

    pub fn clear_translation_history(&self) -> Result<usize, String> {
        self.lock()?
            .execute("DELETE FROM t_translation_history", [])
            .map_err(database_error)
    }

    pub fn list_image_assets(&self) -> Result<Vec<ImageAssetSummary>, String> {
        let connection = self.lock()?;
        let mut statement = connection
            .prepare(
                "SELECT name, mime_type, width, height, size_bytes, updated_at
                 FROM image_assets ORDER BY updated_at DESC, name ASC",
            )
            .map_err(database_error)?;
        let rows = statement
            .query_map([], image_summary_from_row)
            .map_err(database_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(database_error)
    }

    pub fn get_image_asset(&self, name: &str) -> Result<Option<ImageAssetSummary>, String> {
        validate_image_asset_name(name)?;
        self.lock()?
            .query_row(
                "SELECT name, mime_type, width, height, size_bytes, updated_at
                 FROM image_assets WHERE name = ?1",
                [name],
                image_summary_from_row,
            )
            .map(Some)
            .or_else(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => Ok(None),
                other => Err(other),
            })
            .map_err(database_error)
    }

    pub fn save_image_asset(&self, asset: &ImageAssetSummary) -> Result<(), String> {
        let connection = self.lock()?;
        upsert_image(&connection, asset)
    }

    // Only apply a complete directory snapshot. Never remove rows incrementally
    // while walking a directory that might become inaccessible.
    pub fn sync_image_assets(&self, assets: &[ImageAssetSummary]) -> Result<(), String> {
        let mut connection = self.lock()?;
        let transaction = connection.transaction().map_err(database_error)?;
        let mut existing = transaction
            .prepare(
                "SELECT name, mime_type, width, height, size_bytes, updated_at FROM image_assets",
            )
            .map_err(database_error)?
            .query_map([], image_summary_from_row)
            .map_err(database_error)?
            .map(|row| row.map(|asset| (asset.name.clone(), asset)))
            .collect::<Result<std::collections::HashMap<_, _>, _>>()
            .map_err(database_error)?;
        for asset in assets {
            if existing.remove(&asset.name).as_ref() != Some(asset) {
                upsert_image(&transaction, asset)?;
            }
        }
        for name in existing.keys() {
            transaction
                .execute("DELETE FROM image_assets WHERE name = ?1", [name])
                .map_err(database_error)?;
        }
        transaction.commit().map_err(database_error)
    }

    pub fn rename_image_asset(
        &self,
        name: &str,
        next_name: &str,
        updated_at: i64,
    ) -> Result<ImageAssetSummary, String> {
        validate_image_asset_name(name)?;
        validate_image_asset_name(next_name)?;
        let connection = self.lock()?;
        let affected = connection
            .execute(
                "UPDATE image_assets SET name = ?2, updated_at = ?3 WHERE name = ?1",
                params![name, next_name, updated_at],
            )
            .map_err(database_error)?;
        if affected == 0 {
            return Err("image asset not found".into());
        }
        connection
            .query_row(
                "SELECT name, mime_type, width, height, size_bytes, updated_at
                 FROM image_assets WHERE name = ?1",
                [next_name],
                image_summary_from_row,
            )
            .map_err(database_error)
    }

    pub fn delete_image_asset(&self, name: &str) -> Result<bool, String> {
        validate_image_asset_name(name)?;
        self.lock()?
            .execute("DELETE FROM image_assets WHERE name = ?1", [name])
            .map(|affected| affected > 0)
            .map_err(database_error)
    }

    pub fn record_operation(
        &self,
        entry: OperationHistory,
        history_limit: u16,
    ) -> Result<OperationHistory, String> {
        entry.validate()?;
        if entry.tool_id.eq_ignore_ascii_case("crypto") {
            return Ok(entry);
        }
        if !(10..=5000).contains(&history_limit) {
            return Err("operation history limit must be between 10 and 5000".into());
        }
        let connection = self.lock()?;
        connection
            .execute(
                "INSERT INTO operation_history
                   (id, tool_id, action, summary, status, input_text, output_text, metadata_json, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    entry.id,
                    entry.tool_id,
                    entry.action,
                    entry.summary,
                    entry.status,
                    entry.input_text,
                    entry.output_text,
                    entry.metadata_json,
                    entry.created_at
                ],
            )
            .map_err(database_error)?;
        connection
            .execute(
                "DELETE FROM operation_history
                 WHERE lower(tool_id) <> 'crypto' AND id NOT IN (
                   SELECT id FROM operation_history WHERE lower(tool_id) <> 'crypto' ORDER BY created_at DESC, id DESC LIMIT ?1
                 )",
                [i64::from(history_limit)],
            )
            .map_err(database_error)?;
        Ok(entry)
    }

    pub fn list_operations(&self, limit: u16) -> Result<Vec<OperationHistory>, String> {
        if !(1..=5000).contains(&limit) {
            return Err("operation history query limit must be between 1 and 5000".into());
        }
        let connection = self.lock()?;
        let mut statement = connection
            .prepare(
                "SELECT id, tool_id, action, summary, status, input_text, output_text, metadata_json, created_at
                 FROM operation_history ORDER BY created_at DESC, id DESC LIMIT ?1",
            )
            .map_err(database_error)?;
        let rows = statement
            .query_map([i64::from(limit)], |row| {
                Ok(OperationHistory {
                    id: row.get(0)?,
                    tool_id: row.get(1)?,
                    action: row.get(2)?,
                    summary: row.get(3)?,
                    status: row.get(4)?,
                    input_text: row.get(5)?,
                    output_text: row.get(6)?,
                    metadata_json: row.get(7)?,
                    created_at: row.get(8)?,
                })
            })
            .map_err(database_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(database_error)
    }

    pub fn delete_operation(&self, id: &str) -> Result<bool, String> {
        validate_delete_id(id)?;
        self.lock()?
            .execute("DELETE FROM operation_history WHERE id = ?1", [id])
            .map(|affected| affected > 0)
            .map_err(database_error)
    }

    pub fn clear_operations(&self) -> Result<usize, String> {
        self.lock()?
            .execute("DELETE FROM operation_history", [])
            .map_err(database_error)
    }

    pub fn clear_crypto_operations(&self) -> Result<usize, String> {
        self.lock()?
            .execute(
                "DELETE FROM operation_history WHERE lower(tool_id) = 'crypto'",
                [],
            )
            .map_err(database_error)
    }

    pub fn product_import_status(&self, fingerprint: &str) -> Result<ProductImportStatus, String> {
        validate_import_marker(fingerprint, "fingerprint")?;
        product_import_status(&*self.lock()?, fingerprint)
    }

    pub fn import_product_records(
        &self,
        source_product: &str,
        source_path: &str,
        fingerprint: &str,
        records: ProductImportRecords,
        history_limit: u16,
        imported_at: i64,
    ) -> Result<(ProductImportCounts, ProductImportCounts), String> {
        validate_import_marker(source_product, "source product")?;
        validate_import_marker(fingerprint, "fingerprint")?;
        if source_path.is_empty() || source_path.len() > 4_096 || imported_at < 0 {
            return Err("invalid product import metadata".into());
        }
        if !(10..=5000).contains(&history_limit) {
            return Err("product import history limit must be between 10 and 5000".into());
        }
        for note in &records.quick_notes {
            note.validate()?;
        }
        for profile in &records.host_profiles {
            profile.validate()?;
        }
        for word in &records.translation_words {
            word.validate()?;
        }
        for history in &records.translation_history {
            history.validate()?;
        }
        for operation in &records.operation_history {
            operation.validate()?;
        }
        for image in &records.images {
            validate_image_asset_name(&image.name)?;
            if !matches!(
                image.mime_type.as_str(),
                "image/png" | "image/jpeg" | "image/webp" | "image/gif" | "image/bmp"
            ) || image.width == 0
                || image.height == 0
                || image.width > 50_000
                || image.height > 50_000
                || image.size_bytes == 0
                || image.size_bytes > 20 * 1024 * 1024
            {
                return Err("invalid imported image metadata".into());
            }
        }

        let expected = records.counts();
        let mut imported = ProductImportCounts {
            quick_notes: records.quick_note_files.note_count,
            quick_note_folders: records.quick_note_files.directory_count,
            quick_note_attachments: records
                .quick_note_files
                .file_count
                .saturating_sub(records.quick_note_files.note_count),
            runtime_drafts: records.imported_runtime_drafts,
            vault_files: expected.vault_files,
            vault_folders: records.vault_folders,
            ..ProductImportCounts::default()
        };
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(database_error)?;
        let status = product_import_status(&transaction, fingerprint)?;
        let prior = records.repair_from.as_deref();
        let repairs_http = expected.http_requests > 0 || expected.http_history > 0;
        let repairs_notes = imported.quick_notes > 0
            || imported.quick_note_folders > 0
            || imported.quick_note_attachments > 0;
        let java_conversions = records.database.java_conversion_history_count();
        let repairs_history = expected.tool_history > java_conversions;
        let repairs_drafts = expected.tool_drafts > 0;
        let repairs_runtime = expected.runtime_drafts > 0;
        let repairs_conversions = java_conversions > 0;
        let repairs_favorites = expected.tool_favorite_folders > 0 || expected.tool_favorites > 0;
        let repairs_vault = records.vault_files > 0 || records.vault_folders > 0;
        let repairs_java_database_json = records.java_database_json_files > 0;
        if let Some(previous) = prior {
            let previous_status = product_import_status(&transaction, previous)?;
            let repairs_bmp = previous != fingerprint
                && !records.images.is_empty()
                && records
                    .images
                    .iter()
                    .all(|image| image.mime_type == "image/bmp");
            let repairable = if let ProductImportStatus::Imported {
                http,
                quick_note_files,
                tool_history,
                tool_drafts,
                tool_favorites,
                json_vault,
                java_database_json,
                java_conversion_history,
                tool_preferences,
                translation_preferences,
                desktop_preferences,
                automation_preferences,
                interaction_preferences,
                runtime_drafts,
            } = previous_status
            {
                // Recheck each requested category inside the write transaction.
                let categories = [
                    (repairs_http, http),
                    (repairs_notes, quick_note_files),
                    (repairs_history, tool_history),
                    (repairs_drafts, tool_drafts),
                    (repairs_favorites, tool_favorites),
                    (repairs_vault, json_vault),
                    (repairs_java_database_json, java_database_json),
                    (repairs_conversions, java_conversion_history),
                    (records.tool_preferences, tool_preferences),
                    (records.translation_preferences, translation_preferences),
                    (records.desktop_preferences, desktop_preferences),
                    (records.automation_preferences, automation_preferences),
                    (records.interaction_preferences, interaction_preferences),
                    (repairs_runtime, runtime_drafts),
                ];
                (repairs_bmp || categories.iter().any(|&(requested, _)| requested))
                    && categories
                        .iter()
                        .all(|&(requested, done)| !requested || !done)
            } else {
                false
            };
            if !repairable || (previous != fingerprint && status != ProductImportStatus::New) {
                return Err("this product source snapshot was already imported".into());
            }
        } else if status != ProductImportStatus::New {
            return Err("this product source snapshot was already imported".into());
        }

        for draft in records.tool_drafts {
            let Some(value) = draft.value else { continue };
            imported.tool_drafts += transaction
                .execute(
                    "INSERT OR IGNORE INTO t_tool_draft (kind, value) VALUES (?1, ?2)",
                    params![draft.kind, value],
                )
                .map_err(database_error)?;
        }
        let imported_conversions = records.database.merge(&transaction, &mut imported)?;
        for note in records.quick_notes {
            imported.quick_notes += transaction
                .execute(
                    "INSERT OR IGNORE INTO quick_notes (id, title, content, tags_json, color, folder_path, editor_font, line_height, line_wrapping, syntax, pinned, created_at, updated_at, relative_path, style, font_name, font_size, line_spacing)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)",
                    params![note.id, note.title, note.content, serde_json::to_string(&note.tags).map_err(|error| format!("failed to encode imported note tags: {error}"))?, note.color, note.folder_path, note.editor_font, note.line_height, note.line_wrapping, note.syntax, note.pinned, note.created_at, note.updated_at, note.relative_path, note.style, note.font_name, note.font_size, note.line_spacing],
                )
                .map_err(database_error)?;
        }
        for profile in records.host_profiles {
            imported.host_profiles += transaction
                .execute(
                    "INSERT OR IGNORE INTO t_host (id, name, content, create_time, modified_time)
                     VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![
                        profile.id,
                        profile.name,
                        profile.content,
                        profile.create_time,
                        profile.modified_time
                    ],
                )
                .map_err(database_error)?;
        }
        for word in records.translation_words {
            imported.translation_words += transaction
                .execute(
                    "INSERT OR IGNORE INTO t_translation_word
                       (id, source_text, target_text, source_lang, target_lang, remark, create_time, modified_time)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    params![word.id, word.source_text, word.target_text, word.source_lang, word.target_lang, word.remark, word.create_time, word.modified_time],
                )
                .map_err(database_error)?;
        }
        for history in records.translation_history {
            imported.translation_history += transaction
                .execute(
                    "INSERT OR IGNORE INTO t_translation_history
                       (id, source_text, target_text, source_lang, target_lang, translator_type, create_time)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                    params![
                        history.id,
                        history.source_text,
                        history.target_text,
                        history.source_lang,
                        history.target_lang,
                        translator_type_name(history.translator_type),
                        history.create_time
                    ],
                )
                .map_err(database_error)?;
        }
        for operation in records.operation_history {
            imported.operation_history += transaction
                .execute(
                    "INSERT OR IGNORE INTO operation_history
                       (id, tool_id, action, summary, status, input_text, output_text, metadata_json, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                    params![
                        operation.id,
                        operation.tool_id,
                        operation.action,
                        operation.summary,
                        operation.status,
                        operation.input_text,
                        operation.output_text,
                        operation.metadata_json,
                        operation.created_at
                    ],
                )
                .map_err(database_error)?;
        }
        for image in records.images {
            imported.images += transaction
                .execute(
                    "INSERT OR IGNORE INTO image_assets
                       (name, mime_type, width, height, size_bytes, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![
                        image.name,
                        image.mime_type,
                        i64::from(image.width),
                        i64::from(image.height),
                        i64::try_from(image.size_bytes).unwrap_or(i64::MAX),
                        image.updated_at
                    ],
                )
                .map_err(database_error)?;
        }
        transaction
            .execute(
                "DELETE FROM operation_history WHERE id NOT IN (
                   SELECT id FROM operation_history ORDER BY created_at DESC, id DESC LIMIT ?1
                 )",
                [i64::from(history_limit)],
            )
            .map_err(database_error)?;
        transaction
            .execute(
                "DELETE FROM t_translation_history WHERE id NOT IN (
                   SELECT id FROM t_translation_history ORDER BY id DESC LIMIT 500
                 )",
                [],
            )
            .map_err(database_error)?;
        let mut report = serde_json::json!(imported);
        if let Some(previous) = prior {
            let previous: String = transaction
                .query_row(
                    "SELECT report_json FROM product_import_runs WHERE fingerprint = ?1",
                    [previous],
                    |row| row.get(0),
                )
                .map_err(database_error)?;
            let mut updated: serde_json::Value = serde_json::from_str(&previous)
                .map_err(|error| format!("failed to read previous import report: {error}"))?;
            if imported.images > 0 {
                let previous_images = updated["images"].as_u64().unwrap_or_default();
                updated["images"] =
                    serde_json::json!(previous_images.saturating_add(imported.images as u64));
            }
            if repairs_http {
                updated["httpRequests"] = report["httpRequests"].take();
                updated["httpHistory"] = report["httpHistory"].take();
            }
            if repairs_notes {
                updated["quickNotes"] = report["quickNotes"].take();
                updated["quickNoteFolders"] = report["quickNoteFolders"].take();
                updated["quickNoteAttachments"] = report["quickNoteAttachments"].take();
            }
            if repairs_runtime {
                updated["runtimeDrafts"] = report["runtimeDrafts"].take();
            }
            if repairs_drafts {
                updated["toolDrafts"] = report["toolDrafts"].take();
            }
            if repairs_history || repairs_conversions {
                let previous_conversions = updated["javaConversionHistory"]
                    .as_u64()
                    .unwrap_or_default();
                let preserved_history = if repairs_history {
                    previous_conversions
                } else {
                    updated["toolHistory"].as_u64().unwrap_or_default()
                };
                updated["toolHistory"] = serde_json::json!(
                    preserved_history.saturating_add(imported.tool_history as u64)
                );
            }
            if repairs_favorites {
                updated["toolFavoriteFolders"] = report["toolFavoriteFolders"].take();
                updated["toolFavorites"] = report["toolFavorites"].take();
            }
            if repairs_vault {
                updated["vaultFolders"] = report["vaultFolders"].take();
            }
            if repairs_vault || repairs_java_database_json {
                let previous_database_files = updated["javaDatabaseJsonFiles"]
                    .as_u64()
                    .unwrap_or_default();
                let previous_files = updated["vaultFiles"]
                    .as_u64()
                    .unwrap_or_default()
                    .saturating_sub(previous_database_files);
                let file_count = if repairs_vault {
                    records.vault_files as u64
                } else {
                    previous_files
                };
                let database_file_count = if repairs_java_database_json {
                    records.java_database_json_files as u64
                } else {
                    previous_database_files
                };
                updated["vaultFiles"] =
                    serde_json::json!(file_count.saturating_add(database_file_count));
            }
            report = updated;
        }
        if repairs_java_database_json {
            report["javaDatabaseJsonFiles"] = serde_json::json!(records.java_database_json_files);
        }
        if source_product == ProductImportSource::Java.id() {
            report["javaHttpAndFavorites"] = serde_json::Value::Bool(true);
            if repairs_history {
                report["javaToolHistory"] = serde_json::Value::Bool(true);
            }
            if repairs_conversions {
                report["javaConversionHistory"] = serde_json::json!(imported_conversions);
            }
        }
        if records.interaction_preferences {
            report["interactionPreferences"] = serde_json::Value::Bool(true);
        }
        if records.automation_preferences {
            report["automationPreferences"] = serde_json::Value::Bool(true);
        }
        if records.desktop_preferences {
            report["desktopPreferences"] = serde_json::Value::Bool(true);
        }
        if records.translation_preferences {
            report["translationPreferences"] = serde_json::Value::Bool(true);
        }
        if records.tool_preferences {
            report["toolPreferences"] = serde_json::Value::Bool(true);
        }
        if prior == Some(fingerprint) {
            transaction
                .execute(
                    "UPDATE product_import_runs SET report_json = ?1 WHERE fingerprint = ?2",
                    params![report.to_string(), fingerprint],
                )
                .map_err(database_error)?;
        } else {
            transaction
                .execute(
                    "INSERT INTO product_import_runs
                   (fingerprint, source_product, source_path, imported_at, report_json)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![
                        fingerprint,
                        source_product,
                        source_path,
                        imported_at,
                        report.to_string()
                    ],
                )
                .map_err(database_error)?;
        }
        transaction.commit().map_err(database_error)?;

        let skipped = ProductImportCounts {
            quick_notes: expected.quick_notes.saturating_sub(imported.quick_notes),
            quick_note_folders: expected
                .quick_note_folders
                .saturating_sub(imported.quick_note_folders),
            quick_note_attachments: expected
                .quick_note_attachments
                .saturating_sub(imported.quick_note_attachments),
            host_profiles: expected
                .host_profiles
                .saturating_sub(imported.host_profiles),
            translation_words: expected
                .translation_words
                .saturating_sub(imported.translation_words),
            translation_history: expected
                .translation_history
                .saturating_sub(imported.translation_history),
            operation_history: expected
                .operation_history
                .saturating_sub(imported.operation_history),
            tool_history: expected.tool_history.saturating_sub(imported.tool_history),
            tool_drafts: expected.tool_drafts.saturating_sub(imported.tool_drafts),
            runtime_drafts: expected
                .runtime_drafts
                .saturating_sub(imported.runtime_drafts),
            tool_favorite_folders: expected
                .tool_favorite_folders
                .saturating_sub(imported.tool_favorite_folders),
            tool_favorites: expected
                .tool_favorites
                .saturating_sub(imported.tool_favorites),
            http_requests: expected
                .http_requests
                .saturating_sub(imported.http_requests),
            http_history: expected.http_history.saturating_sub(imported.http_history),
            images: expected.images.saturating_sub(imported.images),
            vault_files: expected.vault_files.saturating_sub(imported.vault_files),
            vault_folders: expected
                .vault_folders
                .saturating_sub(imported.vault_folders),
            ..ProductImportCounts::default()
        };
        Ok((imported, skipped))
    }

    pub fn backup_to(&self, destination: &PathBuf) -> Result<(), String> {
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent)
                .map_err(|error| format!("failed to create database backup directory: {error}"))?;
        }
        if destination.exists() {
            fs::remove_file(destination)
                .map_err(|error| format!("failed to replace database backup: {error}"))?;
        }
        let source = self.lock()?;
        let mut target = Connection::open(destination)
            .map_err(|error| format!("failed to create database backup: {error}"))?;
        let backup = Backup::new(&source, &mut target)
            .map_err(|error| format!("failed to initialize database backup: {error}"))?;
        backup
            .run_to_completion(64, Duration::from_millis(5), None)
            .map_err(|error| format!("failed to write database backup: {error}"))
    }

    pub fn restore_from(&self, source_path: &PathBuf) -> Result<(), String> {
        self.replace_database(source_path, true)
    }

    pub fn rollback_restore(&self, source_path: &PathBuf) -> Result<(), String> {
        self.replace_database(source_path, false)
    }

    fn replace_database(&self, source_path: &PathBuf, restored: bool) -> Result<(), String> {
        let source = Connection::open(source_path)
            .map_err(|error| format!("failed to open backup database: {error}"))?;
        let mut target = self.lock()?;
        {
            let backup = Backup::new(&source, &mut target)
                .map_err(|error| format!("failed to initialize database restore: {error}"))?;
            backup
                .run_to_completion(64, Duration::from_millis(5), None)
                .map_err(|error| format!("failed to restore database: {error}"))?;
        }
        initialize(&target)?;
        if restored {
            target.execute("UPDATE local_workspace SET identity = lower(hex(randomblob(16))), restored = 1 WHERE id = 1", [])
                .map_err(database_error)?;
        }
        Ok(())
    }

    fn lock(&self) -> Result<std::sync::MutexGuard<'_, Connection>, String> {
        let connection = self
            .connection
            .lock()
            .map_err(|_| "local data repository state poisoned".to_string())?;
        if let Some(expected) = &self.expected_workspace
            && read_workspace(&connection)?.key != *expected
        {
            return Err("The active database changed. Reopen this record before saving.".into());
        }
        Ok(connection)
    }
}

fn initialize(connection: &Connection) -> Result<(), String> {
    connection
        .execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA secure_delete = ON;
             PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;
             CREATE TABLE IF NOT EXISTS local_workspace (
               id INTEGER PRIMARY KEY CHECK (id = 1),
               identity TEXT NOT NULL,
               restored INTEGER NOT NULL DEFAULT 0
             );
             INSERT OR IGNORE INTO local_workspace(id, identity) VALUES (1, lower(hex(randomblob(16))));
             CREATE TABLE IF NOT EXISTS quick_notes (
               id TEXT PRIMARY KEY NOT NULL,
               title TEXT NOT NULL,
               content TEXT NOT NULL,
               tags_json TEXT NOT NULL DEFAULT '[]',
               color TEXT NOT NULL DEFAULT 'default',
               folder_path TEXT NOT NULL DEFAULT '',
               editor_font TEXT NOT NULL DEFAULT 'default',
               line_height TEXT NOT NULL DEFAULT 'normal',
               line_wrapping INTEGER NOT NULL DEFAULT 1,
               syntax TEXT NOT NULL DEFAULT 'markdown',
               pinned INTEGER NOT NULL DEFAULT 0,
               created_at INTEGER NOT NULL,
               updated_at INTEGER NOT NULL
             );
             CREATE INDEX IF NOT EXISTS quick_notes_order
               ON quick_notes (pinned DESC, updated_at DESC);
             CREATE TABLE IF NOT EXISTS quick_note_folders (
               path TEXT PRIMARY KEY NOT NULL,
               created_at INTEGER NOT NULL,
               updated_at INTEGER NOT NULL
             );
             CREATE TABLE IF NOT EXISTS tool_favorites (
               id TEXT PRIMARY KEY NOT NULL,
               tool_id TEXT NOT NULL,
               name TEXT NOT NULL,
               payload_json TEXT NOT NULL,
               created_at INTEGER NOT NULL,
               updated_at INTEGER NOT NULL,
               UNIQUE(tool_id, name)
             );
             CREATE INDEX IF NOT EXISTS tool_favorites_tool
               ON tool_favorites (tool_id, updated_at DESC);
             CREATE TABLE IF NOT EXISTS quick_note_attachments (
               id TEXT PRIMARY KEY NOT NULL,
               note_id TEXT NOT NULL REFERENCES quick_notes(id) ON DELETE CASCADE,
               name TEXT NOT NULL,
               mime_type TEXT NOT NULL,
               size_bytes INTEGER NOT NULL,
               data BLOB NOT NULL,
               created_at INTEGER NOT NULL
             );
             CREATE INDEX IF NOT EXISTS quick_note_attachments_note
               ON quick_note_attachments (note_id, created_at DESC);
             CREATE TABLE IF NOT EXISTS board_messages (
               id TEXT PRIMARY KEY NOT NULL,
               content TEXT NOT NULL,
               color TEXT NOT NULL,
               pinned INTEGER NOT NULL DEFAULT 0,
               created_at INTEGER NOT NULL,
               updated_at INTEGER NOT NULL
             );
             CREATE INDEX IF NOT EXISTS board_messages_order
               ON board_messages (pinned DESC, updated_at DESC);
             CREATE TABLE IF NOT EXISTS host_profiles (
               id TEXT PRIMARY KEY NOT NULL,
               name TEXT NOT NULL,
               content TEXT NOT NULL,
               created_at INTEGER NOT NULL,
               updated_at INTEGER NOT NULL
             );
             CREATE TABLE IF NOT EXISTS t_host (
               id INTEGER PRIMARY KEY AUTOINCREMENT,
               name TEXT UNIQUE,
               content TEXT,
               create_time TEXT,
               modified_time TEXT
             );
             CREATE TABLE IF NOT EXISTS http_saved_requests (
               id TEXT PRIMARY KEY NOT NULL,
               name TEXT NOT NULL UNIQUE,
               payload_json TEXT NOT NULL,
               created_at INTEGER NOT NULL,
               updated_at INTEGER NOT NULL
             );
             CREATE INDEX IF NOT EXISTS http_saved_requests_order
               ON http_saved_requests (updated_at DESC);
             CREATE TABLE IF NOT EXISTS http_request_history (
               id TEXT PRIMARY KEY NOT NULL,
               payload_json TEXT NOT NULL,
               created_at INTEGER NOT NULL
             );
             CREATE INDEX IF NOT EXISTS http_request_history_order
               ON http_request_history (created_at DESC);
             CREATE TABLE IF NOT EXISTS t_msg_http (
               id INTEGER PRIMARY KEY AUTOINCREMENT,
               msg_name TEXT UNIQUE,
               method TEXT,
               url TEXT,
               params TEXT,
               headers TEXT,
               cookies TEXT,
               body TEXT,
               body_type TEXT,
               create_time TEXT,
               modified_time TEXT,
               response_body TEXT,
               response_headers TEXT,
               response_cookies TEXT
             );
             CREATE TABLE IF NOT EXISTS t_http_request_history (
               id INTEGER PRIMARY KEY AUTOINCREMENT,
               request_id INTEGER,
               title TEXT,
               method TEXT,
               url TEXT,
               params TEXT,
               headers TEXT,
               cookies TEXT,
               body TEXT,
               body_type TEXT,
               response_body TEXT,
               response_headers TEXT,
               response_cookies TEXT,
               status TEXT,
               cost_time INTEGER,
               create_time TEXT,
               modified_time TEXT
             );
             CREATE INDEX IF NOT EXISTS t_http_history_create_time_index
               ON t_http_request_history (create_time DESC);
             CREATE TABLE IF NOT EXISTS translation_words (
               id TEXT PRIMARY KEY NOT NULL,
               source_text TEXT NOT NULL,
               target_text TEXT NOT NULL,
               source_lang TEXT NOT NULL,
               target_lang TEXT NOT NULL,
               remark TEXT NOT NULL DEFAULT '',
               created_at INTEGER NOT NULL,
               updated_at INTEGER NOT NULL
             );
             CREATE INDEX IF NOT EXISTS translation_words_order
               ON translation_words (updated_at DESC);
             CREATE TABLE IF NOT EXISTS translation_history (
               id TEXT PRIMARY KEY NOT NULL,
               source_text TEXT NOT NULL,
               target_text TEXT NOT NULL,
               source_lang TEXT NOT NULL,
               target_lang TEXT NOT NULL,
               provider TEXT NOT NULL,
               created_at INTEGER NOT NULL
             );
             CREATE INDEX IF NOT EXISTS translation_history_order
               ON translation_history (created_at DESC);
             CREATE TABLE IF NOT EXISTS t_translation_word (
               id INTEGER PRIMARY KEY AUTOINCREMENT,
               source_text TEXT NOT NULL,
               target_text TEXT,
               source_lang TEXT,
               target_lang TEXT,
               remark TEXT,
               create_time TEXT,
               modified_time TEXT
             );
             CREATE INDEX IF NOT EXISTS t_translation_word_modified_time_index
               ON t_translation_word (modified_time DESC);
             CREATE TABLE IF NOT EXISTS t_translation_history (
               id INTEGER PRIMARY KEY AUTOINCREMENT,
               source_text TEXT NOT NULL,
               target_text TEXT,
               source_lang TEXT,
               target_lang TEXT,
               translator_type TEXT,
               create_time TEXT
             );
             CREATE INDEX IF NOT EXISTS t_translation_history_create_time_index
               ON t_translation_history (create_time DESC);
             CREATE TABLE IF NOT EXISTS image_assets (
               name TEXT PRIMARY KEY NOT NULL,
               mime_type TEXT NOT NULL,
               width INTEGER NOT NULL,
               height INTEGER NOT NULL,
               size_bytes INTEGER NOT NULL,
               updated_at INTEGER NOT NULL
             );
             CREATE INDEX IF NOT EXISTS image_assets_order
               ON image_assets (updated_at DESC);
             CREATE TABLE IF NOT EXISTS operation_history (
               id TEXT PRIMARY KEY NOT NULL,
               tool_id TEXT NOT NULL,
               action TEXT NOT NULL,
               summary TEXT NOT NULL,
               status TEXT NOT NULL,
               input_text TEXT NOT NULL DEFAULT '',
               output_text TEXT NOT NULL DEFAULT '',
               metadata_json TEXT NOT NULL DEFAULT '{}',
               created_at INTEGER NOT NULL
             );
             CREATE INDEX IF NOT EXISTS operation_history_order
               ON operation_history (created_at DESC);
             CREATE INDEX IF NOT EXISTS operation_history_tool
               ON operation_history (tool_id, created_at DESC);
             CREATE TABLE IF NOT EXISTS t_tool_draft (
               kind TEXT PRIMARY KEY NOT NULL,
               value TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS t_func_history (
               id INTEGER PRIMARY KEY AUTOINCREMENT,
               func_type TEXT NOT NULL,
               summary TEXT,
               input_text TEXT,
               output_text TEXT,
               extra_data TEXT,
               create_time TEXT
             );
             CREATE INDEX IF NOT EXISTS t_func_history_func_type_create_time_index
               ON t_func_history (func_type, create_time DESC);
             CREATE TABLE IF NOT EXISTS t_next_favorite_folder (
               id INTEGER PRIMARY KEY AUTOINCREMENT,
               kind TEXT NOT NULL,
               title TEXT NOT NULL,
               create_time TEXT NOT NULL,
               UNIQUE(kind, title)
             );
             CREATE TABLE IF NOT EXISTS t_next_favorite (
               id INTEGER PRIMARY KEY AUTOINCREMENT,
               kind TEXT NOT NULL,
               folder_id INTEGER NOT NULL REFERENCES t_next_favorite_folder(id) ON DELETE CASCADE,
               name TEXT NOT NULL,
               value TEXT NOT NULL,
               description TEXT NOT NULL DEFAULT '',
               create_time TEXT NOT NULL,
               sort_order INTEGER NOT NULL DEFAULT 0,
               UNIQUE(kind, folder_id, name)
             );
             CREATE INDEX IF NOT EXISTS t_next_favorite_folder_kind_index
               ON t_next_favorite_folder (kind, id);
             CREATE INDEX IF NOT EXISTS t_next_favorite_kind_folder_name_index
               ON t_next_favorite (kind, folder_id, name COLLATE NOCASE);
             CREATE TABLE IF NOT EXISTS product_import_runs (
               fingerprint TEXT PRIMARY KEY NOT NULL,
               source_product TEXT NOT NULL,
               source_path TEXT NOT NULL,
               imported_at INTEGER NOT NULL,
               report_json TEXT NOT NULL
             );
             PRAGMA user_version = 12;",
        )
        .map_err(database_error)?;
    ensure_column(
        connection,
        "quick_notes",
        "tags_json",
        "TEXT NOT NULL DEFAULT '[]'",
    )?;
    for (field, definition) in [
        ("relative_path", "TEXT NOT NULL DEFAULT ''"),
        ("style", "TEXT NOT NULL DEFAULT ''"),
        ("font_size", "INTEGER NOT NULL DEFAULT 14"),
    ] {
        ensure_column(connection, "quick_notes", field, definition)?;
    }
    ensure_column(
        connection,
        "quick_notes",
        "folder_path",
        "TEXT NOT NULL DEFAULT ''",
    )?;
    ensure_column(
        connection,
        "quick_notes",
        "color",
        "TEXT NOT NULL DEFAULT 'default'",
    )?;
    ensure_column(
        connection,
        "quick_notes",
        "editor_font",
        "TEXT NOT NULL DEFAULT 'default'",
    )?;
    ensure_column(
        connection,
        "quick_notes",
        "line_height",
        "TEXT NOT NULL DEFAULT 'normal'",
    )?;
    // Backfill only when adding these columns. A user can later reset a
    // concrete font or spacing without changing the legacy preset fields.
    if ensure_column(
        connection,
        "quick_notes",
        "font_name",
        "TEXT NOT NULL DEFAULT ''",
    )? {
        connection
            .execute(
                "UPDATE quick_notes SET font_name = CASE editor_font
               WHEN 'mono' THEN 'ui-monospace' WHEN 'serif' THEN 'Georgia' ELSE '' END
             WHERE editor_font IN ('mono', 'serif')",
                [],
            )
            .map_err(database_error)?;
    }
    if ensure_column(
        connection,
        "quick_notes",
        "line_spacing",
        "REAL NOT NULL DEFAULT 1.2",
    )? {
        connection
            .execute(
                "UPDATE quick_notes SET line_spacing = CASE line_height
               WHEN 'compact' THEN 1.0 WHEN 'relaxed' THEN 1.6 ELSE 1.2 END
             WHERE line_height IN ('compact', 'relaxed')",
                [],
            )
            .map_err(database_error)?;
    }
    ensure_column(
        connection,
        "quick_notes",
        "line_wrapping",
        "INTEGER NOT NULL DEFAULT 1",
    )?;
    ensure_column(
        connection,
        "quick_notes",
        "syntax",
        "TEXT NOT NULL DEFAULT 'markdown'",
    )?;
    connection
        .execute(
            "CREATE INDEX IF NOT EXISTS quick_notes_folder
             ON quick_notes (folder_path, pinned DESC, updated_at DESC)",
            [],
        )
        .map_err(database_error)?;
    ensure_column(
        connection,
        "operation_history",
        "input_text",
        "TEXT NOT NULL DEFAULT ''",
    )?;
    ensure_column(
        connection,
        "operation_history",
        "output_text",
        "TEXT NOT NULL DEFAULT ''",
    )?;
    ensure_column(
        connection,
        "operation_history",
        "metadata_json",
        "TEXT NOT NULL DEFAULT '{}'",
    )?;
    migrate_host_profiles(connection)?;
    migrate_translation_records(connection)?;
    ensure_column(
        connection,
        "t_msg_http",
        "folder",
        "TEXT NOT NULL DEFAULT ''",
    )?;
    ensure_column(connection, "t_msg_http", "profile_id", "TEXT")?;
    ensure_column(
        connection,
        "t_http_request_history",
        "metadata_only",
        "INTEGER NOT NULL DEFAULT 0",
    )?;
    connection
        .execute_batch(
            "CREATE TABLE IF NOT EXISTS http_profiles (id TEXT PRIMARY KEY,payload TEXT NOT NULL)",
        )
        .map_err(database_error)?;
    migrate_http_records(connection)?;
    // Earlier Electron imports retained Java's original tool names.
    connection
        .execute(
            "UPDATE t_func_history SET func_type = LOWER(func_type)
             WHERE func_type IN ('EnCode', 'Crypto', 'ProtoBuf')",
            [],
        )
        .map_err(database_error)?;
    connection
        .pragma_update(None, "user_version", DATABASE_SCHEMA_VERSION)
        .map_err(database_error)
}

fn migrate_host_profiles(connection: &Connection) -> Result<(), String> {
    let exists: i64 = connection
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'host_profiles'",
            [],
            |row| row.get(0),
        )
        .map_err(database_error)?;
    if exists == 0 {
        return Ok(());
    }
    let mut statement = connection
        .prepare("SELECT name, content, created_at, updated_at FROM host_profiles ORDER BY updated_at ASC, id ASC")
        .map_err(database_error)?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, i64>(3)?,
            ))
        })
        .map_err(database_error)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(database_error)?;
    for (name, content, created_at, updated_at) in rows {
        let name = unique_host_name(connection, name.trim())?;
        if name.is_empty() {
            continue;
        }
        connection
            .execute(
                "INSERT INTO t_host (name, content, create_time, modified_time) VALUES (?1, ?2, ?3, ?4)",
                params![
                    name,
                    content,
                    sqlite_date_from_millis(created_at),
                    sqlite_date_from_millis(updated_at)
                ],
            )
            .map_err(database_error)?;
    }
    connection
        .execute("DROP TABLE host_profiles", [])
        .map(|_| ())
        .map_err(database_error)
}

fn migrate_translation_records(connection: &Connection) -> Result<(), String> {
    if table_exists(connection, "translation_words")? {
        let mut statement = connection
            .prepare("SELECT source_text, target_text, source_lang, target_lang, remark, created_at, updated_at FROM translation_words ORDER BY updated_at ASC, id ASC")
            .map_err(database_error)?;
        let rows = statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, i64>(5)?,
                    row.get::<_, i64>(6)?,
                ))
            })
            .map_err(database_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(database_error)?;
        drop(statement);
        for (source_text, target_text, source_lang, target_lang, remark, created_at, updated_at) in
            rows
        {
            if source_text.trim().is_empty() {
                continue;
            }
            connection
                .execute(
                    "INSERT INTO t_translation_word
                       (source_text, target_text, source_lang, target_lang, remark, create_time, modified_time)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                    params![
                        source_text.trim(),
                        target_text,
                        source_lang,
                        target_lang,
                        remark,
                        sqlite_date_from_millis(created_at),
                        sqlite_date_from_millis(updated_at)
                    ],
                )
                .map_err(database_error)?;
        }
        connection
            .execute("DROP TABLE translation_words", [])
            .map_err(database_error)?;
    }
    if table_exists(connection, "translation_history")? {
        let mut statement = connection
            .prepare("SELECT source_text, target_text, source_lang, target_lang, provider, created_at FROM translation_history ORDER BY created_at ASC, id ASC")
            .map_err(database_error)?;
        let rows = statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, i64>(5)?,
                ))
            })
            .map_err(database_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(database_error)?;
        drop(statement);
        for (source_text, target_text, source_lang, target_lang, provider, created_at) in rows {
            if source_text.trim().is_empty() {
                continue;
            }
            connection
                .execute(
                    "INSERT INTO t_translation_history
                       (source_text, target_text, source_lang, target_lang, translator_type, create_time)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![
                        source_text.trim(),
                        target_text,
                        source_lang,
                        target_lang,
                        translator_type_name(provider_from_stored(&provider)),
                        sqlite_date_from_millis(created_at)
                    ],
                )
                .map_err(database_error)?;
        }
        connection
            .execute("DROP TABLE translation_history", [])
            .map_err(database_error)?;
    }
    Ok(())
}

fn table_exists(connection: &Connection, name: &str) -> Result<bool, String> {
    connection
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
            [name],
            |row| row.get::<_, i64>(0),
        )
        .map(|count| count > 0)
        .map_err(database_error)
}

fn product_import_status(
    connection: &Connection,
    fingerprint: &str,
) -> Result<ProductImportStatus, String> {
    let previous = connection
        .query_row(
            "SELECT CASE WHEN source_product = 'java'
                        THEN COALESCE(json_type(report_json, '$.javaHttpAndFavorites') = 'true', 0)
                        ELSE json_type(report_json, '$.httpRequests') IS NOT NULL END,
                json_type(report_json, '$.quickNoteAttachments') IS NOT NULL,
                CASE WHEN source_product = 'java'
                     THEN COALESCE(json_type(report_json, '$.javaToolHistory') = 'true', 0)
                     ELSE json_type(report_json, '$.toolHistory') IS NOT NULL END,
                CASE WHEN source_product = 'java'
                     THEN COALESCE(json_type(report_json, '$.javaHttpAndFavorites') = 'true', 0)
                     ELSE json_type(report_json, '$.toolFavoriteFolders') IS NOT NULL END,
                json_type(report_json, '$.vaultFolders') IS NOT NULL,
                COALESCE(json_extract(report_json, '$.javaDatabaseJsonFiles') > 0, 0),
                json_type(report_json, '$.javaConversionHistory') IS NOT NULL,
                json_type(report_json, '$.toolDrafts') IS NOT NULL,
                COALESCE(json_type(report_json, '$.toolPreferences') = 'true', 0),
                COALESCE(json_type(report_json, '$.translationPreferences') = 'true', 0),
                COALESCE(json_type(report_json, '$.desktopPreferences') = 'true', 0),
                json_type(report_json, '$.runtimeDrafts') IS NOT NULL,
                COALESCE(json_type(report_json, '$.automationPreferences') = 'true', 0),
                COALESCE(json_type(report_json, '$.interactionPreferences') = 'true', 0)
         FROM product_import_runs WHERE fingerprint = ?1",
            [fingerprint],
            |row| {
                Ok(ProductImportStatus::Imported {
                    http: row.get(0)?,
                    quick_note_files: row.get(1)?,
                    tool_history: row.get(2)?,
                    tool_favorites: row.get(3)?,
                    json_vault: row.get(4)?,
                    java_database_json: row.get(5)?,
                    java_conversion_history: row.get(6)?,
                    tool_drafts: row.get(7)?,
                    tool_preferences: row.get(8)?,
                    translation_preferences: row.get(9)?,
                    desktop_preferences: row.get(10)?,
                    runtime_drafts: row.get(11)?,
                    automation_preferences: row.get(12)?,
                    interaction_preferences: row.get(13)?,
                })
            },
        )
        .optional()
        .map_err(database_error)?;
    Ok(previous.unwrap_or(ProductImportStatus::New))
}

fn unique_host_name(connection: &Connection, name: &str) -> Result<String, String> {
    let mut candidate = name.chars().take(200).collect::<String>();
    let mut suffix = 2;
    loop {
        let taken: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM t_host WHERE name = ?1",
                [&candidate],
                |row| row.get(0),
            )
            .map_err(database_error)?;
        if taken == 0 {
            return Ok(candidate);
        }
        let extra = format!(" ({suffix})");
        let room = 200usize.saturating_sub(extra.chars().count());
        candidate = format!("{}{extra}", name.chars().take(room).collect::<String>());
        suffix += 1;
    }
}

fn json_text<T: serde::Serialize>(value: &T) -> Result<String, String> {
    serde_json::to_string(value).map_err(|error| format!("failed to encode HTTP fields: {error}"))
}

fn json_headers(value: &str) -> Vec<crate::contracts::network::HttpHeader> {
    http_json_rows(value)
        .enumerate()
        .map(|(index, row)| crate::contracts::network::HttpHeader {
            id: http_row_id(&row, "entry", index),
            name: http_row_text(&row, "name"),
            value: http_row_text(&row, "value"),
            enabled: row["enabled"].as_bool() != Some(false),
        })
        .collect()
}

fn json_cookies(value: &str) -> Vec<crate::contracts::network::HttpCookie> {
    http_json_rows(value)
        .enumerate()
        .map(|(index, row)| {
            let expires = http_row_text(&row, "expires");
            crate::contracts::network::HttpCookie {
                id: http_row_id(&row, "cookie", index),
                name: http_row_text(&row, "name"),
                value: http_row_text(&row, "value"),
                domain: http_row_text(&row, "domain"),
                path: http_row_text(&row, "path"),
                expires: if expires.is_empty() {
                    http_row_text(&row, "expiry")
                } else {
                    expires
                },
                enabled: row["enabled"].as_bool() != Some(false),
            }
        })
        .collect()
}

fn http_json_rows(value: &str) -> impl Iterator<Item = serde_json::Value> {
    serde_json::from_str::<Vec<serde_json::Value>>(value)
        .unwrap_or_default()
        .into_iter()
        .filter(serde_json::Value::is_object)
}

fn http_row_text(row: &serde_json::Value, key: &str) -> String {
    row[key].as_str().unwrap_or_default().to_string()
}

fn http_row_id(row: &serde_json::Value, prefix: &str, index: usize) -> String {
    let id = http_row_text(row, "id");
    if id.is_empty() {
        format!("{prefix}-{index}")
    } else {
        id
    }
}

fn map_saved_http_request(row: &rusqlite::Row<'_>) -> rusqlite::Result<SavedHttpRequest> {
    let params: String = row.get(4)?;
    let headers: String = row.get(5)?;
    let cookies: String = row.get(6)?;
    Ok(SavedHttpRequest {
        id: row.get(0)?,
        locked: false,
        folder: if row.as_ref().column_count() > 14 {
            row.get(14)?
        } else {
            String::new()
        },
        profile_id: if row.as_ref().column_count() > 15 {
            row.get(15)?
        } else {
            None
        },
        name: row.get(1)?,
        method: row.get(2)?,
        url: row.get(3)?,
        params: json_headers(&params),
        headers: json_headers(&headers),
        cookies: json_cookies(&cookies),
        body: row.get(7)?,
        body_type: row.get(8)?,
        create_time: row.get(9)?,
        modified_time: row.get(10)?,
        response_body: row.get(11)?,
        response_headers: row.get(12)?,
        response_cookies: row.get(13)?,
    })
}

fn http_origin(value: &str) -> String {
    reqwest::Url::parse(value)
        .or_else(|_| reqwest::Url::parse(&format!("http://{value}")))
        .ok()
        .filter(|url| matches!(url.scheme(), "http" | "https"))
        .map(|url| url.origin().ascii_serialization())
        .unwrap_or_default()
}
fn sanitised_http_status(status: u16, reason: &str) -> String {
    if status == 0
        && matches!(
            reason,
            "TIMEOUT" | "ABORTED" | "NETWORK" | "INVALID_REQUEST" | "RESPONSE_TOO_LARGE"
        )
    {
        return format!("0 {reason}");
    }
    status.to_string()
}
fn map_http_history(row: &rusqlite::Row<'_>) -> rusqlite::Result<HttpRequestHistory> {
    let title: String = row.get(2)?;
    let params: String = row.get(5)?;
    let headers: String = row.get(6)?;
    let cookies: String = row.get(7)?;
    Ok(HttpRequestHistory {
        id: row.get(0)?,
        request_id_value: row.get(1)?,
        title: title.clone(),
        name: title,
        method: row.get(3)?,
        url: row.get(4)?,
        params: json_headers(&params),
        headers: json_headers(&headers),
        cookies: json_cookies(&cookies),
        body: row.get(8)?,
        body_type: row.get(9)?,
        response_body: row.get(10)?,
        response_headers: row.get(11)?,
        response_cookies: row.get(12)?,
        status: row.get(13)?,
        cost_time: row.get(14)?,
        create_time: row.get(15)?,
        modified_time: row.get(16)?,
    })
}

fn masked_http_history(row: &rusqlite::Row<'_>) -> rusqlite::Result<HttpRequestHistory> {
    let mut item = map_http_history(row)?;
    let code = item
        .status
        .split_whitespace()
        .next()
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    item.status = sanitised_http_status(
        code,
        item.status.split_whitespace().nth(1).unwrap_or_default(),
    );
    item.title.clear();
    item.name.clear();
    item.url = http_origin(&item.url);
    item.params.clear();
    item.headers.clear();
    item.cookies.clear();
    item.body.clear();
    item.body_type.clear();
    item.response_body.clear();
    item.response_headers.clear();
    item.response_cookies.clear();
    Ok(item)
}

fn migrate_http_records(connection: &Connection) -> Result<(), String> {
    if table_exists(connection, "http_saved_requests")? {
        let mut statement = connection
            .prepare("SELECT payload_json, created_at, updated_at FROM http_saved_requests ORDER BY updated_at ASC, id ASC")
            .map_err(database_error)?;
        let rows = statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, i64>(2)?,
                ))
            })
            .map_err(database_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(database_error)?;
        drop(statement);
        for (payload, created_at, updated_at) in rows {
            let Ok(legacy) = serde_json::from_str::<LegacySavedHttpRequest>(&payload) else {
                continue;
            };
            let _ = connection.execute(
                "INSERT INTO t_msg_http (msg_name, method, url, params, headers, cookies, body, body_type, create_time, modified_time, response_body, response_headers, response_cookies)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                params![
                    if legacy.name.trim().is_empty() { legacy.request.name } else { legacy.name },
                    legacy.request.method,
                    legacy.request.url,
                    json_text(&legacy.request.params).unwrap_or_else(|_| "[]".into()),
                    json_text(&legacy.request.headers).unwrap_or_else(|_| "[]".into()),
                    json_text(&legacy.request.cookies).unwrap_or_else(|_| "[]".into()),
                    legacy.request.body,
                    legacy.request.body_type,
                    sqlite_date_from_millis(created_at),
                    sqlite_date_from_millis(updated_at),
                    legacy.response.as_ref().map(|response| response.body_text.clone()).unwrap_or_default(),
                    legacy.response.as_ref().map(|response| response.headers.iter().map(|(name, value)| format!("{name}: {value}")).collect::<Vec<_>>().join("\n")).unwrap_or_default(),
                    ""
                ],
            );
        }
        connection
            .execute("DROP TABLE http_saved_requests", [])
            .map_err(database_error)?;
    }
    if table_exists(connection, "http_request_history")? {
        let mut statement = connection.prepare("SELECT payload_json, created_at FROM http_request_history ORDER BY created_at ASC, id ASC").map_err(database_error)?;
        let rows = statement
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
            })
            .map_err(database_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(database_error)?;
        drop(statement);
        for (payload, created_at) in rows {
            let Ok(legacy) = serde_json::from_str::<LegacyHttpHistory>(&payload) else {
                continue;
            };
            let _ = connection.execute(
                "INSERT INTO t_http_request_history (request_id, title, method, url, params, headers, cookies, body, body_type, response_body, response_headers, response_cookies, status, cost_time, create_time, modified_time)
                 VALUES (NULL, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, '', ?11, ?12, ?13, ?13)",
                params![
                    if legacy.request.name.trim().is_empty() { legacy.request.url.clone() } else { legacy.request.name.clone() },
                    legacy.request.method,
                    legacy.request.url,
                    json_text(&legacy.request.params).unwrap_or_else(|_| "[]".into()),
                    json_text(&legacy.request.headers).unwrap_or_else(|_| "[]".into()),
                    json_text(&legacy.request.cookies).unwrap_or_else(|_| "[]".into()),
                    legacy.request.body,
                    legacy.request.body_type,
                    legacy.response.body_text,
                    legacy.response.headers.iter().map(|(name, value)| format!("{name}: {value}")).collect::<Vec<_>>().join("\n"),
                    legacy.response.status.to_string(),
                    i64::try_from(legacy.response.duration_ms).unwrap_or(i64::MAX),
                    sqlite_date_from_millis(created_at)
                ],
            );
        }
        connection
            .execute("DROP TABLE http_request_history", [])
            .map_err(database_error)?;
    }
    Ok(())
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct LegacySavedHttpRequest {
    name: String,
    request: HttpRequestSpec,
    response: Option<HttpResponseData>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct LegacyHttpHistory {
    request: HttpRequestSpec,
    response: HttpResponseData,
}

fn row_language_pair(row: &rusqlite::Row<'_>, offset: usize) -> rusqlite::Result<(String, String)> {
    let source: Option<String> = row.get(offset)?;
    let target: Option<String> = row.get(offset + 1)?;
    Ok(normalize_language_pair(
        source.as_deref().unwrap_or_default(),
        target.as_deref().unwrap_or_default(),
    ))
}

fn map_translation_word(row: &rusqlite::Row<'_>) -> rusqlite::Result<TranslationWord> {
    let (source_lang, target_lang) = row_language_pair(row, 3)?;
    Ok(TranslationWord {
        id: row.get(0)?,
        source_text: row.get(1)?,
        target_text: row.get(2)?,
        source_lang,
        target_lang,
        remark: row.get(5)?,
        create_time: row.get(6)?,
        modified_time: row.get(7)?,
    })
}

fn map_translation_history(row: &rusqlite::Row<'_>) -> rusqlite::Result<TranslationHistory> {
    let translator_type: String = row.get(5)?;
    let (source_lang, target_lang) = row_language_pair(row, 3)?;
    Ok(TranslationHistory {
        id: row.get(0)?,
        source_text: row.get(1)?,
        target_text: row.get(2)?,
        source_lang,
        target_lang,
        translator_type: provider_from_stored(&translator_type),
        create_time: row.get(6)?,
    })
}

fn translator_type_name(provider: TranslationProvider) -> &'static str {
    match provider {
        TranslationProvider::Google => "GOOGLE",
        TranslationProvider::Bing => "BING",
        TranslationProvider::DeepL => "DEEPL",
    }
}

fn provider_from_stored(value: &str) -> TranslationProvider {
    match value.to_ascii_lowercase().as_str() {
        "bing" => TranslationProvider::Bing,
        "deepl" => TranslationProvider::DeepL,
        _ => TranslationProvider::Google,
    }
}

fn normalize_favorite_kind(kind: &str) -> Result<String, String> {
    match kind.trim() {
        "regex" | "cron" | "color" => Ok(kind.trim().to_string()),
        _ => Err("Invalid favorite kind".into()),
    }
}

fn ensure_default_favorite_folder(
    connection: &rusqlite::Connection,
    kind: &str,
) -> Result<i64, String> {
    if let Some(id) = connection
        .query_row(
            "SELECT id FROM t_next_favorite_folder WHERE kind = ?1 ORDER BY id LIMIT 1",
            params![kind],
            |row| row.get(0),
        )
        .optional()
        .map_err(database_error)?
    {
        return Ok(id);
    }
    connection
        .execute(
            "INSERT INTO t_next_favorite_folder (kind, title, create_time) VALUES (?1, ?2, ?3)",
            params![kind, DEFAULT_FAVORITE_FOLDER, sqlite_date_now()],
        )
        .map_err(database_error)?;
    Ok(connection.last_insert_rowid())
}

fn normalize_folder_title(title: &str) -> Result<String, String> {
    let title = trim_favorite_field(title, FAVORITE_LABEL_LIMIT);
    if title.is_empty() {
        return Err("Invalid favorite folder".into());
    }
    Ok(title)
}

fn trim_favorite_field(value: &str, limit: usize) -> String {
    let mut units = 0;
    value
        .trim()
        .chars()
        .take_while(|character| {
            units += character.len_utf16();
            units <= limit
        })
        .collect()
}

fn favorite_folder_for_kind(
    connection: &rusqlite::Connection,
    id: i64,
    kind: &str,
) -> Result<i64, String> {
    let folder_kind: Option<String> = connection
        .query_row(
            "SELECT kind FROM t_next_favorite_folder WHERE id = ?1",
            params![id],
            |row| row.get(0),
        )
        .optional()
        .map_err(database_error)?;
    match folder_kind {
        Some(folder_kind) if folder_kind == kind => Ok(id),
        Some(_) => Err("Favorite folder does not match favorite kind".into()),
        None => Err("Favorite folder was not found".into()),
    }
}

fn map_favorite_folder(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<crate::contracts::local_data::FavoriteFolder> {
    Ok(crate::contracts::local_data::FavoriteFolder {
        id: row.get(0)?,
        kind: row.get(1)?,
        title: row.get(2)?,
        create_time: row.get(3)?,
    })
}

fn map_named_favorite(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<crate::contracts::local_data::NamedFavorite> {
    Ok(crate::contracts::local_data::NamedFavorite {
        id: row.get(0)?,
        kind: row.get(1)?,
        folder_id: row.get(2)?,
        name: row.get(3)?,
        value: row.get(4)?,
        description: row.get(5)?,
        create_time: row.get(6)?,
    })
}

fn sqlite_date_now() -> String {
    sqlite_date(
        time::OffsetDateTime::now_local().unwrap_or_else(|_| time::OffsetDateTime::now_utc()),
    )
}

fn sqlite_date_from_millis(millis: i64) -> String {
    let utc =
        time::OffsetDateTime::from_unix_timestamp_nanos((millis as i128).saturating_mul(1_000_000))
            .unwrap_or(time::OffsetDateTime::UNIX_EPOCH);
    let local = time::UtcOffset::current_local_offset()
        .map(|offset| utc.to_offset(offset))
        .unwrap_or(utc);
    sqlite_date(local)
}

fn sqlite_date(value: time::OffsetDateTime) -> String {
    format!(
        "{:04}-{:02}-{:02} {:02}:{:02}:{:02}",
        value.year(),
        value.month() as u8,
        value.day(),
        value.hour(),
        value.minute(),
        value.second()
    )
}

fn ensure_column(
    connection: &Connection,
    table: &str,
    column: &str,
    declaration: &str,
) -> Result<bool, String> {
    let mut statement = connection
        .prepare(&format!("PRAGMA table_info({table})"))
        .map_err(database_error)?;
    let exists = statement
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(database_error)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(database_error)?
        .iter()
        .any(|name| name == column);
    drop(statement);
    if !exists {
        connection
            .execute(
                &format!("ALTER TABLE {table} ADD COLUMN {column} {declaration}"),
                [],
            )
            .map_err(database_error)?;
    }
    Ok(!exists)
}

fn validate_delete_id(id: &str) -> Result<(), String> {
    if id.is_empty() || id.len() > 128 {
        return Err("invalid local record ID".into());
    }
    Ok(())
}

fn map_func_history(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<crate::contracts::local_data::FuncHistoryRecord> {
    Ok(crate::contracts::local_data::FuncHistoryRecord {
        id: row.get(0)?,
        func_type: row.get(1)?,
        summary: row.get::<_, Option<String>>(2)?.unwrap_or_default(),
        input_text: row.get::<_, Option<String>>(3)?.unwrap_or_default(),
        output_text: row.get::<_, Option<String>>(4)?.unwrap_or_default(),
        extra_data: row.get(5)?,
        create_time: row.get::<_, Option<String>>(6)?.unwrap_or_default(),
    })
}

fn normalize_func_type(value: &str) -> Result<String, String> {
    let func_type = value.trim();
    let mut chars = func_type.chars();
    let valid = matches!(chars.next(), Some(first) if first.is_ascii_alphabetic())
        && func_type.chars().count() <= 64
        && func_type
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-');
    if valid {
        Ok(func_type.to_string())
    } else {
        Err("Invalid function type".into())
    }
}

// Electron measures JavaScript strings in UTF-16 code units. Never split an
// astral character at the boundary or allocate a second large editor buffer.
fn history_prefix(value: &str, max_units: usize) -> &str {
    if value.len() <= max_units {
        return value;
    }
    let mut units = 0;
    for (index, ch) in value.char_indices() {
        units += ch.len_utf16();
        if units > max_units {
            return &value[..index];
        }
    }
    value
}

fn preview_history_text(value: &str, max_units: usize) -> String {
    let mut preview = String::new();
    let mut units = 0;
    let mut newline = false;
    for ch in value.trim().chars() {
        let line_break = matches!(ch, '\r' | '\n');
        if line_break && newline {
            continue;
        }
        newline = line_break;
        units += ch.len_utf16();
        if units > max_units {
            preview.push_str("...");
            break;
        }
        preview.push(if line_break { ' ' } else { ch });
    }
    preview
}

fn validate_tool_id(value: &str) -> Result<(), String> {
    if value.is_empty()
        || value.len() > 64
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
    {
        return Err("invalid tool ID".into());
    }
    Ok(())
}

fn upsert_image(connection: &Connection, asset: &ImageAssetSummary) -> Result<(), String> {
    connection
        .execute(
            "INSERT INTO image_assets (name, mime_type, width, height, size_bytes, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT(name) DO UPDATE SET
                   mime_type = excluded.mime_type,
                   width = excluded.width,
                   height = excluded.height,
                   size_bytes = excluded.size_bytes,
                   updated_at = excluded.updated_at",
            params![
                asset.name,
                asset.mime_type,
                i64::from(asset.width),
                i64::from(asset.height),
                i64::try_from(asset.size_bytes).unwrap_or(i64::MAX),
                asset.updated_at
            ],
        )
        .map(|_| ())
        .map_err(database_error)
}

fn validate_image_asset_name(name: &str) -> Result<(), String> {
    if name.is_empty()
        || name.len() > 720
        || name
            .chars()
            .any(|character| character.is_control() || matches!(character, '/' | '\\'))
    {
        return Err("invalid image asset name".into());
    }
    Ok(())
}

fn validate_import_marker(value: &str, label: &str) -> Result<(), String> {
    if value.is_empty()
        || value.len() > 128
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
    {
        return Err(format!("invalid product import {label}"));
    }
    Ok(())
}

fn database_error(error: rusqlite::Error) -> String {
    format!("local database operation failed: {error}")
}

fn image_summary_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ImageAssetSummary> {
    let width: i64 = row.get(2)?;
    let height: i64 = row.get(3)?;
    let size_bytes: i64 = row.get(4)?;
    Ok(ImageAssetSummary {
        name: row.get(0)?,
        mime_type: row.get(1)?,
        width: width.try_into().unwrap_or_default(),
        height: height.try_into().unwrap_or_default(),
        size_bytes: size_bytes.try_into().unwrap_or_default(),
        updated_at: row.get(5)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(id: &str, updated_at: i64, pinned: bool) -> QuickNote {
        QuickNote {
            id: id.into(),
            title: format!("Note {id}"),
            content: "content".into(),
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
            pinned,
            created_at: 1,
            updated_at,
        }
    }

    fn message(id: &str) -> BoardMessage {
        BoardMessage {
            id: id.into(),
            content: format!("Message {id}"),
            color: "yellow".into(),
            pinned: false,
            created_at: 2,
            updated_at: 2,
        }
    }

    #[test]
    fn persists_and_orders_quick_notes() {
        let repository = LocalDataRepository::open_in_memory().expect("open repository");
        repository
            .save_note(note("one", 10, false))
            .expect("save one");
        repository
            .save_note(note("two", 5, true))
            .expect("save two");
        let mut updated = note("one", 20, false);
        updated.content = "updated".into();
        repository.save_note(updated).expect("update one");

        let notes = repository.list_notes().expect("list notes");
        assert_eq!(
            notes
                .iter()
                .map(|item| item.id.as_str())
                .collect::<Vec<_>>(),
            ["two", "one"]
        );
        assert_eq!(notes[1].content, "updated");
        assert!(repository.delete_note("one").expect("delete"));
        assert_eq!(repository.list_notes().expect("list").len(), 1);
    }

    #[test]
    fn organizes_notes_in_nested_folders_and_moves_them_safely() {
        let repository = LocalDataRepository::open_in_memory().expect("open repository");
        repository
            .save_note_folder(QuickNoteFolder {
                path: "work".into(),
                created_at: 1,
                updated_at: 1,
            })
            .expect("save root folder");
        repository
            .save_note_folder(QuickNoteFolder {
                path: "work/tauri".into(),
                created_at: 2,
                updated_at: 2,
            })
            .expect("save nested folder");
        let mut nested = note("folder-note", 3, false);
        nested.folder_path = "work/tauri".into();
        repository.save_note(nested).expect("save nested note");

        let renamed = repository
            .rename_note_folder("work", "archive/projects", 4)
            .expect("rename folder tree");
        assert_eq!(renamed.len(), 2);
        assert_eq!(
            repository.list_notes().expect("list notes")[0].folder_path,
            "archive/projects/tauri"
        );
        assert_eq!(
            repository
                .list_note_folders()
                .expect("list folders")
                .iter()
                .map(|folder| folder.path.as_str())
                .collect::<Vec<_>>(),
            ["archive", "archive/projects", "archive/projects/tauri"]
        );

        assert_eq!(
            repository
                .delete_note_folder("archive", 5)
                .expect("delete folder tree"),
            1
        );
        assert!(repository.list_notes().expect("deleted notes").is_empty());
        assert!(
            repository
                .list_note_folders()
                .expect("empty folders")
                .is_empty()
        );
    }

    #[test]
    fn persists_quick_note_attachments_and_cascades_note_deletion() {
        let repository = LocalDataRepository::open_in_memory().expect("open repository");
        repository
            .save_note(note("attached", 10, false))
            .expect("save note");
        let attachment = QuickNoteAttachment {
            id: "attachment-1".into(),
            note_id: "attached".into(),
            name: "example.txt".into(),
            mime_type: "text/plain".into(),
            size_bytes: 4,
            created_at: 11,
            relative_path: String::new(),
            markdown: String::new(),
            data_url: String::new(),
        };

        repository
            .save_note_attachment(attachment.clone(), b"moo!")
            .expect("save attachment");
        assert_eq!(
            repository
                .list_note_attachments("attached")
                .expect("list attachments"),
            std::slice::from_ref(&attachment)
        );
        assert_eq!(
            repository
                .note_attachment_data("attachment-1")
                .expect("read attachment"),
            (attachment, b"moo!".to_vec())
        );
        assert!(repository.delete_note("attached").expect("delete note"));
        assert!(
            repository
                .list_note_attachments("attached")
                .expect("list after delete")
                .is_empty()
        );
    }

    #[test]
    fn persists_updates_and_deletes_tool_favorites() {
        let repository = LocalDataRepository::open_in_memory().expect("open repository");
        let first = ToolFavorite {
            id: "favorite-1".into(),
            tool_id: "regex".into(),
            name: "Identifiers".into(),
            payload_json: r#"{"pattern":"[a-z]+"}"#.into(),
            created_at: 1,
            updated_at: 1,
        };
        repository
            .save_tool_favorite(first.clone())
            .expect("save favorite");
        let updated = ToolFavorite {
            id: "replacement-id".into(),
            payload_json: r#"{"pattern":"[A-Z]+"}"#.into(),
            updated_at: 2,
            ..first
        };
        let saved = repository
            .save_tool_favorite(updated)
            .expect("update favorite by tool and name");

        assert_eq!(saved.id, "favorite-1");
        assert_eq!(saved.created_at, 1);
        assert_eq!(
            repository
                .list_tool_favorites("regex")
                .expect("list favorites")[0]
                .payload_json,
            r#"{"pattern":"[A-Z]+"}"#
        );
        assert!(
            repository
                .delete_tool_favorite("favorite-1")
                .expect("delete favorite")
        );
        assert!(
            repository
                .list_tool_favorites("regex")
                .expect("list empty favorites")
                .is_empty()
        );
    }

    #[test]
    fn persists_updates_and_deletes_board_messages() {
        let repository = LocalDataRepository::open_in_memory().expect("open repository");
        repository.save_message(message("one")).expect("save");
        let mut updated = message("one");
        updated.content = "updated".into();
        updated.pinned = true;
        repository.save_message(updated).expect("update");

        let messages = repository.list_messages().expect("list");
        assert_eq!(messages[0].content, "updated");
        assert!(messages[0].pinned);
        assert!(repository.delete_message("one").expect("delete"));
        assert!(repository.list_messages().expect("list").is_empty());
    }

    #[test]
    fn recovers_legacy_workspace_history_only_when_no_current_draft_exists() {
        let repository = LocalDataRepository::open_in_memory().unwrap();
        repository.lock().unwrap().execute_batch(r#"
            INSERT INTO t_func_history (func_type, summary, input_text, output_text, extra_data, create_time) VALUES
            ('Regex','old','older','','{"migratedFrom":"t_func_content"}','2025-01-01 10:00:00'),
            ('REGEX','latest','test text','','{"migratedFrom":"t_func_content"}','2025-01-01 10:00:00'),
            ('regex','regular','regex history','','{}','2026-01-01 10:00:00'),
            ('Calculator','log','3*3=9','','{"migratedFrom":"t_func_content"}','2025-01-01 10:00:00');
        "#).unwrap();
        assert_eq!(
            repository.get_tool_draft("regex").unwrap().unwrap(),
            r#"{"source":"test text"}"#
        );
        assert_eq!(
            repository.get_tool_draft("calculator").unwrap().unwrap(),
            r#"{"log":["3*3=9"]}"#
        );
        repository
            .save_tool_draft("regex", r#"{"pattern":"local"}"#)
            .unwrap();
        assert_eq!(
            repository.get_tool_draft("regex").unwrap().unwrap(),
            r#"{"pattern":"local"}"#
        );
    }

    #[test]
    fn stores_regex_and_calculator_drafts_in_the_electron_table() {
        let repository = LocalDataRepository::open_in_memory().expect("open repository");
        assert!(
            repository
                .get_tool_draft("calculator")
                .expect("read")
                .is_none()
        );
        repository
            .save_tool_draft("calculator", r#"{"expression":"7*8","hex":"abcd"}"#)
            .expect("save calculator");
        repository
            .save_tool_draft("calculator", r#"{"expression":"9*9"}"#)
            .expect("replace calculator");
        repository
            .save_tool_draft("regex", r#"{"pattern":"a","engine":"java"}"#)
            .expect("save regex");

        assert_eq!(
            repository
                .get_tool_draft("calculator")
                .expect("read calculator")
                .as_deref(),
            Some(r#"{"expression":"9*9"}"#)
        );
        assert_eq!(
            repository
                .get_tool_draft("regex")
                .expect("read regex")
                .as_deref(),
            Some(r#"{"pattern":"a","engine":"java"}"#)
        );
        assert!(repository.save_tool_draft("host", "{}").is_err());
        assert!(
            repository
                .save_tool_draft("calculator", "not-json")
                .is_err()
        );
    }

    #[test]
    fn supports_full_size_multilingual_regex_drafts_without_replacing_them_on_failure() {
        let repository = LocalDataRepository::open_in_memory().unwrap();
        let source = "中あ😀".repeat(250_000);
        let draft = serde_json::json!({ "source": source, "pattern": "中" }).to_string();
        repository.save_tool_draft("regex", &draft).unwrap();
        let over_limit = serde_json::json!({ "source": source + "X" }).to_string();
        assert!(repository.save_tool_draft("regex", &over_limit).is_err());
        assert_eq!(repository.get_tool_draft("regex").unwrap(), Some(draft));
    }

    #[test]
    fn history_preserves_empty_metadata_and_normalizes_display_text_like_electron() {
        let repository = LocalDataRepository::open_in_memory().unwrap();
        let saved = repository
            .save_func_history(crate::contracts::local_data::SaveFuncHistoryInput {
                func_type: "regex".into(),
                summary: None,
                input_text: format!("  A\r\n\nB{}", "😀".repeat(19)),
                output_text: "测😀试\nZZ Ä [a.b]".into(),
                extra_data: Some(String::new()),
            })
            .unwrap()
            .unwrap();
        assert_eq!(saved.summary, format!("A B{}...", "😀".repeat(18)));
        assert_eq!(saved.extra_data.as_deref(), Some(""));
        for keyword in ["测_试", "试%zz", "试_zz", "[a.b]", "A%%%B"] {
            assert_eq!(
                repository
                    .list_func_history("regex", keyword)
                    .unwrap()
                    .len(),
                1
            );
        }
        assert!(
            repository
                .list_func_history("regex", "ä")
                .unwrap()
                .is_empty()
        );
        assert_eq!(history_prefix("a😀", 2), "a");
        assert_eq!(history_prefix("a😀", 3), "a😀");
    }

    #[test]
    fn stores_function_history_with_the_electron_limit_and_search() {
        let repository = LocalDataRepository::open_in_memory().expect("open repository");
        let blank = crate::contracts::local_data::SaveFuncHistoryInput {
            func_type: "calculator".into(),
            summary: None,
            input_text: "  ".into(),
            output_text: "\n".into(),
            extra_data: None,
        };
        assert!(
            repository
                .save_func_history(blank)
                .expect("blank")
                .is_none()
        );

        for index in 1..=201 {
            repository
                .save_func_history(crate::contracts::local_data::SaveFuncHistoryInput {
                    func_type: "calculator".into(),
                    summary: Some(format!("表达式 {index}")),
                    input_text: format!("{index}*2"),
                    output_text: format!("{}", index * 2),
                    extra_data: None,
                })
                .expect("save")
                .expect("saved row");
        }
        let listed = repository
            .list_func_history("calculator", "")
            .expect("list");
        assert_eq!(listed.len(), 200);
        assert_eq!(listed[0].summary, "表达式 201");
        assert_eq!(listed[0].output_text, "402");
        assert!(listed[0].create_time.len() == 19);
        let found = repository
            .list_func_history("calculator", "表达式 200")
            .expect("search");
        assert_eq!(found.len(), 1);
        assert!(repository.delete_func_history(found[0].id).expect("delete"));
        assert_eq!(
            repository.clear_func_history("calculator").expect("clear"),
            199
        );
        assert!(
            repository
                .save_func_history(crate::contracts::local_data::SaveFuncHistoryInput {
                    func_type: "nope type".into(),
                    summary: None,
                    input_text: "a".into(),
                    output_text: "b".into(),
                    extra_data: None,
                })
                .is_err()
        );
    }

    #[test]
    fn keeps_the_database_inside_the_requested_tauri_path() {
        let directory = tempfile::TempDir::new().expect("temporary directory");
        let path = directory.path().join(DATABASE_FILE_NAME);
        let repository = LocalDataRepository::open(path.clone()).expect("open repository");
        repository.save_note(note("local", 1, false)).expect("save");
        drop(repository);
        assert!(path.exists());
    }

    #[test]
    fn upgrades_v15_font_presets_once_and_preserves_subsequent_edits() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join(DATABASE_FILE_NAME);
        let connection = Connection::open(&path).unwrap();
        connection.execute_batch(
            "CREATE TABLE quick_notes (
                id TEXT PRIMARY KEY, title TEXT, content TEXT, pinned INTEGER,
                editor_font TEXT, line_height TEXT, created_at INTEGER, updated_at INTEGER
             );
             INSERT INTO quick_notes VALUES ('legacy', 'Legacy', 'Body', 1, 'serif', 'relaxed', 1, 2);
             PRAGMA user_version = 15;",
        ).unwrap();
        drop(connection);
        let repository = LocalDataRepository::open(path.clone()).unwrap();
        let mut note = repository.list_notes().unwrap().pop().unwrap();
        assert_eq!(note.font_name, "Georgia");
        assert_eq!(note.line_spacing, 1.6);
        assert!(note.pinned);
        note.font_name.clear();
        note.line_spacing = 1.3;
        note.style = "paper".into();
        note.syntax = "text/markdown".into();
        repository.save_note(note.clone()).unwrap();
        drop(repository);
        let reopened = LocalDataRepository::open(path).unwrap();
        assert_eq!(reopened.list_notes().unwrap(), [note]);
    }

    #[test]
    fn migrates_pre_folder_and_history_payload_databases() {
        let directory = tempfile::TempDir::new().expect("temporary directory");
        let path = directory.path().join(DATABASE_FILE_NAME);
        let connection = Connection::open(&path).expect("open legacy database");
        connection
            .execute_batch(
                "CREATE TABLE quick_notes (
                   id TEXT PRIMARY KEY NOT NULL,
                   title TEXT NOT NULL,
                   content TEXT NOT NULL,
                   tags_json TEXT NOT NULL DEFAULT '[]',
                   color TEXT NOT NULL DEFAULT 'default',
                   pinned INTEGER NOT NULL DEFAULT 0,
                   created_at INTEGER NOT NULL,
                   updated_at INTEGER NOT NULL
                 );
                 CREATE TABLE operation_history (
                   id TEXT PRIMARY KEY NOT NULL,
                   tool_id TEXT NOT NULL,
                   action TEXT NOT NULL,
                   summary TEXT NOT NULL,
                   status TEXT NOT NULL,
                   created_at INTEGER NOT NULL
                 );
                 PRAGMA user_version = 8;",
            )
            .expect("create legacy schema");
        drop(connection);

        let repository = LocalDataRepository::open(path).expect("migrate repository");
        let mut migrated = note("migrated", 1, false);
        migrated.style = "paper".into();
        migrated.relative_path = "migrated.txt".into();
        migrated.font_name = "PingFang SC".into();
        migrated.font_size = 19;
        migrated.line_spacing = 1.6;
        repository
            .save_note(migrated.clone())
            .expect("save migrated note");
        assert_eq!(repository.list_notes().unwrap(), [migrated]);
        repository
            .record_operation(
                OperationHistory {
                    id: "operation-1".into(),
                    tool_id: "json".into(),
                    action: "Format".into(),
                    summary: "Migrated".into(),
                    status: "success".into(),
                    input_text: "{}".into(),
                    output_text: "{}".into(),
                    metadata_json: "{}".into(),
                    created_at: 1,
                },
                10,
            )
            .expect("save migrated history");
        assert_eq!(
            repository.list_notes().expect("list notes")[0].folder_path,
            ""
        );
        assert_eq!(
            repository.list_operations(10).expect("list history")[0].input_text,
            "{}"
        );
        assert_eq!(
            repository
                .lock()
                .expect("lock database")
                .query_row("PRAGMA user_version", [], |row| row.get::<_, u32>(0))
                .expect("read schema version"),
            crate::contracts::backup::DATABASE_SCHEMA_VERSION
        );
    }

    #[test]
    fn persists_host_profiles_independently() {
        let repository = LocalDataRepository::open_in_memory().expect("open repository");
        let saved = repository
            .save_host_profile(SaveHostProfileInput {
                id: None,
                name: "Development".into(),
                content: "127.0.0.1 api.local\n".into(),
            })
            .expect("save profile");
        assert_eq!(saved.id, 1);
        assert_eq!(saved.create_time, saved.modified_time);
        let renamed = repository
            .save_host_profile(SaveHostProfileInput {
                id: None,
                name: "Development".into(),
                content: "127.0.0.1 api.local\n10.0.0.2 build\n".into(),
            })
            .expect("update by name");
        assert_eq!(renamed.id, saved.id);
        assert_eq!(
            repository
                .list_host_profiles("build", true)
                .expect("search")
                .len(),
            1
        );
        assert!(
            repository
                .list_host_profiles("missing", false)
                .expect("name search")
                .is_empty()
        );
        assert!(repository.delete_host_profile(saved.id).expect("delete"));
    }

    #[test]
    fn migrates_string_host_profiles_into_integer_rows() {
        let directory = tempfile::TempDir::new().expect("temporary directory");
        let path = directory.path().join(DATABASE_FILE_NAME);
        let connection = Connection::open(&path).expect("open legacy database");
        connection
            .execute_batch(
                "CREATE TABLE host_profiles (
                   id TEXT PRIMARY KEY NOT NULL,
                   name TEXT NOT NULL,
                   content TEXT NOT NULL,
                   created_at INTEGER NOT NULL,
                   updated_at INTEGER NOT NULL
                 );
                 INSERT INTO host_profiles (id, name, content, created_at, updated_at)
                 VALUES ('hosts-dev', 'Development', '127.0.0.1 api.local', 1000, 2000);",
            )
            .expect("create legacy hosts");
        drop(connection);

        let repository = LocalDataRepository::open(path).expect("migrate repository");
        let profiles = repository.list_host_profiles("", true).expect("list hosts");
        assert_eq!(profiles.len(), 1);
        assert_eq!(profiles[0].id, 1);
        assert_eq!(profiles[0].name, "Development");
        assert_eq!(profiles[0].create_time.len(), 19);
        assert!(
            repository
                .list_host_profiles("api.local", true)
                .expect("content search")
                .len()
                == 1
        );
    }

    #[test]
    fn migrates_v17_http_data_without_deleting_or_exposing_legacy_history() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join(DATABASE_FILE_NAME);
        let old = Connection::open(&path).unwrap();
        old.execute_batch("
            CREATE TABLE t_msg_http(id INTEGER PRIMARY KEY AUTOINCREMENT,msg_name TEXT UNIQUE,method TEXT,url TEXT,params TEXT,headers TEXT,cookies TEXT,body TEXT,body_type TEXT,create_time TEXT,modified_time TEXT,response_body TEXT,response_headers TEXT,response_cookies TEXT);
            INSERT INTO t_msg_http VALUES (1,'Old request','GET','https://example.invalid/secret','[]','[]','[]','legacy-body','text/plain','','','old-response','','');
            CREATE TABLE t_http_request_history(id INTEGER PRIMARY KEY AUTOINCREMENT,request_id INTEGER,title TEXT,method TEXT,url TEXT,params TEXT,headers TEXT,cookies TEXT,body TEXT,body_type TEXT,response_body TEXT,response_headers TEXT,response_cookies TEXT,status TEXT,cost_time INTEGER,create_time TEXT,modified_time TEXT);
            INSERT INTO t_http_request_history VALUES(1,1,'Legacy label','GET','https://example.invalid/hidden?token=sample','[]','[]','[]','legacy-history-body','text/plain','old-response','','','201 Created',12,'','');
            PRAGMA user_version=17;
        ").unwrap();
        drop(old);
        let repo = LocalDataRepository::open(path.clone()).unwrap();
        let saved = repo.list_http_requests("").unwrap().pop().unwrap();
        assert_eq!(saved.body, "legacy-body");
        assert!(saved.folder.is_empty() && saved.profile_id.is_none() && !saved.locked);
        let history = repo.list_http_history("").unwrap().pop().unwrap();
        assert_eq!(history.url, "https://example.invalid");
        assert!(
            history.title.is_empty() && history.body.is_empty() && history.response_body.is_empty()
        );
        drop(repo);
        let connection = Connection::open(path).unwrap();
        assert_eq!(
            connection
                .query_row("PRAGMA user_version", [], |row| row.get::<_, u32>(0))
                .unwrap(),
            DATABASE_SCHEMA_VERSION
        );
        assert_eq!(
            connection
                .query_row(
                    "SELECT body FROM t_http_request_history WHERE id=1",
                    [],
                    |row| row.get::<_, String>(0)
                )
                .unwrap(),
            "legacy-history-body"
        );
    }

    #[test]
    fn persists_http_collections_and_limits_request_history() {
        use crate::contracts::network::{
            HttpHeader, HttpRequestSpec, HttpResponseData, SaveHttpRequestInput,
        };

        fn request(name: &str) -> HttpRequestSpec {
            HttpRequestSpec {
                request_id: "request".into(),
                name: name.into(),
                method: "POST".into(),
                url: "https://example.com/items".into(),
                params: vec![HttpHeader {
                    id: "page".into(),
                    name: "page".into(),
                    value: "1".into(),
                    enabled: true,
                }],
                headers: vec![],
                cookies: vec![],
                body: "{}".into(),
                body_type: "application/json".into(),
                timeout_ms: 30_000,
                follow_redirects: true,
                saved_id: None,
                profile_id: None,
                folder: String::new(),
                private_mode: false,
            }
        }

        let repository = LocalDataRepository::open_in_memory().expect("open repository");
        let saved = repository
            .save_http_request(SaveHttpRequestInput {
                profile_id: None,
                folder: String::new(),
                id: None,
                name: " Create item ".into(),
                method: "POST".into(),
                url: "https://example.com/items".into(),
                params: vec![HttpHeader {
                    id: "page".into(),
                    name: "page".into(),
                    value: "1".into(),
                    enabled: true,
                }],
                headers: vec![],
                cookies: vec![],
                body: "{}".into(),
                body_type: String::new(),
                response_body: "{}".into(),
                response_headers: "content-type: application/json".into(),
                response_cookies: String::new(),
            })
            .expect("save request");
        assert_eq!(saved.id, 1);
        assert_eq!(saved.name, "Create item");
        assert_eq!(saved.body_type, "application/json");
        let updated = repository
            .save_http_request(SaveHttpRequestInput {
                profile_id: None,
                folder: String::new(),
                id: None,
                name: "Create item".into(),
                method: "PUT".into(),
                url: "https://example.com/items".into(),
                params: vec![],
                headers: vec![],
                cookies: vec![],
                body: String::new(),
                body_type: "text/plain".into(),
                response_body: String::new(),
                response_headers: String::new(),
                response_cookies: String::new(),
            })
            .expect("update by name");
        assert_eq!(updated.id, saved.id);
        assert_eq!(updated.method, "PUT");
        assert_eq!(updated.create_time, saved.create_time);
        assert_eq!(
            repository
                .list_http_requests("create")
                .expect("name search")
                .len(),
            1
        );
        assert!(
            repository
                .list_http_requests("example.com")
                .expect("url is not searched")
                .is_empty()
        );

        let response = HttpResponseData {
            status: 201,
            final_url: "https://example.com/items".into(),
            headers: vec![("content-type".into(), "application/json".into())],
            body_text: "{}".into(),
            body_base64: String::new(),
            content_type: "application/json".into(),
            size_bytes: 2,
            truncated: false,
            duration_ms: 12,
            status_text: String::new(),
            response_headers: None,
            response_cookies: None,
        };
        for index in 0..501 {
            if index == 500 {
                // A clock change must not cause the new request to prune itself.
                repository
                    .lock()
                    .unwrap()
                    .execute(
                        "UPDATE t_http_request_history SET create_time = '2999-01-01 00:00:00'",
                        [],
                    )
                    .unwrap();
            }
            let mut spec = request(&format!("item {index}"));
            spec.saved_id = Some(saved.id);
            repository
                .record_http_history(&spec, &response)
                .expect("record history");
        }
        assert!(repository.list_http_history("item 500").unwrap().is_empty());
        let history = repository.list_http_history("").expect("history");
        assert_eq!(history.len(), 500);
        assert_eq!(history[0].id, 501);
        assert_eq!(history[0].request_id_value, Some(1));
        assert_eq!(history[0].status, "201");
        assert_eq!(history[0].cost_time, 12);
        assert_eq!(history[0].url, "https://example.com");
        assert!(history[0].body.is_empty());
        assert!(history[0].params.is_empty());
        assert!(
            repository
                .list_http_history("example.com")
                .expect("url search")
                .len()
                == 500
        );
        assert!(repository.delete_http_request(saved.id).expect("delete"));
        assert_eq!(repository.clear_http_history().expect("clear"), 500);
    }

    #[test]
    fn recognizes_legacy_translation_languages_when_reading_and_updating_words() {
        let repository = LocalDataRepository::open_in_memory().unwrap();
        repository.lock().unwrap().execute_batch("
            INSERT INTO t_translation_word VALUES (17, 'hello', 'old', 'English', '日语', '', '2026-01-01', '2026-01-01');
            INSERT INTO t_translation_history VALUES (3, 'test', 'old', 'zh_Hant', 'ja', 'GOOGLE', '2026-01-01');
            INSERT INTO t_translation_history VALUES (4, 'bad', 'old', NULL, 'auto', 'GOOGLE', '2026-01-02');
        ").unwrap();
        let word = repository.list_translation_words("").unwrap().remove(0);
        assert_eq!(
            (word.source_lang.as_str(), word.target_lang.as_str()),
            ("en", "jp")
        );
        let saved = repository
            .save_translation_word(SaveTranslationWordInput {
                id: None,
                source_text: "hello".into(),
                target_text: "こんにちは".into(),
                source_lang: "英语".into(),
                target_lang: "JA".into(),
                remark: "updated".into(),
            })
            .unwrap();
        assert_eq!(saved.id, 17);
        assert_eq!(saved.target_lang, "jp");
        assert_eq!(repository.list_translation_words("").unwrap().len(), 1);
        let rows = repository.list_translation_history("").unwrap();
        assert_eq!(
            (rows[0].source_lang.as_str(), rows[0].target_lang.as_str()),
            ("auto", "zh-CN")
        );
        assert_eq!(
            (rows[1].source_lang.as_str(), rows[1].target_lang.as_str()),
            ("cht", "jp")
        );
    }

    #[test]
    fn persists_translation_words_history_and_limits_history() {
        let repository = LocalDataRepository::open_in_memory().expect("open repository");
        let saved = repository
            .save_translation_word(SaveTranslationWordInput {
                id: None,
                source_text: " hello ".into(),
                target_text: "你好".into(),
                source_lang: "en".into(),
                target_lang: "zh-CN".into(),
                remark: "greeting".into(),
            })
            .expect("save word");
        assert_eq!(saved.id, 1);
        assert_eq!(saved.source_text, "hello");
        assert_eq!(saved.create_time, saved.modified_time);
        let updated = repository
            .save_translation_word(SaveTranslationWordInput {
                id: None,
                source_text: "hello".into(),
                target_text: "您好".into(),
                source_lang: "en".into(),
                target_lang: "zh-CN".into(),
                remark: "greeting".into(),
            })
            .expect("update word by language pair");
        assert_eq!(updated.id, saved.id);
        assert_eq!(updated.create_time, saved.create_time);
        assert_eq!(
            repository
                .list_translation_words("您好")
                .expect("search")
                .len(),
            1
        );
        assert!(
            repository
                .list_translation_words("missing")
                .expect("miss")
                .is_empty()
        );

        let history = repository
            .save_translation_history(SaveTranslationHistoryInput {
                source_text: "hello".into(),
                target_text: "你好".into(),
                source_lang: "en".into(),
                target_lang: "zh-CN".into(),
                translator_type: TranslationProvider::Google,
            })
            .expect("save history");
        assert_eq!(history.id, 1);
        assert_eq!(history.translator_type, TranslationProvider::Google);
        assert_eq!(history.create_time.len(), 19);
        for index in 0..500 {
            repository
                .save_translation_history(SaveTranslationHistoryInput {
                    source_text: format!("line {index}"),
                    target_text: "x".into(),
                    source_lang: "en".into(),
                    target_lang: "zh-CN".into(),
                    translator_type: TranslationProvider::Bing,
                })
                .expect("save extra history");
        }
        let listed = repository
            .list_translation_history("")
            .expect("list history");
        assert_eq!(listed.len(), 500);
        assert_eq!(listed[0].id, 501);
        assert!(listed.iter().all(|item| item.source_text != "hello"));
        assert_eq!(repository.clear_translation_history().expect("clear"), 500);
        assert!(
            repository
                .delete_translation_word(saved.id)
                .expect("delete")
        );
    }

    #[test]
    fn gallery_refresh_skips_unchanged_rows_and_rolls_back_an_incomplete_snapshot() {
        let repository = LocalDataRepository::open_in_memory().unwrap();
        let initial = ImageAssetSummary {
            name: "original.png".into(),
            mime_type: "image/png".into(),
            width: 20,
            height: 10,
            size_bytes: 128,
            updated_at: 12,
        };
        let removed = ImageAssetSummary {
            name: "removed.png".into(),
            ..initial.clone()
        };
        let before = [initial.clone(), removed];
        repository.sync_image_assets(&before).unwrap();
        let changes = repository.lock().unwrap().total_changes();
        repository.sync_image_assets(&before).unwrap();
        assert_eq!(repository.lock().unwrap().total_changes(), changes);

        // Fail the last part of the refresh, after both an update and an insert.
        repository
            .lock()
            .unwrap()
            .execute_batch(
                "CREATE TEMP TRIGGER prevent_delete BEFORE DELETE ON image_assets
             BEGIN SELECT RAISE(ABORT, 'image index unavailable'); END;",
            )
            .unwrap();
        let after = [
            ImageAssetSummary {
                width: 40,
                ..initial.clone()
            },
            ImageAssetSummary {
                name: "new.png".into(),
                ..initial
            },
        ];
        assert!(repository.sync_image_assets(&after).is_err());
        assert_eq!(repository.list_image_assets().unwrap(), before);
    }

    #[test]
    fn persists_image_asset_metadata_independently() {
        let repository = LocalDataRepository::open_in_memory().expect("open repository");
        let asset = ImageAssetSummary {
            name: "moo.png".into(),
            mime_type: "image/png".into(),
            width: 640,
            height: 480,
            size_bytes: 12_345,
            updated_at: 12,
        };
        repository.save_image_asset(&asset).expect("save image");
        assert_eq!(
            repository.list_image_assets().expect("list images"),
            [asset]
        );
        let renamed = repository
            .rename_image_asset("moo.png", "mootool.png", 13)
            .expect("rename image");
        assert_eq!(renamed.name, "mootool.png");
        assert!(
            repository
                .delete_image_asset("mootool.png")
                .expect("delete")
        );
    }

    #[test]
    fn records_and_trims_global_operation_history() {
        let repository = LocalDataRepository::open_in_memory().expect("open repository");
        for index in 0..12 {
            repository
                .record_operation(
                    OperationHistory {
                        id: format!("operation-{index}"),
                        tool_id: "json".into(),
                        action: "open".into(),
                        summary: format!("Opened JSON {index}"),
                        status: "info".into(),
                        input_text: format!("{{\"index\":{index}}}"),
                        output_text: format!("index={index}"),
                        metadata_json: "{\"mode\":\"format\"}".into(),
                        created_at: index,
                    },
                    10,
                )
                .expect("record operation");
        }
        let operations = repository.list_operations(50).expect("list operations");
        assert_eq!(operations.len(), 10);
        assert_eq!(operations[0].id, "operation-11");
        assert_eq!(operations[0].input_text, "{\"index\":11}");
        assert_eq!(operations[0].metadata_json, "{\"mode\":\"format\"}");
        assert!(repository.delete_operation("operation-11").expect("delete"));
        assert_eq!(repository.clear_operations().expect("clear"), 9);
    }

    #[test]
    fn imports_product_records_transactionally_and_marks_the_source_snapshot() {
        let repository = LocalDataRepository::open_in_memory().expect("open repository");
        let records = ProductImportRecords {
            quick_notes: vec![note("import-note", 10, false)],
            host_profiles: vec![HostProfile {
                id: 7,
                name: "Imported hosts".into(),
                content: "127.0.0.1 localhost".into(),
                create_time: "2026-10-21 12:00:00".into(),
                modified_time: "2026-10-21 12:00:00".into(),
            }],
            ..ProductImportRecords::default()
        };

        let (imported, skipped) = repository
            .import_product_records(
                "java",
                "/read-only/source",
                &"a".repeat(64),
                records,
                500,
                20,
            )
            .expect("import records");

        assert_eq!(imported.quick_notes, 1);
        assert_eq!(imported.host_profiles, 1);
        assert_eq!(skipped.total(), 0);
        assert_eq!(
            repository
                .product_import_status(&"a".repeat(64))
                .expect("marker"),
            ProductImportStatus::Imported {
                http: true,
                quick_note_files: true,
                tool_history: false,
                tool_favorites: true,
                json_vault: true,
                java_database_json: false,
                java_conversion_history: false,
                translation_preferences: false,
                desktop_preferences: false,
                automation_preferences: false,
                interaction_preferences: false,
                runtime_drafts: true,
                tool_preferences: false,
                tool_drafts: true,
            }
        );
        assert_eq!(repository.list_notes().expect("notes").len(), 1);
        assert_eq!(
            repository
                .list_host_profiles("", true)
                .expect("hosts")
                .len(),
            1
        );
    }

    #[test]
    fn workspace_rejects_late_writes_and_deletes_after_database_switch() {
        let temp = tempfile::tempdir().unwrap();
        let a = temp.path().join("a.db");
        let b = temp.path().join("b.db");
        let repo = LocalDataRepository::open(a.clone()).unwrap();
        let first = repo.workspace().unwrap();
        let editor = repo.for_workspace(Some(first.key.clone()));
        let input = |name: &str| SaveHostProfileInput {
            id: None,
            name: name.into(),
            content: "127.0.0.1 example.local".into(),
        };
        let original = editor.save_host_profile(input("A")).unwrap();
        repo.reopen(b).unwrap();
        let other = repo.save_host_profile(input("B")).unwrap();
        assert_eq!(original.id, other.id);
        assert_ne!(first, repo.workspace().unwrap());
        assert!(editor.delete_host_profile(original.id).is_err());
        assert!(editor.save_host_profile(input("late")).is_err());
        assert!(
            editor
                .save_tool_draft("calculator", r#"{"expression":"123"}"#)
                .is_err()
        );
        assert!(editor.clear_translation_history().is_err());
        assert!(editor.clear_http_history().is_err());
        assert!(editor.list_func_history("regex", "").is_err());
        assert_eq!(repo.list_host_profiles("", false).unwrap(), vec![other]);
        assert!(repo.get_tool_draft("calculator").unwrap().is_none());
        repo.reopen(a).unwrap();
        assert_eq!(first, repo.workspace().unwrap());
        assert_eq!(
            editor.list_host_profiles("", false).unwrap(),
            vec![original]
        );
    }

    #[test]
    fn restoring_rotates_workspace_even_for_the_same_database_but_rollback_keeps_it() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("data.db");
        let backup = temp.path().join("copy.db");
        let repo = LocalDataRepository::open(path.clone()).unwrap();
        let first = repo.workspace().unwrap();
        assert!(!first.restored);
        let editor = repo.for_workspace(Some(first.key.clone()));
        editor
            .save_tool_draft("calculator", r#"{"expression":"1+1"}"#)
            .unwrap();
        repo.backup_to(&backup).unwrap();
        assert_ne!(
            first,
            LocalDataRepository::open(backup.clone())
                .unwrap()
                .workspace()
                .unwrap()
        );
        repo.restore_from(&backup).unwrap();
        let second = repo.workspace().unwrap();
        assert!(second.restored);
        assert_ne!(first, second);
        assert!(
            editor
                .save_tool_draft("calculator", r#"{"expression":"stale"}"#)
                .is_err()
        );
        assert_eq!(
            repo.get_tool_draft("calculator").unwrap().unwrap(),
            r#"{"expression":"1+1"}"#
        );
        repo.reopen(path).unwrap();
        assert_eq!(repo.workspace().unwrap(), second);
        repo.rollback_restore(&backup).unwrap();
        assert_eq!(repo.workspace().unwrap(), first);
    }

    #[test]
    fn upgrades_and_restores_version_16_without_reusing_old_draft_workspaces() {
        let folder = tempfile::tempdir().unwrap();
        let old = folder.path().join("v16.sqlite");
        let restored = folder.path().join("restored.sqlite");
        let source = Connection::open(&old).unwrap();
        source
            .execute_batch(
                r#"
            CREATE TABLE t_tool_draft(kind TEXT PRIMARY KEY, value TEXT NOT NULL);
            INSERT INTO t_tool_draft VALUES ('regex', '{"pattern":"v16"}');
            PRAGMA user_version = 16;
        "#,
            )
            .unwrap();
        drop(source);
        let repo = LocalDataRepository::open(restored).unwrap();
        let before = repo.workspace().unwrap();
        repo.restore_from(&old).unwrap();
        let after = repo.workspace().unwrap();
        assert_ne!(before.key, after.key);
        assert!(after.restored);
        assert_eq!(
            repo.get_tool_draft("regex").unwrap().unwrap(),
            r#"{"pattern":"v16"}"#
        );
        let original = Connection::open(&old).unwrap();
        assert_eq!(
            original
                .query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            16
        );
        drop(original);
        let upgraded = LocalDataRepository::open(old.clone()).unwrap();
        let key = upgraded.workspace().unwrap();
        assert!(!key.restored);
        assert_eq!(
            upgraded.get_tool_draft("regex").unwrap(),
            repo.get_tool_draft("regex").unwrap()
        );
        upgraded.reopen(old).unwrap();
        assert_eq!(upgraded.workspace().unwrap(), key);
    }

    #[test]
    fn creates_and_restores_consistent_sqlite_backups() {
        let directory = tempfile::TempDir::new().expect("temporary directory");
        let database = directory.path().join("live.sqlite3");
        let backup = directory.path().join("backup.sqlite3");
        let repository = LocalDataRepository::open(database).expect("open repository");
        repository
            .save_note(note("before-backup", 10, false))
            .expect("save original");
        repository.backup_to(&backup).expect("create backup");
        repository
            .save_note(note("after-backup", 20, false))
            .expect("save later note");
        assert_eq!(
            repository.list_notes().expect("list before restore").len(),
            2
        );

        repository.restore_from(&backup).expect("restore backup");

        let notes = repository.list_notes().expect("list restored");
        assert_eq!(notes.len(), 1);
        assert_eq!(notes[0].id, "before-backup");
    }

    #[test]
    fn stores_named_favorites_in_the_electron_tables() {
        let repository = LocalDataRepository::open_in_memory().expect("open repository");
        let saved = repository
            .save_named_favorite(crate::contracts::local_data::SaveNamedFavoriteInput {
                id: None,
                kind: "color".into(),
                folder_id: None,
                name: "Coral".into(),
                value: "#de8f7d".into(),
                description: None,
            })
            .expect("save favorite");
        assert_eq!(saved.value, "#de8f7d");
        let updated = repository
            .save_named_favorite(crate::contracts::local_data::SaveNamedFavoriteInput {
                id: None,
                kind: "color".into(),
                folder_id: None,
                name: "Coral".into(),
                value: "#DE8F7D".into(),
                description: Some(String::new()),
            })
            .expect("update favorite");
        assert_eq!(updated.id, saved.id);
        assert_eq!(updated.value, "#DE8F7D");
        let listed = repository
            .list_named_favorites("color", None)
            .expect("list favorites");
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].folder_id, saved.folder_id);
        assert!(
            repository
                .save_named_favorite(crate::contracts::local_data::SaveNamedFavoriteInput {
                    id: None,
                    kind: "json".into(),
                    folder_id: None,
                    name: "Nope".into(),
                    value: "{}".into(),
                    description: None,
                })
                .is_err()
        );
        assert!(
            repository
                .delete_named_favorite(saved.id)
                .expect("delete favorite")
        );
        assert!(
            repository
                .list_named_favorites("color", None)
                .expect("list after delete")
                .is_empty()
        );
        let folder = repository
            .create_favorite_folder("regex", "工作")
            .expect("create folder");
        let first = repository
            .save_named_favorite(crate::contracts::local_data::SaveNamedFavoriteInput {
                id: None,
                kind: "regex".into(),
                folder_id: Some(folder.id),
                name: "A".into(),
                value: "a+".into(),
                description: None,
            })
            .expect("save a");
        let second = repository
            .save_named_favorite(crate::contracts::local_data::SaveNamedFavoriteInput {
                id: None,
                kind: "regex".into(),
                folder_id: Some(folder.id),
                name: "B".into(),
                value: "b+".into(),
                description: Some("note".into()),
            })
            .expect("save b");
        repository.move_named_favorite(second.id, -1).expect("move");
        let ordered = repository
            .list_named_favorites("regex", Some(folder.id))
            .expect("list folder");
        assert_eq!(ordered[0].id, second.id);
        assert_eq!(ordered[1].id, first.id);
        repository
            .rename_favorite_folder(folder.id, "常用")
            .expect("rename folder");
        repository
            .delete_favorite_folder(folder.id)
            .expect("delete folder");
        let folders = repository.list_favorite_folders("regex").expect("folders");
        assert_eq!(folders.len(), 1);
        assert_eq!(folders[0].title, "默认收藏夹");
        assert!(
            repository
                .list_named_favorites("regex", Some(folders[0].id))
                .expect("default folder")
                .is_empty()
        );
    }
}
