use std::{fs, path::Path};

use crate::repositories::vault::{
    MAX_DOCUMENT_BYTES, MAX_SCAN_DEPTH, MAX_VAULT_FILES, normalize_relative_entry_path,
};

use super::copy_regular_file;

// Keep the raw Vault tree independent of the visible files filter and editor.
// Empty folders, ignored documents and nested ignore rules belong to the user.
pub(super) fn copy_tree(
    source: &Path,
    destination: &Path,
    restoring: bool,
) -> Result<usize, String> {
    if !source.symlink_metadata().is_ok_and(|m| m.is_dir()) {
        return Err("JSON Vault must be a regular directory".into());
    }
    if destination.starts_with(source) {
        return Err("backup destination cannot be inside the configured JSON Vault".into());
    }
    fs::create_dir(destination).map_err(|e| format!("failed to create backup Vault: {e}"))?;
    let mut count = 0;
    let mut folders = 0;
    let mut pending = vec![(source.to_path_buf(), 0)];
    while let Some((directory, depth)) = pending.pop() {
        if depth > MAX_SCAN_DEPTH {
            return Err("backup Vault exceeds the nesting limit".into());
        }
        for entry in
            fs::read_dir(directory).map_err(|e| format!("cannot read backup Vault: {e}"))?
        {
            let entry = entry.map_err(|e| e.to_string())?;
            let path = entry.path();
            let kind = entry.file_type().map_err(|e| e.to_string())?;
            let ignore = entry.file_name() == ".gitignore";
            let json = path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("json"));
            if entry.file_name().eq_ignore_ascii_case(".git")
                || !(kind.is_dir() || kind.is_file() && (json || ignore))
            {
                if restoring {
                    return Err("backup contains an invalid JSON Vault entry".into());
                }
                continue;
            }
            let relative = path.strip_prefix(source).map_err(|e| e.to_string())?;
            let name = relative
                .to_str()
                .ok_or("non-UTF-8 JSON Vault path")?
                .replace(std::path::MAIN_SEPARATOR, "/");
            if name
                .chars()
                .any(|c| c.is_control() || matches!(c, ':' | '\\'))
            {
                return Err(format!("invalid JSON Vault backup path: {name}"));
            }
            let target = destination.join(normalize_relative_entry_path(&name)?);
            if kind.is_dir() {
                folders += 1;
                if folders > MAX_VAULT_FILES {
                    return Err("backup Vault exceeds the directory limit".into());
                }
                fs::create_dir(target).map_err(|e| format!("failed to copy Vault folder: {e}"))?;
                pending.push((path, depth + 1));
            } else {
                if json {
                    count += 1;
                    if count > MAX_VAULT_FILES {
                        return Err("backup Vault exceeds the document limit".into());
                    }
                }
                copy_regular_file(&path, &target, MAX_DOCUMENT_BYTES)?;
            }
        }
    }
    Ok(count)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn copies_empty_folders_ignore_rules_and_original_bytes_without_git_metadata() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("source");
        let backup = temp.path().join("backup");
        let restored = temp.path().join("restored");
        fs::create_dir_all(root.join("work/empty")).unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::write(root.join(".git/config.json"), b"private").unwrap();
        fs::write(root.join("work/.gitignore"), "*.JSON\n").unwrap();
        fs::write(root.join("work/local.JSON"), b"\xef\xbb\xbf{\r\n}\r\n").unwrap();
        fs::write(root.join("other.txt"), b"unrelated").unwrap();
        assert_eq!(copy_tree(&root, &backup, false).unwrap(), 1);
        assert_eq!(copy_tree(&backup, &restored, true).unwrap(), 1);
        assert!(restored.join("work/empty").is_dir());
        assert!(!restored.join(".git").exists());
        assert!(!restored.join("other.txt").exists());
        assert_eq!(
            fs::read(restored.join("work/local.JSON")).unwrap(),
            b"\xef\xbb\xbf{\r\n}\r\n"
        );
        assert_eq!(
            fs::read(restored.join("work/.gitignore")).unwrap(),
            b"*.JSON\n"
        );
        fs::create_dir(backup.join(".git")).unwrap();
        assert!(copy_tree(&backup, &temp.path().join("unsafe"), true).is_err());
        assert!(copy_tree(&root, &root.join("nested"), false).is_err());
    }

    #[test]
    fn oversized_json_fails_instead_of_silently_disappearing() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("source");
        fs::create_dir(&root).unwrap();
        fs::File::create(root.join("large.json"))
            .unwrap()
            .set_len(MAX_DOCUMENT_BYTES + 1)
            .unwrap();
        assert!(copy_tree(&root, &temp.path().join("backup"), false).is_err());
    }
}
