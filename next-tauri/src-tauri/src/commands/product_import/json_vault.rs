use std::{
    collections::HashSet,
    fs::{self, File, FileTimes, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use rusqlite::Connection;
use unicode_normalization::UnicodeNormalization;

use crate::{
    contracts::product_import::ProductImportSource,
    repositories::vault::{MAX_DOCUMENT_BYTES, MAX_SCAN_DEPTH, normalize_relative_entry_path},
};

use super::{
    MAX_FILES, MAX_TOTAL_FILE_BYTES, SourceFile, import_folder_name, publish_import_folder,
    table_exists, truncate_utf8_bytes,
};

pub(super) struct DatabaseDocument {
    id: i64,
    relative: PathBuf,
    bytes: u64,
    modified: Option<SystemTime>,
}

#[derive(Default)]
pub(super) struct VaultSource {
    pub files: Vec<SourceFile>,
    pub folders: Vec<PathBuf>,
    pub database_documents: Vec<DatabaseDocument>,
    file_bytes: u64,
}

impl VaultSource {
    pub fn is_empty(&self) -> bool {
        !self.has_files() && self.database_documents.is_empty()
    }

    pub fn has_files(&self) -> bool {
        !self.files.is_empty() || !self.folders.is_empty()
    }

    pub fn scan_java_database(&mut self, source: &Connection) -> Result<(), String> {
        if !table_exists(source, "t_json_beauty")? {
            return Ok(());
        }
        let mut used = self
            .files
            .iter()
            .map(|file| file.relative.as_path())
            .chain(self.folders.iter().map(PathBuf::as_path))
            .filter(|path| path.components().count() == 1)
            .map(|path| file_name_key(&path.to_string_lossy()))
            .collect::<HashSet<_>>();
        let mut statement = source
            .prepare(
                "SELECT id, COALESCE(name, ''), LENGTH(CAST(COALESCE(content, '') AS BLOB)),
                        COALESCE(unixepoch(modified_time, 'utc'), unixepoch(create_time, 'utc'))
                 FROM t_json_beauty ORDER BY id",
            )
            .map_err(database_error)?;
        let mut rows = statement.query([]).map_err(database_error)?;
        let mut total_bytes = self.file_bytes;
        while let Some(row) = rows.next().map_err(database_error)? {
            let id = row.get(0).map_err(database_error)?;
            let title: String = row.get(1).map_err(database_error)?;
            let bytes = u64::try_from(row.get::<_, i64>(2).map_err(database_error)?)
                .map_err(|_| "invalid Java JSON document size")?;
            if bytes > MAX_DOCUMENT_BYTES {
                return Err(format!("Java JSON database entry exceeds 20 MiB: {title}"));
            }
            total_bytes += bytes;
            if total_bytes > MAX_TOTAL_FILE_BYTES
                || self.files.len() + self.folders.len() + self.database_documents.len()
                    >= MAX_FILES
            {
                return Err("JSON Vault source exceeds the import size or count limit".into());
            }
            let modified = row
                .get::<_, Option<i64>>(3)
                .map_err(database_error)?
                .and_then(|seconds| {
                    let offset = Duration::from_secs(seconds.unsigned_abs());
                    if seconds < 0 {
                        UNIX_EPOCH.checked_sub(offset)
                    } else {
                        UNIX_EPOCH.checked_add(offset)
                    }
                });
            self.database_documents.push(DatabaseDocument {
                id,
                relative: unique_database_name(&mut used, &title, id)?,
                bytes,
                modified,
            });
        }
        Ok(())
    }
}

pub(super) fn scan(root: &Path, product: ProductImportSource) -> Result<VaultSource, String> {
    let mut source = VaultSource::default();
    match root.symlink_metadata() {
        Ok(metadata) if metadata.is_dir() => {}
        Ok(_) => return Err("JSON Vault source must be a regular directory".into()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(source),
        Err(error) => return Err(io_error(error)),
    }

    let mut pending = vec![(root.to_path_buf(), 0)];
    let mut bytes = 0;
    while let Some((directory, depth)) = pending.pop() {
        // The import folder adds one level to the source tree.
        if depth >= MAX_SCAN_DEPTH {
            return Err("JSON Vault import would exceed 32 directory levels".into());
        }
        for entry in fs::read_dir(&directory).map_err(io_error)? {
            let entry = entry.map_err(io_error)?;
            let name = entry.file_name();
            let kind = entry.file_type().map_err(io_error)?;
            if name.to_string_lossy().starts_with('.') || kind.is_symlink() {
                continue;
            }
            let path = entry.path();
            let json_file = kind.is_file()
                && path
                    .extension()
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("json"));
            if !kind.is_dir() && !json_file {
                continue;
            }
            let relative = path
                .strip_prefix(root)
                .map_err(|_| "invalid JSON Vault source path")?;
            let import_path = Path::new(import_folder_name(product)).join(relative);
            normalize_relative_entry_path(
                import_path
                    .to_str()
                    .ok_or("JSON Vault import paths must use UTF-8")?,
            )?;
            if kind.is_dir() {
                source.folders.push(relative.to_path_buf());
                pending.push((path, depth + 1));
            } else {
                let size = entry.metadata().map_err(io_error)?.len();
                if size > MAX_DOCUMENT_BYTES {
                    return Err(format!(
                        "JSON Vault source file exceeds 20 MiB: {}",
                        relative.display()
                    ));
                }
                bytes += size;
                source.files.push(SourceFile {
                    relative: relative.to_path_buf(),
                    source: path,
                });
            }
            if bytes > MAX_TOTAL_FILE_BYTES || source.files.len() + source.folders.len() > MAX_FILES
            {
                return Err("JSON Vault source exceeds the import size or count limit".into());
            }
        }
    }
    source
        .files
        .sort_by(|left, right| left.relative.cmp(&right.relative));
    source.folders.sort();
    source.file_bytes = bytes;
    Ok(source)
}

pub(super) fn install(
    destination: &Path,
    source: &VaultSource,
    product: ProductImportSource,
    database: Option<&Connection>,
) -> Result<PathBuf, String> {
    let staging = tempfile::Builder::new()
        .prefix(".mootool-json-import-")
        .tempdir_in(destination)
        .map_err(io_error)?;
    for folder in &source.folders {
        fs::create_dir(staging.path().join(folder)).map_err(io_error)?;
    }
    for file in &source.files {
        let metadata = file.source.symlink_metadata().map_err(io_error)?;
        if !metadata.is_file() || metadata.len() > MAX_DOCUMENT_BYTES {
            return Err(format!(
                "JSON Vault source file changed: {}",
                file.relative.display()
            ));
        }
        let mut bytes = Vec::with_capacity(metadata.len() as usize);
        File::open(&file.source)
            .map_err(io_error)?
            .take(MAX_DOCUMENT_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(io_error)?;
        if bytes.len() as u64 != metadata.len() {
            return Err(format!(
                "JSON Vault source file changed: {}",
                file.relative.display()
            ));
        }
        write_document(
            staging.path(),
            &file.relative,
            &bytes,
            metadata.modified().ok(),
        )?;
    }
    if !source.database_documents.is_empty() {
        let database = database.ok_or("Java JSON source database is unavailable")?;
        let mut read = database
            .prepare("SELECT CAST(COALESCE(content, '') AS BLOB) FROM t_json_beauty WHERE id = ?1")
            .map_err(database_error)?;
        for document in &source.database_documents {
            let bytes: Vec<u8> = read
                .query_row([document.id], |row| row.get(0))
                .map_err(database_error)?;
            if bytes.len() as u64 != document.bytes {
                return Err(format!(
                    "Java JSON source entry changed: {}",
                    document.relative.display()
                ));
            }
            write_document(
                staging.path(),
                &document.relative,
                &bytes,
                document.modified,
            )?;
        }
    }
    publish_import_folder(staging.path(), destination, product)
}

fn write_document(
    root: &Path,
    relative: &Path,
    bytes: &[u8],
    modified: Option<SystemTime>,
) -> Result<(), String> {
    std::str::from_utf8(bytes).map_err(|_| {
        format!(
            "JSON Vault source file must use UTF-8: {}",
            relative.display()
        )
    })?;
    let mut target = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(root.join(relative))
        .map_err(io_error)?;
    target.write_all(bytes).map_err(io_error)?;
    if let Some(modified) = modified {
        target
            .set_times(FileTimes::new().set_modified(modified))
            .map_err(io_error)?;
    }
    Ok(())
}

fn unique_database_name(
    used: &mut HashSet<String>,
    title: &str,
    id: i64,
) -> Result<PathBuf, String> {
    let sanitized = title
        .trim()
        .chars()
        .map(|ch| {
            if ch.is_control() || matches!(ch, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
            {
                '_'
            } else {
                ch
            }
        })
        .collect::<String>();
    let sanitized = sanitized
        .trim_start_matches(|ch: char| ch == '.' || ch.is_whitespace())
        .trim_end_matches(|ch: char| ch == '.' || ch.is_whitespace());
    let stem = match sanitized.get(sanitized.len().saturating_sub(5)..) {
        Some(extension) if extension.eq_ignore_ascii_case(".json") => {
            &sanitized[..sanitized.len() - 5]
        }
        _ => sanitized,
    };
    let mut stem = truncate_utf8_bytes(stem.trim_end_matches([' ', '.']), 180);
    if stem.is_empty() {
        stem = format!("Legacy JSON {id}");
    }
    let device = stem
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    if matches!(device.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || matches!(
            device.as_bytes(),
            [b'C', b'O', b'M', b'1'..=b'9'] | [b'L', b'P', b'T', b'1'..=b'9']
        )
    {
        stem.insert(0, '_');
    }
    for index in 0..=MAX_FILES {
        let name = match index {
            0 => format!("{stem}.json"),
            1 => format!("{stem} (Legacy).json"),
            _ => format!("{stem} (Legacy {index}).json"),
        };
        if used.insert(file_name_key(&name)) {
            return Ok(PathBuf::from(name));
        }
    }
    Err("failed to allocate a Java JSON import filename".into())
}

fn file_name_key(name: &str) -> String {
    name.nfc().flat_map(char::to_lowercase).collect()
}

fn database_error(error: rusqlite::Error) -> String {
    format!("Java JSON import could not read the source database: {error}")
}

fn io_error(error: io::Error) -> String {
    format!("JSON Vault import could not access the filesystem: {error}")
}
