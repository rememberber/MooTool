use std::{
    fs::{self, File, FileTimes, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
};

use crate::{
    contracts::product_import::ProductImportSource,
    repositories::vault::{MAX_DOCUMENT_BYTES, MAX_SCAN_DEPTH, normalize_relative_entry_path},
};

use super::{
    MAX_FILES, MAX_TOTAL_FILE_BYTES, SourceFile, import_folder_name, publish_import_folder,
};

#[derive(Default)]
pub(super) struct VaultSource {
    pub files: Vec<SourceFile>,
    pub folders: Vec<PathBuf>,
}

impl VaultSource {
    pub fn is_empty(&self) -> bool {
        self.files.is_empty() && self.folders.is_empty()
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
    Ok(source)
}

pub(super) fn install(
    destination: &Path,
    source: &VaultSource,
    product: ProductImportSource,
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
        std::str::from_utf8(&bytes).map_err(|_| {
            format!(
                "JSON Vault source file must use UTF-8: {}",
                file.relative.display()
            )
        })?;
        let mut target = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(staging.path().join(&file.relative))
            .map_err(io_error)?;
        target.write_all(&bytes).map_err(io_error)?;
        if let Ok(modified) = metadata.modified() {
            target
                .set_times(FileTimes::new().set_modified(modified))
                .map_err(io_error)?;
        }
    }
    publish_import_folder(staging.path(), destination, product)
}

fn io_error(error: io::Error) -> String {
    format!("JSON Vault import could not access the filesystem: {error}")
}
