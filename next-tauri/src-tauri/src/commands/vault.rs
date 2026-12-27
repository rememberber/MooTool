use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    process::Stdio,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use tauri::{Emitter, Manager};
use tokio::{process::Command, sync::Notify, time::timeout};

use crate::{
    commands::settings::SETTINGS_CHANGED_EVENT,
    contracts::tool_webview::ManagedToolId,
    contracts::{
        error::AppResult,
        vault::{
            VaultDocument, VaultGitChange, VaultGitCommit, VaultGitDetails, VaultGitDiffFile,
            VaultGitDiffInput, VaultGitDiffResult, VaultGitOperation, VaultGitRequest,
            VaultGitResult, VaultGitStatus, VaultSaveRequest, VaultSnapshot, VaultTrashResult,
        },
    },
    repositories::settings::vault_active_files::VaultKind,
    repositories::{settings::SettingsRepository, vault::VaultRepository},
    repositories::{vault::scan_json, vault_filter::VaultFilter},
};

const GIT_TIMEOUT: Duration = Duration::from_secs(60);
const MAX_GIT_OUTPUT_BYTES: usize = 1024 * 1024;
const DEFAULT_GITIGNORE: &str = ".DS_Store\n.idea/\n.vscode/\n*.tmp\n.migrated-from-db\n";
const DEFAULT_COMMIT_MESSAGE: &str = "MooTool JSON checkpoint";

#[derive(Default)]
pub struct VaultGitManager {
    active: Mutex<HashMap<String, Arc<GitControl>>>,
    writing: Arc<Mutex<HashSet<PathBuf>>>,
}

#[derive(Default)]
pub(super) struct GitControl {
    credential_origin: Option<String>,
    cancelled: AtomicBool,
    notify: Notify,
}

impl GitControl {
    pub(super) fn for_remote(remote: &str) -> Arc<Self> {
        Arc::new(Self {
            credential_origin: https_origin(remote),
            ..Self::default()
        })
    }
}

// Both editors can point to the same directory. Keep the lock across a whole
// action (including add + commit), without queuing commands for a stale Vault.
pub(super) struct VaultGitWrite {
    writing: Arc<Mutex<HashSet<PathBuf>>>,
    root: PathBuf,
}

impl Drop for VaultGitWrite {
    fn drop(&mut self) {
        if let Ok(mut roots) = self.writing.lock() {
            roots.remove(&self.root);
        }
    }
}

impl VaultGitManager {
    pub(super) fn begin_write(&self, root: &Path) -> Result<VaultGitWrite, String> {
        let root = root
            .canonicalize()
            .map_err(|error| format!("Invalid Vault directory: {error}"))?;
        let mut roots = self
            .writing
            .lock()
            .map_err(|_| "Vault Git manager state poisoned")?;
        if !roots.insert(root.clone()) {
            return Err("A Git operation is already running in this Vault".into());
        }
        Ok(VaultGitWrite {
            writing: self.writing.clone(),
            root,
        })
    }

    fn register(&self, request_id: &str, remote: &str) -> Result<Arc<GitControl>, String> {
        if request_id.is_empty()
            || request_id.len() > 128
            || !request_id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
        {
            return Err("invalid Vault Git request ID".into());
        }
        let mut active = self
            .active
            .lock()
            .map_err(|_| "Vault Git manager state poisoned")?;
        if active.contains_key(request_id) {
            return Err("Vault Git request ID is already active".into());
        }
        let control = GitControl::for_remote(remote);
        active.insert(request_id.into(), control.clone());
        Ok(control)
    }

    fn finish(&self, request_id: &str) {
        if let Ok(mut active) = self.active.lock() {
            active.remove(request_id);
        }
    }

    fn cancel(&self, request_id: &str) -> bool {
        let control = self
            .active
            .lock()
            .ok()
            .and_then(|active| active.get(request_id).cloned());
        if let Some(control) = control {
            control.cancelled.store(true, Ordering::SeqCst);
            control.notify.notify_one();
            true
        } else {
            false
        }
    }
}

// A tool may only access its current workspace. The frontend's default Quick
// Note key can be logical, so use the resolved storage path for persistence.
#[tauri::command]
pub fn vault_active_file(
    caller: tauri::Webview,
    app: tauri::AppHandle,
    root_directory: String,
    relative_path: Option<String>,
) -> AppResult<Option<String>> {
    let (kind, root) = if caller.label() == ManagedToolId::Json.webview_label() {
        let root = app.state::<VaultRepository>().root()?;
        if root != Path::new(&root_directory) {
            return Err("JSON workspace changed".into());
        }
        if let Some(path) = &relative_path {
            crate::repositories::vault::check_document(&root, path)?;
        }
        (VaultKind::Json, root)
    } else if caller.label() == ManagedToolId::QuickNote.webview_label() {
        let vault = super::quick_note_files::open_vault_in_workspace(&app, &root_directory)?;
        if let Some(path) = &relative_path {
            vault.check_document(path)?;
        }
        (VaultKind::QuickNote, vault.root().to_path_buf())
    } else {
        return Err("This tool cannot access the Vault selection".into());
    };
    let settings = app.state::<SettingsRepository>();
    if let Some(path) = &relative_path {
        settings.active_files.remember(kind, &root, path);
    }
    Ok(settings.active_files.get(kind, &root))
}

#[tauri::command]
pub async fn get_vault_snapshot(
    repository: tauri::State<'_, VaultRepository>,
    settings: tauri::State<'_, SettingsRepository>,
) -> AppResult<VaultSnapshot> {
    vault_snapshot(&repository, settings.snapshot().vault.hide_gitignored_files).await
}

async fn vault_snapshot(
    repository: &VaultRepository,
    hide_ignored: bool,
) -> AppResult<VaultSnapshot> {
    let Some(root) = repository.configured_root()? else {
        return Ok(VaultSnapshot {
            root_path: None,
            files: Vec::new(),
            directories: Vec::new(),
            git: git_availability().await,
        });
    };
    let scan_root = root.clone();
    let listing = tauri::async_runtime::spawn_blocking(move || {
        let filter = VaultFilter::new(&scan_root, hide_ignored);
        scan_json(&scan_root, Some(&filter))
    })
    .await
    .map_err(|error| format!("Vault listing failed: {error}"))??;
    Ok(VaultSnapshot {
        root_path: Some(root.to_string_lossy().into_owned()),
        files: listing.files,
        directories: listing.directories,
        git: inspect_git_status(&root).await?,
    })
}

#[tauri::command]
pub async fn configure_vault(
    app: tauri::AppHandle,
    repository: tauri::State<'_, VaultRepository>,
    settings: tauri::State<'_, SettingsRepository>,
    root_directory: String,
) -> AppResult<VaultSnapshot> {
    let previous_root = repository.configured_root()?;
    let root = repository.configure(&app, PathBuf::from(root_directory))?;
    let mut next = settings.snapshot();
    let root_path = root.to_string_lossy().into_owned();
    next.vault.root_directory = Some(root_path.clone());
    next.vault.json_path = root_path;
    let saved = match settings.replace(next) {
        Ok(saved) => saved,
        Err(error) => {
            if let Some(previous_root) = previous_root {
                let _ = repository.configure(&app, previous_root);
            } else {
                let _ = repository.disconnect();
            }
            return Err(error.into());
        }
    };
    app.emit(SETTINGS_CHANGED_EVENT, &saved)
        .map_err(|error| format!("Vault was configured but settings sync failed: {error}"))?;
    tracing::info!(vault.root = %crate::contracts::error::redact_for_log(&root.to_string_lossy()), "JSON Vault configured");
    vault_snapshot(&repository, saved.vault.hide_gitignored_files).await
}

#[tauri::command]
pub fn disconnect_vault(
    app: tauri::AppHandle,
    repository: tauri::State<'_, VaultRepository>,
    settings: tauri::State<'_, SettingsRepository>,
) -> AppResult<()> {
    repository.disconnect()?;
    let mut next = settings.snapshot();
    next.vault.root_directory = None;
    next.vault.json_path.clear();
    let saved = settings.replace(next.clone())?;
    configure_from_settings(&app, &repository, &saved, None);
    app.emit(SETTINGS_CHANGED_EVENT, &saved)
        .map_err(|error| format!("Vault was disconnected but settings sync failed: {error}"))?;
    tracing::info!("JSON Vault restored to the default data directory");
    Ok(())
}

#[tauri::command]
pub async fn search_vault_contents(
    caller: tauri::Webview,
    app: tauri::AppHandle,
    root_directory: String,
    keyword: String,
    paths: Vec<String>,
) -> AppResult<Vec<String>> {
    if caller.label() != ManagedToolId::Json.webview_label() {
        return Err("Only JSON can search the JSON workspace".into());
    }
    let root = PathBuf::from(root_directory);
    let generation = app.state::<VaultRepository>().begin_search(&root)?;
    // An empty query invalidates in-flight reads when the search field is cleared.
    if keyword.is_empty() {
        return Ok(Vec::new());
    }
    let hide = app
        .state::<SettingsRepository>()
        .snapshot()
        .vault
        .hide_gitignored_files;
    Ok(tauri::async_runtime::spawn_blocking(move || {
        app.state::<VaultRepository>()
            .search_contents(&root, generation, &keyword, paths, hide)
    })
    .await
    .map_err(|error| format!("JSON Vault search failed: {error}"))??)
}

#[tauri::command]
pub fn read_vault_document(
    repository: tauri::State<'_, VaultRepository>,
    relative_path: String,
    root_directory: Option<String>,
) -> AppResult<VaultDocument> {
    Ok(match root_directory.as_deref() {
        Some(root) => repository.read_workspace_document(Path::new(root), &relative_path)?,
        None => repository.read_document(&relative_path)?,
    })
}

#[tauri::command]
pub fn ensure_vault_workspace_document(
    repository: tauri::State<'_, VaultRepository>,
    settings: tauri::State<'_, SettingsRepository>,
    root_directory: String,
) -> AppResult<Option<VaultDocument>> {
    let root = Path::new(&root_directory);
    if repository.configured_root()?.as_deref() != Some(root) {
        return Ok(None);
    }
    Ok(repository
        .ensure_workspace_document(root, settings.snapshot().vault.hide_gitignored_files)?)
}

#[tauri::command]
pub fn save_vault_document(
    repository: tauri::State<'_, VaultRepository>,
    request: VaultSaveRequest,
) -> AppResult<VaultDocument> {
    let document = repository.save_document(request)?;
    tracing::info!(vault.document = %document.relative_path, "JSON Vault document saved");
    Ok(document)
}

#[tauri::command]
pub fn create_vault_directory(
    repository: tauri::State<'_, VaultRepository>,
    root_directory: String,
    relative_path: String,
) -> AppResult<String> {
    let path = repository.create_directory(Path::new(&root_directory), &relative_path)?;
    tracing::info!(vault.directory = %path, "JSON Vault directory created");
    Ok(path)
}

#[tauri::command]
pub fn move_vault_entry(
    settings: tauri::State<'_, SettingsRepository>,
    repository: tauri::State<'_, VaultRepository>,
    root_directory: String,
    relative_path: String,
    destination_path: String,
    expected_fingerprint: Option<String>,
) -> AppResult<String> {
    let path = repository.move_entry(
        Path::new(&root_directory),
        &relative_path,
        &destination_path,
        expected_fingerprint.as_deref(),
    )?;
    settings.active_files.relocate(
        VaultKind::Json,
        Path::new(&root_directory),
        &relative_path,
        &path,
    );
    tracing::info!(vault.entry = %relative_path, vault.destination = %path, "JSON Vault entry moved");
    Ok(path)
}

#[tauri::command]
pub fn duplicate_vault_document(
    repository: tauri::State<'_, VaultRepository>,
    root_directory: String,
    relative_path: String,
    destination_path: String,
    expected_fingerprint: String,
) -> AppResult<VaultDocument> {
    let document = repository.duplicate_document(
        Path::new(&root_directory),
        &relative_path,
        &destination_path,
        &expected_fingerprint,
    )?;
    tracing::info!(vault.document = %document.relative_path, "JSON Vault document duplicated");
    Ok(document)
}

#[tauri::command]
pub fn delete_vault_entry(
    repository: tauri::State<'_, VaultRepository>,
    root_directory: String,
    relative_path: String,
    expected_fingerprint: Option<String>,
) -> AppResult<VaultTrashResult> {
    let result = repository.trash_entry(
        Path::new(&root_directory),
        &relative_path,
        expected_fingerprint.as_deref(),
    )?;
    tracing::info!(vault.entry = %result.relative_path, "JSON Vault entry deleted");
    Ok(result)
}

#[tauri::command]
pub async fn export_vault_files(
    repository: tauri::State<'_, VaultRepository>,
    caller: tauri::Webview,
    root_directory: String,
    relative_paths: Vec<String>,
) -> AppResult<Option<usize>> {
    let root = Path::new(&root_directory);
    let batch = super::vault_export::ExportBatch::prepare(relative_paths, |path| {
        Ok((
            repository.read_workspace_document(root, path)?.content,
            None,
        ))
    })?;
    Ok(batch.choose_and_write(&caller, || check_export_root(&repository, root))?)
}

fn check_export_root(repository: &VaultRepository, root: &Path) -> Result<(), String> {
    if repository.root()? != root {
        return Err("JSON workspace changed".into());
    }
    Ok(())
}

#[tauri::command]
pub fn reveal_vault_root(
    repository: tauri::State<'_, VaultRepository>,
    root_directory: String,
) -> AppResult<()> {
    let root = Path::new(&root_directory);
    check_export_root(&repository, root)?;
    open_directory(root)
}

#[tauri::command]
pub fn reveal_vault_entry(
    repository: tauri::State<'_, VaultRepository>,
    relative_path: String,
    root_directory: String,
) -> AppResult<()> {
    reveal_path(&repository.resolve_entry(Path::new(&root_directory), &relative_path)?)
}

pub(super) fn reveal_path(path: &std::path::Path) -> AppResult<()> {
    let target = path.to_string_lossy().to_string();
    let mut command = if cfg!(target_os = "macos") {
        let mut command = std::process::Command::new("open");
        command.args(["-R", &target]);
        command
    } else if cfg!(target_os = "windows") {
        let mut command = std::process::Command::new("explorer");
        command.arg(format!("/select,{target}"));
        command
    } else {
        let mut command = std::process::Command::new("xdg-open");
        command.arg(path.parent().unwrap_or(path));
        command
    };
    let status = command
        .status()
        .map_err(|error| format!("failed to reveal path: {error}"))?;
    if status.success() || cfg!(target_os = "windows") {
        Ok(())
    } else {
        Err(format!("failed to reveal path: {status}").into())
    }
}

pub(crate) fn open_directory(path: &std::path::Path) -> AppResult<()> {
    open_path(path)
}

pub(super) fn open_path(path: &std::path::Path) -> AppResult<()> {
    let target = path.to_string_lossy().to_string();
    let mut command = if cfg!(target_os = "macos") {
        let mut command = std::process::Command::new("open");
        command.arg(&target);
        command
    } else if cfg!(target_os = "windows") {
        let mut command = std::process::Command::new("explorer");
        command.arg(&target);
        command
    } else {
        let mut command = std::process::Command::new("xdg-open");
        command.arg(&target);
        command
    };
    let status = command
        .status()
        .map_err(|error| format!("failed to open path: {error}"))?;
    if status.success() || cfg!(target_os = "windows") {
        Ok(())
    } else {
        Err(format!("failed to open path: {status}").into())
    }
}

// Before the editors exist there is no unsaved draft to guard. As soon as
// either editor for the same directory exists, defer to its own scheduler.
fn unopened_root(app: &tauri::AppHandle, root: &Path, roots: &[(ManagedToolId, PathBuf)]) -> bool {
    roots
        .iter()
        .all(|(tool, path)| path != root || app.get_webview(tool.webview_label()).is_none())
}

fn can_auto_pull(status: &VaultGitStatus) -> bool {
    status.repository
        && !status.remote.is_empty()
        && !status.dirty
        && !status.merging
        && status.conflicts == 0
}

#[tauri::command]
pub async fn pull_unopened_vaults(
    caller: tauri::Webview,
    app: tauri::AppHandle,
    settings: tauri::State<'_, SettingsRepository>,
    repository: tauri::State<'_, VaultRepository>,
    manager: tauri::State<'_, VaultGitManager>,
    revision: u64,
) -> AppResult<()> {
    super::tool_webview::require_shell(&caller)?;
    let snapshot = settings.snapshot();
    if snapshot.revision != revision || snapshot.vault.auto_pull_minutes == 0 {
        return Ok(());
    }
    let roots: Vec<_> = [
        (
            ManagedToolId::QuickNote,
            super::quick_note_files::vault_root(&app, &snapshot),
        ),
        (ManagedToolId::Json, repository.root()),
    ]
    .into_iter()
    .filter_map(|(tool, path)| Some((tool, path.ok()?.canonicalize().ok()?)))
    .collect();
    let mut seen = HashSet::new();
    for (_, root) in &roots {
        if !seen.insert(root) || !root.join(".git").exists() || !unopened_root(&app, root, &roots) {
            continue;
        }
        let Ok(_write) = manager.begin_write(root) else {
            continue;
        };
        let Ok(status) = inspect_git_status(root).await else {
            continue;
        };
        if can_auto_pull(&status)
            && settings.snapshot().revision == revision
            && unopened_root(&app, root, &roots)
        {
            // Failed background pulls will be retried on the next interval.
            let _ = pull_repository(
                root,
                GitControl::for_remote(&snapshot.vault.git_remote),
                &snapshot.vault.git_username,
            )
            .await;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn get_vault_git_status(
    repository: tauri::State<'_, VaultRepository>,
    root_directory: String,
) -> AppResult<VaultGitStatus> {
    Ok(inspect_git_status(&git_workspace_root(&repository, &root_directory)?).await?)
}

#[tauri::command]
pub async fn get_vault_git_details(
    repository: tauri::State<'_, VaultRepository>,
    root_directory: String,
    relative_path: Option<String>,
) -> AppResult<VaultGitDetails> {
    let root = git_workspace_root(&repository, &root_directory)?;
    Ok(VaultGitDetails {
        commits: git_history(&root, relative_path.as_deref()).await?,
    })
}

// Opening the panel needs only the log. Read file contents on demand through
// get_vault_git_diff, never an unbounded working-tree patch just to show history.
pub(super) async fn git_history(
    root: &Path,
    path: Option<&str>,
) -> Result<Vec<VaultGitCommit>, String> {
    if require_repository_root(root).await.is_err() {
        return Ok(Vec::new());
    }
    let mut args = vec![
        "log",
        "-n",
        "50",
        "-z",
        "--format=%H%x00%h%x00%an%x00%aI%x00%s",
    ];
    if let Some(path) = path {
        args.extend(["--", validate_git_relative_path(path)?]);
    }
    let log = run_git_unmanaged(root, &args).await?;
    if !log.status.success() {
        return Ok(Vec::new());
    }
    Ok(parse_git_commits(&String::from_utf8_lossy(&log.stdout)))
}

#[tauri::command]
pub async fn get_vault_git_diff(
    repository: tauri::State<'_, VaultRepository>,
    root_directory: String,
    input: VaultGitDiffInput,
) -> AppResult<VaultGitDiffResult> {
    Ok(diff_vault_files(&git_workspace_root(&repository, &root_directory)?, &input).await?)
}

#[tauri::command]
pub async fn configure_vault_git_remote(
    manager: tauri::State<'_, VaultGitManager>,
    repository: tauri::State<'_, VaultRepository>,
    remote: String,
    root_directory: String,
) -> AppResult<VaultGitStatus> {
    let root = git_workspace_root(&repository, &root_directory)?;
    let _write = manager.begin_write(&root)?;
    set_origin(&root, &remote).await?;
    Ok(inspect_git_status(&root).await?)
}

pub(super) async fn set_origin(root: &Path, remote: &str) -> Result<(), String> {
    require_repository_root(root).await?;
    let remote = validate_git_remote(remote)?;
    let current = run_git_unmanaged(root, &["remote", "get-url", "origin"]).await?;
    let exists = current.status.success();
    let output = if remote.is_empty() {
        if exists {
            run_git_unmanaged(root, &["remote", "remove", "origin"]).await?
        } else {
            return Ok(());
        }
    } else if exists {
        run_git_unmanaged(root, &["remote", "set-url", "origin", &remote]).await?
    } else {
        run_git_unmanaged(root, &["remote", "add", "origin", &remote]).await?
    };
    if !output.status.success() {
        return Err(bounded_output(output.stderr));
    }
    Ok(())
}

#[tauri::command]
pub async fn run_vault_git(
    repository: tauri::State<'_, VaultRepository>,
    manager: tauri::State<'_, VaultGitManager>,
    settings: tauri::State<'_, SettingsRepository>,
    request: VaultGitRequest,
) -> AppResult<VaultGitResult> {
    validate_git_request(&request)?;
    let root = git_workspace_root(&repository, &request.root_directory)?;
    if request.editor_dirty && request.operation == VaultGitOperation::Commit {
        return Err(
            "save or discard editor changes before running this Vault Git operation".into(),
        );
    }
    let preferences = settings.snapshot().vault;
    let request_id = request.request_id.clone();
    let _write = manager.begin_write(&root)?;
    let control = manager.register(&request_id, &preferences.git_remote)?;
    let result = execute_git_operation(&root, &request, control, &preferences.git_username).await;
    manager.finish(&request_id);
    let result = result?;
    tracing::info!(
        git.operation = ?result.operation,
        git.success = result.success,
        "Vault Git operation finished"
    );
    Ok(result)
}

fn git_workspace_root(repository: &VaultRepository, expected: &str) -> Result<PathBuf, String> {
    let root = repository.root()?;
    if root != Path::new(expected) {
        return Err("JSON Vault changed before the Git operation could start".into());
    }
    Ok(root)
}

#[tauri::command]
pub fn cancel_vault_git(manager: tauri::State<'_, VaultGitManager>, request_id: String) -> bool {
    manager.cancel(&request_id)
}

pub fn configure_from_settings(
    app: &tauri::AppHandle,
    repository: &VaultRepository,
    settings: &crate::contracts::settings::AppSettings,
    data_root: Option<&Path>,
) {
    if let Err(error) = try_configure_from_settings(app, repository, settings, data_root) {
        tracing::warn!(error.message = %crate::contracts::error::redact_for_log(&error), "saved JSON Vault is unavailable");
    }
}

pub(crate) fn try_configure_from_settings(
    app: &tauri::AppHandle,
    repository: &VaultRepository,
    settings: &crate::contracts::settings::AppSettings,
    data_root: Option<&Path>,
) -> Result<(), String> {
    let data_directory = if let Some(root) = data_root {
        root.to_path_buf()
    } else if let Some(config) = app.try_state::<super::native_acceptance::NativeAcceptanceConfig>()
    {
        config.data_root.clone()
    } else {
        super::settings::data_directory(app, settings)?
    };
    let root = settings.vault.resolved_json_vault(&data_directory);
    std::fs::create_dir_all(&root)
        .map_err(|error| format!("could not prepare JSON Vault directory: {error}"))?;
    repository.configure(app, root)?;
    Ok(())
}

pub(super) async fn execute_git_operation(
    root: &Path,
    request: &VaultGitRequest,
    control: Arc<GitControl>,
    username: &str,
) -> Result<VaultGitResult, String> {
    if request.operation != VaultGitOperation::Init {
        require_repository_root(root).await?;
    }
    match request.operation {
        VaultGitOperation::Init => initialize_repository(root, control, username).await,
        VaultGitOperation::Fetch => {
            let output =
                run_remote_git(root, &["fetch", "--prune", "origin"], control, username).await?;
            Ok(git_result(VaultGitOperation::Fetch, output))
        }
        VaultGitOperation::Pull => pull_repository(root, control, username).await,
        VaultGitOperation::Push => push_repository(root, control, username).await,
        VaultGitOperation::Commit => {
            commit_changes(
                root,
                request.message.as_deref().unwrap_or(DEFAULT_COMMIT_MESSAGE),
                username,
                control,
            )
            .await
        }
        VaultGitOperation::Discard => discard_change(root, request.path.as_deref(), control).await,
        VaultGitOperation::AbortMerge => abort_merge(root, control).await,
        VaultGitOperation::ResolveConflict => {
            resolve_conflict(
                root,
                request.path.as_deref(),
                request.strategy.as_deref(),
                control,
            )
            .await
        }
        VaultGitOperation::ContinueOperation => continue_operation(root, username, control).await,
    }
}

pub(super) fn ensure_gitignore(root: &Path) -> Result<(), String> {
    use std::io::{ErrorKind, Write};

    match std::fs::File::create_new(root.join(".gitignore")) {
        Ok(mut file) => file.write_all(DEFAULT_GITIGNORE.as_bytes()),
        Err(error) if error.kind() == ErrorKind::AlreadyExists => Ok(()),
        Err(error) => Err(error),
    }
    .map_err(|error| format!("failed to write gitignore: {error}"))
}

pub(super) fn git_commit_message(value: &str) -> Result<&str, String> {
    let message = value.trim();
    if message.is_empty() {
        return Err("Commit message is required".into());
    }
    // Electron limits messages to 300 UTF-16 units. Keep the final character intact.
    let mut units = 0;
    for (index, character) in message.char_indices() {
        units += character.len_utf16();
        if units > 300 {
            return Ok(&message[..index]);
        }
        if character == '\0' {
            return Err("Invalid Git commit message".into());
        }
    }
    Ok(message)
}

pub(super) async fn initialize_repository(
    root: &Path,
    control: Arc<GitControl>,
    username: &str,
) -> Result<VaultGitResult, String> {
    if inspect_git_status(root).await?.repository {
        return Ok(message_result(
            VaultGitOperation::Init,
            true,
            "Git repository is already initialized",
        ));
    }
    let initialized = run_git(root, &["init"], control.clone()).await?;
    if !initialized.status.success() {
        return Ok(git_result(VaultGitOperation::Init, initialized));
    }
    ensure_gitignore(root)?;
    if !inspect_git_status(root).await?.dirty {
        return Ok(git_result(VaultGitOperation::Init, initialized));
    }
    let mut committed =
        commit_changes(root, "Initial MooTool Vault setup", username, control).await?;
    committed.operation = VaultGitOperation::Init;
    Ok(committed)
}

pub(super) async fn push_repository(
    root: &Path,
    control: Arc<GitControl>,
    username: &str,
) -> Result<VaultGitResult, String> {
    let output = run_remote_git(root, &["push", "-u", "origin", "HEAD"], control, username).await?;
    Ok(git_result(VaultGitOperation::Push, output))
}

async fn pull_repository(
    root: &Path,
    control: Arc<GitControl>,
    username: &str,
) -> Result<VaultGitResult, String> {
    if inspect_git_status(root).await?.merging {
        return Ok(message_result(
            VaultGitOperation::Pull,
            false,
            "Finish or abort the current merge/rebase before pulling",
        ));
    }
    let output =
        run_remote_git(root, &["pull", "--no-rebase", "origin"], control, username).await?;
    Ok(git_result(VaultGitOperation::Pull, output))
}

pub(super) async fn commit_changes(
    root: &Path,
    message: &str,
    username: &str,
    control: Arc<GitControl>,
) -> Result<VaultGitResult, String> {
    let message = git_commit_message(message)?;
    let status = inspect_git_status(root).await?;
    if !status.repository {
        return Err("Git repository is not initialized".into());
    }
    if status.merging || status.conflicts > 0 {
        return Ok(message_result(
            VaultGitOperation::Commit,
            false,
            "Finish or abort the current merge/rebase before creating a checkpoint",
        ));
    }
    if !status.dirty {
        return Ok(message_result(
            VaultGitOperation::Commit,
            true,
            "No changes to commit",
        ));
    }
    ensure_identity(root, username).await?;
    let added = run_git(root, &["add", "--all"], control.clone()).await?;
    if !added.status.success() {
        return Ok(git_result(VaultGitOperation::Commit, added));
    }
    let committed = run_git(root, &["commit", "--message", message], control).await?;
    Ok(git_result(VaultGitOperation::Commit, committed))
}

async fn ensure_identity(root: &Path, username: &str) -> Result<(), String> {
    let name = if username.trim().is_empty() {
        "MooTool".to_string()
    } else {
        username.trim().to_string()
    };
    let current_name = run_git_unmanaged(root, &["config", "--get", "user.name"]).await?;
    if !current_name.status.success() {
        let output = run_git_unmanaged(root, &["config", "user.name", &name]).await?;
        if !output.status.success() {
            return Err(bounded_output(output.stderr));
        }
    }
    let current_email = run_git_unmanaged(root, &["config", "--get", "user.email"]).await?;
    if !current_email.status.success() {
        let output = run_git_unmanaged(root, &["config", "user.email", "mootool@local"]).await?;
        if !output.status.success() {
            return Err(bounded_output(output.stderr));
        }
    }
    Ok(())
}

async fn require_repository_root(root: &Path) -> Result<(), String> {
    let top = run_git_unmanaged(root, &["rev-parse", "--show-toplevel"]).await?;
    if !top.status.success() || !same_worktree(root, &top.stdout) {
        return Err("Git repository is not initialized in the Vault root".into());
    }
    Ok(())
}

pub(super) fn same_worktree(root: &Path, output: &[u8]) -> bool {
    let Ok(top) = std::str::from_utf8(output) else {
        return false;
    };
    let Ok(actual) = Path::new(top.trim_end_matches(['\r', '\n'])).canonicalize() else {
        return false;
    };
    root.canonicalize().is_ok_and(|expected| actual == expected)
}

pub(super) async fn inspect_git_status(root: &Path) -> Result<VaultGitStatus, String> {
    if require_repository_root(root).await.is_err() {
        return Ok(git_availability().await);
    }
    let output = run_git_unmanaged(
        root,
        &[
            "status",
            "--porcelain=v1",
            "-z",
            "--branch",
            "--untracked-files=all",
        ],
    )
    .await;
    let Ok(output) = output else {
        return Ok(git_availability().await);
    };
    if !output.status.success() {
        return Ok(VaultGitStatus {
            available: true,
            ..VaultGitStatus::default()
        });
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let (header, changes) = parse_porcelain_z(&stdout);
    let changed_files = changes.len();
    let conflicts = changes.iter().filter(|change| change.conflict).count() as u32;
    let branch = parse_branch(&header);
    let remote = run_git_unmanaged(root, &["remote", "get-url", "origin"])
        .await
        .ok()
        .filter(|output| output.status.success())
        .map(|output| bounded_output(output.stdout).trim().to_string())
        .unwrap_or_default();
    let merging = run_git_unmanaged(root, &["rev-parse", "-q", "--verify", "MERGE_HEAD"])
        .await
        .is_ok_and(|output| output.status.success());
    let rebase = rebase_in_progress(root).await;
    Ok(VaultGitStatus {
        available: true,
        repository: true,
        branch,
        dirty: changed_files > 0,
        changed_files,
        ahead: parse_counter(&header, "ahead "),
        behind: parse_counter(&header, "behind "),
        remote,
        conflicts,
        merging: merging || rebase,
        operation: if rebase {
            "rebase"
        } else if merging {
            "merge"
        } else {
            "none"
        }
        .into(),
        changes,
    })
}

async fn rebase_in_progress(root: &Path) -> bool {
    for name in ["rebase-merge", "rebase-apply"] {
        let Ok(output) = run_git_unmanaged(root, &["rev-parse", "--git-path", name]).await else {
            continue;
        };
        if output.status.success() && root.join(bounded_output(output.stdout).trim()).exists() {
            return true;
        }
    }
    false
}

async fn git_availability() -> VaultGitStatus {
    let available = timeout(
        Duration::from_secs(5),
        Command::new("git")
            .arg("--version")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .status(),
    )
    .await
    .ok()
    .and_then(Result::ok)
    .is_some_and(|status| status.success());
    VaultGitStatus {
        available,
        ..VaultGitStatus::default()
    }
}

// The helper is a constant shell fragment interpreted by Git (including Git
// for Windows). Only the credential "get" operation needs an answer. Neither
// credential goes into a command line, a script on disk or repository config.
fn configure_https_credentials(
    command: &mut Command,
    origin: &str,
    username: &str,
    token: &str,
) -> Result<(), String> {
    if token.is_empty() {
        return Ok(());
    }
    if username.contains(['\r', '\n', '\0']) || token.contains(['\r', '\n', '\0']) {
        return Err("Invalid Git credential".into());
    }
    let helper = r#"!f() { if test "$1" = get; then printf 'username=%s\npassword=%s\n' "$MOOTOOL_GIT_USERNAME" "$MOOTOOL_GIT_TOKEN"; fi; }; f"#;
    command
        .args(["-c", "credential.helper=", "-c"])
        .arg(format!("credential.{origin}.helper={helper}"))
        .env("MOOTOOL_GIT_USERNAME", username)
        .env("MOOTOOL_GIT_TOKEN", token);
    Ok(())
}

fn https_origin(remote: &str) -> Option<String> {
    let url = tauri::Url::parse(remote.trim()).ok()?;
    (url.scheme() == "https" && url.host().is_some()).then(|| url.origin().ascii_serialization())
}

async fn run_remote_git(
    root: &Path,
    arguments: &[&str],
    control: Arc<GitControl>,
    username: &str,
) -> Result<std::process::Output, String> {
    let mut command = git_command(root, &[]);
    let mut query = vec!["remote", "get-url"];
    if arguments.first() == Some(&"push") {
        query.push("--push");
    }
    query.push("origin");
    let remote = run_git_unmanaged(root, &query).await?;
    // Keep SSH, local mirrors and plain HTTP on their own Git credentials.
    let token = if remote.status.success()
        && let Some(origin) = &control.credential_origin
        && https_origin(&String::from_utf8_lossy(&remote.stdout)).as_ref() == Some(origin)
    {
        let token = tauri::async_runtime::spawn_blocking(super::secure_credentials::load_git_token)
            .await
            .map_err(|error| format!("Git credential task failed: {error}"))??
            .unwrap_or_default();
        configure_https_credentials(&mut command, origin, username, &token)?;
        token
    } else {
        String::new()
    };
    command.args(arguments);
    let mut output = run_controlled(command, control).await?;
    if !token.is_empty() {
        for bytes in [&mut output.stdout, &mut output.stderr] {
            *bytes = String::from_utf8_lossy(bytes)
                .replace(&token, "[redacted]")
                .into_bytes();
        }
    }
    Ok(output)
}

async fn run_git(
    root: &Path,
    arguments: &[&str],
    control: Arc<GitControl>,
) -> Result<std::process::Output, String> {
    let output = run_controlled(git_command(root, arguments), control.clone()).await?;
    if !is_index_lock_failure(&output) {
        return Ok(output);
    }
    tokio::time::sleep(Duration::from_millis(250)).await;
    let retry = run_controlled(git_command(root, arguments), control.clone()).await?;
    if is_index_lock_failure(&retry)
        && !control.cancelled.load(Ordering::SeqCst)
        && super::vault_index::clear_stale_lock(root).await
    {
        return run_controlled(git_command(root, arguments), control).await;
    }
    Ok(retry)
}

fn is_index_lock_failure(output: &std::process::Output) -> bool {
    !output.status.success()
        && String::from_utf8_lossy(&output.stderr).lines().any(|line| {
            let line = line.to_ascii_lowercase();
            line.contains("unable to create")
                && line.contains("index.lock")
                && line.contains("file exists")
        })
}

async fn run_controlled(
    mut command: Command,
    control: Arc<GitControl>,
) -> Result<std::process::Output, String> {
    if control.cancelled.load(Ordering::SeqCst) {
        return Err("Vault Git operation cancelled".into());
    }
    let future = command.output();
    tokio::pin!(future);
    tokio::select! {
        result = &mut future => result.map_err(|error| format!("failed to run system Git: {error}")),
        _ = control.notify.notified() => Err("Vault Git operation cancelled".into()),
        _ = tokio::time::sleep(GIT_TIMEOUT) => Err("Vault Git operation timed out".into()),
    }
}

pub(super) async fn run_git_unmanaged(
    root: &Path,
    arguments: &[&str],
) -> Result<std::process::Output, String> {
    timeout(
        Duration::from_secs(10),
        git_command(root, arguments).output(),
    )
    .await
    .map_err(|_| "Vault Git status timed out".to_string())?
    .map_err(|error| format!("failed to run system Git: {error}"))
}

// Explicit .git selection prevents Git from discovering a containing project,
// including when a Vault loses its own repository between two commands.
pub(super) fn vault_git_command(root: &Path) -> std::process::Command {
    let mut command = std::process::Command::new("git");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    command
        .current_dir(root)
        .args(["--git-dir=.git", "--literal-pathspecs"])
        .env_remove("GIT_DIR")
        .env_remove("GIT_COMMON_DIR")
        .env_remove("GIT_WORK_TREE")
        .env_remove("GIT_INDEX_FILE")
        .env_remove("GIT_OBJECT_DIRECTORY")
        .env_remove("MOOTOOL_GIT_TOKEN")
        .env_remove("MOOTOOL_GIT_USERNAME")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null());
    command
}

fn git_command(root: &Path, arguments: &[&str]) -> Command {
    let mut command = Command::from(vault_git_command(root));
    command
        .args(arguments)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    command
}

fn git_result(operation: VaultGitOperation, output: std::process::Output) -> VaultGitResult {
    VaultGitResult {
        operation,
        success: output.status.success(),
        exit_code: output.status.code(),
        stdout: bounded_output(output.stdout),
        stderr: bounded_output(output.stderr),
    }
}

fn message_result(operation: VaultGitOperation, success: bool, message: &str) -> VaultGitResult {
    VaultGitResult {
        operation,
        success,
        exit_code: Some(if success { 0 } else { 1 }),
        stdout: if success {
            message.to_string()
        } else {
            String::new()
        },
        stderr: if success {
            String::new()
        } else {
            message.to_string()
        },
    }
}

fn bounded_output(bytes: Vec<u8>) -> String {
    let mut value =
        String::from_utf8_lossy(&bytes[..bytes.len().min(MAX_GIT_OUTPUT_BYTES)]).into_owned();
    if bytes.len() > MAX_GIT_OUTPUT_BYTES {
        value.push_str("\n… output truncated …");
    }
    value
}

pub(super) fn validate_git_request(request: &VaultGitRequest) -> Result<(), String> {
    if request.message.as_ref().is_some_and(|message| {
        let trimmed = message.trim();
        trimmed.is_empty() || trimmed.contains('\0')
    }) {
        return Err("Commit message is required".into());
    }
    if request.operation != VaultGitOperation::Commit && request.message.is_some() {
        return Err("a commit message is only valid for the Vault Git commit operation".into());
    }
    let path_operation = matches!(
        request.operation,
        VaultGitOperation::Discard | VaultGitOperation::ResolveConflict
    );
    if request.path.is_some() && !path_operation {
        return Err("a Git path is only valid when discarding or resolving a conflict".into());
    }
    if request.strategy.is_some() && request.operation != VaultGitOperation::ResolveConflict {
        return Err("a conflict strategy is only valid when resolving a conflict".into());
    }
    if request.operation == VaultGitOperation::ResolveConflict
        && !matches!(request.strategy.as_deref(), Some("ours" | "theirs"))
    {
        return Err("Invalid conflict strategy".into());
    }
    if path_operation {
        validate_git_relative_path(request.path.as_deref().unwrap_or(""))?;
    }
    Ok(())
}

const DIFF_PREVIEW_LIMIT: u64 = 512 * 1024;

struct DiffPreview {
    text: String,
    state: &'static str,
}

impl DiffPreview {
    fn missing() -> Self {
        Self {
            text: String::new(),
            state: "text",
        }
    }
    fn binary() -> Self {
        Self {
            text: String::new(),
            state: "binary",
        }
    }
    fn too_large() -> Self {
        Self {
            text: String::new(),
            state: "too-large",
        }
    }
}

pub(super) async fn diff_vault_files(
    root: &Path,
    input: &VaultGitDiffInput,
) -> Result<VaultGitDiffResult, String> {
    let selected = input
        .path
        .as_deref()
        .filter(|path| !path.is_empty())
        .map(validate_git_relative_path)
        .transpose()?;
    if let Some(commit) = input
        .commit
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        validate_vault_commit(commit)?;
        require_repository_root(root).await?;
        return commit_diff(root, commit, selected).await;
    }
    let status = inspect_git_status(root).await?;
    if !status.repository {
        return Err("Git repository is not initialized in the Vault root".into());
    }
    let mut files = Vec::new();
    for change in status.changes {
        if selected.is_some_and(|path| path != change.path) {
            continue;
        }
        let before_path = change
            .original_path
            .clone()
            .unwrap_or_else(|| change.path.clone());
        let before = read_git_blob(root, "HEAD", &before_path).await;
        let after = read_worktree_preview(root, &change.path);
        files.push(build_vault_diff_file(change, before, after));
    }
    Ok(VaultGitDiffResult { files })
}

async fn commit_diff(
    root: &Path,
    commit: &str,
    selected: Option<&str>,
) -> Result<VaultGitDiffResult, String> {
    let parent = run_git_unmanaged(root, &["rev-parse", "--verify", &format!("{commit}^")]).await?;
    let parent_ref = parent
        .status
        .success()
        .then(|| bounded_output(parent.stdout).trim().to_string());
    let mut args = if let Some(parent_ref) = parent_ref.as_deref() {
        vec![
            "diff",
            "--name-status",
            "-z",
            "-M",
            "-C",
            parent_ref,
            commit,
        ]
    } else {
        vec![
            "diff-tree",
            "--root",
            "--no-commit-id",
            "--name-status",
            "-z",
            "-r",
            "-M",
            "-C",
            commit,
        ]
    };
    if let Some(path) = selected {
        args.extend(["--", path]);
    }
    let listed = run_git_unmanaged(root, &args).await?;
    if !listed.status.success() {
        return Err(bounded_output(if listed.stderr.is_empty() {
            listed.stdout
        } else {
            listed.stderr
        }));
    }
    let mut files = Vec::new();
    for change in parse_name_status(&bounded_output(listed.stdout)) {
        let before = if let Some(parent_ref) = &parent_ref {
            read_git_blob(
                root,
                parent_ref,
                change.original_path.as_deref().unwrap_or(&change.path),
            )
            .await
        } else {
            DiffPreview::missing()
        };
        let after = read_git_blob(root, commit, &change.path).await;
        files.push(build_vault_diff_file(change, before, after));
    }
    Ok(VaultGitDiffResult { files })
}

async fn read_git_blob(root: &Path, revision: &str, path: &str) -> DiffPreview {
    let spec = format!("{revision}:{path}");
    let Ok(size_output) = run_git_unmanaged(root, &["cat-file", "-s", &spec]).await else {
        return DiffPreview::missing();
    };
    if !size_output.status.success() {
        return DiffPreview::missing();
    }
    let size: u64 = bounded_output(size_output.stdout)
        .trim()
        .parse()
        .unwrap_or(0);
    if size > DIFF_PREVIEW_LIMIT {
        return DiffPreview::too_large();
    }
    let Ok(content) = run_git_unmanaged(root, &["cat-file", "blob", &spec]).await else {
        return DiffPreview::missing();
    };
    if !content.status.success() {
        return DiffPreview::missing();
    }
    preview_git_bytes(&content.stdout)
}

fn read_worktree_preview(root: &Path, path: &str) -> DiffPreview {
    if validate_git_relative_path(path).is_err() {
        return DiffPreview::binary();
    }
    let mut target = root.to_path_buf();
    for component in Path::new(path).components() {
        let std::path::Component::Normal(name) = component else {
            return DiffPreview::binary();
        };
        target.push(name);
        if target.is_symlink() {
            return DiffPreview::binary();
        }
    }
    let Ok(metadata) = std::fs::symlink_metadata(&target) else {
        return DiffPreview::missing();
    };
    if !metadata.is_file() || metadata.len() > DIFF_PREVIEW_LIMIT {
        return if metadata.is_file() {
            DiffPreview::too_large()
        } else {
            DiffPreview::binary()
        };
    }
    std::fs::read(&target)
        .map(|bytes| preview_git_bytes(&bytes))
        .unwrap_or_else(|_| DiffPreview::missing())
}

fn preview_git_bytes(bytes: &[u8]) -> DiffPreview {
    if bytes.contains(&0) {
        DiffPreview::binary()
    } else {
        DiffPreview {
            text: String::from_utf8_lossy(bytes).into_owned(),
            state: "text",
        }
    }
}

fn build_vault_diff_file(
    change: VaultGitChange,
    before: DiffPreview,
    after: DiffPreview,
) -> VaultGitDiffFile {
    let preview = if before.state == "binary" || after.state == "binary" {
        "binary"
    } else if before.state == "too-large" || after.state == "too-large" {
        "too-large"
    } else {
        "text"
    };
    VaultGitDiffFile {
        before: if preview == "text" {
            before.text
        } else {
            String::new()
        },
        after: if preview == "text" {
            after.text
        } else {
            String::new()
        },
        preview: preview.into(),
        path: change.path,
        original_path: change.original_path,
        status: change.status,
    }
}

pub(super) fn parse_name_status(output: &str) -> Vec<VaultGitChange> {
    let records: Vec<&str> = output.split('\0').collect();
    let mut changes = Vec::new();
    let mut index = 0;
    while index < records.len() {
        let record = records[index];
        index += 1;
        if record.is_empty() {
            continue;
        }
        let (status, inline_path) = record.split_once('\t').unwrap_or((record, ""));
        let renamed = status.starts_with('R') || status.starts_with('C');
        let original_path = if renamed {
            let value = if inline_path.is_empty() {
                take_record(&records, &mut index)
            } else {
                inline_path
            };
            Some(value.to_string()).filter(|value| !value.is_empty())
        } else {
            None
        };
        let path = if renamed || inline_path.is_empty() {
            take_record(&records, &mut index)
        } else {
            inline_path
        };
        if path.is_empty() {
            continue;
        }
        changes.push(VaultGitChange {
            path: path.to_string(),
            original_path,
            status: status.to_string(),
            conflict: false,
        });
    }
    changes
}

pub(super) fn parse_porcelain_z(output: &str) -> (String, Vec<VaultGitChange>) {
    let mut records = output.split('\0');
    let branch_line = records.next().unwrap_or_default().to_string();
    let records: Vec<&str> = records.collect();
    let mut changes = Vec::new();
    let mut index = 0;
    while index < records.len() {
        let record = records[index];
        index += 1;
        if record.len() < 4 {
            continue;
        }
        let status = record[..2].to_string();
        let path = record[3..].to_string();
        let renamed = status.contains('R') || status.contains('C');
        let original_path = if renamed {
            let value = take_record(&records, &mut index);
            Some(value.to_string()).filter(|value| !value.is_empty())
        } else {
            None
        };
        changes.push(VaultGitChange {
            path,
            original_path,
            status: status.clone(),
            conflict: porcelain_conflict(&status),
        });
    }
    (branch_line, changes)
}

fn take_record<'a>(records: &[&'a str], index: &mut usize) -> &'a str {
    let value = records.get(*index).copied().unwrap_or("");
    if *index < records.len() {
        *index += 1;
    }
    value
}

fn validate_vault_commit(value: &str) -> Result<(), String> {
    if (7..=40).contains(&value.len())
        && value.chars().all(|character| character.is_ascii_hexdigit())
    {
        Ok(())
    } else {
        Err("Invalid Git commit".into())
    }
}

async fn discard_change(
    root: &Path,
    path: Option<&str>,
    control: Arc<GitControl>,
) -> Result<VaultGitResult, String> {
    let path = validate_git_relative_path(path.unwrap_or(""))?.to_string();
    let status = inspect_git_status(root).await?;
    let Some(change) = status.changes.iter().find(|change| change.path == path) else {
        return Ok(message_result(
            VaultGitOperation::Discard,
            true,
            "No changes to discard",
        ));
    };
    if change.status == "??" {
        let output = run_git(root, &["clean", "-f", "--", &path], control).await?;
        return Ok(git_result(VaultGitOperation::Discard, output));
    }
    let restored = run_git(
        root,
        &[
            "restore",
            "--staged",
            "--worktree",
            "--source=HEAD",
            "--",
            &path,
        ],
        control.clone(),
    )
    .await?;
    if restored.status.success() {
        return Ok(git_result(VaultGitOperation::Discard, restored));
    }
    let output = run_git(root, &["checkout", "HEAD", "--", &path], control).await?;
    Ok(git_result(VaultGitOperation::Discard, output))
}

async fn abort_merge(root: &Path, control: Arc<GitControl>) -> Result<VaultGitResult, String> {
    let merge = run_git(root, &["merge", "--abort"], control.clone()).await?;
    if merge.status.success() {
        return Ok(git_result(VaultGitOperation::AbortMerge, merge));
    }
    let rebase = run_git(root, &["rebase", "--abort"], control).await?;
    Ok(git_result(VaultGitOperation::AbortMerge, rebase))
}

async fn resolve_conflict(
    root: &Path,
    path: Option<&str>,
    strategy: Option<&str>,
    control: Arc<GitControl>,
) -> Result<VaultGitResult, String> {
    let path = validate_git_relative_path(path.unwrap_or(""))?.to_string();
    if !matches!(strategy, Some("ours" | "theirs")) {
        return Err("Invalid conflict strategy".into());
    }
    let strategy = strategy.unwrap_or_default();
    let status = inspect_git_status(root).await?;
    if !status
        .changes
        .iter()
        .any(|change| change.path == path && change.conflict)
    {
        return Err("Git path is not conflicted".into());
    }
    let flag = format!("--{strategy}");
    let checkout = run_git(root, &["checkout", &flag, "--", &path], control.clone()).await?;
    if !checkout.status.success() {
        return Ok(git_result(VaultGitOperation::ResolveConflict, checkout));
    }
    let added = run_git(root, &["add", "--", &path], control).await?;
    Ok(git_result(VaultGitOperation::ResolveConflict, added))
}

async fn continue_operation(
    root: &Path,
    username: &str,
    control: Arc<GitControl>,
) -> Result<VaultGitResult, String> {
    let status = inspect_git_status(root).await?;
    if status.operation == "none" {
        return Ok(message_result(
            VaultGitOperation::ContinueOperation,
            false,
            "No merge or rebase is in progress",
        ));
    }
    if status.conflicts > 0 {
        return Ok(message_result(
            VaultGitOperation::ContinueOperation,
            false,
            "Resolve all conflicts before continuing",
        ));
    }
    ensure_identity(root, username).await?;
    let output = if status.operation == "rebase" {
        run_git(
            root,
            &[
                "-c",
                "core.editor=true",
                "-c",
                "commit.gpgsign=false",
                "rebase",
                "--continue",
            ],
            control,
        )
        .await?
    } else {
        run_git(
            root,
            &["-c", "commit.gpgsign=false", "commit", "--no-edit"],
            control,
        )
        .await?
    };
    Ok(git_result(VaultGitOperation::ContinueOperation, output))
}

fn porcelain_conflict(status: &str) -> bool {
    status.contains('U') || status == "AA" || status == "DD"
}

pub(super) fn parse_branch(header: &str) -> String {
    let value = header.strip_prefix("## ").unwrap_or(header);
    if let Some(branch) = value.strip_prefix("No commits yet on ") {
        return branch.trim().to_string();
    }
    value
        .split("...")
        .next()
        .unwrap_or_default()
        .split_whitespace()
        .next()
        .unwrap_or_default()
        .trim()
        .to_string()
}

pub(super) fn parse_counter(header: &str, marker: &str) -> u32 {
    header
        .find(marker)
        .and_then(|start| {
            header[start + marker.len()..]
                .split(|character: char| !character.is_ascii_digit())
                .next()
        })
        .and_then(|value| value.parse().ok())
        .unwrap_or_default()
}

pub(super) fn validate_git_relative_path(value: &str) -> Result<&str, String> {
    if value.is_empty()
        || value.len() > 2048
        || value.starts_with('/')
        || value.contains('\\')
        || value.contains('\0')
        || value
            .split('/')
            .any(|part| part.is_empty() || part == "." || part == "..")
    {
        return Err("invalid Vault Git relative path".into());
    }
    Ok(value)
}

pub(super) fn validate_git_remote(value: &str) -> Result<String, String> {
    let remote = value.trim();
    if !crate::contracts::settings::valid_git_remote(remote) {
        return Err("invalid Vault Git remote URL".into());
    }
    Ok(remote.to_string())
}

fn parse_git_commits(output: &str) -> Vec<VaultGitCommit> {
    let mut fields = output.split_terminator('\0');
    std::iter::from_fn(|| {
        Some(VaultGitCommit {
            hash: fields.next()?.into(),
            short_hash: fields.next()?.into(),
            author: fields.next()?.into(),
            date: fields.next()?.into(),
            message: fields.next()?.into(),
        })
    })
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uses_electron_message_limits_for_both_vaults() {
        assert_eq!(
            git_commit_message("  题目\n\n正文  ").unwrap(),
            "题目\n\n正文"
        );
        assert_eq!(
            git_commit_message(&"文".repeat(301)).unwrap(),
            "文".repeat(300)
        );
        assert_eq!(
            git_commit_message(&"🍏".repeat(151)).unwrap(),
            "🍏".repeat(150)
        );
        let prefix = "文".repeat(299);
        assert_eq!(git_commit_message(&format!("{prefix}🍏")).unwrap(), prefix);
        assert!(git_commit_message(" \n ").is_err());
        assert!(git_commit_message("a\0b").is_err());
        assert_eq!(
            validate_git_remote(" HTTPS://example.com/A ").unwrap(),
            "HTTPS://example.com/A"
        );
    }

    #[cfg(unix)]
    #[test]
    fn initializing_a_vault_does_not_write_through_a_dangling_ignore_link() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().join("vault");
        std::fs::create_dir(&root).unwrap();
        let outside = directory.path().join("outside");
        std::os::unix::fs::symlink(&outside, root.join(".gitignore")).unwrap();
        ensure_gitignore(&root).unwrap();
        assert!(!outside.exists());
    }

    #[test]
    fn reads_nul_separated_git_paths_including_renames_and_newlines() {
        let (branch, changes) = parse_porcelain_z(
            "## main...origin/main [ahead 2, behind 1]\0 M Work/API ideas.json\0?? odd\nname.json\0UU Work/conflict.json\0R  copied.json\0copy me.json\0",
        );
        assert_eq!(parse_branch(&branch), "main");
        assert_eq!(changes.len(), 4);
        assert_eq!(changes[1].path, "odd\nname.json");
        assert!(changes[2].conflict);
        assert_eq!(changes[3].path, "copied.json");
        assert_eq!(changes[3].original_path.as_deref(), Some("copy me.json"));
        let named = parse_name_status(
            "M\0Work/API ideas.json\0R100\0copy me.json\0copied.json\0A\0odd\nname.json\0",
        );
        assert_eq!(named[0].path, "Work/API ideas.json");
        assert_eq!(named[1].original_path.as_deref(), Some("copy me.json"));
        assert_eq!(named[1].path, "copied.json");
        assert_eq!(named[2].path, "odd\nname.json");
    }

    #[test]
    fn hides_dot_entries_and_gitignore_matches_from_the_vault_list() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        for path in [".idea", "nested/secret", "nested/reports"] {
            std::fs::create_dir_all(root.join(path)).unwrap();
        }
        for path in [
            ".idea/workspace.json",
            "ignored.json",
            "nested/secret/keep.json",
            "nested/reports/keep.json",
        ] {
            std::fs::write(root.join(path), "{}").unwrap();
        }
        std::fs::write(root.join(".gitignore"), "*.json\n!keep.json\nsecret/\n").unwrap();
        let listing = scan_json(root, Some(&VaultFilter::new(root, true))).unwrap();
        assert_eq!(listing.directories, ["nested", "nested/reports"]);
        assert_eq!(listing.files.len(), 1);
        assert_eq!(listing.files[0].relative_path, "nested/reports/keep.json");
        let all = scan_json(root, Some(&VaultFilter::new(root, false))).unwrap();
        assert_eq!(all.files.len(), 3);
    }

    #[test]
    fn background_pulls_require_a_clean_worktree_and_an_origin() {
        let mut status = VaultGitStatus {
            available: true,
            repository: true,
            remote: "origin".into(),
            ..Default::default()
        };
        assert!(can_auto_pull(&status));
        status.dirty = true;
        assert!(!can_auto_pull(&status));
        status.dirty = false;
        status.merging = true;
        assert!(!can_auto_pull(&status));
        status.merging = false;
        status.conflicts = 1;
        assert!(!can_auto_pull(&status));
        status.conflicts = 0;
        status.remote.clear();
        assert!(!can_auto_pull(&status));
    }

    #[tokio::test]
    async fn git_helper_is_ephemeral_and_scoped_to_the_saved_https_origin() {
        use std::io::Write;
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let origin = https_origin("HTTPS://Example.invalid:443/project.git").unwrap();
        assert_eq!(origin, "https://example.invalid");
        for remote in [
            "https://example.invalid:8443/path",
            "https://example.invalid.other.test",
            "http://example.invalid",
            "ssh://example.invalid",
            "file:///local",
        ] {
            assert_ne!(https_origin(remote).as_ref(), Some(&origin));
        }
        let mut command = git_command(root, &[]);
        assert!(
            configure_https_credentials(&mut command, &origin, "name\nother", "dummy").is_err()
        );
        configure_https_credentials(&mut command, &origin, "sample", "fake-$-&-token").unwrap();
        assert!(
            !command
                .as_std()
                .get_args()
                .any(|arg| arg.to_string_lossy().contains("fake-$-&-token"))
        );
        // Use only the supplied test values and local Git plumbing. No network
        // request, OS credential store or user Git configuration is involved.
        let mut input = tempfile::tempfile().unwrap();
        writeln!(input, "protocol=https\nhost=example.invalid\n").unwrap();
        std::io::Seek::rewind(&mut input).unwrap();
        let result = command
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", root.join("absent"))
            .args(["credential", "fill"])
            .stdin(input)
            .output()
            .await
            .unwrap();
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
        let values = String::from_utf8_lossy(&result.stdout);
        assert!(values.lines().any(|line| line == "username=sample"));
        assert!(values.lines().any(|line| line == "password=fake-$-&-token"));
        assert_eq!(std::fs::read_dir(root).unwrap().count(), 0);
    }

    #[tokio::test]
    async fn transient_index_lock_is_retried_and_history_uses_git_abbreviations() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let control = Arc::new(GitControl::default());
        assert!(
            initialize_repository(root, control.clone(), "")
                .await
                .unwrap()
                .success
        );
        let lock = root.join(".git/index.lock");
        std::fs::write(&lock, b"").unwrap();
        std::fs::write(root.join("item[1].md"), "first").unwrap();
        let released = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(120)).await;
            std::fs::remove_file(lock).unwrap();
        });
        let result = commit_changes(root, "保存\u{1f}编辑", "", control)
            .await
            .unwrap();
        released.await.unwrap();
        assert!(result.success, "{}", result.stderr);
        run_git_unmanaged(root, &["config", "core.abbrev", "12"])
            .await
            .unwrap();
        let log = git_history(root, None).await.unwrap();
        assert_eq!(log.len(), 2);
        assert_eq!(log[0].short_hash.len(), 12);
        assert_eq!(log[0].message, "保存\u{1f}编辑");
        assert!(log[0].date.contains('T'));
        assert_eq!(
            git_history(root, Some("item[1].md")).await.unwrap(),
            log[..1]
        );
        assert!(
            git_history(root, Some("item1.md"))
                .await
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn prevents_overlapping_git_writes_in_the_same_directory_only() {
        let first = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        let manager = VaultGitManager::default();
        let active = manager.begin_write(first.path()).unwrap();
        assert!(manager.begin_write(&first.path().join(".")).is_err());
        assert!(manager.begin_write(other.path()).is_ok());
        drop(active);
        assert!(manager.begin_write(first.path()).is_ok());
    }

    #[test]
    fn pins_git_operations_to_the_requested_vault() {
        let previous = tempfile::tempdir().unwrap();
        let active = tempfile::tempdir().unwrap();
        let repository = VaultRepository::default();
        repository
            .configure_without_watcher(active.path().to_path_buf())
            .unwrap();
        let root = repository.root().unwrap();
        assert_eq!(
            git_workspace_root(&repository, root.to_str().unwrap()).unwrap(),
            root
        );
        let previous_root = previous.path().canonicalize().unwrap();
        assert!(git_workspace_root(&repository, previous_root.to_str().unwrap()).is_err());
    }

    #[test]
    fn parses_git_status_headers_and_restricts_requests() {
        let header = "## main...origin/main [ahead 2, behind 3]";
        assert_eq!(parse_branch(header), "main");
        assert_eq!(parse_counter(header, "ahead "), 2);
        assert_eq!(parse_counter(header, "behind "), 3);
        assert!(porcelain_conflict("UU"));
        assert!(porcelain_conflict("AA"));
        assert!(porcelain_conflict("DD"));
        assert!(porcelain_conflict("AU"));
        assert!(!porcelain_conflict("M "));
        assert!(!porcelain_conflict("??"));
        assert_eq!(
            parse_branch("## release/1.2...origin/release/1.2"),
            "release/1.2"
        );
        assert!(
            validate_git_request(&VaultGitRequest {
                request_id: "request-1".into(),
                root_directory: "/tmp/vault".into(),
                operation: VaultGitOperation::Pull,
                message: Some("not allowed".into()),
                editor_dirty: false,
                path: None,
                strategy: None,
            })
            .is_err()
        );
    }

    #[test]
    fn validates_git_remotes_paths_and_commit_records() {
        assert_eq!(
            validate_git_remote(" https://example.com/mootool.git ").expect("remote"),
            "https://example.com/mootool.git"
        );
        assert!(validate_git_remote("--upload-pack=helper").is_err());
        assert!(validate_git_remote("https://example.com/repo\nmalicious").is_err());
        assert!(validate_git_relative_path("folder/example.json").is_ok());
        assert!(validate_git_relative_path("../example.json").is_err());

        let commits = parse_git_commits("abc123\0abc\0Moo\0date\0Initial commit\0");
        assert_eq!(commits.len(), 1);
        assert_eq!(commits[0].hash, "abc123");
        assert_eq!(commits[0].short_hash, "abc");
        assert_eq!(commits[0].message, "Initial commit");
    }

    #[tokio::test]
    async fn runs_git_only_inside_the_selected_vault_root() {
        let directory = tempfile::TempDir::new().expect("Vault directory");
        let root = directory.path().to_path_buf();
        let initialized = run_git_unmanaged(&root, &["init"]).await.expect("git init");
        assert!(initialized.status.success());
        std::fs::write(root.join("example.json"), "{}\n").expect("Vault JSON");
        let status = inspect_git_status(&root).await.expect("Git status");
        assert!(status.available);
        assert!(status.repository);
        assert!(status.dirty);
        assert_eq!(status.changed_files, 1);
        assert!(!status.merging);
        assert_eq!(status.conflicts, 0);
        assert_eq!(status.operation, "none");
    }

    #[tokio::test]
    async fn nested_vault_does_not_use_its_parent_repository() {
        let directory = tempfile::tempdir().unwrap();
        let parent = directory.path().to_path_buf();
        let root = parent.join("Nested Vault");
        std::fs::create_dir(&root).unwrap();
        std::fs::write(parent.join("outside.md"), "parent").unwrap();
        let control = Arc::new(GitControl::default());
        assert!(
            initialize_repository(&parent, control.clone(), "")
                .await
                .unwrap()
                .success
        );
        let head = run_git_unmanaged(&parent, &["rev-parse", "HEAD"])
            .await
            .unwrap()
            .stdout;
        let status = inspect_git_status(&root).await.unwrap();
        assert!(status.available && !status.repository && status.changes.is_empty());
        assert!(
            diff_vault_files(
                &root,
                &VaultGitDiffInput {
                    path: None,
                    commit: Some(String::from_utf8(head.clone()).unwrap().trim().into())
                }
            )
            .await
            .is_err()
        );
        assert!(
            !run_git_unmanaged(&root, &["status"])
                .await
                .unwrap()
                .status
                .success()
        );
        std::fs::write(root.join("nested.json"), "{}").unwrap();
        assert!(
            initialize_repository(&root, control, "")
                .await
                .unwrap()
                .success
        );
        assert!(inspect_git_status(&root).await.unwrap().repository);
        assert!(root.join(".git").is_dir());
        assert_eq!(
            run_git_unmanaged(&parent, &["rev-parse", "HEAD"])
                .await
                .unwrap()
                .stdout,
            head
        );
    }

    #[tokio::test]
    async fn git_paths_are_literal_for_history_worktree_and_discard() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().to_path_buf();
        let control = Arc::new(GitControl::default());
        let name = "report[1].md";
        for file in [name, "report1.md"] {
            std::fs::write(root.join(file), format!("before {file}")).unwrap();
        }
        assert!(
            initialize_repository(&root, control.clone(), "")
                .await
                .unwrap()
                .success
        );
        let hash = run_git_unmanaged(&root, &["rev-parse", "HEAD"])
            .await
            .unwrap()
            .stdout;
        let filtered = diff_vault_files(
            &root,
            &VaultGitDiffInput {
                commit: Some(String::from_utf8(hash).unwrap().trim().into()),
                path: Some(name.into()),
            },
        )
        .await
        .unwrap();
        assert_eq!(filtered.files.len(), 1);
        assert_eq!(filtered.files[0].path, name);
        for file in [name, "report1.md"] {
            std::fs::write(root.join(file), "edited").unwrap();
        }
        let changes = diff_vault_files(&root, &VaultGitDiffInput::default())
            .await
            .unwrap();
        assert_eq!(changes.files.len(), 2);
        assert!(
            discard_change(&root, Some(name), control)
                .await
                .unwrap()
                .success
        );
        assert_eq!(
            std::fs::read_to_string(root.join(name)).unwrap(),
            "before report[1].md"
        );
        assert_eq!(
            std::fs::read_to_string(root.join("report1.md")).unwrap(),
            "edited"
        );
    }

    #[cfg(unix)]
    #[test]
    fn git_previews_do_not_follow_linked_files_or_folders() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        std::fs::create_dir(root.join("nested")).unwrap();
        std::fs::write(root.join("nested/note.md"), "body").unwrap();
        std::os::unix::fs::symlink("nested", root.join("alias")).unwrap();
        std::os::unix::fs::symlink("nested/note.md", root.join("link.md")).unwrap();
        for path in ["link.md", "alias/note.md"] {
            let preview = read_worktree_preview(root, path);
            assert_eq!(preview.state, "binary");
            assert!(preview.text.is_empty());
        }
    }

    #[tokio::test]
    async fn reports_a_merge_and_rebase_without_counting_them_as_clean() {
        let directory = tempfile::TempDir::new().expect("Vault directory");
        let root = directory.path().to_path_buf();
        assert!(
            run_git_unmanaged(&root, &["init"])
                .await
                .expect("git init")
                .status
                .success()
        );
        assert!(
            run_git_unmanaged(&root, &["config", "user.email", "mootool@localhost"])
                .await
                .expect("email")
                .status
                .success()
        );
        assert!(
            run_git_unmanaged(&root, &["config", "user.name", "MooTool"])
                .await
                .expect("name")
                .status
                .success()
        );
        std::fs::write(root.join("example.json"), "{}\n").expect("Vault JSON");
        assert!(
            run_git_unmanaged(&root, &["add", "--all"])
                .await
                .expect("add")
                .status
                .success()
        );
        assert!(
            run_git_unmanaged(&root, &["commit", "--message", "Initial"])
                .await
                .expect("commit")
                .status
                .success()
        );
        let head = run_git_unmanaged(&root, &["rev-parse", "HEAD"])
            .await
            .expect("head");
        std::fs::write(root.join(".git").join("MERGE_HEAD"), &head.stdout).expect("merge head");
        std::fs::write(root.join("example.json"), "{\n  \"changed\": true\n}\n")
            .expect("conflicted edit");
        let merging = inspect_git_status(&root).await.expect("merge status");
        assert!(merging.merging);
        assert_eq!(merging.operation, "merge");
        std::fs::remove_file(root.join(".git").join("MERGE_HEAD")).expect("clear merge");
        std::fs::create_dir(root.join(".git").join("rebase-merge")).expect("rebase directory");
        let rebasing = inspect_git_status(&root).await.expect("rebase status");
        assert!(rebasing.merging);
        assert_eq!(rebasing.operation, "rebase");
    }

    #[tokio::test]
    async fn initializes_with_the_electron_gitignore_and_skips_commits_during_a_merge() {
        let directory = tempfile::TempDir::new().expect("Vault directory");
        let root = directory.path().to_path_buf();
        std::fs::write(root.join("example.json"), "{}\n").expect("Vault JSON");
        let control = Arc::new(GitControl::default());
        let initialized = initialize_repository(&root, control.clone(), "")
            .await
            .expect("initialize");
        assert!(initialized.success, "{}", initialized.stderr);
        assert_eq!(
            std::fs::read_to_string(root.join(".gitignore")).expect("gitignore"),
            DEFAULT_GITIGNORE
        );
        let log = run_git_unmanaged(&root, &["log", "-1", "--format=%s"])
            .await
            .expect("log");
        assert_eq!(
            String::from_utf8_lossy(&log.stdout).trim(),
            "Initial MooTool Vault setup"
        );
        let again = initialize_repository(&root, control.clone(), "")
            .await
            .expect("second initialize");
        assert!(again.success);
        assert_eq!(again.stdout, "Git repository is already initialized");

        let head = run_git_unmanaged(&root, &["rev-parse", "HEAD"])
            .await
            .expect("head");
        std::fs::write(root.join(".git").join("MERGE_HEAD"), &head.stdout).expect("merge head");
        std::fs::write(root.join("example.json"), "{\"changed\":true}\n").expect("edit");
        let skipped = commit_changes(&root, "Should not commit", "", control.clone())
            .await
            .expect("merge commit");
        assert!(!skipped.success);
        assert_eq!(
            skipped.stderr,
            "Finish or abort the current merge/rebase before creating a checkpoint"
        );
        let pulled = pull_repository(&root, control, "")
            .await
            .expect("merge pull");
        assert!(!pulled.success);
        assert_eq!(
            pulled.stderr,
            "Finish or abort the current merge/rebase before pulling"
        );
        let latest = run_git_unmanaged(&root, &["log", "-1", "--format=%s"])
            .await
            .expect("latest");
        assert_eq!(
            String::from_utf8_lossy(&latest.stdout).trim(),
            "Initial MooTool Vault setup"
        );
    }

    #[tokio::test]
    async fn aborts_a_conflicted_merge_after_refusing_to_continue() {
        let directory = tempfile::TempDir::new().expect("Vault directory");
        let root = directory.path().to_path_buf();
        let control = Arc::new(GitControl::default());
        std::fs::write(root.join("example.json"), "{\"value\":1}\n").expect("base");
        let initialized = initialize_repository(&root, control.clone(), "")
            .await
            .expect("initialize");
        assert!(initialized.success, "{}", initialized.stderr);
        for arguments in [
            ["config", "core.autocrlf", "false"],
            ["config", "core.eol", "lf"],
        ] {
            let configured = run_git_unmanaged(&root, &arguments)
                .await
                .expect("git config");
            assert!(
                configured.status.success(),
                "{}",
                String::from_utf8_lossy(&configured.stderr)
            );
        }
        let branch = run_git_unmanaged(&root, &["branch", "--show-current"])
            .await
            .expect("branch");
        let branch = String::from_utf8_lossy(&branch.stdout).trim().to_string();
        assert!(
            run_git_unmanaged(&root, &["checkout", "-b", "other"])
                .await
                .expect("other branch")
                .status
                .success()
        );
        std::fs::write(root.join("example.json"), "{\"value\":2}\n").expect("other");
        let other = commit_changes(&root, "Other side", "", control.clone())
            .await
            .expect("other commit");
        assert!(other.success, "{}", other.stderr);
        assert!(
            run_git_unmanaged(&root, &["checkout", &branch])
                .await
                .expect("checkout")
                .status
                .success()
        );
        std::fs::write(root.join("example.json"), "{\"value\":3}\n").expect("ours");
        let ours = commit_changes(&root, "Our side", "", control.clone())
            .await
            .expect("our commit");
        assert!(ours.success, "{}", ours.stderr);
        let merged = run_git_unmanaged(&root, &["merge", "other"])
            .await
            .expect("merge");
        assert!(!merged.status.success(), "the two edits should conflict");
        let status = inspect_git_status(&root).await.expect("conflict status");
        assert!(status.merging);
        assert!(
            status
                .changes
                .iter()
                .any(|change| change.conflict && change.path == "example.json")
        );
        let continued = continue_operation(&root, "", control.clone())
            .await
            .expect("continue");
        assert!(!continued.success);
        assert_eq!(continued.stderr, "Resolve all conflicts before continuing");
        let aborted = abort_merge(&root, control.clone()).await.expect("abort");
        assert!(aborted.success, "{}", aborted.stderr);
        let after = inspect_git_status(&root).await.expect("aborted status");
        assert!(!after.merging);
        assert_eq!(after.conflicts, 0);
        assert_eq!(
            std::fs::read_to_string(root.join("example.json"))
                .expect("restored")
                .replace("\r\n", "\n"),
            "{\"value\":3}\n"
        );
        let idle = continue_operation(&root, "", control)
            .await
            .expect("idle continue");
        assert!(!idle.success);
        assert_eq!(idle.stderr, "No merge or rebase is in progress");
    }

    #[tokio::test]
    async fn reads_working_tree_and_commit_diffs_as_before_and_after_text() {
        let directory = tempfile::TempDir::new().expect("Vault directory");
        let root = directory.path().to_path_buf();
        let control = Arc::new(GitControl::default());
        std::fs::write(root.join("example.json"), "{\"value\":1}\n").expect("base");
        let initialized = initialize_repository(&root, control.clone(), "")
            .await
            .expect("initialize");
        assert!(initialized.success, "{}", initialized.stderr);
        std::fs::write(root.join("example.json"), "{\"value\":2}\n").expect("edit");
        let working = diff_vault_files(
            &root,
            &VaultGitDiffInput {
                path: Some("example.json".into()),
                commit: None,
            },
        )
        .await
        .expect("working diff");
        assert_eq!(working.files.len(), 1);
        assert_eq!(working.files[0].preview, "text");
        assert_eq!(working.files[0].before, "{\"value\":1}\n");
        assert_eq!(working.files[0].after, "{\"value\":2}\n");
        let committed = commit_changes(&root, "Update example", "", control)
            .await
            .expect("commit");
        assert!(committed.success, "{}", committed.stderr);
        let head = run_git_unmanaged(&root, &["rev-parse", "HEAD"])
            .await
            .expect("head");
        let hash = String::from_utf8_lossy(&head.stdout).trim().to_string();
        let historical = diff_vault_files(
            &root,
            &VaultGitDiffInput {
                path: None,
                commit: Some(hash),
            },
        )
        .await
        .expect("commit diff");
        assert_eq!(historical.files.len(), 1);
        assert_eq!(historical.files[0].before, "{\"value\":1}\n");
        assert_eq!(historical.files[0].after, "{\"value\":2}\n");
        let exported = tempfile::TempDir::new().expect("export directory");
        super::super::vault_export::write_exported_vault_file(
            exported.path(),
            "Work/API/example.json",
            "{\"value\":1}\n",
            None,
        )
        .expect("first export");
        super::super::vault_export::write_exported_vault_file(
            exported.path(),
            "other/example.json",
            "{\"value\":2}\n",
            None,
        )
        .expect("second export");
        super::super::vault_export::write_exported_vault_file(
            exported.path(),
            "bad/a:b?.jsonc",
            "text\n",
            None,
        )
        .expect("sanitized export");
        assert_eq!(
            std::fs::read_to_string(exported.path().join("example.json")).expect("first"),
            "{\"value\":1}\n"
        );
        assert_eq!(
            std::fs::read_to_string(exported.path().join("example-1.json")).expect("second"),
            "{\"value\":2}\n"
        );
        assert_eq!(
            std::fs::read_to_string(exported.path().join("a_b_.jsonc")).expect("sanitized"),
            "text\n"
        );

        let invalid = diff_vault_files(
            &root,
            &VaultGitDiffInput {
                path: None,
                commit: Some("not-a-commit".into()),
            },
        )
        .await;
        assert!(invalid.is_err());
    }
}
