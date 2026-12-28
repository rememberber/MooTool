use std::{
    collections::{HashMap, HashSet},
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use tauri::{Manager, ipc::Channel};
use tauri_plugin_dialog::DialogExt;

use crate::{
    contracts::{error::AppResult, tool_webview::ManagedToolId},
    repositories::settings::SettingsRepository,
    state::ToolWebviewManager,
};

const MAX_FILES: usize = 20;
const MAX_FILE_BYTES: usize = 200 * 1024 * 1024;
const MAX_TOTAL_BYTES: usize = 500 * 1024 * 1024;
const MAX_CHUNK_BYTES: usize = 1024 * 1024;
const SOURCE_CHUNK_BYTES: u64 = 512 * 1024;
const SESSION_TTL: Duration = Duration::from_secs(15 * 60);

#[derive(Default)]
pub struct PdfExportManager {
    sessions: Mutex<HashMap<String, PdfExportSession>>,
    sources: Mutex<HashSet<PathBuf>>,
    outputs: Mutex<HashMap<String, Vec<String>>>,
    next_id: AtomicU64,
}

struct PdfExportSession {
    owner: String,
    created_at: Instant,
    total_written: usize,
    allow_overwrite: bool,
    files: Vec<PdfExportFile>,
}

struct PdfExportFile {
    target: PathBuf,
    temporary: tempfile::NamedTempFile,
    written: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfExportPlan {
    session_id: String,
    target_paths: Vec<String>,
}

#[derive(Serialize)]
pub struct PdfSource {
    path: String,
    name: String,
    size: u64,
}

#[tauri::command]
pub async fn choose_pdf_sources(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    manager: tauri::State<'_, PdfExportManager>,
    single: Option<bool>,
) -> AppResult<Vec<PdfSource>> {
    ensure_pdf_view(webview.label())?;
    let single = single.unwrap_or(false);
    if let Some(acceptance) = app.try_state::<super::native_acceptance::NativeAcceptanceConfig>() {
        let fixture = acceptance.data_root.join("pdf-fixtures");
        let paths = ["first", "second"]
            .into_iter()
            .take(if single { 1 } else { MAX_FILES })
            .map(|directory| fixture.join(directory).join("Report.PDF"))
            .collect();
        return register_sources(&manager, paths);
    }
    let dialog = app
        .dialog()
        .file()
        .set_parent(&webview.window())
        .add_filter("PDF document", &["pdf"]);
    let Some(selected) = (if single {
        dialog.blocking_pick_file().map(|file| vec![file])
    } else {
        dialog.blocking_pick_files()
    }) else {
        return Ok(Vec::new());
    };
    let paths = selected
        .into_iter()
        .take(MAX_FILES)
        .map(|selection| {
            selection
                .into_path()
                .map_err(|_| "selected PDF must be a local file".to_string())
        })
        .collect::<Result<Vec<_>, _>>()?;
    register_sources(&manager, paths)
}

fn register_sources(manager: &PdfExportManager, paths: Vec<PathBuf>) -> AppResult<Vec<PdfSource>> {
    let mut registered = HashSet::new();
    let mut sources = Vec::new();
    for path in paths {
        let path = path
            .canonicalize()
            .map_err(|error| format!("failed to resolve selected PDF: {error}"))?;
        let size = pdf_source_size(&path)?;
        if registered.insert(path.clone()) {
            let name = path
                .file_name()
                .and_then(|name| name.to_str())
                .ok_or("PDF filename must be valid UTF-8")?;
            let encoded = path.to_str().ok_or("PDF path must be valid UTF-8")?;
            sources.push(PdfSource {
                path: encoded.into(),
                name: name.into(),
                size,
            });
        }
    }
    manager
        .sources
        .lock()
        .map_err(|_| "PDF source manager lock is poisoned")?
        .extend(registered);
    Ok(sources)
}

struct PdfReader {
    file: Mutex<fs::File>,
    size: u64,
    modified: Option<SystemTime>,
}

impl tauri::Resource for PdfReader {}

#[derive(Serialize)]
pub struct PdfReadPlan {
    rid: tauri::ResourceId,
    size: u64,
}

#[tauri::command]
pub async fn open_pdf_source(
    webview: tauri::Webview,
    manager: tauri::State<'_, PdfExportManager>,
    path: String,
) -> AppResult<PdfReadPlan> {
    ensure_pdf_view(webview.label())?;
    let path = PathBuf::from(path);
    authorize_source(&manager, &path)?;
    let reader = tauri::async_runtime::spawn_blocking(move || PdfReader::open(&path))
        .await
        .map_err(|error| error.to_string())??;
    let size = reader.size;
    let rid = webview.resources_table().add(reader);
    Ok(PdfReadPlan { rid, size })
}

#[tauri::command]
pub async fn read_pdf_source(
    webview: tauri::Webview,
    rid: tauri::ResourceId,
) -> AppResult<tauri::ipc::Response> {
    ensure_pdf_view(webview.label())?;
    let reader = webview
        .resources_table()
        .get::<PdfReader>(rid)
        .map_err(|_| "PDF reader is no longer available")?;
    let bytes = tauri::async_runtime::spawn_blocking(move || reader.read_chunk())
        .await
        .map_err(|error| error.to_string())??;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub fn close_pdf_source(webview: tauri::Webview, rid: tauri::ResourceId) -> AppResult<()> {
    ensure_pdf_view(webview.label())?;
    webview
        .resources_table()
        .take::<PdfReader>(rid)
        .map_err(|_| "PDF reader is no longer available")?;
    Ok(())
}

fn ensure_pdf_view(label: &str) -> AppResult<()> {
    if label != ManagedToolId::Pdf.webview_label() {
        return Err("PDF files can only be used from the PDF workspace".into());
    }
    Ok(())
}

fn authorize_source(manager: &PdfExportManager, path: &Path) -> AppResult<()> {
    if !manager
        .sources
        .lock()
        .map_err(|_| "PDF source manager lock is poisoned")?
        .contains(path)
    {
        return Err("PDF source was not selected in this workspace".into());
    }
    if path.canonicalize().ok().as_deref() != Some(path) {
        return Err("Selected PDF is no longer available at its original path".into());
    }
    Ok(())
}

fn pdf_source_size(path: &Path) -> Result<u64, String> {
    if !path
        .extension()
        .and_then(|value| value.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("pdf"))
    {
        return Err("Only PDF files are supported".into());
    }
    let metadata = fs::symlink_metadata(path)
        .map_err(|error| format!("failed to inspect selected PDF: {error}"))?;
    if !metadata.is_file() || metadata.len() == 0 || metadata.len() > MAX_FILE_BYTES as u64 {
        return Err("PDF source must be a regular file up to 200 MiB".into());
    }
    Ok(metadata.len())
}

impl PdfReader {
    fn open(path: &Path) -> Result<Self, String> {
        let size = pdf_source_size(path)?;
        let file = fs::File::open(path).map_err(|error| error.to_string())?;
        let metadata = file.metadata().map_err(|error| error.to_string())?;
        if !metadata.is_file() || metadata.len() != size {
            return Err("PDF source changed while it was being opened".into());
        }
        Ok(Self {
            file: Mutex::new(file),
            size,
            modified: metadata.modified().ok(),
        })
    }

    fn read_chunk(&self) -> Result<Vec<u8>, String> {
        let mut file = self
            .file
            .lock()
            .map_err(|_| "PDF reader lock is poisoned")?;
        let mut bytes = Vec::new();
        Read::by_ref(&mut *file)
            .take(SOURCE_CHUNK_BYTES)
            .read_to_end(&mut bytes)
            .map_err(|error| format!("failed to read selected PDF: {error}"))?;
        let metadata = file.metadata().map_err(|error| error.to_string())?;
        if metadata.len() != self.size || metadata.modified().ok() != self.modified {
            return Err("PDF source changed while it was being read".into());
        }
        Ok(bytes)
    }
}

impl PdfExportManager {
    pub(super) fn close_workspace(&self, owner: &str) {
        if let Ok(mut sessions) = self.sessions.lock() {
            sessions.retain(|_, session| session.owner != owner);
        }
        if let Ok(mut sources) = self.sources.lock() {
            sources.clear();
        }
        if let Ok(mut outputs) = self.outputs.lock() {
            outputs.remove(owner);
        }
    }
}

// Tauri injects the app, owner webview and two state guards. Keep the
// existing IPC fields optional and backward-compatible.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn begin_pdf_export(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    manager: tauri::State<'_, PdfExportManager>,
    settings: tauri::State<'_, SettingsRepository>,
    names: Vec<String>,
    split_sources: Option<Vec<String>>,
    new_copy: Option<bool>,
    batch_directory: Option<bool>,
) -> AppResult<Option<PdfExportPlan>> {
    ensure_pdf_view(webview.label())?;
    if names.is_empty() || names.len() > MAX_FILES {
        return Err("select between 1 and 20 PDF outputs".into());
    }
    // Split targets are derived entirely from the authorized source paths.
    if split_sources.is_none() {
        validate_pdf_name(&names[0])?;
    }

    let acceptance = app.try_state::<super::native_acceptance::NativeAcceptanceConfig>();
    let new_copy = new_copy.unwrap_or(false);
    let batch_directory = batch_directory.unwrap_or(false);
    if batch_directory && (!new_copy || split_sources.is_some()) {
        return Err("batch export requires new copies in a selected directory".into());
    }
    if new_copy && split_sources.is_some() {
        return Err("new-copy export must use the save dialog".into());
    }
    let mut allow_overwrite = false;
    let targets = if let Some(paths) = split_sources {
        if paths.len() != names.len() {
            return Err("each split PDF must reference its selected source".into());
        }
        let paths: Vec<_> = paths.into_iter().map(PathBuf::from).collect();
        for path in &paths {
            authorize_source(&manager, path)?;
        }
        split_export_targets(&paths)?
    } else if batch_directory {
        for name in &names {
            validate_pdf_name(name)?;
        }
        let directory = if let Some(config) = acceptance {
            config.data_root.join("pdf-fixtures")
        } else {
            let mut dialog = app.dialog().file().set_parent(&webview.window());
            if let Some(directory) = super::settings::configured_export_directory(&settings)
                .or_else(|| app.path().desktop_dir().ok())
            {
                dialog = dialog.set_directory(directory);
            }
            let Some(selection) = dialog.blocking_pick_folder() else {
                return Ok(None);
            };
            selection
                .into_path()
                .map_err(|_| "selected PDF directory is not a local filesystem path")?
        };
        batch_export_targets(&directory, &names)?
    } else if names.len() != 1 {
        return Err("a merge produces a single PDF".into());
    } else if let Some(config) = acceptance {
        vec![config.data_root.join(if new_copy {
            "pdf-fixtures/organized.pdf"
        } else {
            "pdf-fixtures/merge.pdf"
        })]
    } else {
        let mut dialog = app
            .dialog()
            .file()
            .set_parent(&webview.window())
            .add_filter("PDF document", &["pdf"])
            .set_file_name(&names[0]);
        if let Some(directory) = super::settings::configured_export_directory(&settings)
            .or_else(|| app.path().desktop_dir().ok())
        {
            dialog = dialog.set_directory(directory);
        }
        let selection = dialog.blocking_save_file();
        let Some(selection) = selection else {
            return Ok(None);
        };
        let selected = selection
            .into_path()
            .map_err(|_| "selected PDF export target is not a local filesystem path")?;
        let target = merge_export_target(&selected)?;
        allow_overwrite = !new_copy && target == selected && target.exists();
        if new_copy && target.exists() {
            return Err("New PDF copy must not replace an existing file".into());
        }
        vec![target]
    };

    if new_copy && targets.iter().any(|path| path.exists()) {
        return Err("New PDF copy must not replace an existing file".into());
    }
    let mut files = Vec::with_capacity(targets.len());
    for target in &targets {
        let parent = target
            .parent()
            .ok_or_else(|| "PDF export target has no parent directory".to_string())?;
        let temporary = tempfile::NamedTempFile::new_in(parent)
            .map_err(|error| format!("failed to create temporary PDF export file: {error}"))?;
        files.push(PdfExportFile {
            target: target.clone(),
            temporary,
            written: 0,
        });
    }

    let mut sessions = manager
        .sessions
        .lock()
        .map_err(|_| "PDF export manager lock is poisoned")?;
    sessions.retain(|_, session| session.created_at.elapsed() < SESSION_TTL);
    if sessions.len() >= 4 {
        return Err("too many PDF export sessions are active".into());
    }
    let sequence = manager.next_id.fetch_add(1, Ordering::Relaxed);
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let session_id = format!("pdf-export-{timestamp}-{sequence}");
    sessions.insert(
        session_id.clone(),
        PdfExportSession {
            owner: webview.label().into(),
            created_at: Instant::now(),
            total_written: 0,
            allow_overwrite,
            files,
        },
    );
    Ok(Some(PdfExportPlan {
        session_id,
        target_paths: targets
            .into_iter()
            .map(|path| path.display().to_string())
            .collect(),
    }))
}

#[tauri::command]
pub fn write_pdf_export_chunk(
    webview: tauri::Webview,
    manager: tauri::State<'_, PdfExportManager>,
    session_id: String,
    file_index: usize,
    offset: usize,
    chunk: Vec<u8>,
) -> AppResult<usize> {
    if chunk.is_empty() || chunk.len() > MAX_CHUNK_BYTES {
        return Err("PDF export chunks must contain 1 byte to 1 MiB".into());
    }
    let mut sessions = manager
        .sessions
        .lock()
        .map_err(|_| "PDF export manager lock is poisoned")?;
    let session = sessions
        .get_mut(&session_id)
        .filter(|session| session.owner == webview.label())
        .ok_or_else(|| "PDF export session is unavailable or expired".to_string())?;
    let file = session
        .files
        .get_mut(file_index)
        .ok_or_else(|| "PDF export file index is out of range".to_string())?;
    if file.written != offset {
        return Err("PDF export chunk offset does not match the written length".into());
    }
    let file_length = file
        .written
        .checked_add(chunk.len())
        .ok_or_else(|| "PDF export size overflow".to_string())?;
    let total_length = session
        .total_written
        .checked_add(chunk.len())
        .ok_or_else(|| "PDF export size overflow".to_string())?;
    if file_length > MAX_FILE_BYTES || total_length > MAX_TOTAL_BYTES {
        return Err("PDF output exceeds the 200 MiB file or 500 MiB batch limit".into());
    }
    file.temporary
        .write_all(&chunk)
        .map_err(|error| format!("failed to write PDF export chunk: {error}"))?;
    file.written = file_length;
    session.total_written = total_length;
    Ok(file.written)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfSaveProgress {
    job_id: String,
    phase: &'static str,
    completed: usize,
    total: usize,
    name: String,
}

#[tauri::command]
pub async fn finish_pdf_export(
    webview: tauri::Webview,
    manager: tauri::State<'_, PdfExportManager>,
    session_id: String,
    progress: Channel<PdfSaveProgress>,
) -> AppResult<Vec<String>> {
    ensure_pdf_view(webview.label())?;
    let workspaces = webview.state::<ToolWebviewManager>();
    let instance = workspaces
        .instance(ManagedToolId::Pdf)
        .ok_or("PDF workspace is closed")?;
    let session = take_session(&manager, &session_id, webview.label())?
        .ok_or("PDF export session is unavailable or expired")?;
    // Once a commit starts it must finish, even if the original WebView closes.
    let paths = tauri::async_runtime::spawn_blocking(move || {
        finish_session(session, |completed, total, path| {
            let _ = progress.send(PdfSaveProgress {
                job_id: session_id.clone(),
                phase: "saving",
                completed,
                total,
                name: path.display().to_string(),
            });
        })
    })
    .await
    .map_err(|error| error.to_string())??;
    let mut outputs = manager
        .outputs
        .lock()
        .map_err(|_| "PDF output manager lock is poisoned")?;
    if workspaces.instance(ManagedToolId::Pdf) == Some(instance) {
        outputs.insert(webview.label().into(), paths.clone());
    }
    Ok(paths)
}

#[tauri::command]
pub fn cancel_pdf_export(
    webview: tauri::Webview,
    manager: tauri::State<'_, PdfExportManager>,
    session_id: String,
) -> AppResult<bool> {
    Ok(take_session(&manager, &session_id, webview.label())?.is_some())
}

fn take_session(
    manager: &PdfExportManager,
    session_id: &str,
    owner: &str,
) -> AppResult<Option<PdfExportSession>> {
    let mut sessions = manager
        .sessions
        .lock()
        .map_err(|_| "PDF export manager lock is poisoned")?;
    if sessions
        .get(session_id)
        .is_some_and(|session| session.owner == owner)
    {
        Ok(sessions.remove(session_id))
    } else {
        Ok(None)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PdfOutputAction {
    Open,
    Reveal,
}

#[tauri::command]
pub async fn act_on_pdf_output(
    webview: tauri::Webview,
    manager: tauri::State<'_, PdfExportManager>,
    path: String,
    action: PdfOutputAction,
) -> AppResult<()> {
    let path = recent_output(&manager, webview.label(), &path)?;
    match action {
        PdfOutputAction::Open => super::vault::open_path(&path),
        PdfOutputAction::Reveal => super::vault::reveal_path(&path),
    }
}

fn recent_output(manager: &PdfExportManager, owner: &str, path: &str) -> AppResult<PathBuf> {
    let exported = manager
        .outputs
        .lock()
        .map_err(|_| "PDF output manager lock is poisoned")?
        .get(owner)
        .is_some_and(|paths| paths.iter().any(|output| output == path));
    if !exported {
        return Err("PDF is not a recent export from this workspace".into());
    }
    let path = PathBuf::from(path);
    validate_export_file_target(&path)?;
    validate_pdf_header(&path)?;
    Ok(path)
}

fn finish_session(
    mut session: PdfExportSession,
    mut on_saved: impl FnMut(usize, usize, &Path),
) -> Result<Vec<String>, String> {
    if session.files.iter().any(|file| file.written == 0) {
        return Err("each PDF export file must contain data".into());
    }
    for file in &mut session.files {
        file.temporary
            .as_file_mut()
            .flush()
            .and_then(|()| file.temporary.as_file().sync_all())
            .map_err(|error| format!("failed to flush PDF export: {error}"))?;
        validate_pdf_header(file.temporary.path())?;
    }

    let total = session.files.len();
    let mut exported = Vec::with_capacity(total);
    for file in session.files {
        let target = file.target.clone();
        if let Err(error) = persist_pdf(file.temporary, &target, session.allow_overwrite) {
            for path in &exported {
                let _ = fs::remove_file(path);
            }
            return Err(error);
        }
        on_saved(exported.len() + 1, total, &target);
        exported.push(target);
    }
    Ok(exported
        .into_iter()
        .map(|path| path.display().to_string())
        .collect())
}

fn persist_pdf(
    temporary: tempfile::NamedTempFile,
    target: &Path,
    allow_overwrite: bool,
) -> Result<(), String> {
    validate_export_file_target(target)?;
    if !allow_overwrite || !target.exists() {
        return temporary
            .persist_noclobber(target)
            .map(|_| ())
            .map_err(|error| format!("failed to save exported PDF: {}", error.error));
    }

    let parent = target
        .parent()
        .ok_or_else(|| "PDF export target has no parent directory".to_string())?;
    let backup_holder = tempfile::NamedTempFile::new_in(parent)
        .map_err(|error| format!("failed to prepare PDF overwrite backup: {error}"))?;
    let backup = backup_holder
        .into_temp_path()
        .keep()
        .map_err(|error| format!("failed to prepare PDF overwrite backup: {}", error.error))?;
    fs::remove_file(&backup)
        .map_err(|error| format!("failed to prepare PDF overwrite backup: {error}"))?;
    fs::rename(target, &backup)
        .map_err(|error| format!("failed to preserve existing PDF before overwrite: {error}"))?;
    match temporary.persist_noclobber(target) {
        Ok(_) => {
            let _ = fs::remove_file(backup);
            Ok(())
        }
        Err(error) => {
            let _ = fs::rename(&backup, target);
            Err(format!("failed to save exported PDF: {}", error.error))
        }
    }
}

fn validate_pdf_header(path: &Path) -> Result<(), String> {
    let mut file = fs::File::open(path)
        .map_err(|error| format!("failed to inspect generated PDF: {error}"))?;
    let mut prefix = [0_u8; 1024];
    let length = file
        .read(&mut prefix)
        .map_err(|error| format!("failed to inspect generated PDF: {error}"))?;
    if prefix[..length].windows(5).any(|value| value == b"%PDF-") {
        Ok(())
    } else {
        Err("generated output does not contain a PDF header".into())
    }
}

fn merge_export_target(selected: &Path) -> Result<PathBuf, String> {
    let mut target = selected.to_path_buf();
    if !selected
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("pdf"))
    {
        // Keep all parts of a typed name like "report.v2". The dialog did
        // not confirm replacing the resulting path, so never overwrite it.
        let mut name = selected
            .file_name()
            .ok_or("missing PDF filename")?
            .to_os_string();
        name.push(".pdf");
        target.set_file_name(name);
    }
    validate_export_file_target(&target)?;
    Ok(target)
}

fn validate_pdf_name(value: &str) -> Result<(), String> {
    if value.trim().is_empty()
        || value.chars().count() > 180
        || value.starts_with('.')
        || !value.to_ascii_lowercase().ends_with(".pdf")
        || value
            .chars()
            .any(|character| character.is_control() || matches!(character, '/' | '\\' | ':'))
    {
        return Err("invalid PDF export filename".into());
    }
    Ok(())
}

fn validate_export_directory(path: &Path) -> Result<(), String> {
    if !path.is_absolute() {
        return Err("PDF export directory must be absolute".into());
    }
    let metadata = fs::symlink_metadata(path)
        .map_err(|error| format!("failed to inspect PDF export directory: {error}"))?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err("PDF export target must be a regular non-symlink directory".into());
    }
    Ok(())
}

fn validate_export_file_target(path: &Path) -> Result<(), String> {
    if !path.is_absolute() {
        return Err("PDF export target must be absolute".into());
    }
    if let Ok(metadata) = fs::symlink_metadata(path)
        && (metadata.file_type().is_symlink() || !metadata.is_file())
    {
        return Err("PDF export target must be a regular non-symlink file".into());
    }
    let parent = path
        .parent()
        .ok_or_else(|| "PDF export target has no parent directory".to_string())?;
    validate_export_directory(parent)
}

fn batch_export_targets(directory: &Path, names: &[String]) -> Result<Vec<PathBuf>, String> {
    validate_export_directory(directory)?;
    let mut reserved = HashSet::new();
    let mut targets = Vec::with_capacity(names.len());
    for name in names {
        validate_pdf_name(name)?;
        let stem = &name[..name.len() - 4];
        let mut selected = None;
        for suffix in 1..10_000 {
            let filename = if suffix == 1 {
                name.clone()
            } else {
                format!("{stem}-{suffix}.pdf")
            };
            let candidate = directory.join(&filename);
            if candidate
                .symlink_metadata()
                .is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound)
                && reserved.insert(filename.to_lowercase())
            {
                selected = Some(candidate);
                break;
            }
        }
        targets.push(
            selected.ok_or_else(|| "could not allocate a unique PDF export name".to_string())?,
        );
    }
    Ok(targets)
}

fn split_export_targets(sources: &[PathBuf]) -> Result<Vec<PathBuf>, String> {
    let mut reserved = HashSet::new();
    let mut targets = Vec::with_capacity(sources.len());
    for source in sources {
        let directory = source
            .parent()
            .ok_or("PDF source has no parent directory")?;
        let stem = source
            .file_stem()
            .and_then(|value| value.to_str())
            .ok_or("invalid PDF filename")?
            .to_lowercase();
        let stem = format!("{stem}_split");
        validate_export_directory(directory)?;
        let mut selected = None;
        for suffix in 1..10_000 {
            let filename = if suffix == 1 {
                format!("{stem}.pdf")
            } else {
                format!("{stem}-{suffix}.pdf")
            };
            let candidate = directory.join(filename);
            if candidate
                .symlink_metadata()
                .is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound)
                && reserved.insert(candidate.clone())
            {
                selected = Some(candidate);
                break;
            }
        }
        targets.push(
            selected.ok_or_else(|| "could not allocate a unique PDF export name".to_string())?,
        );
    }
    Ok(targets)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compression_batch_targets_reserve_names_and_never_replace() {
        let dir = tempfile::tempdir().unwrap();
        let existing = dir.path().join("Report_compressed.pdf");
        fs::write(&existing, b"keep").unwrap();
        let names = [
            "Report_compressed.pdf".to_string(),
            "Report_compressed-2.pdf".to_string(),
        ];
        let targets = batch_export_targets(dir.path(), &names).unwrap();
        assert_eq!(
            targets,
            [
                dir.path().join("Report_compressed-2.pdf"),
                dir.path().join("Report_compressed-2-2.pdf")
            ]
        );
        assert_eq!(fs::read(existing).unwrap(), b"keep");
        assert!(batch_export_targets(dir.path(), &["../bad.pdf".to_string()]).is_err());
    }

    #[test]
    fn split_targets_follow_each_source_and_preserve_existing_outputs() {
        assert!(validate_pdf_name("report.pdf").is_ok());
        assert!(validate_pdf_name("../report.pdf").is_err());
        assert!(validate_pdf_name("report.txt").is_err());
        let first = tempfile::TempDir::new().unwrap();
        let second = tempfile::TempDir::new().unwrap();
        let existing = first.path().join("report_split.pdf");
        fs::write(&existing, b"existing").unwrap();
        let targets = split_export_targets(&[
            first.path().join("REPORT.PDF"),
            second.path().join("REPORT.PDF"),
        ])
        .unwrap();
        assert_eq!(
            targets,
            [
                first.path().join("report_split-2.pdf"),
                second.path().join("report_split.pdf"),
            ]
        );
        assert_eq!(fs::read(existing).unwrap(), b"existing");
    }

    #[test]
    fn honors_selected_merge_names_and_keeps_generated_names_from_overwriting() {
        let directory = tempfile::tempdir().unwrap();
        let path = |name: &str| directory.path().join(name);
        for name in ["Report.PDF", "Report.pDf", "Report.pdf"] {
            assert_eq!(merge_export_target(&path(name)).unwrap(), path(name));
        }
        assert_eq!(
            merge_export_target(&path("report")).unwrap(),
            path("report.pdf")
        );
        let implicit = merge_export_target(&path("report.v2")).unwrap();
        assert_eq!(implicit, path("report.v2.pdf"));
        fs::write(&implicit, b"keep").unwrap();
        let temp = tempfile::NamedTempFile::new_in(directory.path()).unwrap();
        assert!(persist_pdf(temp, &implicit, false).is_err());
        assert_eq!(fs::read(implicit).unwrap(), b"keep");
    }

    #[test]
    fn split_uses_the_source_stem_even_for_hidden_and_long_filenames() {
        let directory = tempfile::tempdir().unwrap();
        let path = |name: &str| directory.path().join(name);
        let long = "R".repeat(181);
        let targets =
            split_export_targets(&[path(".Report.PDF"), path(&format!("{long}.pdf"))]).unwrap();
        assert_eq!(targets[0], path(".report_split.pdf"));
        assert_eq!(
            targets[1],
            path(&format!("{}_split.pdf", long.to_lowercase()))
        );
    }

    #[test]
    fn finishes_a_pdf_session_and_replaces_an_explicit_single_target() {
        let directory = tempfile::TempDir::new().unwrap();
        let target = directory.path().join("output.pdf");
        fs::write(&target, b"%PDF-1.4\nold").unwrap();
        let mut temporary = tempfile::NamedTempFile::new_in(directory.path()).unwrap();
        temporary.write_all(b"%PDF-1.7\nbody").unwrap();
        let session = PdfExportSession {
            owner: "pdf".into(),
            created_at: Instant::now(),
            total_written: 13,
            allow_overwrite: true,
            files: vec![PdfExportFile {
                target: target.clone(),
                temporary,
                written: 13,
            }],
        };
        let paths = finish_session(session, |completed, total, path| {
            assert_eq!((completed, total), (1, 1));
            assert_eq!(path, target);
            assert_eq!(fs::read(path).unwrap(), b"%PDF-1.7\nbody");
        })
        .unwrap();
        assert_eq!(paths, vec![target.display().to_string()]);
        assert_eq!(fs::read(target).unwrap(), b"%PDF-1.7\nbody");
    }

    #[test]
    fn reports_only_saved_pdfs_and_rolls_back_if_an_output_becomes_occupied() {
        let directory = tempfile::tempdir().unwrap();
        let targets = ["first.pdf", "second.pdf"].map(|name| directory.path().join(name));
        let files = targets
            .iter()
            .map(|target| {
                let mut temporary = tempfile::NamedTempFile::new_in(directory.path()).unwrap();
                temporary.write_all(b"%PDF-1.7\nbody").unwrap();
                PdfExportFile {
                    target: target.clone(),
                    temporary,
                    written: 13,
                }
            })
            .collect();
        let session = PdfExportSession {
            owner: "pdf".into(),
            created_at: Instant::now(),
            total_written: 26,
            allow_overwrite: false,
            files,
        };
        let mut saved = Vec::new();
        let result = finish_session(session, |completed, total, path| {
            assert!(path.is_file());
            saved.push((completed, total, path.to_owned()));
            fs::write(&targets[1], b"foreign").unwrap();
        });
        assert!(result.is_err());
        assert_eq!(saved, vec![(1, 2, targets[0].clone())]);
        assert!(!targets[0].exists());
        assert_eq!(fs::read(&targets[1]).unwrap(), b"foreign");
    }

    #[test]
    fn reads_registered_sources_sequentially_from_a_single_file() {
        let directory = tempfile::TempDir::new().unwrap();
        let path = directory.path().join("Report.PDF");
        let mut content = vec![0; SOURCE_CHUNK_BYTES as usize];
        content.extend(b"remainder");
        fs::write(&path, &content).unwrap();
        let manager = PdfExportManager::default();
        let sources = register_sources(&manager, vec![path.clone(), path]).unwrap();
        assert_eq!(sources.len(), 1);
        let path = PathBuf::from(&sources[0].path);
        assert!(authorize_source(&manager, &path).is_ok());
        let reader = PdfReader::open(&path).unwrap();
        assert_eq!(
            reader.read_chunk().unwrap().len(),
            SOURCE_CHUNK_BYTES as usize
        );
        fs::rename(&path, path.with_file_name("moved.pdf")).unwrap();
        fs::write(&path, b"new version").unwrap();
        assert_eq!(reader.read_chunk().unwrap(), b"remainder");
        let updated = PdfReader::open(&path).unwrap();
        assert_eq!(updated.read_chunk().unwrap(), b"new version");
        fs::write(&path, b"modified in place").unwrap();
        assert!(updated.read_chunk().is_err());
        assert!(authorize_source(&manager, &path.with_file_name("unknown.pdf")).is_err());
        manager.close_workspace("tool-pdf");
        assert!(authorize_source(&manager, &path).is_err());
    }

    #[test]
    fn restricts_output_actions_to_the_owner_and_an_existing_pdf() {
        let directory = tempfile::TempDir::new().unwrap();
        let target = directory.path().join("output.pdf");
        let path = target.to_str().unwrap();
        let manager = PdfExportManager::default();
        manager
            .outputs
            .lock()
            .unwrap()
            .insert("tool-pdf".into(), vec![path.into()]);
        fs::write(&target, b"%PDF-1.7\nbody").unwrap();

        assert_eq!(recent_output(&manager, "tool-pdf", path).unwrap(), target);
        assert!(recent_output(&manager, "another-view", path).is_err());
        assert!(recent_output(&manager, "tool-pdf", "/another.pdf").is_err());
        fs::write(&target, b"replaced with a different file").unwrap();
        assert!(recent_output(&manager, "tool-pdf", path).is_err());
    }
}
