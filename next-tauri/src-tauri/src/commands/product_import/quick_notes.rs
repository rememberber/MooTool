use std::{
    collections::HashMap,
    fs::{self, File, FileTimes},
    io::{self, Read, Write},
    path::{Path, PathBuf},
};

use crate::{
    commands::quick_note_files::remap_attachment_references,
    contracts::{local_data::QuickNote, product_import::ProductImportSource},
    repositories::quick_note_vault::{
        MAX_ATTACHMENT_BYTES, NewQuickNote, QuickNoteVault, is_note_file,
        normalize_attachment_path, normalize_entry, split_frontmatter,
    },
};

use super::{MAX_FILES, MAX_TOTAL_FILE_BYTES, SourceFile};

const MAX_NOTE_BYTES: u64 = 21 * 1024 * 1024;

#[derive(Default)]
pub(super) struct NotesSource {
    pub notes: Vec<SourceFile>,
    pub folders: Vec<PathBuf>,
    pub attachments: Vec<SourceFile>,
}

impl NotesSource {
    pub fn is_empty(&self) -> bool {
        self.notes.is_empty() && self.folders.is_empty() && self.attachments.is_empty()
    }
}

pub(super) fn scan(root: &Path) -> Result<NotesSource, String> {
    let mut source = NotesSource::default();
    match root.symlink_metadata() {
        Ok(metadata) if metadata.is_dir() => {}
        Ok(_) => return Err("Quick Note source must be a regular directory".into()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(source),
        Err(error) => return Err(format!("failed to inspect Quick Note source: {error}")),
    }
    let mut pending = vec![(root.to_path_buf(), 0)];
    let mut bytes = 0;
    while let Some((directory, depth)) = pending.pop() {
        if depth > 32 {
            return Err("Quick Note source nesting exceeds 32 levels".into());
        }
        for entry in fs::read_dir(&directory).map_err(io_error)? {
            let entry = entry.map_err(io_error)?;
            let path = entry.path();
            let relative = path
                .strip_prefix(root)
                .map_err(|_| "invalid Quick Note source path")?;
            let relative_name = portable_path(relative)?;
            let kind = entry.file_type().map_err(io_error)?;
            if kind.is_symlink() || normalize_entry(&relative_name).is_err() {
                continue;
            }
            if relative_name == "attachments" {
                if kind.is_dir() {
                    pending.push((path, depth + 1));
                }
                continue;
            }
            if relative_name.starts_with("attachments/") {
                if kind.is_file() && normalize_attachment_path(&relative_name).is_ok() {
                    bytes += check_file_size(&path, MAX_ATTACHMENT_BYTES)?;
                    source.attachments.push(SourceFile {
                        relative: relative.to_path_buf(),
                        source: path,
                    });
                }
            } else if kind.is_dir() && entry.file_name() != "attachments" {
                source.folders.push(relative.to_path_buf());
                pending.push((path, depth + 1));
            } else if kind.is_file()
                && (is_note_file(&relative_name) || is_text_extension(relative))
            {
                bytes += check_file_size(&path, MAX_NOTE_BYTES)?;
                source.notes.push(SourceFile {
                    relative: relative.to_path_buf(),
                    source: path,
                });
            }
            if bytes > MAX_TOTAL_FILE_BYTES
                || source.notes.len() + source.folders.len() + source.attachments.len() > MAX_FILES
            {
                return Err("Quick Note source exceeds the import size or count limit".into());
            }
        }
    }
    source
        .notes
        .sort_by(|left, right| left.relative.cmp(&right.relative));
    source.folders.sort();
    source
        .attachments
        .sort_by(|left, right| left.relative.cmp(&right.relative));
    Ok(source)
}

pub(super) fn was_legacy_note(file: &SourceFile) -> bool {
    file.relative
        .extension()
        .and_then(|value| value.to_str())
        .is_some_and(|extension| {
            ["txt", "md", "text"]
                .iter()
                .any(|candidate| extension.eq_ignore_ascii_case(candidate))
        })
}

#[derive(Default)]
pub(super) struct InstalledNotes {
    pub directory: Option<PathBuf>,
    created_attachments: Vec<PathBuf>,
}

impl InstalledNotes {
    pub fn cleanup(&self) {
        if let Some(directory) = &self.directory {
            let _ = fs::remove_dir_all(directory);
        }
        for attachment in &self.created_attachments {
            let _ = fs::remove_file(attachment);
        }
    }
}

pub(super) fn install(
    destination: &Path,
    source: &NotesSource,
    database_notes: &[QuickNote],
    product: ProductImportSource,
) -> Result<InstalledNotes, String> {
    let mut installed = InstalledNotes::default();
    if source.is_empty() && database_notes.is_empty() {
        return Ok(installed);
    }
    let prepared = (|| {
        fs::create_dir_all(destination).map_err(io_error)?;
        let staging = tempfile::Builder::new()
            .prefix(".mootool-note-import-")
            .tempdir_in(destination)
            .map_err(io_error)?;
        for folder in &source.folders {
            fs::create_dir_all(staging.path().join(folder)).map_err(io_error)?;
        }
        let mut mapped = HashMap::new();
        if !source.attachments.is_empty() {
            prepare_attachment_directory(destination)?;
            for file in &source.attachments {
                let bytes = read_source(&file.source, MAX_ATTACHMENT_BYTES)?;
                let relative = portable_path(&file.relative)?;
                let (next, created) = install_attachment(destination, &file.relative, &bytes)?;
                if let Some(path) = created {
                    installed.created_attachments.push(path);
                }
                if relative != next {
                    mapped.insert(relative, next);
                }
            }
        }
        for file in &source.notes {
            let bytes = read_source(&file.source, MAX_NOTE_BYTES)?;
            let raw = String::from_utf8(bytes)
                .map_err(|_| format!("Quick Note is not UTF-8: {}", file.relative.display()))?;
            let content = split_frontmatter(&raw).map_or(raw.as_str(), |(_, body)| body);
            let text = if mapped.is_empty() {
                raw
            } else {
                let prefix = &raw[..raw.len() - content.len()];
                format!("{prefix}{}", remap_attachment_references(content, &mapped))
            };
            let imported = write_note(staging.path(), &file.relative, text.as_bytes())?;
            if let Ok(modified) = file
                .source
                .symlink_metadata()
                .and_then(|metadata| metadata.modified())
            {
                imported
                    .set_times(FileTimes::new().set_modified(modified))
                    .map_err(io_error)?;
            }
        }
        let vault = QuickNoteVault::open(staging.path().to_path_buf())?;
        for note in database_notes {
            let title: String = note
                .title
                .chars()
                .filter(|value| !value.is_control())
                .take(180)
                .collect();
            let title = title.trim();
            let title = if title.is_empty() {
                "Imported note"
            } else {
                title
            };
            let content = remap_attachment_references(&note.content, &mapped);
            vault.create_with_content(NewQuickNote {
                title,
                content: &content,
                parent: "",
                syntax: "text/markdown",
                font_name: &note.font_name,
                font_size: note.font_size,
                line_wrap: note.line_wrapping,
            })?;
        }
        let name = match product {
            ProductImportSource::NextElectron => "Imported Next Electron",
            ProductImportSource::Java => "Imported MooTool Java",
        };
        let directory = reserve_import_folder(destination, name)?;
        installed.directory = Some(directory.clone());
        for entry in fs::read_dir(staging.path()).map_err(io_error)? {
            let entry = entry.map_err(io_error)?;
            fs::rename(entry.path(), directory.join(entry.file_name())).map_err(io_error)?;
        }
        Ok::<_, String>(())
    })();
    if let Err(error) = prepared {
        installed.cleanup();
        return Err(error);
    }
    Ok(installed)
}

fn prepare_attachment_directory(root: &Path) -> Result<(), String> {
    let directory = root.join("attachments");
    match fs::create_dir(&directory) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
            if directory.symlink_metadata().map_err(io_error)?.is_dir() {
                Ok(())
            } else {
                Err("Quick Note attachment destination must be a regular directory".into())
            }
        }
        Err(error) => Err(io_error(error)),
    }
}

fn install_attachment(
    root: &Path,
    relative: &Path,
    bytes: &[u8],
) -> Result<(String, Option<PathBuf>), String> {
    let target = root.join(relative);
    let mut temp = tempfile::NamedTempFile::new_in(root.join("attachments")).map_err(io_error)?;
    temp.write_all(bytes).map_err(io_error)?;
    for suffix in 1..10_000 {
        let candidate = numbered_path(&target, suffix);
        match temp.persist_noclobber(&candidate) {
            Ok(_) => {
                return Ok((
                    portable_path(
                        candidate
                            .strip_prefix(root)
                            .map_err(|_| "invalid attachment destination")?,
                    )?,
                    Some(candidate),
                ));
            }
            Err(error) if error.error.kind() == io::ErrorKind::AlreadyExists => {
                temp = error.file;
                let same = candidate.symlink_metadata().is_ok_and(|metadata| {
                    metadata.is_file() && metadata.len() == bytes.len() as u64
                }) && read_source(&candidate, MAX_ATTACHMENT_BYTES)
                    .is_ok_and(|existing| existing == bytes);
                if same {
                    return Ok((
                        portable_path(
                            candidate
                                .strip_prefix(root)
                                .map_err(|_| "invalid attachment destination")?,
                        )?,
                        None,
                    ));
                }
            }
            Err(error) => return Err(io_error(error.error)),
        }
    }
    Err("could not allocate a Quick Note attachment name".into())
}

fn write_note(root: &Path, relative: &Path, bytes: &[u8]) -> Result<File, String> {
    let mut target = root.join(relative);
    if is_text_extension(relative) {
        target.set_extension("txt");
    }
    for suffix in 1..10_000 {
        match File::create_new(numbered_path(&target, suffix)) {
            Ok(mut output) => {
                output.write_all(bytes).map_err(io_error)?;
                return Ok(output);
            }
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(io_error(error)),
        }
    }
    Err("could not allocate a Quick Note file name".into())
}

fn reserve_import_folder(root: &Path, name: &str) -> Result<PathBuf, String> {
    let preferred = root.join(name);
    for suffix in 1..10_000 {
        let path = numbered_path(&preferred, suffix);
        match fs::create_dir(&path) {
            Ok(()) => return Ok(path),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(io_error(error)),
        }
    }
    Err("could not allocate a Quick Note import folder".into())
}

fn numbered_path(path: &Path, suffix: usize) -> PathBuf {
    if suffix == 1 {
        return path.to_path_buf();
    }
    let stem = path
        .file_stem()
        .expect("validated filename")
        .to_string_lossy();
    let base = format!("{stem}-{suffix}");
    path.with_file_name(match path.extension() {
        Some(extension) => format!("{base}.{}", extension.to_string_lossy()),
        None => base,
    })
}

fn is_text_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("text"))
}

fn portable_path(path: &Path) -> Result<String, String> {
    let components = path
        .iter()
        .map(|value| value.to_str())
        .collect::<Option<Vec<_>>>()
        .ok_or("Quick Note paths must be valid UTF-8")?;
    if components
        .iter()
        .any(|value| value.contains(['\\', ':']) || value.chars().any(char::is_control))
    {
        return Err("Quick Note path contains unsupported characters".into());
    }
    Ok(components.join("/"))
}

fn check_file_size(path: &Path, max: u64) -> Result<u64, String> {
    let metadata = path.symlink_metadata().map_err(io_error)?;
    if !metadata.is_file() || metadata.len() > max {
        return Err(format!(
            "Quick Note source is not a regular file or is too large: {}",
            path.display()
        ));
    }
    Ok(metadata.len())
}

fn read_source(path: &Path, max: u64) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::with_capacity(check_file_size(path, max)? as usize);
    File::open(path)
        .and_then(|file| file.take(max + 1).read_to_end(&mut bytes))
        .map_err(io_error)?;
    if bytes.len() as u64 > max {
        return Err(format!(
            "Quick Note source file is too large: {}",
            path.display()
        ));
    }
    Ok(bytes)
}

fn io_error(error: io::Error) -> String {
    format!("Quick Note import failed: {error}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn installs_electron_notes_into_the_active_vault_and_preserves_existing_images() {
        let source = tempfile::tempdir().unwrap();
        let source = source.path().join("quick-notes");
        for path in ["Team/Empty", "attachments", ".git"] {
            fs::create_dir_all(source.join(path)).unwrap();
        }
        let prefix = "---\r\ntitle: Release notes\r\nsyntax: text/markdown\r\nfont_size: \"17\"\r\nfont_name: Georgia\r\nstyle: custom\r\nmodified_at: 2025-03-04T10:00:00.000Z\r\n---\r\n";
        let body = "![diagram](attachments/diagram.png)\n<img src=\"attachments/diagram.png\">\nKeep attachments/diagram.png in prose.";
        let markdown = format!("{prefix}{body}");
        fs::write(source.join("Team/Release.MD"), &markdown).unwrap();
        fs::write(source.join("Team/data.json"), "{}").unwrap();
        fs::write(source.join("Team/Blank.txt"), "").unwrap();
        fs::write(source.join("attachments/diagram.png"), b"source diagram").unwrap();
        fs::write(source.join("attachments/shared.png"), b"same image").unwrap();
        fs::write(source.join(".git/notes.txt"), "private Git metadata").unwrap();

        let destination = tempfile::tempdir().unwrap();
        fs::create_dir(destination.path().join("Imported Next Electron")).unwrap();
        fs::create_dir(destination.path().join("attachments")).unwrap();
        fs::write(
            destination.path().join("attachments/diagram.png"),
            b"existing diagram",
        )
        .unwrap();
        fs::write(
            destination.path().join("attachments/shared.png"),
            b"same image",
        )
        .unwrap();
        fs::write(destination.path().join("Local.txt"), "local note").unwrap();

        let records = scan(&source).unwrap();
        assert_eq!(
            (
                records.notes.len(),
                records.folders.len(),
                records.attachments.len()
            ),
            (3, 2, 2)
        );
        let installed = install(
            destination.path(),
            &records,
            &[],
            ProductImportSource::NextElectron,
        )
        .unwrap();
        assert_eq!(
            installed.directory.as_deref(),
            Some(
                destination
                    .path()
                    .join("Imported Next Electron-2")
                    .as_path()
            )
        );
        let vault = QuickNoteVault::open(destination.path().to_path_buf()).unwrap();
        let note_path = "Imported Next Electron-2/Team/Release.MD";
        let note = vault.read(note_path).unwrap();
        assert_eq!(note.metadata.title, "Release notes");
        assert_eq!(note.metadata.font_name, "Georgia");
        assert_eq!(note.metadata.font_size, 17);
        assert_eq!(note.metadata.modified_at, "2025-03-04T10:00:00.000Z");
        assert_eq!(
            note.content,
            "![diagram](attachments/diagram-2.png)\n<img src=\"attachments/diagram-2.png\">\nKeep attachments/diagram.png in prose."
        );
        assert!(
            fs::read_to_string(destination.path().join(note_path))
                .unwrap()
                .starts_with(prefix)
        );
        assert_eq!(
            vault.read_attachment("attachments/diagram-2.png").unwrap(),
            b"source diagram"
        );
        assert_eq!(
            vault.read_attachment("attachments/diagram.png").unwrap(),
            b"existing diagram"
        );
        assert_eq!(
            vault.read_attachment("attachments/shared.png").unwrap(),
            b"same image"
        );
        assert_eq!(vault.read("Local.txt").unwrap().content, "local note");
        assert!(
            vault
                .directories()
                .unwrap()
                .contains(&"Imported Next Electron-2/Team/Empty".into())
        );
        let json_path = "Imported Next Electron-2/Team/data.json";
        let json = vault.read(json_path).unwrap();
        assert_eq!(json.metadata.syntax, "application/json");
        assert_eq!(json, vault.read(json_path).unwrap());
        assert!(
            vault
                .read("Imported Next Electron-2/Team/Blank.txt")
                .unwrap()
                .content
                .is_empty()
        );
        assert_eq!(
            fs::read_to_string(source.join("Team/Release.MD")).unwrap(),
            markdown
        );

        installed.cleanup();
        assert!(!destination.path().join(note_path).exists());
        assert!(
            !destination
                .path()
                .join("attachments/diagram-2.png")
                .exists()
        );
        assert!(destination.path().join("Imported Next Electron").is_dir());
        assert_eq!(
            vault.read_attachment("attachments/shared.png").unwrap(),
            b"same image"
        );
    }

    #[test]
    fn rolls_back_copied_attachments_when_an_imported_note_cannot_be_read() {
        let source = tempfile::tempdir().unwrap();
        fs::create_dir(source.path().join("attachments")).unwrap();
        fs::write(source.path().join("attachments/test.png"), b"source image").unwrap();
        fs::write(source.path().join("broken.md"), [255]).unwrap();
        let destination = tempfile::tempdir().unwrap();
        let records = scan(source.path()).unwrap();
        assert!(
            install(
                destination.path(),
                &records,
                &[],
                ProductImportSource::NextElectron
            )
            .is_err()
        );
        assert!(!destination.path().join("attachments/test.png").exists());
        assert!(!destination.path().join("Imported Next Electron").exists());
    }
}
