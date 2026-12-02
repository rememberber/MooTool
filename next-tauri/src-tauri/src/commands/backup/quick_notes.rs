use std::{
    fs::{self, File},
    io::{self, Read},
    path::Path,
};

use crate::{
    commands::quick_note_files::IMPORT_MARKER,
    contracts::backup::QuickNoteBackup,
    repositories::quick_note_vault::{
        MAX_ATTACHMENT_BYTES, is_note_file, normalize_attachment_path, normalize_entry,
    },
};

const MAX_NOTE_FILE_BYTES: u64 = 21 * 1024 * 1024;
const MAX_ENTRIES: usize = 100_000;
pub(super) const DIRECTORY: &str = "quick-notes";

pub(super) fn export(source: &Path, destination: &Path) -> Result<QuickNoteBackup, String> {
    let source = match source.canonicalize() {
        Ok(source) => source,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            create_directory(destination)?;
            return Ok(QuickNoteBackup::default());
        }
        Err(error) => {
            return Err(format!(
                "failed to resolve the Quick Note directory: {error}"
            ));
        }
    };
    if destination.starts_with(&source) {
        return Err(
            "backup destination cannot be inside the configured Quick Note directory".into(),
        );
    }
    copy_tree(&source, destination, false)
}

pub(super) fn stage_restore(
    source: &Path,
    destination: &Path,
    expected: QuickNoteBackup,
) -> Result<(), String> {
    if copy_tree(source, destination, true)? != expected {
        return Err("backup Quick Note manifest does not match the files and folders".into());
    }
    if expected.note_count > 0 {
        let marker = destination.join(IMPORT_MARKER);
        if !marker.exists() {
            // A raw file snapshot takes precedence over legacy SQLite mirrors.
            fs::write(marker, b"imported\n")
                .map_err(|error| format!("failed to mark restored Quick Notes: {error}"))?;
        }
    }
    Ok(())
}

fn copy_tree(source: &Path, destination: &Path, strict: bool) -> Result<QuickNoteBackup, String> {
    let metadata = source
        .symlink_metadata()
        .map_err(|error| format!("Quick Note backup directory is unavailable: {error}"))?;
    if !metadata.is_dir() {
        return Err("Quick Note backup must be a regular directory".into());
    }
    create_directory(destination)?;
    let mut counts = QuickNoteBackup::default();
    let mut pending = vec![(source.to_path_buf(), 0)];
    while let Some((directory, depth)) = pending.pop() {
        if depth > 32 {
            return Err("Quick Note backup nesting exceeds 32 levels".into());
        }
        for entry in fs::read_dir(directory)
            .map_err(|error| format!("failed to list Quick Note backup entries: {error}"))?
        {
            let entry = entry
                .map_err(|error| format!("failed to read Quick Note backup entry: {error}"))?;
            let path = entry.path();
            let relative = path
                .strip_prefix(source)
                .map_err(|_| "Quick Note backup entry escaped its directory".to_string())?;
            let entry_type = entry
                .file_type()
                .map_err(|error| format!("failed to inspect Quick Note backup entry: {error}"))?;
            let portable = relative
                .iter()
                .map(|part| part.to_str())
                .collect::<Option<Vec<_>>>()
                .map(|parts| parts.join("/"));
            let entry_kind = portable
                .as_deref()
                .and_then(|path| entry_kind(path, entry_type));
            let target = destination.join(relative);
            match entry_kind {
                Some(EntryKind::Folder) => {
                    create_directory(&target)?;
                    counts.directory_count += 1;
                    pending.push((path, depth + 1));
                }
                Some(EntryKind::File(max_bytes)) => {
                    copy_file(&path, &target, max_bytes)?;
                    counts.file_count += 1;
                }
                Some(EntryKind::Note) => {
                    copy_file(&path, &target, MAX_NOTE_FILE_BYTES)?;
                    counts.file_count += 1;
                    counts.note_count += 1;
                }
                None if strict => return Err("backup contains an invalid Quick Note entry".into()),
                None => continue,
            }
            if counts.directory_count + counts.file_count > MAX_ENTRIES {
                return Err("Quick Note backup contains more than 100000 entries".into());
            }
        }
    }
    Ok(counts)
}

enum EntryKind {
    Folder,
    File(u64),
    Note,
}

fn entry_kind(path: &str, entry_type: fs::FileType) -> Option<EntryKind> {
    if path
        .chars()
        .any(|value| value.is_control() || matches!(value, ':' | '\\'))
    {
        return None;
    }
    if entry_type.is_file() && matches!(path, IMPORT_MARKER | ".gitignore") {
        return Some(EntryKind::File(MAX_NOTE_FILE_BYTES));
    }
    if normalize_entry(path).ok().as_deref() != Some(path) {
        return None;
    }
    if path.starts_with("attachments/") {
        return (entry_type.is_file() && normalize_attachment_path(path).is_ok())
            .then_some(EntryKind::File(MAX_ATTACHMENT_BYTES));
    }
    if path.split('/').skip(1).any(|part| part == "attachments") {
        return None;
    }
    if entry_type.is_dir() {
        Some(EntryKind::Folder)
    } else if entry_type.is_file() && path != "attachments" && is_note_file(path) {
        Some(EntryKind::Note)
    } else {
        None
    }
}

fn create_directory(path: &Path) -> Result<(), String> {
    fs::create_dir(path)
        .map_err(|error| format!("failed to create Quick Note backup directory: {error}"))
}

fn copy_file(source: &Path, target: &Path, max_bytes: u64) -> Result<(), String> {
    let metadata = source
        .symlink_metadata()
        .map_err(|error| format!("failed to inspect Quick Note backup file: {error}"))?;
    if !metadata.is_file() || metadata.len() > max_bytes {
        return Err("Quick Note backup contains an invalid or oversized file".into());
    }
    let input = File::open(source)
        .map_err(|error| format!("failed to read Quick Note backup file: {error}"))?;
    let mut output = File::create_new(target)
        .map_err(|error| format!("failed to create Quick Note backup file: {error}"))?;
    let copied = io::copy(&mut input.take(max_bytes + 1), &mut output)
        .map_err(|error| format!("failed to copy Quick Note backup file: {error}"))?;
    if copied > max_bytes {
        return Err("Quick Note backup contains an oversized file".into());
    }
    Ok(())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    #[test]
    fn excludes_linked_notes_and_rejects_them_on_restore() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().canonicalize().unwrap();
        let notes = root.join("notes");
        fs::create_dir(&notes).unwrap();
        fs::write(root.join("outside.md"), "outside").unwrap();
        symlink(root.join("outside.md"), notes.join("linked.md")).unwrap();
        assert!(export(&notes, &notes.join("nested-backup")).is_err());
        let backup = root.join("backup");
        let expected = export(&notes, &backup).unwrap();
        assert_eq!(expected, QuickNoteBackup::default());
        assert!(!backup.join("linked.md").exists());
        symlink(root.join("outside.md"), backup.join("linked.md")).unwrap();
        assert!(stage_restore(&backup, &root.join("restored"), expected).is_err());
        assert_eq!(
            fs::read_to_string(root.join("outside.md")).unwrap(),
            "outside"
        );
    }
}
