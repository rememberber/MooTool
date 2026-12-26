use std::{fs, io, path::Path};

use sha2::{Digest, Sha256};
use unicode_normalization::UnicodeNormalization;

use super::{DATABASE_FILE_NAME, SETTINGS_FILE_NAME, quick_notes};

// Hash only files assembled in our own staging directories. In particular,
// never follow untrusted links or include SQLite -wal/-shm sidecars.
pub(super) fn checksum(root: &Path, images: &Path, vault: bool) -> Result<String, String> {
    let mut hash = Sha256::new();
    hash.update(b"MooTool Next Tauri backup v4\0");
    for (section, path) in [
        ("database", root.join("database").join(DATABASE_FILE_NAME)),
        ("config", root.join("config").join(SETTINGS_FILE_NAME)),
        ("images", images.to_path_buf()),
        ("quick-notes", root.join(quick_notes::DIRECTORY)),
        ("vault", root.join("vault")),
    ] {
        if section == "vault" && !vault {
            continue;
        }
        hash_entry(&mut hash, section, &path)
            .map_err(|e| format!("cannot checksum {section}: {e}"))?;
    }
    Ok(format!("{:x}", hash.finalize()))
}

fn hash_entry(hash: &mut Sha256, name: &str, path: &Path) -> io::Result<()> {
    let meta = path.symlink_metadata()?;
    hash.update((name.len() as u64).to_le_bytes());
    hash.update(name.as_bytes());
    if meta.is_file() {
        hash.update(b"F");
        hash.update(meta.len().to_le_bytes());
        if io::copy(&mut fs::File::open(path)?, hash)? != meta.len() {
            return Err(io::Error::other("file changed while checksumming"));
        }
    } else if meta.is_dir() {
        // Filesystem enumeration and Unicode composition vary by platform.
        let mut entries = Vec::new();
        for entry in fs::read_dir(path)? {
            let entry = entry?;
            let name = entry
                .file_name()
                .into_string()
                .map_err(|_| io::Error::other("non-UTF-8 file name"))?;
            entries.push((name.nfc().collect::<String>(), entry.path()));
        }
        entries.sort_unstable();
        hash.update(b"D");
        hash.update((entries.len() as u64).to_le_bytes());
        for (name, child) in entries {
            hash_entry(hash, &name, &child)?;
        }
    } else {
        return Err(io::Error::other("unexpected backup entry"));
    }
    Ok(())
}
