use std::{
    fs,
    io::{Read, Write},
    path::{Component, Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, UNIX_EPOCH},
};

use notify::{Config, RecommendedWatcher, RecursiveMode, Watcher};
use sha2::{Digest, Sha256};
use tauri::Emitter;
use tempfile::NamedTempFile;

use super::vault_filter::VaultFilter;
use crate::contracts::vault::{
    VaultChangedEvent, VaultDocument, VaultFileEntry, VaultSaveRequest, VaultTrashResult,
};

pub const VAULT_CHANGED_EVENT: &str = "mootool://vault-changed";
pub(crate) const MAX_DOCUMENT_BYTES: u64 = 20 * 1024 * 1024;
pub(crate) const MAX_VAULT_FILES: usize = 10_000;
pub(crate) const MAX_SCAN_DEPTH: usize = 32;
const WATCH_DEBOUNCE: Duration = Duration::from_millis(300);

enum WatchMessage {
    Changed,
    Stop,
}

pub(crate) struct VaultWatch {
    _watcher: RecommendedWatcher,
    sender: mpsc::Sender<WatchMessage>,
}

impl Drop for VaultWatch {
    fn drop(&mut self) {
        let _ = self.sender.send(WatchMessage::Stop);
    }
}

#[derive(Default)]
struct VaultState {
    root: Option<PathBuf>,
    watch: Option<VaultWatch>,
}

#[derive(Default)]
pub struct VaultRepository {
    state: Mutex<VaultState>,
    search_generation: AtomicU64,
}

impl VaultRepository {
    pub fn configure(&self, app: &tauri::AppHandle, root: PathBuf) -> Result<PathBuf, String> {
        let root = validate_root(&root)?;
        let watch = create_watch(app.clone(), &root)?;
        let mut state = self
            .state
            .lock()
            .map_err(|_| "vault repository state poisoned".to_string())?;
        state.watch = Some(watch);
        state.root = Some(root.clone());
        Ok(root)
    }

    pub fn disconnect(&self) -> Result<(), String> {
        let mut state = self
            .state
            .lock()
            .map_err(|_| "vault repository state poisoned".to_string())?;
        state.watch = None;
        state.root = None;
        Ok(())
    }

    pub fn root(&self) -> Result<PathBuf, String> {
        self.configured_root()?
            .ok_or_else(|| "JSON Vault is not configured".into())
    }

    pub fn configured_root(&self) -> Result<Option<PathBuf>, String> {
        Ok(self
            .state
            .lock()
            .map_err(|_| "vault repository state poisoned".to_string())?
            .root
            .clone())
    }

    pub fn list_files(&self) -> Result<Vec<VaultFileEntry>, String> {
        Ok(scan_json(&self.root()?, None)?.files)
    }

    pub fn list_directories(&self) -> Result<Vec<String>, String> {
        Ok(scan_json(&self.root()?, None)?.directories)
    }

    pub fn resolve_entry(
        &self,
        expected_root: &Path,
        relative_path: &str,
    ) -> Result<PathBuf, String> {
        self.edit_workspace(expected_root, |root| {
            resolve_existing_any(root, &normalize_relative_entry_path(relative_path)?)
        })
    }

    pub fn read_document(&self, relative_path: &str) -> Result<VaultDocument, String> {
        read_document_at(&self.root()?, relative_path)
    }

    pub(crate) fn read_workspace_document(
        &self,
        expected_root: &Path,
        relative_path: &str,
    ) -> Result<VaultDocument, String> {
        let root = self.root()?;
        if root != expected_root {
            return Err("JSON Vault changed before the document could be opened".into());
        }
        read_document_at(&root, relative_path)
    }

    pub(crate) fn begin_search(&self, root: &Path) -> Result<u64, String> {
        if self.root()? != root {
            return Err("JSON workspace changed".into());
        }
        Ok(self
            .search_generation
            .fetch_add(1, Ordering::Relaxed)
            .wrapping_add(1))
    }

    pub(crate) fn search_contents(
        &self,
        root: &Path,
        generation: u64,
        keyword: &str,
        paths: Vec<String>,
        hide_ignored: bool,
    ) -> Result<Vec<String>, String> {
        if paths.len() > MAX_VAULT_FILES {
            return Err("Too many JSON Vault search candidates".into());
        }
        let current = || {
            self.search_generation.load(Ordering::Relaxed) == generation
                && self.root().is_ok_and(|active| active == root)
        };
        if !current() || keyword.is_empty() {
            return Ok(Vec::new());
        }
        let filter = VaultFilter::new(root, hide_ignored);
        let mut matches = Vec::new();
        for path in paths {
            if !current() {
                return Ok(Vec::new());
            }
            let Ok(relative) = normalize_relative_json_path(&path) else {
                continue;
            };
            let Ok(name) = relative_text(Path::new(""), &relative) else {
                continue;
            };
            if !filter.visible(&name, false)
                || name
                    .match_indices('/')
                    .any(|(i, _)| !filter.visible(&name[..i], true))
            {
                continue;
            }
            // A file may have disappeared or grown since the UI snapshot.
            if let Ok((bytes, _)) = read_document_bytes(root, &relative)
                && String::from_utf8_lossy(&bytes)
                    .to_lowercase()
                    .contains(keyword)
            {
                matches.push(path);
            }
        }
        Ok(if current() { matches } else { Vec::new() })
    }

    pub(crate) fn ensure_workspace_document(
        &self,
        expected_root: &Path,
        hide_ignored: bool,
    ) -> Result<Option<VaultDocument>, String> {
        let state = self
            .state
            .lock()
            .map_err(|_| "vault repository state poisoned")?;
        let Some(root) = state.root.as_deref().filter(|root| *root == expected_root) else {
            return Ok(None);
        };
        let filter = VaultFilter::new(root, hide_ignored);
        let listing = scan_json(root, Some(&filter))?;
        if let Some(file) = listing.files.first() {
            return read_document_at(root, &file.relative_path).map(Some);
        }
        if listing.filtered_files || !filter.visible("snippet.json", false) {
            return Ok(None);
        }
        let path = import_document_at(root, "snippet", "{}")?;
        read_document_at(root, &path).map(Some)
    }

    pub fn save_document(&self, request: VaultSaveRequest) -> Result<VaultDocument, String> {
        let state = self
            .state
            .lock()
            .map_err(|_| "vault repository state poisoned")?;
        let root = state
            .root
            .as_deref()
            .ok_or("JSON Vault is not configured")?;
        if request
            .root_directory
            .as_deref()
            .is_some_and(|expected| root != Path::new(expected))
        {
            return Err("JSON Vault changed before the document could be saved".into());
        }
        save_document_at(root, request)
    }

    pub fn import_document(&self, name: &str, content: &str) -> Result<(PathBuf, String), String> {
        let root = self.root()?;
        let path = import_document_at(&root, name, content)?;
        Ok((root, path))
    }

    fn edit_workspace<T>(
        &self,
        expected_root: &Path,
        edit: impl FnOnce(&Path) -> Result<T, String>,
    ) -> Result<T, String> {
        let state = self
            .state
            .lock()
            .map_err(|_| "vault repository state poisoned")?;
        let Some(root) = state.root.as_deref().filter(|root| *root == expected_root) else {
            return Err("JSON Vault changed before the entry could be updated".into());
        };
        edit(root)
    }

    pub fn create_directory(&self, root: &Path, relative_path: &str) -> Result<String, String> {
        self.edit_workspace(root, |root| create_directory_at(root, relative_path))
    }

    pub fn move_entry(
        &self,
        root: &Path,
        relative_path: &str,
        destination_path: &str,
        expected_fingerprint: Option<&str>,
    ) -> Result<String, String> {
        self.edit_workspace(root, |root| {
            move_entry_at(root, relative_path, destination_path, expected_fingerprint)
        })
    }

    pub fn duplicate_document(
        &self,
        root: &Path,
        relative_path: &str,
        destination_path: &str,
        expected_fingerprint: &str,
    ) -> Result<VaultDocument, String> {
        self.edit_workspace(root, |root| {
            duplicate_document_at(root, relative_path, destination_path, expected_fingerprint)
        })
    }

    pub fn trash_entry(
        &self,
        root: &Path,
        relative_path: &str,
        expected_fingerprint: Option<&str>,
    ) -> Result<VaultTrashResult, String> {
        self.edit_workspace(root, |root| {
            trash_entry_at(root, relative_path, expected_fingerprint)
        })
    }

    #[cfg(test)]
    pub(crate) fn configure_without_watcher(&self, root: PathBuf) -> Result<(), String> {
        self.state
            .lock()
            .map_err(|_| "vault repository state poisoned".to_string())?
            .root = Some(validate_root(&root)?);
        Ok(())
    }
}

fn create_watch(app: tauri::AppHandle, root: &Path) -> Result<VaultWatch, String> {
    watch_directory(
        root,
        |_| true,
        move || {
            let _ = app.emit(
                VAULT_CHANGED_EVENT,
                VaultChangedEvent {
                    reason: "filesystem".into(),
                },
            );
        },
    )
}

pub(crate) fn watch_directory(
    root: &Path,
    accepts: impl Fn(&notify::Event) -> bool + Send + 'static,
    on_change: impl Fn() + Send + 'static,
) -> Result<VaultWatch, String> {
    let (sender, receiver) = mpsc::channel();
    let callback_sender = sender.clone();
    let mut watcher = RecommendedWatcher::new(
        move |result: notify::Result<notify::Event>| {
            if result.is_ok_and(|event| accepts(&event)) {
                let _ = callback_sender.send(WatchMessage::Changed);
            }
        },
        Config::default(),
    )
    .map_err(|error| format!("failed to create vault watcher: {error}"))?;
    watcher
        .watch(root, RecursiveMode::Recursive)
        .map_err(|error| format!("failed to watch vault {}: {error}", root.display()))?;
    thread::Builder::new()
        .name("mootool-vault-watch".into())
        .spawn(move || watch_worker(on_change, receiver))
        .map_err(|error| format!("failed to start vault watch worker: {error}"))?;
    Ok(VaultWatch {
        _watcher: watcher,
        sender,
    })
}

fn watch_worker(on_change: impl Fn(), receiver: mpsc::Receiver<WatchMessage>) {
    while let Ok(WatchMessage::Changed) = receiver.recv() {
        loop {
            match receiver.recv_timeout(WATCH_DEBOUNCE) {
                Ok(WatchMessage::Changed) => {}
                Ok(WatchMessage::Stop) | Err(mpsc::RecvTimeoutError::Disconnected) => return,
                Err(mpsc::RecvTimeoutError::Timeout) => break,
            }
        }
        on_change();
    }
}

fn validate_root(root: &Path) -> Result<PathBuf, String> {
    if !root.is_absolute() {
        return Err("JSON Vault root must be an absolute path".into());
    }
    let metadata = fs::symlink_metadata(root)
        .map_err(|error| format!("JSON Vault root {} is unavailable: {error}", root.display()))?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err("JSON Vault root must be a regular directory, not a symbolic link".into());
    }
    root.canonicalize()
        .map_err(|error| format!("failed to canonicalize JSON Vault root: {error}"))
}

#[derive(Default)]
pub(crate) struct VaultListing {
    pub(crate) files: Vec<VaultFileEntry>,
    pub(crate) directories: Vec<String>,
    filtered_files: bool,
}

// A snapshot must describe one root even when settings change during the walk.
// Backup callers omit the UI filter and keep their original size limit.
pub(crate) fn scan_json(root: &Path, filter: Option<&VaultFilter>) -> Result<VaultListing, String> {
    let mut listing = VaultListing::default();
    let mut directories = vec![(root.to_path_buf(), 0usize)];
    while let Some((directory, depth)) = directories.pop() {
        if depth > MAX_SCAN_DEPTH {
            return Err("JSON Vault directory nesting exceeds 32 levels".into());
        }
        let entries = fs::read_dir(&directory).map_err(|error| {
            format!(
                "failed to read JSON Vault directory {}: {error}",
                directory.display()
            )
        })?;
        for entry in entries {
            let entry = entry.map_err(|error| format!("failed to inspect JSON Vault: {error}"))?;
            if entry.file_name() == ".git" {
                continue;
            }
            let path = entry.path();
            let metadata = path
                .symlink_metadata()
                .map_err(|error| format!("failed to inspect JSON Vault path: {error}"))?;
            if metadata.file_type().is_symlink() {
                continue;
            }
            let relative_path = relative_text(root, &path)?;
            if filter.is_some_and(|rules| !rules.visible(&relative_path, metadata.is_dir())) {
                listing.filtered_files |= metadata.is_file() && has_json_extension(&path);
                continue;
            }
            if metadata.is_dir() {
                listing.directories.push(relative_path);
                if listing.directories.len() > MAX_VAULT_FILES {
                    return Err("JSON Vault contains more than 10000 directories".into());
                }
                directories.push((path, depth + 1));
                continue;
            }
            if !metadata.is_file() || !has_json_extension(&path) {
                continue;
            }
            if filter.is_none() && metadata.len() > MAX_DOCUMENT_BYTES {
                continue;
            }
            listing.files.push(VaultFileEntry {
                relative_path,
                size_bytes: metadata.len(),
                modified_at: modified_millis(&metadata),
            });
            if listing.files.len() > MAX_VAULT_FILES {
                return Err("JSON Vault contains more than 10000 JSON files".into());
            }
        }
    }
    listing.directories.sort();
    listing
        .files
        .sort_by(|left, right| left.relative_path.cmp(&right.relative_path));
    Ok(listing)
}

pub(crate) fn check_document(root: &Path, path: &str) -> Result<(), String> {
    resolve_existing(root, &normalize_relative_json_path(path)?, false).map(|_| ())
}

pub(super) fn read_bounded_file(path: &Path) -> Result<(Vec<u8>, fs::Metadata), String> {
    let file = fs::File::open(path).map_err(|error| format!("failed to open document: {error}"))?;
    let metadata = file
        .metadata()
        .map_err(|error| format!("failed to inspect document: {error}"))?;
    if !metadata.is_file() || metadata.len() > MAX_DOCUMENT_BYTES {
        return Err("Expected a document of at most 20 MiB".into());
    }
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    file.take(MAX_DOCUMENT_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| format!("failed to read document: {error}"))?;
    if bytes.len() as u64 > MAX_DOCUMENT_BYTES {
        return Err("Document exceeds 20 MiB".into());
    }
    Ok((bytes, metadata))
}

fn read_document_bytes(root: &Path, relative: &Path) -> Result<(Vec<u8>, fs::Metadata), String> {
    read_bounded_file(&resolve_existing(root, relative, false)?)
}

fn read_document_at(root: &Path, relative_path: &str) -> Result<VaultDocument, String> {
    let relative = normalize_relative_json_path(relative_path)?;
    let (bytes, metadata) = read_document_bytes(root, &relative)?;
    let content = String::from_utf8(bytes)
        .map_err(|_| "JSON Vault documents must use UTF-8 encoding".to_string())?;
    Ok(VaultDocument {
        relative_path: relative_text(Path::new(""), &relative)?,
        fingerprint: fingerprint(content.as_bytes()),
        content,
        modified_at: modified_millis(&metadata),
    })
}

fn save_document_at(root: &Path, request: VaultSaveRequest) -> Result<VaultDocument, String> {
    if request.content.len() as u64 > MAX_DOCUMENT_BYTES {
        return Err("JSON Vault document exceeds 20 MiB".into());
    }
    let relative = normalize_relative_json_path(&request.relative_path)?;
    let parent_relative = relative.parent().unwrap_or_else(|| Path::new(""));
    if request.expected_fingerprint.is_none() && !parent_relative.as_os_str().is_empty() {
        ensure_directories(root, parent_relative)?;
    }
    let parent = resolve_existing(root, parent_relative, true)?;
    let path = parent.join(
        relative
            .file_name()
            .ok_or_else(|| "JSON Vault document name is invalid".to_string())?,
    );
    let existing = path.symlink_metadata().ok();
    if let Some(metadata) = &existing
        && (metadata.file_type().is_symlink() || !metadata.is_file())
    {
        return Err("JSON Vault document target is not a regular file".into());
    }
    match (&request.expected_fingerprint, existing.is_some()) {
        (None, true) => return Err("JSON Vault document already exists".into()),
        (Some(_), false) => return Err("JSON Vault document was removed externally".into()),
        (Some(expected), true) => {
            let current = fs::read(&path)
                .map_err(|error| format!("failed to check JSON Vault conflict: {error}"))?;
            if fingerprint(&current) != *expected {
                return Err(
                    "JSON Vault document changed outside MooTool; reload before saving".into(),
                );
            }
        }
        (None, false) => {}
    }

    let temporary = prepare_document_write(&parent, &request.content)?;
    if request.expected_fingerprint.is_none() {
        temporary.persist_noclobber(&path)
    } else {
        temporary.persist(&path)
    }
    .map_err(|error| format!("failed to save JSON Vault document atomically: {error}"))?;
    read_document_at(root, &request.relative_path)
}

fn prepare_document_write(parent: &Path, content: &str) -> Result<NamedTempFile, String> {
    let mut file = NamedTempFile::new_in(parent)
        .map_err(|error| format!("failed to create temporary JSON Vault document: {error}"))?;
    file.write_all(content.as_bytes())
        .and_then(|_| file.flush())
        .and_then(|_| file.as_file().sync_all())
        .map_err(|error| format!("failed to write JSON Vault document: {error}"))?;
    Ok(file)
}

fn import_document_at(root: &Path, name: &str, content: &str) -> Result<String, String> {
    if content.len() as u64 > MAX_DOCUMENT_BYTES {
        return Err("JSON Vault document exceeds 20 MiB".into());
    }
    let mut temporary = prepare_document_write(root, content)?;
    for index in 1..=10_000 {
        let relative = if index == 1 {
            format!("{name}.json")
        } else {
            format!("{name} ({index}).json")
        };
        let target = normalize_relative_json_path(&relative)?;
        match temporary.persist_noclobber(root.join(target)) {
            Ok(_) => return Ok(relative),
            Err(error) if error.error.kind() == std::io::ErrorKind::AlreadyExists => {
                temporary = error.file;
            }
            Err(error) => return Err(format!("failed to import JSON Vault document: {error}")),
        }
    }
    Err("unable to allocate a unique JSON Vault path".into())
}

fn create_directory_at(root: &Path, relative_path: &str) -> Result<String, String> {
    let relative = normalize_relative_entry_path(relative_path)?;
    if !ensure_directories(root, &relative)? {
        return Err("JSON Vault directory already exists".into());
    }
    relative_text(Path::new(""), &relative)
}

fn ensure_directories(root: &Path, relative: &Path) -> Result<bool, String> {
    let mut current = root.to_path_buf();
    let mut created = false;
    for component in relative.components() {
        let Component::Normal(value) = component else {
            return Err("JSON Vault directory path is invalid".into());
        };
        current.push(value);
        match current.symlink_metadata() {
            Ok(metadata) => {
                if metadata.file_type().is_symlink() || !metadata.is_dir() {
                    return Err("JSON Vault directory path conflicts with an existing entry".into());
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                fs::create_dir(&current)
                    .map_err(|error| format!("failed to create JSON Vault directory: {error}"))?;
                created = true;
            }
            Err(error) => {
                return Err(format!("failed to inspect JSON Vault directory: {error}"));
            }
        }
        let canonical = current
            .canonicalize()
            .map_err(|error| format!("failed to canonicalize JSON Vault directory: {error}"))?;
        if !canonical.starts_with(root) {
            return Err("JSON Vault directory escapes its configured root".into());
        }
    }
    Ok(created)
}

fn move_entry_at(
    root: &Path,
    relative_path: &str,
    destination_path: &str,
    expected_fingerprint: Option<&str>,
) -> Result<String, String> {
    let source_relative = normalize_relative_entry_path(relative_path)?;
    let destination_relative = normalize_relative_entry_path(destination_path)?;
    if source_relative == destination_relative {
        return Err("JSON Vault source and destination are the same".into());
    }
    let source = resolve_existing_any(root, &source_relative)?;
    let source_metadata = source
        .symlink_metadata()
        .map_err(|error| format!("failed to inspect JSON Vault source: {error}"))?;
    if source_metadata.is_file() {
        if !has_json_extension(&source_relative) || !has_json_extension(&destination_relative) {
            return Err("JSON Vault documents must use a .json extension".into());
        }
        let expected = expected_fingerprint
            .ok_or_else(|| "JSON Vault document fingerprint is required".to_string())?;
        let current = fs::read(&source)
            .map_err(|error| format!("failed to check JSON Vault conflict: {error}"))?;
        if fingerprint(&current) != expected {
            return Err("JSON Vault document changed outside MooTool; reload before moving".into());
        }
    } else if !source_metadata.is_dir() {
        return Err("JSON Vault source is not a regular file or directory".into());
    }
    let destination_parent_relative = destination_relative
        .parent()
        .unwrap_or_else(|| Path::new(""));
    let destination_parent = resolve_existing(root, destination_parent_relative, true)?;
    if source_metadata.is_dir() && destination_parent.starts_with(&source) {
        return Err("JSON Vault directory cannot be moved inside itself".into());
    }
    let destination = destination_parent.join(
        destination_relative
            .file_name()
            .ok_or_else(|| "JSON Vault destination name is invalid".to_string())?,
    );
    match destination.symlink_metadata() {
        Ok(_) => return Err("JSON Vault destination already exists".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(format!("failed to inspect JSON Vault destination: {error}")),
    }
    fs::rename(&source, &destination)
        .map_err(|error| format!("failed to move JSON Vault entry: {error}"))?;
    relative_text(Path::new(""), &destination_relative)
}

fn duplicate_document_at(
    root: &Path,
    relative_path: &str,
    destination_path: &str,
    expected_fingerprint: &str,
) -> Result<VaultDocument, String> {
    let source = read_document_at(root, relative_path)?;
    if source.fingerprint != expected_fingerprint {
        return Err("JSON Vault document changed outside MooTool; reload before copying".into());
    }
    save_document_at(
        root,
        VaultSaveRequest {
            root_directory: None,
            relative_path: destination_path.into(),
            content: source.content,
            expected_fingerprint: None,
        },
    )
}

fn trash_document_at(root: &Path, relative_path: &str) -> Result<VaultTrashResult, String> {
    let relative = normalize_relative_json_path(relative_path)?;
    let source = resolve_existing(root, &relative, false)?;
    fs::remove_file(&source)
        .map_err(|error| format!("failed to remove JSON Vault document: {error}"))?;
    Ok(VaultTrashResult {
        relative_path: relative_text(Path::new(""), &relative)?,
        recovery_path: String::new(),
    })
}

fn trash_entry_at(
    root: &Path,
    relative_path: &str,
    expected_fingerprint: Option<&str>,
) -> Result<VaultTrashResult, String> {
    let relative = normalize_relative_entry_path(relative_path)?;
    let source = resolve_existing_any(root, &relative)?;
    let metadata = source
        .symlink_metadata()
        .map_err(|error| format!("failed to inspect JSON Vault entry: {error}"))?;
    if metadata.is_file() {
        let expected = expected_fingerprint
            .ok_or_else(|| "JSON Vault document fingerprint is required".to_string())?;
        let current = fs::read(&source)
            .map_err(|error| format!("failed to check JSON Vault conflict: {error}"))?;
        if fingerprint(&current) != expected {
            return Err(
                "JSON Vault document changed outside MooTool; reload before deleting".into(),
            );
        }
        return trash_document_at(root, relative_path);
    }
    if expected_fingerprint.is_some() {
        return Err("JSON Vault document changed outside MooTool; reload before deleting".into());
    }
    if !metadata.is_dir() {
        return Err("JSON Vault entry is not a regular file or directory".into());
    }
    fs::remove_dir_all(&source)
        .map_err(|error| format!("failed to remove JSON Vault directory: {error}"))?;
    Ok(VaultTrashResult {
        relative_path: relative_text(Path::new(""), &relative)?,
        recovery_path: String::new(),
    })
}

fn normalize_relative_json_path(value: &str) -> Result<PathBuf, String> {
    let normalized = normalize_relative_entry_path(value)?;
    if !has_json_extension(&normalized) {
        return Err("JSON Vault documents must use a .json extension".into());
    }
    Ok(normalized)
}

pub(crate) fn normalize_relative_entry_path(value: &str) -> Result<PathBuf, String> {
    if value.is_empty() || value.len() > 1_024 {
        return Err("JSON Vault relative path is invalid".into());
    }
    let mut normalized = PathBuf::new();
    for component in Path::new(value).components() {
        match component {
            Component::Normal(value)
                if !value.is_empty() && !value.eq_ignore_ascii_case(".git") =>
            {
                normalized.push(value)
            }
            _ => return Err("JSON Vault paths cannot be absolute or contain traversal".into()),
        }
    }
    if normalized.as_os_str().is_empty() {
        return Err("JSON Vault relative path is invalid".into());
    }
    Ok(normalized)
}

fn resolve_existing_any(root: &Path, relative: &Path) -> Result<PathBuf, String> {
    let mut current = root.to_path_buf();
    for component in relative.components() {
        let Component::Normal(value) = component else {
            return Err("JSON Vault path is invalid".into());
        };
        current.push(value);
        let metadata = current.symlink_metadata().map_err(|error| {
            format!(
                "JSON Vault path {} is unavailable: {error}",
                current.display()
            )
        })?;
        if metadata.file_type().is_symlink() {
            return Err("JSON Vault paths cannot traverse symbolic links".into());
        }
    }
    let canonical = current
        .canonicalize()
        .map_err(|error| format!("failed to canonicalize JSON Vault path: {error}"))?;
    if !canonical.starts_with(root) {
        return Err("JSON Vault path escapes its configured root".into());
    }
    Ok(canonical)
}

fn resolve_existing(root: &Path, relative: &Path, directory: bool) -> Result<PathBuf, String> {
    let mut current = root.to_path_buf();
    for component in relative.components() {
        let Component::Normal(value) = component else {
            return Err("JSON Vault path is invalid".into());
        };
        current.push(value);
        let metadata = current.symlink_metadata().map_err(|error| {
            format!(
                "JSON Vault path {} is unavailable: {error}",
                current.display()
            )
        })?;
        if metadata.file_type().is_symlink() {
            return Err("JSON Vault paths cannot traverse symbolic links".into());
        }
    }
    let metadata = current.symlink_metadata().map_err(|error| {
        format!(
            "JSON Vault path {} is unavailable: {error}",
            current.display()
        )
    })?;
    if (directory && !metadata.is_dir()) || (!directory && !metadata.is_file()) {
        return Err("JSON Vault path has an unexpected file type".into());
    }
    let canonical = current
        .canonicalize()
        .map_err(|error| format!("failed to canonicalize JSON Vault path: {error}"))?;
    if !canonical.starts_with(root) {
        return Err("JSON Vault path escapes its configured root".into());
    }
    Ok(canonical)
}

fn relative_text(root: &Path, path: &Path) -> Result<String, String> {
    let relative = path
        .strip_prefix(root)
        .map_err(|_| "JSON Vault path is outside its configured root".to_string())?;
    Ok(relative
        .components()
        .filter_map(|component| match component {
            Component::Normal(value) => Some(value.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/"))
}

fn has_json_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("json"))
}

fn fingerprint(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn modified_millis(metadata: &fs::Metadata) -> u64 {
    metadata
        .modified()
        .ok()
        .and_then(|modified| modified.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis().try_into().unwrap_or(u64::MAX))
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn searches_only_visible_current_json_candidates_and_discards_superseded_queries() {
        let dir = tempfile::tempdir().unwrap();
        let repo = VaultRepository::default();
        repo.configure_without_watcher(dir.path().to_owned())
            .unwrap();
        let root = repo.root().unwrap();
        fs::create_dir(root.join("docs")).unwrap();
        fs::create_dir(root.join("private")).unwrap();
        fs::write(root.join(".gitignore"), "private/\n").unwrap();
        for path in [
            "docs/a.json",
            "private/b.json",
            ".hidden.json",
            "other.txt",
            "large.json",
        ] {
            fs::write(root.join(path), "NÉedle").unwrap();
        }
        fs::File::options()
            .write(true)
            .open(root.join("large.json"))
            .unwrap()
            .set_len(MAX_DOCUMENT_BYTES + 1)
            .unwrap();
        let search = |generation, hide| {
            repo.search_contents(
                &root,
                generation,
                "néedle",
                [
                    "docs/a.json",
                    "missing.json",
                    "private/b.json",
                    ".hidden.json",
                    "other.txt",
                    "../escape.json",
                    "large.json",
                ]
                .map(String::from)
                .to_vec(),
                hide,
            )
            .unwrap()
        };
        let first = repo.begin_search(&root).unwrap();
        assert_eq!(search(first, true), ["docs/a.json"]);
        let second = repo.begin_search(&root).unwrap();
        assert!(search(first, false).is_empty());
        assert_eq!(search(second, false), ["docs/a.json", "private/b.json"]);
        let next = tempfile::tempdir().unwrap();
        repo.configure_without_watcher(next.path().to_owned())
            .unwrap();
        assert!(search(second, false).is_empty());
        assert!(repo.begin_search(&root).is_err());
    }

    #[test]
    fn empty_workspace_opens_one_starter_when_opened_concurrently() {
        let directory = tempfile::tempdir().unwrap();
        let repository = VaultRepository::default();
        repository
            .configure_without_watcher(directory.path().to_path_buf())
            .unwrap();
        let root = repository.root().unwrap();
        thread::scope(|scope| {
            let requests = (0..4)
                .map(|_| {
                    scope.spawn(|| {
                        repository
                            .ensure_workspace_document(&root, false)
                            .unwrap()
                            .unwrap()
                    })
                })
                .collect::<Vec<_>>();
            for request in requests {
                let opened = request.join().unwrap();
                assert_eq!(opened.relative_path, "snippet.json");
                assert_eq!(opened.content, "{}");
            }
        });
        assert_eq!(repository.list_files().unwrap().len(), 1);
    }

    #[test]
    fn workspace_recovery_rejects_stale_roots_and_leaves_filtered_files_intact() {
        let previous = tempfile::tempdir().unwrap();
        let next = tempfile::tempdir().unwrap();
        fs::write(next.path().join("existing.json"), "[]").unwrap();
        let repository = VaultRepository::default();
        repository
            .configure_without_watcher(next.path().to_path_buf())
            .unwrap();
        let root = repository.root().unwrap();
        let stale = previous.path().canonicalize().unwrap();
        assert!(
            repository
                .ensure_workspace_document(&stale, false)
                .unwrap()
                .is_none()
        );
        assert!(
            repository
                .read_workspace_document(&stale, "existing.json")
                .is_err()
        );
        fs::write(root.join(".gitignore"), "/existing.json\n").unwrap();
        assert!(
            repository
                .ensure_workspace_document(&root, true)
                .unwrap()
                .is_none()
        );
        assert!(!root.join("snippet.json").exists());
        let existing = repository
            .ensure_workspace_document(&root, false)
            .unwrap()
            .unwrap();
        assert_eq!(existing.relative_path, "existing.json");
        assert_eq!(existing.content, "[]");
    }

    #[test]
    fn imports_raw_content_without_overwriting_an_existing_document() {
        let directory = tempfile::tempdir().expect("vault directory");
        let root = directory
            .path()
            .canonicalize()
            .expect("canonical vault root");
        let root = root.as_path();
        let body = "{ // keep the comment\n  \"value\": 1\n}\n";
        let first = import_document_at(root, "config", body).expect("import raw file");
        let second = import_document_at(root, "config", "{}").expect("import second file");
        assert_eq!(
            (first.as_str(), second.as_str()),
            ("config.json", "config (2).json")
        );
        assert_eq!(
            read_document_at(root, &first).expect("first file").content,
            body
        );
        assert_eq!(
            read_document_at(root, &second)
                .expect("second file")
                .content,
            "{}"
        );
    }

    #[test]
    fn oversized_json_is_listed_for_name_search_but_never_read_or_backed_up() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::File::create(root.join("large.json"))
            .unwrap()
            .set_len(MAX_DOCUMENT_BYTES + 1)
            .unwrap();
        let listing = scan_json(root, Some(&VaultFilter::new(root, true))).unwrap();
        assert_eq!(listing.files[0].size_bytes, MAX_DOCUMENT_BYTES + 1);
        assert!(read_document_at(root, "large.json").is_err());
        assert!(scan_json(root, None).unwrap().files.is_empty());
    }

    #[test]
    fn saves_reads_lists_and_recovers_json_documents() {
        let vault = tempfile::TempDir::new().expect("vault directory");
        let repository = VaultRepository::default();
        repository
            .configure_without_watcher(vault.path().to_path_buf())
            .expect("configure vault");
        let created = repository
            .save_document(VaultSaveRequest {
                root_directory: None,
                relative_path: "example.json".into(),
                content: "{\"value\":1}".into(),
                expected_fingerprint: None,
            })
            .expect("save document");
        assert_eq!(repository.list_files().expect("list files").len(), 1);
        assert_eq!(
            repository.read_document("example.json").expect("read"),
            created
        );

        let unfinished = "{\r\n  \"large\": 9007199254740993,\r\n  \"large\":\r\n";
        let updated = repository
            .save_document(VaultSaveRequest {
                root_directory: None,
                relative_path: "example.json".into(),
                content: unfinished.into(),
                expected_fingerprint: Some(created.fingerprint),
            })
            .expect("save unfinished text");
        assert_eq!(updated.content, unfinished);
        assert_eq!(
            fs::read(vault.path().join("example.json")).unwrap(),
            unfinished.as_bytes()
        );
        let trashed = repository
            .trash_entry(
                &repository.root().unwrap(),
                "example.json",
                Some(&updated.fingerprint),
            )
            .expect("delete document");
        assert!(trashed.recovery_path.is_empty());
        assert!(!vault.path().join("example.json").exists());
        assert!(repository.list_files().expect("list files").is_empty());
    }

    #[test]
    fn creating_a_snippet_prepares_parents_but_saving_never_recreates_a_deleted_folder() {
        let vault = tempfile::tempdir().unwrap();
        let root = vault.path().canonicalize().unwrap();
        let save = |fingerprint| {
            save_document_at(
                &root,
                VaultSaveRequest {
                    root_directory: None,
                    relative_path: "Drafts/Requests/sample.json".into(),
                    content: "{".into(),
                    expected_fingerprint: fingerprint,
                },
            )
        };
        let created = save(None).unwrap();
        assert!(save(None).is_err());
        assert_eq!(
            fs::read_to_string(root.join(&created.relative_path)).unwrap(),
            "{"
        );
        fs::remove_dir_all(root.join("Drafts")).unwrap();
        assert!(save(Some(created.fingerprint)).is_err());
        assert!(!root.join("Drafts").exists());
    }

    #[test]
    fn never_recursively_deletes_a_folder_replacing_a_document() {
        let directory = tempfile::tempdir().unwrap();
        let repository = VaultRepository::default();
        repository
            .configure_without_watcher(directory.path().to_path_buf())
            .unwrap();
        let root = repository.root().unwrap();
        fs::create_dir(root.join("previous.json")).unwrap();
        let child = root.join("previous.json/new.json");
        fs::write(&child, "{}").unwrap();
        assert!(
            repository
                .trash_entry(&root, "previous.json", Some("old"))
                .is_err()
        );
        assert!(child.exists());
    }

    #[test]
    fn rejects_traversal_symlinks_and_stale_writes() {
        let vault = tempfile::TempDir::new().expect("vault directory");
        let repository = VaultRepository::default();
        repository
            .configure_without_watcher(vault.path().to_path_buf())
            .expect("configure vault");
        assert!(repository.read_document("../outside.json").is_err());
        assert!(
            repository
                .resolve_entry(&repository.root().unwrap(), "../outside.json")
                .is_err()
        );
        let previous_vault = tempfile::tempdir().expect("previous Vault");
        assert!(
            repository
                .save_document(VaultSaveRequest {
                    root_directory: Some(
                        previous_vault
                            .path()
                            .canonicalize()
                            .unwrap()
                            .to_string_lossy()
                            .into_owned()
                    ),
                    relative_path: "stale-root.json".into(),
                    content: "{}".into(),
                    expected_fingerprint: None,
                })
                .is_err()
        );
        assert!(!vault.path().join("stale-root.json").exists());
        fs::write(vault.path().join("conflict.json"), "{}\n").expect("seed file");
        assert!(
            repository
                .save_document(VaultSaveRequest {
                    root_directory: None,
                    relative_path: "conflict.json".into(),
                    content: "{\"changed\":true}".into(),
                    expected_fingerprint: Some("stale".into()),
                })
                .is_err()
        );

        #[cfg(unix)]
        {
            let outside = tempfile::TempDir::new().expect("outside directory");
            fs::write(outside.path().join("secret.json"), "{}").expect("outside JSON");
            std::os::unix::fs::symlink(outside.path(), vault.path().join("linked"))
                .expect("create symlink");
            assert!(repository.read_document("linked/secret.json").is_err());
            assert!(
                repository
                    .save_document(VaultSaveRequest {
                        root_directory: None,
                        relative_path: "linked/nested/file.json".into(),
                        content: "{}".into(),
                        expected_fingerprint: None,
                    })
                    .is_err()
            );
            assert!(!outside.path().join("nested").exists());
            assert!(
                repository
                    .list_files()
                    .expect("list without symlink")
                    .iter()
                    .all(|file| !file.relative_path.starts_with("linked/"))
            );
        }
    }

    #[test]
    fn entry_edits_reject_a_different_vault_even_when_paths_and_contents_match() {
        let first = tempfile::tempdir().unwrap();
        let second = tempfile::tempdir().unwrap();
        for directory in [&first, &second] {
            fs::create_dir(directory.path().join("Work")).unwrap();
            fs::write(directory.path().join("Work/file.json"), "{}").unwrap();
        }
        let repository = VaultRepository::default();
        repository
            .configure_without_watcher(first.path().to_path_buf())
            .unwrap();
        let root = repository.root().unwrap();
        let file = repository.read_document("Work/file.json").unwrap();
        repository
            .configure_without_watcher(second.path().to_path_buf())
            .unwrap();

        assert!(repository.create_directory(&root, "New").is_err());
        assert!(
            repository
                .move_entry(&root, "Work", "Archive", None)
                .is_err()
        );
        assert!(
            repository
                .duplicate_document(&root, "Work/file.json", "copy.json", &file.fingerprint)
                .is_err()
        );
        assert!(repository.trash_entry(&root, "Work", None).is_err());
        for directory in [&first, &second] {
            assert_eq!(
                fs::read_to_string(directory.path().join("Work/file.json")).unwrap(),
                "{}"
            );
            assert_eq!(fs::read_dir(directory.path()).unwrap().count(), 1);
        }
    }

    #[test]
    fn creates_lists_moves_duplicates_and_recovers_vault_entries() {
        let vault = tempfile::TempDir::new().expect("vault directory");
        let repository = VaultRepository::default();
        repository
            .configure_without_watcher(vault.path().to_path_buf())
            .expect("configure vault");
        let root = repository.root().unwrap();

        assert_eq!(
            repository
                .create_directory(&root, "examples/nested")
                .expect("create nested directory"),
            "examples/nested"
        );
        assert_eq!(
            repository.list_directories().expect("list directories"),
            ["examples", "examples/nested"]
        );
        let original = repository
            .save_document(VaultSaveRequest {
                root_directory: None,
                relative_path: "examples/original.json".into(),
                content: "{\"value\":1}".into(),
                expected_fingerprint: None,
            })
            .expect("save original");
        let copied = repository
            .duplicate_document(
                &root,
                "examples/original.json",
                "examples/copy.json",
                &original.fingerprint,
            )
            .expect("duplicate document");
        assert_eq!(copied.content, original.content);
        assert!(
            repository
                .duplicate_document(
                    &root,
                    "examples/original.json",
                    "examples/stale.json",
                    "stale"
                )
                .is_err()
        );
        assert_eq!(
            repository
                .move_entry(
                    &root,
                    "examples/copy.json",
                    "examples/nested/moved.json",
                    Some(&copied.fingerprint),
                )
                .expect("move document"),
            "examples/nested/moved.json"
        );
        assert_eq!(
            repository
                .move_entry(&root, "examples/nested", "archive", None)
                .expect("move directory"),
            "archive"
        );
        let recovered = repository
            .trash_entry(&root, "archive", None)
            .expect("delete directory");
        assert!(recovered.recovery_path.is_empty());
        assert!(!vault.path().join("archive").exists());
    }
}
