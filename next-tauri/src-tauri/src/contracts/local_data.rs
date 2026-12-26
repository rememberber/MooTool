use serde::{Deserialize, Serialize};

use super::translation::TranslationProvider;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateQuickNoteInput {
    pub title: String,
    pub parent_path: String,
    pub font_name: String,
    pub font_size: u16,
    pub line_wrap: bool,
    #[serde(default)]
    pub content: String,
    #[serde(default = "default_note_syntax")]
    pub syntax: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickNote {
    pub id: String,
    pub title: String,
    pub content: String,
    #[serde(default)]
    pub style: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default = "default_note_color")]
    pub color: String,
    #[serde(default)]
    pub folder_path: String,
    #[serde(default)]
    pub relative_path: String,
    #[serde(default = "default_note_editor_font")]
    pub editor_font: String,
    #[serde(default = "default_note_line_height")]
    pub line_height: String,
    #[serde(default = "default_note_font_size")]
    pub font_size: u16,
    #[serde(default)]
    pub font_name: String,
    #[serde(default = "default_note_line_spacing")]
    pub line_spacing: f32,
    #[serde(default = "default_true")]
    pub line_wrapping: bool,
    #[serde(default = "default_note_syntax")]
    pub syntax: String,
    pub pinned: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

impl QuickNote {
    pub fn validate(&self) -> Result<(), String> {
        validate_note_id(&self.id)?;
        if self.title.chars().count() > 256 {
            return Err("note title cannot exceed 256 characters".into());
        }
        if self.content.len() > 20 * 1024 * 1024 {
            return Err("note content cannot exceed 20 MiB".into());
        }
        if self.style.chars().count() > 64 {
            return Err("note style cannot exceed 64 characters".into());
        }
        if self.tags.len() > 32
            || self
                .tags
                .iter()
                .any(|tag| tag.trim().is_empty() || tag.chars().count() > 40)
        {
            return Err(
                "note tags must contain at most 32 non-empty values of 40 characters".into(),
            );
        }
        if !matches!(
            self.color.as_str(),
            "default" | "coral" | "yellow" | "green" | "blue" | "purple" | "red"
        ) {
            return Err("unsupported note color".into());
        }
        validate_note_folder_path(&self.folder_path, true)?;
        validate_note_relative_path(&self.relative_path)?;
        if !(8..=48).contains(&self.font_size)
            || !(1.0..=2.0).contains(&self.line_spacing)
            || self.font_name.chars().count() > 120
            || self.font_name.chars().any(char::is_control)
        {
            return Err("unsupported note font settings".into());
        }
        if !matches!(self.editor_font.as_str(), "default" | "mono" | "serif")
            || !matches!(self.line_height.as_str(), "compact" | "normal" | "relaxed")
            || !matches!(
                self.syntax.as_str(),
                "markdown"
                    | "plain"
                    | "json"
                    | "yaml"
                    | "java"
                    | "javascript"
                    | "typescript"
                    | "python"
                    | "html"
                    | "xml"
                    | "sql"
                    | "text/plain"
                    | "text/markdown"
                    | "application/json"
                    | "text/java"
                    | "text/javascript"
                    | "text/typescript"
                    | "text/python"
                    | "text/html"
                    | "text/xml"
                    | "text/yaml"
                    | "text/sql"
            )
        {
            return Err("unsupported note editor preferences".into());
        }
        validate_timestamps(self.created_at, self.updated_at)
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickNoteFolder {
    pub path: String,
    pub created_at: i64,
    pub updated_at: i64,
}

impl QuickNoteFolder {
    pub fn validate(&self) -> Result<(), String> {
        validate_note_folder_path(&self.path, false)?;
        validate_timestamps(self.created_at, self.updated_at)
    }
}

pub fn validate_note_folder_path(path: &str, allow_empty: bool) -> Result<(), String> {
    if path.is_empty() {
        return if allow_empty {
            Ok(())
        } else {
            Err("note folder path cannot be empty".into())
        };
    }
    if path.len() > 512
        || path.starts_with('/')
        || path.ends_with('/')
        || path.contains("//")
        || path.contains('\\')
        || path.chars().any(char::is_control)
        || path
            .split('/')
            .any(|part| part.is_empty() || part == "." || part == ".." || part.chars().count() > 80)
    {
        return Err("invalid note folder path".into());
    }
    Ok(())
}

fn validate_note_relative_path(path: &str) -> Result<(), String> {
    if path.is_empty() {
        return Ok(());
    }
    if path.len() > 1024
        || path.starts_with('/')
        || path.ends_with('/')
        || path.contains("//")
        || path.contains('\\')
        || path.chars().any(char::is_control)
        || path.split('/').any(|part| {
            part.is_empty() || part == "." || part == ".." || part.chars().count() > 260
        })
    {
        return Err("invalid note file path".into());
    }
    Ok(())
}

pub(crate) fn validate_note_id(id: &str) -> Result<(), String> {
    if validate_id(id).is_ok() {
        return Ok(());
    }
    validate_note_relative_path(id)?;
    if id.contains(':')
        || id.split('/').any(|part| part.starts_with('.'))
        || !id.rsplit('/').next().is_some_and(|name| {
            name.rsplit_once('.').is_some_and(|(stem, extension)| {
                !stem.is_empty()
                    && !extension.is_empty()
                    && extension.bytes().all(|byte| byte.is_ascii_alphanumeric())
            })
        })
    {
        return Err("invalid Quick Note ID".into());
    }
    Ok(())
}

fn default_note_color() -> String {
    "default".into()
}

fn default_note_editor_font() -> String {
    "default".into()
}

fn default_note_line_height() -> String {
    "normal".into()
}

fn default_note_font_size() -> u16 {
    14
}

fn default_note_line_spacing() -> f32 {
    1.0
}

fn default_note_syntax() -> String {
    "text/plain".into()
}

fn default_true() -> bool {
    true
}

#[cfg(test)]
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickNoteAttachment {
    pub id: String,
    pub note_id: String,
    pub name: String,
    pub mime_type: String,
    pub size_bytes: u64,
    pub created_at: i64,
    #[serde(default)]
    pub relative_path: String,
    #[serde(default)]
    pub markdown: String,
    #[serde(default)]
    pub data_url: String,
}

#[cfg(test)]
impl QuickNoteAttachment {
    pub fn validate(&self) -> Result<(), String> {
        validate_id(&self.id)?;
        validate_note_id(&self.note_id)?;
        if self.name.trim().is_empty()
            || self.name.chars().count() > 255
            || self.name.contains('/')
            || self.name.contains('\\')
        {
            return Err("attachment name must contain 1-255 safe characters".into());
        }
        if self.mime_type.is_empty()
            || self.mime_type.len() > 128
            || self.size_bytes > 20 * 1024 * 1024
        {
            return Err("attachment metadata exceeds local limits".into());
        }
        if self.created_at < 0 {
            return Err("invalid attachment timestamp".into());
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickNoteAttachmentImportRequest {
    pub workspace: String,
    pub source_path: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickNoteAttachmentDataRequest {
    pub workspace: String,
    pub mime_type: String,
    pub data_base64: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardMessage {
    pub id: String,
    pub content: String,
    pub color: String,
    pub pinned: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveHostProfileInput {
    pub id: Option<i64>,
    pub name: String,
    pub content: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FuncHistoryRecord {
    pub id: i64,
    pub func_type: String,
    pub summary: String,
    pub input_text: String,
    pub output_text: String,
    pub extra_data: Option<String>,
    pub create_time: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveFuncHistoryInput {
    pub func_type: String,
    #[serde(default)]
    pub summary: Option<String>,
    pub input_text: String,
    pub output_text: String,
    #[serde(default)]
    pub extra_data: Option<String>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NamedFavorite {
    pub id: i64,
    pub kind: String,
    pub folder_id: i64,
    pub name: String,
    pub value: String,
    pub description: String,
    pub create_time: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveNamedFavoriteInput {
    #[serde(default)]
    pub id: Option<i64>,
    pub kind: String,
    #[serde(default)]
    pub folder_id: Option<i64>,
    pub name: String,
    pub value: String,
    #[serde(default)]
    pub description: Option<String>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FavoriteFolder {
    pub id: i64,
    pub kind: String,
    pub title: String,
    pub create_time: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostProfile {
    pub id: i64,
    pub name: String,
    pub content: String,
    pub create_time: String,
    pub modified_time: String,
}

impl HostProfile {
    pub fn validate(&self) -> Result<(), String> {
        if self.id <= 0 {
            return Err("Invalid host profile".into());
        }
        validate_host_name(&self.name)?;
        validate_host_content(&self.content)?;
        if !valid_sqlite_date(&self.create_time) || !valid_sqlite_date(&self.modified_time) {
            return Err("Invalid host profile".into());
        }
        Ok(())
    }
}

pub fn validate_host_name(name: &str) -> Result<(), String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("Host profile name is required".into());
    }
    if name.encode_utf16().count() > 200 {
        return Err("Invalid string value".into());
    }
    Ok(())
}

pub fn validate_host_content(content: &str) -> Result<(), String> {
    if content.encode_utf16().count() > 2 * 1024 * 1024 {
        return Err("Invalid string value".into());
    }
    Ok(())
}

fn valid_sqlite_date(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 19
        && bytes[4] == b'-'
        && bytes[7] == b'-'
        && bytes[10] == b' '
        && bytes[13] == b':'
        && bytes[16] == b':'
        && bytes
            .iter()
            .enumerate()
            .all(|(index, byte)| matches!(index, 4 | 7 | 10 | 13 | 16) || byte.is_ascii_digit())
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemHostsFile {
    pub path: String,
    pub content: String,
    pub writable: bool,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveTranslationWordInput {
    pub id: Option<i64>,
    pub source_text: String,
    pub target_text: String,
    pub source_lang: String,
    pub target_lang: String,
    pub remark: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslationWord {
    pub id: i64,
    pub source_text: String,
    pub target_text: String,
    pub source_lang: String,
    pub target_lang: String,
    pub remark: String,
    pub create_time: String,
    pub modified_time: String,
}

impl TranslationWord {
    pub fn validate(&self) -> Result<(), String> {
        if self.id <= 0 {
            return Err("Invalid word".into());
        }
        validate_translation_word_fields(
            &self.source_text,
            &self.target_text,
            &self.source_lang,
            &self.target_lang,
            &self.remark,
        )?;
        if !valid_sqlite_date(&self.create_time) || !valid_sqlite_date(&self.modified_time) {
            return Err("Invalid word".into());
        }
        Ok(())
    }
}

pub fn validate_translation_word_fields(
    source_text: &str,
    target_text: &str,
    source_lang: &str,
    target_lang: &str,
    remark: &str,
) -> Result<(), String> {
    let source_text = source_text.trim();
    if source_text.is_empty() {
        return Err("Source text is required".into());
    }
    if utf16_len(source_text) > 50_000
        || utf16_len(target_text) > 50_000
        || utf16_len(remark) > 2_000
    {
        return Err("Invalid string value".into());
    }
    validate_language_pair(source_lang, target_lang)
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveTranslationHistoryInput {
    pub source_text: String,
    pub target_text: String,
    pub source_lang: String,
    pub target_lang: String,
    pub translator_type: TranslationProvider,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslationHistory {
    pub id: i64,
    pub source_text: String,
    pub target_text: String,
    pub source_lang: String,
    pub target_lang: String,
    pub translator_type: TranslationProvider,
    pub create_time: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationHistory {
    pub id: String,
    pub tool_id: String,
    pub action: String,
    pub summary: String,
    pub status: String,
    #[serde(default)]
    pub input_text: String,
    #[serde(default)]
    pub output_text: String,
    #[serde(default = "default_metadata_json")]
    pub metadata_json: String,
    pub created_at: i64,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolFavorite {
    pub id: String,
    pub tool_id: String,
    pub name: String,
    pub payload_json: String,
    pub created_at: i64,
    pub updated_at: i64,
}

impl ToolFavorite {
    pub fn validate(&self) -> Result<(), String> {
        validate_id(&self.id)?;
        if self.tool_id.is_empty()
            || self.tool_id.len() > 64
            || !self
                .tool_id
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
        {
            return Err("invalid tool favorite tool ID".into());
        }
        if self.name.trim().is_empty() || self.name.chars().count() > 80 {
            return Err("tool favorite name must contain 1 to 80 characters".into());
        }
        if self.payload_json.len() > 512 * 1024 {
            return Err("tool favorite payload cannot exceed 512 KiB".into());
        }
        let payload: serde_json::Value = serde_json::from_str(&self.payload_json)
            .map_err(|_| "tool favorite payload must be valid JSON".to_string())?;
        if !payload.is_object() {
            return Err("tool favorite payload must be a JSON object".into());
        }
        validate_timestamps(self.created_at, self.updated_at)
    }
}

fn default_metadata_json() -> String {
    "{}".into()
}

impl OperationHistory {
    pub fn validate(&self) -> Result<(), String> {
        validate_id(&self.id)?;
        if self.tool_id.is_empty()
            || self.tool_id.len() > 64
            || !self
                .tool_id
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
        {
            return Err("invalid operation history tool ID".into());
        }
        if self.action.trim().is_empty() || self.action.chars().count() > 80 {
            return Err("operation history action must contain 1 to 80 characters".into());
        }
        if self.summary.chars().count() > 2_000 {
            return Err("operation history summary cannot exceed 2000 characters".into());
        }
        if self.input_text.len() > 512 * 1024 || self.output_text.len() > 512 * 1024 {
            return Err("operation history input and output cannot exceed 512 KiB".into());
        }
        if self.metadata_json.len() > 64 * 1024 {
            return Err("operation history metadata cannot exceed 64 KiB".into());
        }
        let metadata: serde_json::Value = serde_json::from_str(&self.metadata_json)
            .map_err(|_| "operation history metadata must be valid JSON".to_string())?;
        if !metadata.is_object() {
            return Err("operation history metadata must be a JSON object".into());
        }
        if !matches!(self.status.as_str(), "info" | "success" | "error") {
            return Err("invalid operation history status".into());
        }
        if self.created_at < 0 {
            return Err("invalid operation history timestamp".into());
        }
        Ok(())
    }
}

impl TranslationHistory {
    pub fn validate(&self) -> Result<(), String> {
        if self.id <= 0 {
            return Err("Invalid word".into());
        }
        validate_translation_word_fields(
            &self.source_text,
            &self.target_text,
            &self.source_lang,
            &self.target_lang,
            "",
        )?;
        if !valid_sqlite_date(&self.create_time) {
            return Err("Invalid word".into());
        }
        Ok(())
    }
}

impl BoardMessage {
    pub fn validate(&self) -> Result<(), String> {
        validate_id(&self.id)?;
        if self.content.trim().is_empty() {
            return Err("message content cannot be empty".into());
        }
        if self.content.len() > 64 * 1024 {
            return Err("message content cannot exceed 64 KiB".into());
        }
        if !matches!(
            self.color.as_str(),
            "blue" | "green" | "yellow" | "pink" | "purple" | "gray"
        ) {
            return Err("unsupported message color".into());
        }
        validate_timestamps(self.created_at, self.updated_at)
    }
}

fn validate_id(id: &str) -> Result<(), String> {
    if id.is_empty()
        || id.len() > 128
        || !id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    {
        return Err("invalid local record ID".into());
    }
    Ok(())
}

fn validate_timestamps(created_at: i64, updated_at: i64) -> Result<(), String> {
    if created_at < 0 || updated_at < created_at {
        return Err("invalid local record timestamps".into());
    }
    Ok(())
}

fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

fn validate_language_pair(source: &str, target: &str) -> Result<(), String> {
    if source.is_empty()
        || target.is_empty()
        || source.len() > 16
        || target.len() > 16
        || source == target
    {
        return Err("invalid translation language pair".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_owned_local_records() {
        let note = QuickNote {
            id: "note-1".into(),
            title: "Tauri".into(),
            content: "Independent product".into(),
            tags: vec!["desktop".into()],
            color: "blue".into(),
            folder_path: "work/tauri".into(),
            relative_path: "work/tauri/Tauri.md".into(),
            editor_font: "mono".into(),
            line_height: "normal".into(),
            style: String::new(),
            font_size: 14,
            font_name: String::new(),
            line_spacing: 1.0,
            line_wrapping: true,
            syntax: "markdown".into(),
            pinned: true,
            created_at: 10,
            updated_at: 11,
        };
        assert!(note.validate().is_ok());

        let mut message = BoardMessage {
            id: "message-1".into(),
            content: "Ship it".into(),
            color: "blue".into(),
            pinned: false,
            created_at: 20,
            updated_at: 20,
        };
        assert!(message.validate().is_ok());
        message.color = "electron".into();
        assert!(message.validate().is_err());
    }
}
