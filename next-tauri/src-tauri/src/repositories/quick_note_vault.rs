use super::{vault::MAX_DOCUMENT_BYTES, vault_filter::VaultFilter};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

const ATTACHMENT_EXTENSIONS: &[&str] = &[".png", ".jpg", ".jpeg", ".gif", ".bmp", ".webp"];
pub(crate) const MAX_ATTACHMENT_BYTES: u64 = 20 * 1024 * 1024;
static ATTACHMENT_SEQUENCE: AtomicU64 = AtomicU64::new(1);

const NOTE_EXTENSIONS: &[&str] = &[
    "txt", "md", "json", "java", "js", "ts", "py", "html", "xml", "yaml", "yml", "sql",
];

#[derive(Clone, Debug, PartialEq)]
pub struct QuickNoteMetadata {
    pub id: String,
    pub title: String,
    pub style: String,
    pub syntax: String,
    pub font_name: String,
    pub font_size: u16,
    pub line_spacing: f32,
    pub color: String,
    pub line_wrap: bool,
    pub created_at: String,
    pub modified_at: String,
    pub tags: Vec<String>,
    pub pinned: bool,
    pub editor_font: String,
    pub line_height: String,
}

#[derive(Clone, Debug, PartialEq)]
pub struct QuickNoteFile {
    pub relative_path: String,
    pub content: String,
    pub metadata: QuickNoteMetadata,
}

#[derive(Clone, Debug, PartialEq)]
#[allow(dead_code)]
pub struct QuickNoteNode {
    pub name: String,
    pub relative_path: String,
    pub kind: &'static str,
    pub children: Vec<QuickNoteNode>,
}

pub struct NewQuickNote<'a> {
    pub title: &'a str,
    pub parent: &'a str,
    pub content: &'a str,
    pub syntax: &'a str,
    pub font_name: &'a str,
    pub font_size: u16,
    pub line_wrap: bool,
}

pub struct QuickNoteVault {
    root: PathBuf,
}

#[derive(Clone, Debug, PartialEq)]
pub struct VaultAttachment {
    pub relative_path: String,
    pub markdown: String,
    pub name: String,
    pub mime_type: String,
    pub size_bytes: u64,
}

impl QuickNoteVault {
    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn open(root: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(&root)
            .map_err(|error| format!("failed to create quick note vault: {error}"))?;
        Ok(Self { root })
    }

    pub fn create(
        &self,
        title: &str,
        parent: &str,
        font_name: &str,
        font_size: u16,
        line_wrap: bool,
    ) -> Result<QuickNoteFile, String> {
        self.create_with_content(NewQuickNote {
            title,
            parent,
            content: "",
            syntax: "text/plain",
            font_name,
            font_size,
            line_wrap,
        })
    }

    pub fn create_with_content(&self, note: NewQuickNote<'_>) -> Result<QuickNoteFile, String> {
        let title = normalize_title(note.title)?;
        let file_name = sanitize_name(&title).map_err(|_| "Invalid file name".to_string())?;
        let parent = normalize_directory(note.parent, true)?;
        let directory = self.resolve(&parent)?;
        let extension = format!(".{}", extension_for_syntax(note.syntax));
        let now = iso_now();
        let metadata = QuickNoteMetadata {
            id: String::new(),
            title,
            style: String::new(),
            syntax: note.syntax.into(),
            font_name: note.font_name.chars().take(120).collect(),
            font_size: clamp_font_size(note.font_size),
            line_spacing: 1.0,
            color: "default".into(),
            line_wrap: note.line_wrap,
            created_at: now.clone(),
            modified_at: now,
            tags: Vec::new(),
            pinned: false,
            editor_font: "default".into(),
            line_height: "normal".into(),
        };
        let body = serialize_note(&metadata, note.content)?;
        fs::create_dir_all(&directory)
            .map_err(|error| format!("failed to create note folder: {error}"))?;
        let mut temporary = tempfile::NamedTempFile::new_in(directory)
            .map_err(|error| format!("failed to create temporary note: {error}"))?;
        temporary
            .write_all(body.as_bytes())
            .map_err(|error| format!("failed to write note: {error}"))?;
        loop {
            let relative = unique_note_path(&self.root, &parent, &file_name, &extension)?;
            match temporary.persist_noclobber(self.root.join(&relative)) {
                Ok(_) => return self.read(&relative),
                Err(error) if error.error.kind() == std::io::ErrorKind::AlreadyExists => {
                    temporary = error.file;
                }
                Err(error) => return Err(format!("failed to create note: {error}")),
            }
        }
    }

    pub fn duplicate(&self, relative_path: &str) -> Result<QuickNoteFile, String> {
        let source = self.read(relative_path)?;
        let copy_title = format!("{} Copy", source.metadata.title.trim());
        if copy_title
            .chars()
            .any(|character| character == '\n' || character == '\r' || character == '\0')
            || copy_title.chars().count() > 180
        {
            return Err("Invalid title".into());
        }
        let parent = match source.relative_path.rsplit_once('/') {
            Some((folder, _)) => folder.to_string(),
            None => String::new(),
        };
        let extension = format!(".{}", extension_for_syntax(&source.metadata.syntax));
        let relative = unique_note_path(
            &self.root,
            &parent,
            &sanitize_name(&copy_title)?,
            &extension,
        )?;
        let now = iso_now();
        self.save(&QuickNoteFile {
            relative_path: relative,
            content: source.content,
            metadata: QuickNoteMetadata {
                id: String::new(),
                title: copy_title,
                style: source.metadata.style,
                syntax: source.metadata.syntax,
                font_name: source.metadata.font_name,
                font_size: source.metadata.font_size,
                line_spacing: source.metadata.line_spacing,
                color: source.metadata.color,
                line_wrap: source.metadata.line_wrap,
                created_at: now.clone(),
                modified_at: now,
                tags: source.metadata.tags,
                pinned: false,
                editor_font: source.metadata.editor_font,
                line_height: source.metadata.line_height,
            },
        })
    }

    pub fn rename_entry(&self, relative_path: &str, name: &str) -> Result<String, String> {
        let source_relative = normalize_entry(relative_path)?;
        let source = self.resolve(&source_relative)?;
        if !source.exists() {
            return Err("Vault entry does not exist".into());
        }
        let file_entry = source.is_file();
        let title = name.trim();
        if title.is_empty()
            || title.chars().count() > 180
            || title
                .chars()
                .any(|character| character == '\n' || character == '\r' || character == '\0')
        {
            return Err("Invalid title".into());
        }
        let sanitized = sanitize_name(title)?;
        let parent = match source_relative.rsplit_once('/') {
            Some((folder, _)) => folder.to_string(),
            None => String::new(),
        };
        let next_name = if file_entry {
            match Path::new(&source_relative)
                .extension()
                .and_then(|value| value.to_str())
            {
                Some(extension) if !extension.is_empty() => format!("{sanitized}.{extension}"),
                _ => sanitized,
            }
        } else {
            sanitized
        };
        let mut next_relative = if parent.is_empty() {
            next_name
        } else {
            format!("{parent}/{next_name}")
        };
        // Validate both the original extension and the syntax of legacy notes before moving.
        let mut file = file_entry
            .then(|| self.read(&source_relative))
            .transpose()?;
        let requested = next_relative.clone();
        if let Some(note) = &file {
            let extension = extension_for_syntax(&note.metadata.syntax);
            next_relative = Path::new(&requested)
                .with_extension(extension)
                .to_string_lossy()
                .into_owned();
        }
        for path in [&requested, &next_relative] {
            if path != &source_relative {
                let target = self.resolve(path)?;
                if target.exists() || target.is_symlink() {
                    return Err("An entry with that name already exists".into());
                }
            }
        }
        if let Some(note) = &mut file {
            note.metadata.title = title.to_string();
            note.relative_path = next_relative.clone();
            self.save_from(note, Some(&source_relative))?;
        } else if next_relative != source_relative {
            fs::rename(&source, self.resolve(&next_relative)?)
                .map_err(|error| format!("failed to rename note: {error}"))?;
        }
        Ok(next_relative)
    }

    pub fn move_entry(
        &self,
        relative_path: &str,
        target_directory: &str,
    ) -> Result<String, String> {
        let source_relative = normalize_entry(relative_path)?;
        let target_directory = normalize_directory(target_directory, true)?;
        if target_directory == source_relative
            || target_directory.starts_with(&format!("{source_relative}/"))
        {
            return Err("Cannot move a folder into itself".into());
        }
        let current_parent = match source_relative.rsplit_once('/') {
            Some((folder, _)) => folder.to_string(),
            None => String::new(),
        };
        if current_parent == target_directory {
            return Ok(source_relative);
        }
        let source = self.resolve(&source_relative)?;
        if !source.exists() {
            return Err("Vault entry does not exist".into());
        }
        let directory = if target_directory.is_empty() {
            self.root.clone()
        } else {
            self.resolve(&target_directory)?
        };
        fs::create_dir_all(&directory)
            .map_err(|error| format!("failed to create note folder: {error}"))?;
        let file_name = source
            .file_name()
            .and_then(|value| value.to_str())
            .ok_or_else(|| "Invalid Vault path".to_string())?;
        let mut target = directory.join(file_name);
        if target.exists() {
            if source.is_dir() {
                return Err("Target folder already contains this entry".into());
            }
            let stem = Path::new(file_name)
                .file_stem()
                .and_then(|value| value.to_str())
                .unwrap_or("note");
            let extension = Path::new(file_name)
                .extension()
                .and_then(|value| value.to_str())
                .map(|value| format!(".{value}"))
                .unwrap_or_default();
            let unique = unique_note_path(&self.root, &target_directory, stem, &extension)?;
            target = self.resolve(&unique)?;
        }
        fs::rename(&source, &target).map_err(|error| format!("failed to move note: {error}"))?;
        Ok(target
            .strip_prefix(&self.root)
            .unwrap_or(&target)
            .to_string_lossy()
            .replace('\\', "/"))
    }

    pub fn relocate_folder(&self, path: &str, next: &str) -> Result<(), String> {
        if normalize_directory(path, false)? != path || normalize_directory(next, false)? != next {
            return Err("Invalid Vault directory".into());
        }
        if path == next || next.starts_with(&format!("{path}/")) {
            return Err("Cannot move a folder into itself".into());
        }
        let parent = next.rsplit_once('/').map_or("", |(parent, _)| parent);
        let source = self.resolve(path)?;
        if !source.is_dir() || source.is_symlink() || !self.resolve(parent)?.is_dir() {
            return Err("Vault directory does not exist".into());
        }
        let target = self.resolve(next)?;
        if target.exists() || target.is_symlink() {
            return Err("An entry with that name already exists".into());
        }
        fs::rename(source, target).map_err(|error| format!("failed to rename note folder: {error}"))
    }

    pub fn create_folder(&self, path: &str) -> Result<(), String> {
        let relative = normalize_directory(path, false)?;
        let target = self.resolve(&relative)?;
        match fs::create_dir(&target) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                Err("An entry with that name already exists".into())
            }
            Err(error) => Err(format!("failed to create folder: {error}")),
        }
    }

    pub(crate) fn check_document(&self, path: &str) -> Result<(), String> {
        if !self.resolve(&normalize_note_path(path)?)?.is_file() {
            return Err("Quick Note file does not exist".into());
        }
        Ok(())
    }

    pub fn read(&self, relative_path: &str) -> Result<QuickNoteFile, String> {
        let relative = normalize_note_path(relative_path)?;
        let target = self.resolve(&relative)?;
        let (bytes, metadata) = super::vault::read_bounded_file(&target)?;
        let raw = String::from_utf8(bytes).map_err(|_| "Quick Notes must use UTF-8 encoding")?;
        let fallback = Path::new(&relative)
            .file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or("note")
            .to_string();
        let fallback = fallback_metadata(&fallback, &relative, Some(&metadata));
        let (content, metadata) = if let Some((yaml, content)) = split_frontmatter(&raw) {
            (content.to_string(), parse_note_fields(yaml, fallback))
        } else {
            (raw, fallback)
        };
        Ok(QuickNoteFile {
            relative_path: relative,
            content,
            metadata,
        })
    }

    pub fn save(&self, file: &QuickNoteFile) -> Result<QuickNoteFile, String> {
        self.save_from(file, Some(&file.relative_path))
    }

    // Only a known, unchanged path may replace an existing file. Imports without
    // a source and moves both have to claim a new destination.
    pub(crate) fn save_from(
        &self,
        file: &QuickNoteFile,
        previous: Option<&str>,
    ) -> Result<QuickNoteFile, String> {
        let relative = normalize_note_path(&file.relative_path)?;
        let source = previous
            .filter(|path| *path != relative)
            .map(|path| self.resolve(&normalize_note_path(path)?))
            .transpose()?;
        if let Some(path) = &source
            && !path.symlink_metadata().is_ok_and(|info| info.is_file())
        {
            return Err("Invalid Quick Note source".into());
        }

        let body = serialize_note(&file.metadata, &file.content)?;
        let mut parent = self.root.clone();
        let mut parts = relative.split('/');
        parts.next_back();
        for part in parts {
            parent.push(part);
            match parent.symlink_metadata() {
                Ok(info) if info.is_dir() => (),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    fs::create_dir(&parent)
                        .map_err(|error| format!("failed to create note parent: {error}"))?;
                }
                _ => return Err("Invalid Quick Note parent directory".into()),
            }
        }
        let target = self.resolve(&relative)?;
        let existing = target.symlink_metadata().ok();
        if existing.as_ref().is_some_and(|info| !info.is_file()) {
            return Err("Invalid Quick Note target".into());
        }
        let mut temporary = tempfile::NamedTempFile::new_in(parent)
            .map_err(|error| format!("failed to create temporary note: {error}"))?;
        temporary
            .write_all(body.as_bytes())
            .map_err(|error| format!("failed to write note: {error}"))?;
        let replace = previous.is_some() && source.is_none();
        if let Some(info) = &existing
            && replace
        {
            let permissions = info.permissions();
            if permissions.readonly() {
                return Err("Quick Note file is read-only".into());
            }
            temporary
                .as_file()
                .set_permissions(permissions)
                .map_err(|error| format!("failed to preserve note permissions: {error}"))?;
        }
        if !replace || existing.is_none() {
            temporary.persist_noclobber(&target)
        } else {
            temporary.persist(&target)
        }
        .map_err(|error| {
            if error.error.kind() == std::io::ErrorKind::AlreadyExists {
                "An entry with that name already exists".to_string()
            } else {
                format!("failed to save Quick Note: {error}")
            }
        })?;
        let saved = self.read(&relative)?;
        if let Some(path) = source {
            fs::remove_file(path).map_err(|error| {
                format!("saved note but could not remove the original: {error}")
            })?;
        }
        Ok(saved)
    }

    #[allow(dead_code)]
    pub fn list(&self) -> Result<Vec<QuickNoteNode>, String> {
        list_directory(&self.root, &self.root)
    }

    pub fn note_files(&self) -> Result<Vec<QuickNoteFile>, String> {
        let mut files = Vec::new();
        collect_files(self, &self.root, None, &mut files)?;
        Ok(files)
    }

    pub(crate) fn workspace_notes(
        &self,
        filter: &VaultFilter,
    ) -> Result<Vec<QuickNoteFile>, String> {
        let mut files = Vec::new();
        collect_files(self, &self.root, Some(filter), &mut files)?;
        Ok(files)
    }

    pub fn delete_entry(&self, relative_path: &str) -> Result<(), String> {
        let target = self.resolve(&normalize_note_path(relative_path)?)?;
        fs::remove_file(&target).map_err(|error| format!("failed to delete note: {error}"))
    }

    pub fn delete_folder(&self, path: &str) -> Result<(), String> {
        let relative = normalize_entry(path)?;
        if relative != path
            || relative
                .split('/')
                .any(|name| name.eq_ignore_ascii_case("attachments"))
        {
            return Err("Invalid Vault directory".into());
        }
        let target = self.resolve_entry(&relative)?;
        if !target.is_dir() {
            return Err("Invalid Vault directory".into());
        }
        fs::remove_dir_all(target).map_err(|error| format!("failed to delete note folder: {error}"))
    }

    pub fn store_attachment(
        &self,
        data: &[u8],
        extension: &str,
    ) -> Result<VaultAttachment, String> {
        let extension = normalize_attachment_extension(extension)?;
        if data.is_empty() || data.len() as u64 > MAX_ATTACHMENT_BYTES {
            return Err("Attachment exceeds 20 MB limit".into());
        }
        let directory = self.resolve("attachments")?;
        fs::create_dir_all(&directory)
            .map_err(|error| format!("failed to create attachment folder: {error}"))?;
        let name = format!(
            "{}{}{}",
            compact_timestamp(),
            attachment_suffix(),
            extension
        );
        let relative_path = format!("attachments/{name}");
        let target = self.resolve(&relative_path)?;
        fs::write(&target, data).map_err(|error| format!("failed to write attachment: {error}"))?;
        Ok(VaultAttachment {
            markdown: format!("![image]({relative_path})"),
            mime_type: image_mime(&extension).into(),
            size_bytes: data.len() as u64,
            name,
            relative_path,
        })
    }

    pub fn read_attachment(&self, relative_path: &str) -> Result<Vec<u8>, String> {
        let relative = normalize_attachment_path(relative_path)?;
        let target = self.resolve(&relative)?;
        let metadata =
            fs::metadata(&target).map_err(|error| format!("failed to stat attachment: {error}"))?;
        if !metadata.is_file() || metadata.len() > MAX_ATTACHMENT_BYTES {
            return Err("Attachment exceeds 20 MB limit".into());
        }
        fs::read(&target).map_err(|error| format!("failed to read attachment: {error}"))
    }

    pub fn delete_attachment(&self, relative_path: &str) -> Result<bool, String> {
        let relative = normalize_attachment_path(relative_path)?;
        let target = self.resolve(&relative)?;
        if !target.is_file() {
            return Ok(false);
        }
        fs::remove_file(&target)
            .map_err(|error| format!("failed to delete attachment: {error}"))?;
        Ok(true)
    }

    pub fn resolve_entry(&self, relative: &str) -> Result<PathBuf, String> {
        let normalized = normalize_entry(relative)?;
        let target = self.resolve(&normalized)?;
        if !target.exists() {
            return Err("Vault entry does not exist".into());
        }
        Ok(target)
    }

    pub(crate) fn directories(&self, hide_ignored: bool) -> Result<Vec<String>, String> {
        let filter = VaultFilter::new(self.root(), hide_ignored);
        let mut paths = Vec::new();
        collect_directories(&self.root, &self.root, &filter, &mut paths)?;
        paths.sort();
        Ok(paths)
    }

    fn resolve(&self, relative: &str) -> Result<PathBuf, String> {
        // Check existing ancestors even when the final entry has yet to be created.
        let mut target = self.root.clone();
        for part in Path::new(relative).components() {
            let std::path::Component::Normal(name) = part else {
                return Err("Invalid Vault path".into());
            };
            target.push(name);
            match target.symlink_metadata() {
                Ok(info) if info.is_symlink() => return Err("Invalid Vault path".into()),
                Ok(_) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(format!("invalid quick note path: {error}")),
            }
        }
        Ok(target)
    }
}

fn serialize_note(metadata: &QuickNoteMetadata, content: &str) -> Result<String, String> {
    let spacing = format!("{:.1}", clamp_line_spacing(metadata.line_spacing));
    let yaml = format!(
        "title: {}\nstyle: {}\nsyntax: {}\nfont_name: {}\nfont_size: \"{}\"\nline_spacing: \"{}\"\ncolor: {}\nline_wrap: \"{}\"\ncreated_at: {}\nmodified_at: {}",
        yaml_scalar(&metadata.title),
        yaml_scalar(&metadata.style),
        yaml_scalar(&metadata.syntax),
        yaml_scalar(&metadata.font_name),
        clamp_font_size(metadata.font_size),
        spacing,
        yaml_scalar(&metadata.color),
        if metadata.line_wrap { "1" } else { "0" },
        yaml_scalar(&metadata.created_at),
        yaml_scalar(&metadata.modified_at)
    );
    let separator = if content.is_empty() { "" } else { "\n" };
    // The reader limits the entire file. Check before creating or replacing it.
    let header = format!("---\n{yaml}\n---{separator}");
    if (header.len() + content.len()) as u64 > MAX_DOCUMENT_BYTES {
        return Err("Quick Note including metadata exceeds 20 MiB".into());
    }
    Ok(header + content)
}

#[cfg(test)]
fn parse_note(raw: &str, fallback_title: &str) -> (String, Option<QuickNoteMetadata>) {
    let Some((yaml, content)) = split_frontmatter(raw) else {
        return (raw.to_string(), None);
    };
    let fallback = fallback_metadata(fallback_title, "", None);
    (content.to_string(), Some(parse_note_fields(yaml, fallback)))
}

pub(crate) fn split_frontmatter(raw: &str) -> Option<(&str, &str)> {
    let rest = raw
        .strip_prefix("---\n")
        .or_else(|| raw.strip_prefix("---\r\n"))?;
    let end = rest.find("\n---")?;
    let yaml = &rest[..end];
    let mut content = &rest[end + 4..];
    if let Some(stripped) = content
        .strip_prefix('\n')
        .or_else(|| content.strip_prefix("\r\n"))
    {
        content = stripped;
    }
    Some((yaml, content))
}

fn parse_note_fields(yaml: &str, fallback: QuickNoteMetadata) -> QuickNoteMetadata {
    use serde_yaml_ng::Value;
    use std::collections::HashMap;
    // Electron reads only top-level metadata. Ignore nested objects and keep
    // the body available if a third-party editor wrote invalid YAML.
    let values: HashMap<String, String> = serde_yaml_ng::from_str::<HashMap<String, Value>>(yaml)
        .unwrap_or_default()
        .into_iter()
        .filter_map(|(key, value)| {
            let value = match value {
                Value::String(value) => value,
                Value::Bool(value) => value.to_string(),
                Value::Number(value) => value.to_string(),
                Value::Sequence(tags) if key == "tags" => tags
                    .iter()
                    .filter_map(Value::as_str)
                    .collect::<Vec<_>>()
                    .join(","),
                _ => return None,
            };
            Some((key, value))
        })
        .collect();
    let legacy_font = values
        .get("editor_font")
        .cloned()
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "default".into());
    let legacy_height = values
        .get("line_height")
        .cloned()
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "normal".into());
    let font_name = values
        .get("font_name")
        .cloned()
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| match legacy_font.as_str() {
            "mono" => "ui-monospace".into(),
            "serif" => "Georgia".into(),
            _ => String::new(),
        });
    let line_spacing = if values.contains_key("line_spacing") {
        clamp_line_spacing(
            values
                .get("line_spacing")
                .and_then(|value| value.trim().parse::<f32>().ok())
                .filter(|value| value.is_finite())
                .unwrap_or(1.0),
        )
    } else {
        match legacy_height.as_str() {
            "relaxed" => 1.6,
            "compact" => 1.0,
            _ => 1.0,
        }
    };
    QuickNoteMetadata {
        title: values
            .get("title")
            .cloned()
            .filter(|value| !value.is_empty())
            .unwrap_or(fallback.title),
        style: values
            .get("style")
            .map(|style| style.chars().take(64).collect())
            .unwrap_or_default(),
        syntax: values
            .get("syntax")
            .cloned()
            .filter(|value| !value.is_empty())
            .unwrap_or(fallback.syntax),
        font_name,
        font_size: clamp_font_size(
            values
                .get("font_size")
                .and_then(|value| value.trim().parse::<f64>().ok())
                .filter(|value| value.is_finite())
                .map(|value| value.round() as u16)
                .unwrap_or(14),
        ),
        line_spacing,
        color: values
            .get("color")
            .cloned()
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| "default".into()),
        line_wrap: values
            .get("line_wrap")
            .filter(|value| !value.is_empty())
            .map(|value| value == "1" || value == "true")
            .unwrap_or(true),
        created_at: values
            .get("created_at")
            .cloned()
            .unwrap_or(fallback.created_at),
        modified_at: values
            .get("modified_at")
            .cloned()
            .unwrap_or(fallback.modified_at),
        id: values.get("id").cloned().unwrap_or_default(),
        tags: values
            .get("tags")
            .map(|value| {
                value
                    .split(',')
                    .filter(|tag| !tag.is_empty())
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default(),
        pinned: values
            .get("pinned")
            .is_some_and(|value| value == "1" || value == "true"),
        editor_font: legacy_font,
        line_height: legacy_height,
    }
}

#[allow(dead_code)]
fn list_directory(root: &Path, directory: &Path) -> Result<Vec<QuickNoteNode>, String> {
    let mut nodes = Vec::new();
    for entry in
        fs::read_dir(directory).map_err(|error| format!("failed to list notes: {error}"))?
    {
        let entry = entry.map_err(|error| format!("failed to read note entry: {error}"))?;
        let name = entry.file_name().to_string_lossy().to_string();
        if skipped_vault_entry(&name) {
            continue;
        }
        let path = entry.path();
        let relative = path
            .strip_prefix(root)
            .unwrap_or(&path)
            .to_string_lossy()
            .replace('\\', "/");
        let file_type = entry
            .file_type()
            .map_err(|error| format!("failed to inspect note entry: {error}"))?;
        if file_type.is_dir() {
            nodes.push(QuickNoteNode {
                name,
                relative_path: relative,
                kind: "directory",
                children: list_directory(root, &path)?,
            });
        } else if file_type.is_file() && is_note_file(&name) {
            nodes.push(QuickNoteNode {
                name,
                relative_path: relative,
                kind: "file",
                children: Vec::new(),
            });
        }
    }
    nodes.sort_by(|left, right| {
        let kind = (left.kind != "directory").cmp(&(right.kind != "directory"));
        kind.then_with(|| left.name.cmp(&right.name))
    });
    Ok(nodes)
}

pub(crate) fn extension_for_syntax(syntax: &str) -> &'static str {
    match syntax {
        "markdown" | "text/markdown" => "md",
        "json" | "text/json" | "application/json" => "json",
        "java" | "text/java" => "java",
        "javascript" | "text/javascript" => "js",
        "typescript" | "text/typescript" => "ts",
        "python" | "text/python" => "py",
        "html" | "text/html" => "html",
        "xml" | "text/xml" => "xml",
        "yaml" | "text/yaml" => "yaml",
        "sql" | "text/sql" => "sql",
        _ => "txt",
    }
}

fn unique_note_path(
    root: &Path,
    parent: &str,
    title: &str,
    extension: &str,
) -> Result<String, String> {
    for index in 0..10_000 {
        let suffix = if index == 0 {
            String::new()
        } else {
            format!(" ({})", index + 1)
        };
        let name = format!("{title}{suffix}{extension}");
        let relative = if parent.is_empty() {
            name
        } else {
            format!("{parent}/{name}")
        };
        if root
            .join(&relative)
            .symlink_metadata()
            .is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound)
        {
            return Ok(relative);
        }
    }
    Err("unable to allocate a unique note path".into())
}

fn normalize_note_path(value: &str) -> Result<String, String> {
    let normalized = normalize_entry(value)?;
    let extension = Path::new(&normalized)
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("");
    if !is_note_extension(extension) {
        return Err("Invalid Quick Note file".into());
    }
    Ok(normalized)
}

fn normalize_directory(value: &str, allow_root: bool) -> Result<String, String> {
    if allow_root && value.is_empty() {
        return Ok(String::new());
    }
    let normalized = normalize_entry(value)?;
    if is_note_file(&normalized)
        || normalized
            .split('/')
            .any(|part| part.eq_ignore_ascii_case("attachments"))
    {
        return Err("Invalid Vault directory".into());
    }
    Ok(normalized)
}

pub(crate) fn normalize_entry(value: &str) -> Result<String, String> {
    let normalized = value
        .trim()
        .trim_start_matches("./")
        .trim_end_matches('/')
        .replace('\\', "/");
    if normalized.is_empty()
        || normalized.starts_with('/')
        || normalized.encode_utf16().count() > 768
        || normalized.contains('\0')
        || normalized
            .split('/')
            .any(|part| part.is_empty() || part == "." || part == ".." || part.starts_with('.'))
    {
        return Err("Invalid Vault path".into());
    }
    Ok(normalized)
}

pub(crate) fn is_note_file(name: &str) -> bool {
    Path::new(name)
        .extension()
        .and_then(|value| value.to_str())
        .is_some_and(is_note_extension)
}

fn is_note_extension(extension: &str) -> bool {
    NOTE_EXTENSIONS
        .iter()
        .any(|supported| extension.eq_ignore_ascii_case(supported))
}

fn normalize_title(value: &str) -> Result<String, String> {
    let title = value.trim();
    if title.is_empty()
        || title.chars().count() > 180
        || title
            .chars()
            .any(|character| character == '\n' || character == '\r' || character == '\0')
    {
        return Err("Invalid title".into());
    }
    Ok(title.to_string())
}

fn sanitize_name(value: &str) -> Result<String, String> {
    let sanitized: String = value
        .trim()
        .chars()
        .map(|char| {
            if matches!(char, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
                '_'
            } else {
                char
            }
        })
        .collect();
    let sanitized = sanitized.trim_start_matches('.').trim();
    if sanitized.is_empty() || sanitized.chars().count() > 180 {
        return Err("Invalid title".into());
    }
    Ok(sanitized.to_string())
}

fn yaml_scalar(value: &str) -> String {
    // Quoted JSON strings are YAML scalars too. Quote ambiguous strings like
    // "001", "false", and values containing escapes so their type survives.
    if value.starts_with(|c: char| c.is_ascii_alphabetic())
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_./".contains(c))
        && !matches!(
            value.to_ascii_lowercase().as_str(),
            "true" | "false" | "null" | "yes" | "no" | "on" | "off"
        )
    {
        value.to_owned()
    } else {
        serde_json::to_string(value).expect("serializable note scalar")
    }
}

fn skipped_vault_entry(name: &str) -> bool {
    name.starts_with('.') || name == "attachments"
}

fn normalize_attachment_extension(extension: &str) -> Result<String, String> {
    let extension = if extension.starts_with('.') {
        extension.to_ascii_lowercase()
    } else {
        format!(".{}", extension.to_ascii_lowercase())
    };
    if !ATTACHMENT_EXTENSIONS.contains(&extension.as_str()) {
        return Err("Unsupported image attachment".into());
    }
    Ok(if extension == ".jpeg" {
        ".jpg".into()
    } else {
        extension
    })
}

pub(crate) fn normalize_attachment_path(value: &str) -> Result<String, String> {
    let value = value.replace('\\', "/");
    if value.starts_with('/')
        || value.contains(':')
        || value
            .split('/')
            .any(|part| part.is_empty() || part == "." || part == "..")
    {
        return Err("Invalid attachment path".into());
    }
    let mut parts = value.split('/');
    if parts.next() != Some("attachments") {
        return Err("Invalid attachment path".into());
    }
    let Some(name) = parts.next() else {
        return Err("Invalid attachment path".into());
    };
    if parts.next().is_some() || name.starts_with('.') {
        return Err("Invalid attachment path".into());
    }
    let extension = Path::new(name)
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("");
    normalize_attachment_extension(&format!(".{extension}"))?;
    Ok(format!("attachments/{name}"))
}

fn compact_timestamp() -> String {
    format_millis(
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|duration| duration.as_millis() as i64)
            .unwrap_or(0),
    )
    .chars()
    .filter(|character| character.is_ascii_digit())
    .take(14)
    .collect()
}

fn attachment_suffix() -> String {
    let sequence = ATTACHMENT_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos() as u64)
        .unwrap_or(0);
    format!(
        "_{:08x}",
        nanos ^ sequence.wrapping_mul(0x9E37_79B9_7F4A_7C15)
    )
}

pub fn image_mime(extension: &str) -> &'static str {
    match extension {
        ".jpg" | ".jpeg" => "image/jpeg",
        ".png" => "image/png",
        ".gif" => "image/gif",
        ".bmp" => "image/bmp",
        ".webp" => "image/webp",
        _ => "application/octet-stream",
    }
}

fn clamp_font_size(value: u16) -> u16 {
    value.clamp(8, 48)
}

fn clamp_line_spacing(value: f32) -> f32 {
    (value.clamp(1.0, 2.0) * 10.0).round() / 10.0
}

fn iso_now() -> String {
    iso_time(SystemTime::now())
}

fn iso_time(time: SystemTime) -> String {
    let millis = time.duration_since(UNIX_EPOCH).map_or_else(
        |error| -(error.duration().as_millis() as i64),
        |duration| duration.as_millis() as i64,
    );
    format_millis(millis)
}

pub(crate) fn format_millis(millis: i64) -> String {
    let seconds = millis.div_euclid(1000);
    let fraction = millis.rem_euclid(1000) as u32;
    let Ok(time) = time::OffsetDateTime::from_unix_timestamp(seconds) else {
        return "1970-01-01T00:00:00.000Z".into();
    };
    let date = time.date();
    let (year, month, day) = date.to_calendar_date();
    format!(
        "{year:04}-{:02}-{day:02}T{:02}:{:02}:{:02}.{fraction:03}Z",
        u8::from(month),
        time.hour(),
        time.minute(),
        time.second()
    )
}

fn fallback_metadata(
    title: &str,
    path: &str,
    metadata: Option<&fs::Metadata>,
) -> QuickNoteMetadata {
    let modified = metadata
        .and_then(|file| file.modified().ok())
        .unwrap_or(UNIX_EPOCH);
    let created = metadata
        .and_then(|file| file.created().ok())
        .unwrap_or(modified);
    let syntax = match Path::new(path)
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "md" => "text/markdown",
        "json" => "application/json",
        "java" => "text/java",
        "js" => "text/javascript",
        "ts" => "text/typescript",
        "py" => "text/python",
        "html" => "text/html",
        "xml" => "text/xml",
        "yaml" | "yml" => "text/yaml",
        "sql" => "text/sql",
        _ => "text/plain",
    };
    QuickNoteMetadata {
        title: title.into(),
        style: String::new(),
        syntax: syntax.into(),
        font_name: String::new(),
        font_size: 14,
        line_spacing: 1.0,
        color: "default".into(),
        line_wrap: true,
        created_at: iso_time(created),
        modified_at: iso_time(modified),
        id: String::new(),
        tags: Vec::new(),
        pinned: false,
        editor_font: "default".into(),
        line_height: "normal".into(),
    }
}

fn collect_files(
    vault: &QuickNoteVault,
    directory: &Path,
    filter: Option<&VaultFilter>,
    files: &mut Vec<QuickNoteFile>,
) -> Result<(), String> {
    for entry in
        fs::read_dir(directory).map_err(|error| format!("failed to list notes: {error}"))?
    {
        let entry = entry.map_err(|error| format!("failed to read note entry: {error}"))?;
        let name = entry.file_name().to_string_lossy().to_string();
        if skipped_vault_entry(&name) {
            continue;
        }
        let kind = entry
            .file_type()
            .map_err(|error| format!("failed to inspect note entry: {error}"))?;
        if !(kind.is_dir() || kind.is_file() && is_note_file(&name)) {
            continue;
        }
        let path = entry.path();
        let relative = path
            .strip_prefix(vault.root())
            .unwrap_or(&path)
            .to_string_lossy()
            .replace('\\', "/");
        if filter.is_some_and(|rules| !rules.visible(&relative, kind.is_dir())) {
            continue;
        }
        if kind.is_dir() {
            collect_files(vault, &path, filter, files)?;
        } else {
            if filter.is_some()
                && entry
                    .metadata()
                    .map_err(|error| format!("failed to inspect note: {error}"))?
                    .len()
                    > MAX_DOCUMENT_BYTES
            {
                continue;
            }
            files.push(vault.read(&relative)?);
        }
    }
    Ok(())
}

fn collect_directories(
    root: &Path,
    directory: &Path,
    filter: &VaultFilter,
    paths: &mut Vec<String>,
) -> Result<(), String> {
    for entry in
        fs::read_dir(directory).map_err(|error| format!("failed to list note folders: {error}"))?
    {
        let entry = entry.map_err(|error| format!("failed to read note folder: {error}"))?;
        let name = entry.file_name().to_string_lossy().to_string();
        if skipped_vault_entry(&name)
            || !entry
                .file_type()
                .map_err(|error| format!("failed to inspect note folder: {error}"))?
                .is_dir()
        {
            continue;
        }
        let path = entry.path();
        let relative = path
            .strip_prefix(root)
            .unwrap_or(&path)
            .to_string_lossy()
            .replace('\\', "/");
        if !filter.visible(&relative, true) {
            continue;
        }
        paths.push(relative);
        collect_directories(root, &path, filter, paths)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn workspace_skips_linked_files_and_directories_on_unix() {
        let dir = tempfile::tempdir().unwrap();
        let vault = QuickNoteVault::open(dir.path().to_owned()).unwrap();
        fs::write(dir.path().join("real.md"), "content").unwrap();
        std::os::unix::fs::symlink("real.md", dir.path().join("alias.md")).unwrap();
        std::os::unix::fs::symlink(".", dir.path().join("loop")).unwrap();
        assert_eq!(vault.note_files().unwrap().len(), 1);
        assert!(vault.directories(false).unwrap().is_empty());
    }

    #[test]
    fn note_round_trip_preserves_leading_blank_lines_and_crlf() {
        let dir = tempfile::tempdir().unwrap();
        let vault = QuickNoteVault::open(dir.path().to_owned()).unwrap();
        for content in ["", "\n", "\n## title\n", "\n\nindented", "\r\nfirst\r\n"] {
            let note = vault
                .create_with_content(NewQuickNote {
                    title: "Copy",
                    parent: "Work",
                    content,
                    syntax: "text/markdown",
                    font_name: "Mono",
                    font_size: 14,
                    line_wrap: true,
                })
                .unwrap();
            assert_eq!(note.content, content);
            assert_eq!(vault.save(&note).unwrap().content, content);
        }
    }

    #[test]
    fn folder_removal_requires_the_exact_existing_non_reserved_directory() {
        let dir = tempfile::tempdir().unwrap();
        let vault = QuickNoteVault::open(dir.path().to_owned()).unwrap();
        for folder in ["Work/A", "Work/AB", "attachments", ".git", "file.md"] {
            fs::create_dir_all(dir.path().join(folder)).unwrap();
        }
        fs::write(dir.path().join("Work/A/a.md"), "body").unwrap();
        for invalid in [
            "",
            ".",
            "../Work",
            "./Work",
            ".git",
            "attachments",
            "Work/",
            "Work/A/a.md",
            "missing",
        ] {
            assert!(vault.delete_folder(invalid).is_err(), "{invalid}");
        }
        assert!(vault.delete_entry("file.md").is_err());
        assert!(vault.create_folder("attachments").is_err());
        assert!(vault.create("lost", "attachments", "", 14, true).is_err());
        vault.delete_folder("Work/A").unwrap();
        assert!(!dir.path().join("Work/A").exists());
        assert!(dir.path().join("Work/AB").is_dir());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_linked_parents_for_creating_exporting_and_removing_entries() {
        let dir = tempfile::tempdir().unwrap();
        let vault = QuickNoteVault::open(dir.path().to_owned()).unwrap();
        fs::create_dir_all(dir.path().join("Work/A")).unwrap();
        fs::write(dir.path().join("Work/A/note.md"), "keep").unwrap();
        std::os::unix::fs::symlink("Work", dir.path().join("link")).unwrap();
        assert!(vault.create("note", "link/new", "", 14, true).is_err());
        assert!(vault.create_folder("link/folder").is_err());
        assert!(vault.read("link/A/note.md").is_err());
        assert!(vault.delete_folder("link/A").is_err());
        assert_eq!(vault.read("Work/A/note.md").unwrap().content, "keep");
        assert!(!dir.path().join("Work/new").exists());
    }

    #[test]
    fn oversized_serialized_notes_never_replace_the_original() {
        let dir = tempfile::tempdir().unwrap();
        let vault = QuickNoteVault::open(dir.path().to_owned()).unwrap();
        fs::write(dir.path().join("old.txt"), "original").unwrap();
        let mut note = vault.read("old.txt").unwrap();
        note.content = "a".repeat(MAX_DOCUMENT_BYTES as usize);
        assert!(vault.save(&note).unwrap_err().contains("20 MiB"));
        assert!(
            vault
                .create_with_content(NewQuickNote {
                    title: "Too large",
                    parent: "new",
                    content: &note.content,
                    syntax: "text/plain",
                    font_name: "",
                    font_size: 14,
                    line_wrap: true,
                })
                .is_err()
        );
        assert!(!dir.path().join("new").exists());
        assert_eq!(vault.read("old.txt").unwrap().content, "original");
    }

    #[test]
    fn relocated_save_preserves_the_source_on_collision_or_invalid_parent() {
        let dir = tempfile::tempdir().unwrap();
        let vault = QuickNoteVault::open(dir.path().to_owned()).unwrap();
        fs::write(dir.path().join("old.txt"), "original").unwrap();
        fs::write(dir.path().join("taken.md"), "existing").unwrap();
        let mut note = vault.read("old.txt").unwrap();
        note.content = "updated".into();
        note.metadata.syntax = "text/markdown".into();
        for target in ["taken.md", "taken.md/child.md"] {
            note.relative_path = target.to_owned();
            assert!(vault.save_from(&note, None).is_err());
            assert!(vault.save_from(&note, Some("old.txt")).is_err());
            assert_eq!(vault.read("old.txt").unwrap().content, "original");
            assert_eq!(vault.read("taken.md").unwrap().content, "existing");
        }
        note.relative_path = "work/new.md".into();
        let saved = vault.save_from(&note, Some("old.txt")).unwrap();
        assert_eq!(saved.content, "updated");
        assert!(!dir.path().join("old.txt").exists());
        assert_eq!(
            vault.read("work/new.md").unwrap().metadata.syntax,
            "text/markdown"
        );
    }

    #[test]
    fn creates_imported_notes_with_syntax_and_collision_suffixes() {
        let directory = tempfile::tempdir().expect("vault directory");
        let vault = QuickNoteVault::open(directory.path().to_path_buf()).expect("vault");
        let create_note = |content| {
            vault.create_with_content(NewQuickNote {
                title: "Outline",
                parent: "",
                content,
                syntax: "text/markdown",
                font_name: "ui-monospace",
                font_size: 14,
                line_wrap: true,
            })
        };
        let first = create_note("# First\n").expect("first note");
        let second = create_note("# Second\n").expect("second note");
        assert_eq!(first.relative_path, "Outline.md");
        assert_eq!(second.relative_path, "Outline (2).md");
        assert_eq!(vault.read(&first.relative_path).expect("read note"), first);
        assert_eq!(second.metadata.syntax, "text/markdown");
        assert_eq!(second.content, "# Second\n");
    }

    #[test]
    fn handles_quoted_yaml_comments_multiline_scalars_and_legacy_values() {
        let raw = "---\r\ntitle: 'Bob''s: #1' # comment\r\nstyle: >-\r\n  blue\r\n  paper\r\nfont_name: 'A # B'\r\nfont_size: 16.7\r\nline_spacing: 1.58\r\nline_wrap: false\r\nextra:\r\n  title: ignored\r\n---\r\nHello\r\nworld";
        let (body, fields) = parse_note(raw, "fallback");
        let mut fields = fields.unwrap();
        assert_eq!(body, "Hello\r\nworld");
        assert_eq!(fields.title, "Bob's: #1");
        assert_eq!(fields.style, "blue paper");
        assert_eq!(fields.font_name, "A # B");
        assert_eq!(fields.font_size, 17);
        assert_eq!(fields.line_spacing, 1.6);
        assert!(!fields.line_wrap);
        for title in ["001", "false", "#name", "quoted \\", "a\tb", "空 白"] {
            fields.title = title.into();
            let encoded = serialize_note(&fields, &body).unwrap();
            let (decoded, metadata) = parse_note(&encoded, "fallback");
            assert_eq!(decoded, body);
            assert_eq!(metadata.unwrap(), fields);
        }
        let (body, fields) = parse_note("---\ntitle: [broken\n---\nkeep", "fallback");
        assert_eq!(fields.unwrap().title, "fallback");
        assert_eq!(body, "keep");
    }

    #[test]
    fn creates_electron_compatible_frontmatter_and_nested_files() {
        let directory = tempfile::tempdir().expect("temp dir");
        let vault = QuickNoteVault::open(directory.path().to_path_buf()).expect("vault");
        vault.create_folder("Work").expect("folder");
        let note = vault
            .create("API ideas", "Work", "PingFang SC", 15, true)
            .expect("create");
        let saved = vault
            .save(&QuickNoteFile {
                content: "# Hello\nneedle".into(),
                ..note
            })
            .expect("save");

        assert_eq!(saved.relative_path, "Work/API ideas.txt");
        assert_eq!(saved.metadata.font_name, "PingFang SC");
        assert_eq!(saved.metadata.font_size, 15);
        assert_eq!(saved.metadata.line_spacing, 1.0);
        let raw = fs::read_to_string(directory.path().join(&saved.relative_path)).expect("raw");
        assert!(raw.contains("font_name: \"PingFang SC\""));
        assert!(raw.contains("font_size: \"15\""));
        assert!(raw.contains("line_spacing: \"1.0\""));
        assert!(!raw.contains("editor_font:"));
        assert!(!raw.contains("line_height:"));
        assert!(raw.lines().all(|line| {
            !line.starts_with("id:") && !line.starts_with("tags:") && !line.starts_with("pinned:")
        }));
        let (legacy_content, legacy) = parse_note(
            "---\ntitle: Old\neditor_font: mono\nline_height: relaxed\n---\nbody",
            "Old",
        );
        let legacy = legacy.expect("legacy");
        assert_eq!(legacy_content, "body");
        assert_eq!(legacy.font_name, "ui-monospace");
        assert_eq!(legacy.line_spacing, 1.6);
        assert_eq!(vault.list().expect("list").len(), 1);
        assert_eq!(vault.list().expect("list")[0].children.len(), 1);
        let copy = vault.duplicate(&saved.relative_path).expect("duplicate");
        assert_eq!(copy.relative_path, "Work/API ideas Copy.txt");
        assert_eq!(copy.metadata.title, "API ideas Copy");
        assert_eq!(copy.content, "# Hello\nneedle");
        assert!(!copy.metadata.pinned);
        let markdown = vault
            .save(&QuickNoteFile {
                relative_path: "Work/Query.md".into(),
                content: "select 1".into(),
                metadata: QuickNoteMetadata {
                    syntax: "text/markdown".into(),
                    title: "Query".into(),
                    pinned: true,
                    tags: vec!["sql".into()],
                    ..saved.metadata.clone()
                },
            })
            .expect("markdown");
        let markdown_copy = vault
            .duplicate(&markdown.relative_path)
            .expect("markdown copy");
        assert_eq!(markdown_copy.relative_path, "Work/Query Copy.md");
        assert!(markdown_copy.metadata.tags.is_empty());
        assert!(!markdown_copy.metadata.pinned);
        let markdown_raw = fs::read_to_string(directory.path().join(&markdown.relative_path))
            .expect("markdown raw");
        assert!(markdown_raw.lines().all(|line| {
            !line.starts_with("id:") && !line.starts_with("tags:") && !line.starts_with("pinned:")
        }));
        let second = vault
            .duplicate(&markdown.relative_path)
            .expect("second copy");
        assert_eq!(second.relative_path, "Work/Query Copy (2).md");
        assert_eq!(second.metadata.title, "Query Copy");
    }

    #[test]
    fn creates_a_plain_text_note_and_keeps_the_raw_title() {
        let directory = tempfile::tempdir().expect("temp dir");
        let vault = QuickNoteVault::open(directory.path().to_path_buf()).expect("vault");
        let note = vault
            .create("  a/b  ", "", "ui-monospace", 14, false)
            .expect("create");
        assert_eq!(note.metadata.title, "a/b");
        assert_eq!(note.relative_path, "a_b.txt");
        assert_eq!(note.metadata.syntax, "text/plain");
        assert!(!note.metadata.line_wrap);
        assert_eq!(
            vault
                .create("   ", "", "ui-monospace", 14, true)
                .unwrap_err(),
            "Invalid title"
        );
        assert_eq!(
            vault
                .create("...", "", "ui-monospace", 14, true)
                .unwrap_err(),
            "Invalid file name"
        );
    }

    #[test]
    fn creates_a_folder_only_when_its_parent_exists() {
        let directory = tempfile::tempdir().expect("temp dir");
        let vault = QuickNoteVault::open(directory.path().to_path_buf()).expect("vault");
        vault.create_folder("Work").expect("work");
        vault.create_folder("Work/Nested").expect("nested");
        assert!(directory.path().join("Work/Nested").is_dir());
        assert_eq!(
            vault.create_folder("Work").unwrap_err(),
            "An entry with that name already exists"
        );
        assert!(vault.create_folder("Missing/Child").is_err());
        assert!(vault.create_folder(".hidden").is_err());
    }

    #[test]
    fn relocates_external_folders_without_overwriting_entries_or_creating_parents() {
        let directory = tempfile::tempdir().expect("temp dir");
        let vault = QuickNoteVault::open(directory.path().to_path_buf()).expect("vault");
        fs::create_dir_all(directory.path().join("Work/Deep")).unwrap();
        fs::write(directory.path().join("Work/Deep/A.md"), "Draft").unwrap();
        vault.create_folder("Inbox").unwrap();
        for target in [
            "Inbox",
            "Work/Deep/New",
            "../Outside",
            "Missing/New",
            ".hidden",
        ] {
            assert!(vault.relocate_folder("Work", target).is_err());
            assert!(directory.path().join("Work/Deep/A.md").is_file());
        }
        assert!(!directory.path().join("Missing").exists());
        vault.relocate_folder("Work", "Inbox/Work").unwrap();
        assert!(!directory.path().join("Work").exists());
        assert_eq!(vault.read("Inbox/Work/Deep/A.md").unwrap().content, "Draft");
        assert!(vault.relocate_folder("Work", "Gone").is_err());
    }

    #[test]
    fn moves_a_note_without_overwriting_an_existing_file() {
        let directory = tempfile::tempdir().expect("temp dir");
        let vault = QuickNoteVault::open(directory.path().to_path_buf()).expect("vault");
        vault.create_folder("Work").expect("work");
        vault.create_folder("Other").expect("other");
        let note = vault
            .create("API ideas", "Work", "ui-monospace", 14, true)
            .expect("create");
        let saved = vault
            .save(&QuickNoteFile {
                content: "keep me".into(),
                ..note
            })
            .expect("save");
        vault
            .create("API ideas", "Other", "ui-monospace", 14, true)
            .expect("collision");
        let moved = vault
            .move_entry(&saved.relative_path, "Other")
            .expect("move");
        assert_eq!(moved, "Other/API ideas (2).txt");
        assert_eq!(vault.read(&moved).expect("read").content, "keep me");
        assert!(vault.move_entry("Other", "Other/nested").is_err());
        vault.create_folder("Archive").expect("archive");
        vault
            .create_folder("Archive/Work")
            .expect("existing folder");
        assert_eq!(
            vault
                .move_entry("Work", "Archive")
                .expect_err("folder collision"),
            "Target folder already contains this entry"
        );
    }

    #[test]
    fn renames_a_note_without_replacing_an_existing_file() {
        let directory = tempfile::tempdir().expect("temp dir");
        let vault = QuickNoteVault::open(directory.path().to_path_buf()).expect("vault");
        vault.create_folder("Work").expect("work");
        let note = vault
            .create("API ideas", "Work", "ui-monospace", 14, true)
            .expect("create");
        let saved = vault
            .save(&QuickNoteFile {
                content: "body".into(),
                metadata: QuickNoteMetadata {
                    syntax: "text/markdown".into(),
                    ..note.metadata
                },
                ..note
            })
            .expect("save");
        vault
            .create("Query", "Work", "ui-monospace", 14, true)
            .expect("existing");
        assert_eq!(
            vault
                .rename_entry(&saved.relative_path, "Query")
                .expect_err("collision"),
            "An entry with that name already exists"
        );
        fs::write(directory.path().join("Work/Taken.md"), "keep this").unwrap();
        assert!(vault.rename_entry(&saved.relative_path, "Taken").is_err());
        assert_eq!(vault.read(&saved.relative_path).unwrap().content, "body");
        assert!(!directory.path().join("Work/Taken.txt").exists());
        assert_eq!(vault.read("Work/Taken.md").unwrap().content, "keep this");
        let renamed = vault
            .rename_entry(&saved.relative_path, "a/b")
            .expect("rename");
        assert_eq!(renamed, "Work/a_b.md");
        let file = vault.read(&renamed).expect("read");
        assert_eq!(file.metadata.title, "a/b");
        assert_eq!(file.content, "body");
    }

    #[test]
    fn reads_legacy_frontmatter() {
        let directory = tempfile::tempdir().expect("temp dir");
        fs::write(
            directory.path().join("Legacy.txt"),
            "---\ntitle: Legacy title\nsyntax: text/markdown\nline_spacing: \"1.6\"\nline_wrap: \"0\"\n---\nlegacy body",
        )
        .expect("write");
        let vault = QuickNoteVault::open(directory.path().to_path_buf()).expect("vault");
        let note = vault.read("Legacy.txt").expect("read");
        assert_eq!(note.content, "legacy body");
        assert_eq!(note.metadata.title, "Legacy title");
        assert_eq!(note.metadata.line_spacing, 1.6);
        assert!(!note.metadata.line_wrap);
    }

    #[test]
    fn stores_image_attachments_outside_the_note_tree() {
        let directory = tempfile::tempdir().expect("temp dir");
        let vault = QuickNoteVault::open(directory.path().to_path_buf()).expect("vault");
        let stored = vault
            .store_attachment(b"\x89PNG\r\n\x1a\n", ".jpeg")
            .expect("store");
        assert!(stored.relative_path.starts_with("attachments/"));
        assert!(stored.relative_path.ends_with(".jpg"));
        assert_eq!(
            stored.markdown,
            format!("![image]({})", stored.relative_path)
        );
        assert_eq!(
            vault.read_attachment(&stored.relative_path).expect("read"),
            b"\x89PNG\r\n\x1a\n"
        );
        assert!(vault.note_files().expect("notes").is_empty());
        assert!(vault.directories(false).expect("folders").is_empty());
        assert!(vault.store_attachment(b"text", ".txt").is_err());
        assert!(vault.read_attachment("../secret.png").is_err());
        assert!(
            vault
                .delete_attachment(&stored.relative_path)
                .expect("delete")
        );
        assert!(!directory.path().join(&stored.relative_path).exists());
    }

    #[test]
    fn rejects_path_traversal() {
        let directory = tempfile::tempdir().expect("temp dir");
        let vault = QuickNoteVault::open(directory.path().to_path_buf()).expect("vault");
        assert!(vault.read("../outside.txt").is_err());
    }
}
