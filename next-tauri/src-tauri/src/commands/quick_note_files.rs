use crate::repositories::quick_note_vault::{extension_for_syntax, format_millis};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::SystemTime,
};

use tauri::{Emitter, EventTarget, Manager};

use crate::{
    contracts::tool_webview::ManagedToolId,
    contracts::{
        local_data::{QuickNote, QuickNoteFolder},
        settings::AppSettings,
    },
    repositories::{
        local_data::LocalDataRepository,
        quick_note_vault::{QuickNoteFile, QuickNoteMetadata, QuickNoteVault, is_note_file},
        settings::{SettingsRepository, vault_active_files::VaultKind},
        vault::{VaultWatch, watch_directory},
        vault_filter::VaultFilter,
    },
};

pub(super) const IMPORT_MARKER: &str = ".mootool-sqlite-imported";
const NOTE_VAULT_CHANGED: &str = "mootool://quick-note-vault-changed";
static LEGACY_NOTE_IMPORT: Mutex<()> = Mutex::new(());
static NOTE_WORKSPACE_STARTER: Mutex<()> = Mutex::new(());

#[derive(Default)]
pub struct QuickNoteWatch(Mutex<Option<(PathBuf, VaultWatch)>>);

impl QuickNoteWatch {
    pub(super) fn stop(&self) {
        if let Ok(mut watcher) = self.0.lock() {
            watcher.take();
        }
    }
}

#[tauri::command]
pub fn watch_quick_note_vault(
    app: tauri::AppHandle,
    caller: tauri::Webview,
    watch: tauri::State<'_, QuickNoteWatch>,
) -> crate::contracts::error::AppResult<()> {
    let label = ManagedToolId::QuickNote.webview_label();
    if caller.label() != label {
        return Err("Quick Note vault can only be watched by its owned WebView".into());
    }
    let root = open_vault(&app)?
        .root()
        .canonicalize()
        .map_err(|error| format!("failed to resolve Quick Note vault: {error}"))?;
    let mut current = watch
        .0
        .lock()
        .map_err(|_| "Quick Note watcher state poisoned".to_string())?;
    if current
        .as_ref()
        .is_some_and(|(watched_path, _)| *watched_path == root)
    {
        return Ok(());
    }
    let watched_root = root.clone();
    let watcher = watch_directory(
        &root,
        move |event| quick_note_change(&watched_root, event),
        move || {
            let _ = app.emit_to(EventTarget::webview(label), NOTE_VAULT_CHANGED, ());
        },
    )?;
    *current = Some((root, watcher));
    Ok(())
}

fn quick_note_change(root: &Path, event: &notify::Event) -> bool {
    !matches!(event.kind, notify::EventKind::Access(_))
        && (event.paths.is_empty()
            || event.paths.iter().any(|path| {
                path.strip_prefix(root).is_ok_and(|relative| {
                    relative.components().all(|component| {
                        let name = component.as_os_str().to_string_lossy();
                        name == ".gitignore" || !name.starts_with('.')
                    })
                })
            }))
}

pub fn open_vault(app: &tauri::AppHandle) -> Result<QuickNoteVault, String> {
    let settings = app
        .try_state::<crate::repositories::settings::SettingsRepository>()
        .map(|repository| repository.snapshot())
        .unwrap_or_default();
    QuickNoteVault::open(vault_root(app, &settings)?)
}

pub(super) fn open_vault_in_workspace(
    app: &tauri::AppHandle,
    workspace: &str,
) -> Result<QuickNoteVault, String> {
    let settings = app
        .state::<crate::repositories::settings::SettingsRepository>()
        .snapshot();
    check_workspace(&settings, Some(workspace))?;
    QuickNoteVault::open(vault_root(app, &settings)?)
}

pub(super) fn open_vault_with_migration(
    app: &tauri::AppHandle,
    sqlite: &LocalDataRepository,
) -> Result<QuickNoteVault, String> {
    let settings = app
        .try_state::<crate::repositories::settings::SettingsRepository>()
        .map(|repository| repository.snapshot())
        .unwrap_or_default();
    open_vault_for_settings(app, sqlite, &settings)
}

pub(super) fn open_vault_for_settings(
    app: &tauri::AppHandle,
    sqlite: &LocalDataRepository,
    settings: &AppSettings,
) -> Result<QuickNoteVault, String> {
    let vault = QuickNoteVault::open(vault_root(app, settings)?)?;
    import_sqlite_notes(&vault, sqlite, &default_vault_root(app, settings)?)?;
    Ok(vault)
}

pub(super) fn vault_root(
    app: &tauri::AppHandle,
    settings: &AppSettings,
) -> Result<PathBuf, String> {
    let configured = settings.vault.quick_note_path.trim();
    if !configured.is_empty() {
        return Ok(PathBuf::from(configured));
    }
    default_vault_root(app, settings)
}

fn default_vault_root(app: &tauri::AppHandle, settings: &AppSettings) -> Result<PathBuf, String> {
    let data = commands_acceptance_root(app)
        .map_or_else(|| super::settings::data_directory(app, settings), Ok)?;
    Ok(data.join("quick-notes"))
}

fn commands_acceptance_root(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.try_state::<crate::commands::native_acceptance::NativeAcceptanceConfig>()
        .map(|config| config.data_root.clone())
}

pub fn list_notes(
    app: &tauri::AppHandle,
    sqlite: &LocalDataRepository,
    hide_ignored: bool,
) -> Result<Vec<QuickNote>, String> {
    let vault = open_vault_with_migration(app, sqlite)?;
    let filter = VaultFilter::new(vault.root(), hide_ignored);
    let mut notes = vault
        .workspace_notes(&filter)?
        .into_iter()
        .map(note_from_file)
        .collect::<Vec<_>>();
    notes.sort_by_key(|note| std::cmp::Reverse(note.updated_at));
    Ok(notes)
}

pub fn save_note(
    app: &tauri::AppHandle,
    sqlite: &LocalDataRepository,
    note: QuickNote,
    settings: &AppSettings,
    expected_workspace: Option<&str>,
    expected_note: Option<&QuickNote>,
) -> Result<QuickNote, String> {
    note.validate()?;
    check_workspace(settings, expected_workspace)?;
    let vault = open_vault_for_settings(app, sqlite, settings)?;
    let previous = if let Some(expected) = expected_note {
        Some(read_expected_note(&vault, expected)?)
    } else {
        let filter = VaultFilter::new(vault.root(), settings.vault.hide_gitignored_files);
        vault
            .workspace_notes(&filter)?
            .into_iter()
            .find(|file| file_matches_note(file, &note.id, &note.relative_path))
    };
    let previous_attachments = previous
        .as_ref()
        .map(|file| attachment_references(&file.content))
        .unwrap_or_default();
    let source = previous.as_ref().map(|file| file.relative_path.as_str());
    let saved = vault.save_from(
        &QuickNoteFile {
            relative_path: saved_note_path(&note, source),
            content: note.content.clone(),
            metadata: metadata_from_note(&note),
        },
        source,
    )?;
    if let Some(path) = source.filter(|path| *path != saved.relative_path) {
        app.state::<SettingsRepository>().active_files.relocate(
            VaultKind::QuickNote,
            vault.root(),
            path,
            &saved.relative_path,
        );
    }
    let mapped = note_from_file(saved);
    let current_attachments = attachment_references(&note.content);
    let removed = previous_attachments
        .into_iter()
        .filter(|path| !current_attachments.iter().any(|current| current == path))
        .collect::<Vec<_>>();
    remove_unreferenced_attachments(&vault, &removed)?;
    sqlite.save_note(mapped.clone())?;
    Ok(mapped)
}

fn read_expected_note(
    vault: &QuickNoteVault,
    expected: &QuickNote,
) -> Result<QuickNoteFile, String> {
    let file = vault
        .read(&expected.relative_path)
        .map_err(|_| "Quick Note changed since it was opened".to_string())?;
    if note_from_file(file.clone()) != *expected {
        return Err("Quick Note changed since it was opened".into());
    }
    Ok(file)
}

pub(super) fn workspace_key(settings: &AppSettings) -> String {
    let configured = settings.vault.quick_note_path.trim();
    if configured.is_empty() {
        format!("{}/quick-notes", settings.data.directory.trim())
    } else {
        configured.to_string()
    }
}

fn check_workspace(settings: &AppSettings, expected: Option<&str>) -> Result<(), String> {
    let Some(expected) = expected else {
        return Ok(());
    };
    if expected != workspace_key(settings) {
        return Err("Quick Note workspace changed before the note could be saved".into());
    }
    Ok(())
}

pub(super) fn ensure_workspace_note(
    app: &tauri::AppHandle,
    sqlite: &LocalDataRepository,
    settings: &AppSettings,
    expected_workspace: &str,
) -> Result<Option<QuickNote>, String> {
    check_workspace(settings, Some(expected_workspace))?;
    let vault = open_vault_for_settings(app, sqlite, settings)?;
    ensure_starter_note(&vault, sqlite, settings)
}

fn ensure_starter_note(
    vault: &QuickNoteVault,
    sqlite: &LocalDataRepository,
    settings: &AppSettings,
) -> Result<Option<QuickNote>, String> {
    let _guard = NOTE_WORKSPACE_STARTER
        .lock()
        .map_err(|_| "Quick Note workspace state poisoned")?;
    let filter = VaultFilter::new(vault.root(), settings.vault.hide_gitignored_files);
    // A file may have appeared after the frontend obtained its empty listing.
    if let Some(file) = vault.workspace_notes(&filter)?.into_iter().next() {
        return Ok(Some(note_from_file(file)));
    }
    if !filter.visible("Untitled.txt", false) {
        return Ok(None);
    }
    let editor = &settings.editor;
    let note = vault.create(
        "Untitled",
        "",
        &editor.quick_note_font_name,
        editor.quick_note_font_size.into(),
        editor.soft_wrap,
    )?;
    sqlite.save_note(note_from_file(note)).map(Some)
}

pub fn create_note(
    app: &tauri::AppHandle,
    sqlite: &LocalDataRepository,
    title: &str,
    parent: &str,
    font_name: &str,
    font_size: u16,
    line_wrap: bool,
) -> Result<QuickNote, String> {
    let vault = open_vault_with_migration(app, sqlite)?;
    let saved = vault.create(title, parent, font_name, font_size, line_wrap)?;
    let mapped = note_from_file(saved);
    sqlite.save_note(mapped.clone())?;
    Ok(mapped)
}

pub fn duplicate_note(
    app: &tauri::AppHandle,
    sqlite: &LocalDataRepository,
    expected_workspace: &str,
    relative_path: &str,
) -> Result<QuickNote, String> {
    let vault = open_vault_in_workspace(app, expected_workspace)?;
    let saved = vault.duplicate(relative_path)?;
    let mapped = note_from_file(saved);
    sqlite.save_note(mapped.clone())?;
    Ok(mapped)
}

pub fn rename_note_entry(
    app: &tauri::AppHandle,
    sqlite: &LocalDataRepository,
    expected_workspace: &str,
    relative_path: &str,
    name: &str,
) -> Result<QuickNote, String> {
    let vault = open_vault_in_workspace(app, expected_workspace)?;
    let next_path = vault.rename_entry(relative_path, name)?;
    app.state::<SettingsRepository>().active_files.relocate(
        VaultKind::QuickNote,
        vault.root(),
        relative_path,
        &next_path,
    );
    let mapped = note_from_file(vault.read(&next_path)?);
    sqlite.save_note(mapped.clone())?;
    Ok(mapped)
}

pub fn move_note_entry(
    app: &tauri::AppHandle,
    sqlite: &LocalDataRepository,
    expected_workspace: &str,
    relative_path: &str,
    target_directory: &str,
) -> Result<QuickNote, String> {
    let vault = open_vault_in_workspace(app, expected_workspace)?;
    let next_path = vault.move_entry(relative_path, target_directory)?;
    app.state::<SettingsRepository>().active_files.relocate(
        VaultKind::QuickNote,
        vault.root(),
        relative_path,
        &next_path,
    );
    let mapped = note_from_file(vault.read(&next_path)?);
    sqlite.save_note(mapped.clone())?;
    Ok(mapped)
}

pub fn delete_note(
    app: &tauri::AppHandle,
    sqlite: &LocalDataRepository,
    id: &str,
) -> Result<bool, String> {
    let vault = open_vault_with_migration(app, sqlite)?;
    let existing = vault
        .note_files()?
        .into_iter()
        .find(|file| file_matches_note(file, id, id));
    let removed_file = existing.is_some();
    let attachments = existing
        .as_ref()
        .map(|file| attachment_references(&file.content))
        .unwrap_or_default();
    if let Some(existing) = existing {
        vault.delete_entry(&existing.relative_path)?;
    }
    remove_unreferenced_attachments(&vault, &attachments)?;
    Ok(sqlite.delete_note(id)? || removed_file)
}

pub fn list_folders(
    app: &tauri::AppHandle,
    sqlite: &LocalDataRepository,
    hide_ignored: bool,
) -> Result<Vec<QuickNoteFolder>, String> {
    let vault = open_vault_with_migration(app, sqlite)?;
    folders_in_vault(&vault, hide_ignored)
}

fn folders_in_vault(
    vault: &QuickNoteVault,
    hide_ignored: bool,
) -> Result<Vec<QuickNoteFolder>, String> {
    let now = now_millis();
    Ok(vault
        .directories(hide_ignored)?
        .into_iter()
        .map(|path| QuickNoteFolder {
            path,
            created_at: now,
            updated_at: now,
        })
        .collect())
}

pub fn save_folder(
    app: &tauri::AppHandle,
    sqlite: &LocalDataRepository,
    folder: QuickNoteFolder,
) -> Result<QuickNoteFolder, String> {
    folder.validate()?;
    let vault = open_vault(app)?;
    vault.create_folder(&folder.path)?;
    sqlite.save_note_folder(folder.clone())?;
    Ok(folder)
}

pub fn rename_folder(
    app: &tauri::AppHandle,
    sqlite: &LocalDataRepository,
    expected_workspace: &str,
    path: &str,
    next_path: &str,
    updated_at: i64,
) -> Result<Vec<QuickNoteFolder>, String> {
    let vault = open_vault_in_workspace(app, expected_workspace)?;
    if updated_at < 0 {
        return Err("invalid note folder rename".into());
    }
    vault.relocate_folder(path, next_path)?;
    app.state::<SettingsRepository>().active_files.relocate(
        VaultKind::QuickNote,
        vault.root(),
        path,
        next_path,
    );
    // Folders added outside MooTool need not have any rows in the legacy index.
    if let Err(error) = sqlite.rename_note_folder(path, next_path, updated_at) {
        tracing::warn!(error.message = %crate::contracts::error::redact_for_log(&error), "could not update the Quick Note folder index");
    }
    let hide_ignored = app
        .state::<crate::repositories::settings::SettingsRepository>()
        .snapshot()
        .vault
        .hide_gitignored_files;
    folders_in_vault(&vault, hide_ignored)
}

pub fn delete_folder(
    app: &tauri::AppHandle,
    sqlite: &LocalDataRepository,
    path: &str,
    updated_at: i64,
) -> Result<usize, String> {
    let vault = open_vault(app)?;
    let files = vault.note_files()?;
    let mut attachments = Vec::new();
    let mut removed = 0usize;
    for file in &files {
        let folder = parent_folder(&file.relative_path);
        if folder == path || folder.starts_with(&format!("{path}/")) {
            removed += 1;
            attachments.extend(attachment_references(&file.content));
        }
    }
    let directory = vault.root().join(path);
    if directory.exists() {
        fs::remove_dir_all(&directory)
            .map_err(|error| format!("failed to delete note folder: {error}"))?;
    }
    let deleted = sqlite.delete_note_folder(path, updated_at)?;
    remove_unreferenced_attachments(&vault, &attachments)?;
    Ok(removed.max(deleted))
}

fn attachment_references(content: &str) -> Vec<String> {
    let mut paths = Vec::new();
    visit_attachment_references(content, |start, end| {
        let path = &content[start..end];
        if !paths.iter().any(|existing| existing == path) {
            paths.push(path.to_string());
        }
    });
    paths
}

pub(super) fn remap_attachment_references(
    content: &str,
    paths: &std::collections::HashMap<String, String>,
) -> String {
    let mut rewritten = String::new();
    let mut copied = 0;
    visit_attachment_references(content, |start, end| {
        if let Some(next) = paths.get(&content[start..end]) {
            rewritten.push_str(&content[copied..start]);
            rewritten.push_str(next);
            copied = end;
        }
    });
    rewritten.push_str(&content[copied..]);
    rewritten
}

fn visit_attachment_references(content: &str, mut visit: impl FnMut(usize, usize)) {
    let mut index = 0;
    while let Some(found) = content[index..].find("attachments/") {
        let start = index + found;
        let token_start = start + "attachments/".len();
        let token_end = content[token_start..]
            .find(|character: char| {
                !character.is_ascii_alphanumeric()
                    && character != '_'
                    && character != '.'
                    && character != '-'
            })
            .map(|offset| token_start + offset)
            .unwrap_or(content.len());
        let name = &content[token_start..token_end];
        let closer = content.as_bytes().get(token_end).copied();
        let prefix = &content[..start];
        let opened =
            prefix.ends_with('(') || prefix.ends_with("src=\"") || prefix.ends_with("src='");
        if opened
            && matches!(closer, Some(b')' | b'"' | b'\''))
            && attachment_reference_name_valid(name)
        {
            visit(start, token_end);
        }
        index = token_end.max(start + 1);
    }
}

fn attachment_reference_name_valid(name: &str) -> bool {
    let Some(extension) = name
        .rsplit_once('.')
        .map(|(_, extension)| extension.to_ascii_lowercase())
    else {
        return false;
    };
    !name.is_empty()
        && !name.contains('/')
        && matches!(
            extension.as_str(),
            "png" | "jpg" | "jpeg" | "gif" | "bmp" | "webp"
        )
}

fn remove_unreferenced_attachments(
    vault: &QuickNoteVault,
    candidates: &[String],
) -> Result<(), String> {
    if candidates.is_empty() {
        return Ok(());
    }
    let mut referenced = std::collections::HashSet::new();
    for file in vault.note_files()? {
        referenced.extend(attachment_references(&file.content));
    }
    for candidate in candidates {
        if referenced.contains(candidate) {
            continue;
        }
        let _ = vault.delete_attachment(candidate);
    }
    Ok(())
}

fn import_sqlite_notes(
    vault: &QuickNoteVault,
    sqlite: &LocalDataRepository,
    default_root: &Path,
) -> Result<(), String> {
    if vault.root() != default_root
        && !default_root.canonicalize().is_ok_and(|root| {
            vault
                .root()
                .canonicalize()
                .is_ok_and(|current| current == root)
        })
    {
        return Ok(());
    }
    let _guard = LEGACY_NOTE_IMPORT
        .lock()
        .map_err(|_| "Quick Note migration state poisoned")?;
    let marker = vault.root().join(IMPORT_MARKER);
    if marker.exists() {
        return Ok(());
    }
    for folder in sqlite.list_note_folders()? {
        vault.create_folder(&folder.path)?;
    }
    // File-backed mirrors use the relative filename as their ID. They already
    // live in a vault and must never be imported as database-only notes.
    for note in sqlite
        .list_notes()?
        .into_iter()
        .filter(|note| !is_note_file(&note.id))
    {
        vault.save(&QuickNoteFile {
            relative_path: note_path(&note),
            content: note.content.clone(),
            metadata: metadata_from_note(&note),
        })?;
    }
    fs::write(marker, b"imported\n")
        .map_err(|error| format!("failed to record note import: {error}"))
}

fn note_from_file(file: QuickNoteFile) -> QuickNote {
    let folder_path = parent_folder(&file.relative_path);
    // A copied file may retain its original mtime but get a new birth time.
    // Keep the source metadata intact and normalize the local record only.
    let created_at = parse_millis(&file.metadata.created_at).max(0);
    let updated_at = parse_millis(&file.metadata.modified_at).max(created_at);
    QuickNote {
        id: file.relative_path.clone(),
        title: file.metadata.title,
        content: file.content,
        style: file.metadata.style,
        tags: file.metadata.tags,
        color: file.metadata.color,
        folder_path,
        relative_path: file.relative_path,
        editor_font: file.metadata.editor_font,
        line_height: line_height_for_spacing(file.metadata.line_spacing),
        font_size: file.metadata.font_size,
        font_name: file.metadata.font_name,
        line_spacing: file.metadata.line_spacing,
        line_wrapping: file.metadata.line_wrap,
        syntax: file_syntax(&file.metadata.syntax),
        pinned: file.metadata.pinned,
        created_at,
        updated_at,
    }
}

fn metadata_from_note(note: &QuickNote) -> QuickNoteMetadata {
    QuickNoteMetadata {
        id: note.id.clone(),
        title: note.title.clone(),
        style: note.style.clone(),
        syntax: file_syntax(&note.syntax),
        font_name: note.font_name.clone(),
        font_size: note.font_size,
        line_spacing: note.line_spacing,
        color: note.color.clone(),
        line_wrap: note.line_wrapping,
        created_at: format_millis(note.created_at),
        modified_at: format_millis(note.updated_at),
        tags: note.tags.clone(),
        pinned: note.pinned,
        editor_font: note.editor_font.clone(),
        line_height: note.line_height.clone(),
    }
}

fn line_height_for_spacing(spacing: f32) -> String {
    if spacing <= 1.05 {
        "compact"
    } else if spacing <= 1.45 {
        "normal"
    } else {
        "relaxed"
    }
    .into()
}

fn file_matches_note(file: &QuickNoteFile, id: &str, relative_path: &str) -> bool {
    file.relative_path == id
        || (!relative_path.is_empty() && file.relative_path == relative_path)
        || (!file.metadata.id.is_empty() && file.metadata.id == id)
}

fn note_path(note: &QuickNote) -> String {
    let extension = extension_for_syntax(&note.syntax);
    let title = safe_title(&note.title);
    let file_name = format!("{title}.{extension}");
    if note.folder_path.is_empty() {
        file_name
    } else {
        format!("{}/{}", note.folder_path, file_name)
    }
}

fn saved_note_path(note: &QuickNote, previous: Option<&str>) -> String {
    let extension = extension_for_syntax(&note.syntax);
    let existing = if note.relative_path.is_empty() {
        previous.unwrap_or("")
    } else {
        note.relative_path.as_str()
    };
    if existing.is_empty() {
        return note_path(note);
    }
    let leaf = existing
        .rsplit_once('/')
        .map(|(_, name)| name)
        .unwrap_or(existing);
    let parent = existing
        .rsplit_once('/')
        .map(|(directory, _)| directory)
        .unwrap_or("");
    let placed = if note.folder_path == parent {
        existing.to_string()
    } else if note.folder_path.is_empty() {
        leaf.to_string()
    } else {
        format!("{}/{leaf}", note.folder_path)
    };
    with_syntax_extension(&placed, extension)
}

fn with_syntax_extension(path: &str, extension: &str) -> String {
    let (directory, leaf) = match path.rsplit_once('/') {
        Some((directory, leaf)) => (Some(directory), leaf),
        None => (None, path),
    };
    if leaf.rsplit_once('.').is_some_and(|(_, current)| {
        current.eq_ignore_ascii_case(extension)
            || (extension == "yaml" && current.eq_ignore_ascii_case("yml"))
    }) {
        return path.to_string();
    }
    let stem = leaf
        .rsplit_once('.')
        .map(|(stem, _)| stem)
        .filter(|stem| !stem.is_empty())
        .unwrap_or(leaf);
    let file_name = format!("{stem}.{extension}");
    match directory {
        Some(directory) => format!("{directory}/{file_name}"),
        None => file_name,
    }
}

fn safe_title(title: &str) -> String {
    let sanitized: String = title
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
    let sanitized = sanitized.trim();
    if sanitized.is_empty() {
        "note".to_string()
    } else {
        sanitized.to_string()
    }
}

pub fn export_quick_note_files(
    app: &tauri::AppHandle,
    directory: &std::path::Path,
    relative_paths: &[String],
) -> Result<usize, String> {
    if !directory.is_dir() {
        return Err("Quick Note export directory does not exist".into());
    }
    if relative_paths.is_empty() || relative_paths.len() > 500 {
        return Err("Invalid vault export".into());
    }
    let vault = open_vault(app)?;
    let mut written = 0usize;
    let mut seen = std::collections::HashSet::new();
    for relative_path in relative_paths {
        if !seen.insert(relative_path.clone()) {
            continue;
        }
        let file = vault.read(relative_path)?;
        super::vault::write_exported_vault_file(
            directory,
            &file.relative_path,
            &file.content,
            Some(extension_for_syntax(&file.metadata.syntax)),
        )?;
        written += 1;
    }
    Ok(written)
}

fn parent_folder(relative_path: &str) -> String {
    match relative_path.rsplit_once('/') {
        Some((folder, _)) => folder.to_string(),
        None => String::new(),
    }
}

fn file_syntax(syntax: &str) -> String {
    match syntax {
        "markdown" | "text/markdown" => "text/markdown".into(),
        "json" | "text/json" | "application/json" => "application/json".into(),
        "java" | "text/java" => "text/java".into(),
        "javascript" | "text/javascript" => "text/javascript".into(),
        "typescript" | "text/typescript" => "text/typescript".into(),
        "python" | "text/python" => "text/python".into(),
        "html" | "text/html" => "text/html".into(),
        "xml" | "text/xml" => "text/xml".into(),
        "yaml" | "text/yaml" => "text/yaml".into(),
        "sql" | "text/sql" => "text/sql".into(),
        _ => "text/plain".into(),
    }
}

fn parse_millis(value: &str) -> i64 {
    use time::{OffsetDateTime, format_description::well_known::Rfc3339};
    let value = value.trim();
    if let Ok(number) = value.parse::<i64>() {
        return number.saturating_mul(if value.len() <= 10 { 1000 } else { 1 });
    }
    // Early Tauri notes used UTC timestamps without the trailing zone.
    OffsetDateTime::parse(value, &Rfc3339)
        .or_else(|_| OffsetDateTime::parse(&format!("{value}Z"), &Rfc3339))
        .map(|time| time.unix_timestamp_nanos().div_euclid(1_000_000) as i64)
        .unwrap_or(0)
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
fn sample_note(
    title: &str,
    folder: &str,
    path: &str,
    syntax: &str,
) -> crate::contracts::local_data::QuickNote {
    crate::contracts::local_data::QuickNote {
        id: "note".into(),
        title: title.into(),
        content: String::new(),
        tags: Vec::new(),
        style: String::new(),
        color: "default".into(),
        folder_path: folder.into(),
        relative_path: path.into(),
        editor_font: "default".into(),
        line_height: "normal".into(),
        font_size: 14,
        font_name: String::new(),
        line_spacing: 1.2,
        line_wrapping: true,
        syntax: syntax.into(),
        pinned: false,
        created_at: 0,
        updated_at: 0,
    }
}

#[cfg(test)]
mod tests {
    use super::{
        VaultFilter, attachment_references, check_workspace, ensure_starter_note,
        extension_for_syntax, file_syntax, import_sqlite_notes, note_from_file, read_expected_note,
        remove_unreferenced_attachments, sample_note, saved_note_path,
    };
    use crate::{
        contracts::settings::AppSettings,
        repositories::{
            local_data::LocalDataRepository,
            quick_note_vault::{QuickNoteFile, QuickNoteVault},
        },
    };

    #[test]
    fn migrates_database_only_notes_into_the_default_vault() {
        let directory = tempfile::tempdir().unwrap();
        let default = QuickNoteVault::open(directory.path().join("quick-notes")).unwrap();
        let other = QuickNoteVault::open(directory.path().join("separate")).unwrap();
        let sqlite = LocalDataRepository::open_in_memory().unwrap();
        let mut cached = sample_note("缓存 笔记", "Work", "Work/缓存 笔记.txt", "text/plain");
        cached.id = cached.relative_path.clone();
        sqlite.save_note(cached).unwrap();
        assert!(
            sqlite
                .list_note_attachments("Work/缓存 笔记.txt")
                .unwrap()
                .is_empty()
        );
        let mut legacy = sample_note("Old note", "", "", "text/markdown");
        legacy.content = "Database-only note".into();
        sqlite.save_note(legacy).unwrap();

        import_sqlite_notes(&other, &sqlite, default.root()).unwrap();
        assert!(other.note_files().unwrap().is_empty());
        import_sqlite_notes(&default, &sqlite, default.root()).unwrap();
        assert_eq!(default.note_files().unwrap().len(), 1);
        assert_eq!(
            default.read("Old note.md").unwrap().content,
            "Database-only note"
        );
        assert_eq!(sqlite.list_notes().unwrap().len(), 2);
        assert!(sqlite.delete_note("Work/缓存 笔记.txt").unwrap());
    }

    #[test]
    fn empty_workspace_creates_one_starter_with_current_editor_settings() {
        let directory = tempfile::tempdir().unwrap();
        let vault = QuickNoteVault::open(directory.path().into()).unwrap();
        let sqlite = LocalDataRepository::open_in_memory().unwrap();
        let mut settings = AppSettings::default();
        settings.editor.quick_note_font_size = 19;
        settings.editor.soft_wrap = false;
        let barrier = std::sync::Barrier::new(4);

        std::thread::scope(|scope| {
            let requests = (0..4)
                .map(|_| {
                    scope.spawn(|| {
                        barrier.wait();
                        ensure_starter_note(&vault, &sqlite, &settings)
                            .unwrap()
                            .unwrap()
                    })
                })
                .collect::<Vec<_>>();
            for request in requests {
                let note = request.join().unwrap();
                assert_eq!(note.relative_path, "Untitled.txt");
                assert!(note.content.is_empty());
                assert_eq!(note.font_size, 19);
                assert!(!note.line_wrapping);
            }
        });
        assert_eq!(vault.note_files().unwrap().len(), 1);
        settings.vault.hide_gitignored_files = true;
        std::fs::write(vault.root().join(".gitignore"), "*.txt\n").unwrap();
        assert!(
            ensure_starter_note(&vault, &sqlite, &settings)
                .unwrap()
                .is_none()
        );
        assert_eq!(vault.note_files().unwrap().len(), 1);
    }

    #[test]
    fn copied_note_with_older_mtime_can_be_mirrored_without_rewriting_the_file() {
        let directory = tempfile::tempdir().unwrap();
        let vault = QuickNoteVault::open(directory.path().to_owned()).unwrap();
        let source = "---\ncreated_at: 2025-03-04T10:00:00.123Z\nmodified_at: 2024-01-01T00:00:00Z\n---\nCopied";
        let path = vault.root().join("Copy.md");
        std::fs::write(&path, source).unwrap();
        let note = note_from_file(vault.read("Copy.md").unwrap());
        assert_eq!(note.created_at, 1_741_082_400_123);
        assert_eq!(note.updated_at, note.created_at);
        assert_eq!(std::fs::read_to_string(path).unwrap(), source);
    }

    #[test]
    fn editing_an_electron_file_preserves_style_fonts_and_creation_instant() {
        let directory = tempfile::tempdir().unwrap();
        let vault = QuickNoteVault::open(directory.path().to_owned()).unwrap();
        std::fs::write(
            vault.root().join("Example.md"),
            "---
title: 'Example: #1'
syntax: text/markdown
style: 'custom: #2'
font_name: 'Fira Code'
font_size: 19
line_spacing: 1.6
line_wrap: false
created_at: 2025-03-04T18:00:00.321+08:00
---
Original",
        )
        .unwrap();
        let note = note_from_file(vault.read("Example.md").unwrap());
        let edited = QuickNoteFile {
            relative_path: note.relative_path.clone(),
            content: "Edited".into(),
            metadata: super::metadata_from_note(&note),
        };
        vault.save(&edited).unwrap();
        let actual = note_from_file(vault.read("Example.md").unwrap());
        assert_eq!(actual.title, "Example: #1");
        assert_eq!(actual.content, "Edited");
        assert_eq!(actual.style, "custom: #2");
        assert_eq!(actual.font_name, "Fira Code");
        assert_eq!(actual.font_size, 19);
        assert_eq!(actual.line_spacing, 1.6);
        assert!(!actual.line_wrapping);
        assert_eq!(actual.created_at, 1_741_082_400_321);
    }

    #[test]
    fn detects_replaced_and_deleted_notes_before_saving() {
        let directory = tempfile::tempdir().expect("vault");
        let vault = QuickNoteVault::open(directory.path().to_path_buf()).expect("open");
        let original = vault
            .create("Example", "", "ui-monospace", 14, true)
            .expect("create");
        let expected = note_from_file(original.clone());
        assert!(read_expected_note(&vault, &expected).is_ok());
        let replacement = QuickNoteFile {
            content: "External content".into(),
            ..original
        };
        vault.save(&replacement).expect("replace");
        assert!(read_expected_note(&vault, &expected).is_err());
        vault
            .delete_entry(&replacement.relative_path)
            .expect("delete");
        assert!(read_expected_note(&vault, &expected).is_err());
    }

    #[test]
    fn rejects_saves_queued_for_the_previous_folder_after_a_restore() {
        let mut settings = AppSettings::default();
        settings.data.directory = "/example/data".into();
        assert!(check_workspace(&settings, Some("/example/data/quick-notes")).is_ok());
        settings.vault.quick_note_path = "/example/restored-notes".into();
        assert!(check_workspace(&settings, Some("/example/data/quick-notes")).is_err());
        assert!(check_workspace(&settings, Some("/example/restored-notes")).is_ok());
        assert!(check_workspace(&settings, None).is_ok());
    }

    #[test]
    fn keeps_the_existing_file_name_when_the_title_changes() {
        let renamed = sample_note(
            "Completely different",
            "Work",
            "Work/API ideas.txt",
            "plain",
        );
        assert_eq!(
            saved_note_path(&renamed, Some("Work/API ideas.txt")),
            "Work/API ideas.txt"
        );
        let markdown = sample_note(
            "Completely different",
            "Work",
            "Work/API ideas.txt",
            "markdown",
        );
        assert_eq!(
            saved_note_path(&markdown, Some("Work/API ideas.txt")),
            "Work/API ideas.md"
        );
        let moved = sample_note(
            "Completely different",
            "Archive",
            "Work/API ideas.txt",
            "plain",
        );
        assert_eq!(
            saved_note_path(&moved, Some("Work/API ideas.txt")),
            "Archive/API ideas.txt"
        );
        let fresh = sample_note("a/b", "Work", "", "plain");
        assert_eq!(saved_note_path(&fresh, None), "Work/a_b.txt");
    }

    #[test]
    fn note_timestamps_preserve_milliseconds_and_offsets() {
        let ms = super::parse_millis("2025-03-04T18:00:00.123+08:00");
        assert_eq!(super::format_millis(ms), "2025-03-04T10:00:00.123Z");
        assert_eq!(super::parse_millis("2025-03-04T10:00:00.123"), ms);
        assert_eq!(super::parse_millis("1741082400"), ms - 123);
        assert_eq!(super::parse_millis("2025-中文日期xxxxxxxxxxx"), 0);
    }

    #[test]
    fn filters_before_decoding_notes_and_prunes_ignored_directories() {
        let dir = tempfile::tempdir().unwrap();
        let vault = QuickNoteVault::open(dir.path().to_path_buf()).unwrap();
        let root = vault.root();
        std::fs::create_dir_all(root.join("Work/cache")).unwrap();
        std::fs::write(root.join(".gitignore"), "*.md\n!keep.md\ncache/\n").unwrap();
        std::fs::write(root.join("Work/cache/keep.md"), [0xff]).unwrap();
        std::fs::write(root.join("Work/bad.md"), [0xff]).unwrap();
        std::fs::write(root.join("Work/keep.md"), "visible").unwrap();
        std::fs::File::create(root.join("large.txt"))
            .unwrap()
            .set_len(20 * 1024 * 1024 + 1)
            .unwrap();
        let filter = VaultFilter::new(root, true);
        assert_eq!(vault.directories(true).unwrap(), ["Work"]);
        let files = vault.workspace_notes(&filter).unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].relative_path, "Work/keep.md");
        assert_eq!(files[0].content, "visible");
        assert_eq!(vault.directories(false).unwrap(), ["Work", "Work/cache"]);
    }

    #[test]
    fn removes_an_attachment_only_after_its_last_note_is_gone() {
        let directory = tempfile::tempdir().expect("vault");
        let vault = QuickNoteVault::open(directory.path().to_path_buf()).expect("open");
        let stored = vault
            .store_attachment(b"png-bytes", ".png")
            .expect("attachment");
        let first = vault
            .create("Picture", "", "ui-monospace", 14, true)
            .expect("first");
        let saved = vault
            .save(&QuickNoteFile {
                content: stored.markdown.clone(),
                ..first
            })
            .expect("save first");
        let second = vault
            .create("Other", "", "ui-monospace", 14, true)
            .expect("second");
        vault
            .save(&QuickNoteFile {
                content: stored.markdown.clone(),
                ..second
            })
            .expect("save second");
        vault
            .delete_entry(&saved.relative_path)
            .expect("delete first");
        remove_unreferenced_attachments(&vault, std::slice::from_ref(&stored.relative_path))
            .expect("keep shared");
        assert!(vault.read_attachment(&stored.relative_path).is_ok());
        let remaining = vault.note_files().expect("remaining");
        vault
            .delete_entry(&remaining[0].relative_path)
            .expect("delete last");
        remove_unreferenced_attachments(&vault, std::slice::from_ref(&stored.relative_path))
            .expect("cleanup");
        assert!(vault.read_attachment(&stored.relative_path).is_err());
    }

    #[test]
    fn reads_note_attachment_references() {
        assert_eq!(
            attachment_references(
                "![image](attachments/a.png)\nattachments/b.jpg.\n<img src=\"attachments/c.webp\">\n<img src='attachments/d.gif'>"
            ),
            vec![
                "attachments/a.png".to_string(),
                "attachments/c.webp".to_string(),
                "attachments/d.gif".to_string()
            ]
        );
    }

    #[test]
    fn uses_electron_extensions_for_note_syntax() {
        assert_eq!(extension_for_syntax("text/markdown"), "md");
        assert_eq!(extension_for_syntax("java"), "java");
        assert_eq!(extension_for_syntax("typescript"), "ts");
        assert_eq!(extension_for_syntax("sql"), "sql");
        assert_eq!(extension_for_syntax("plain"), "txt");
        assert_eq!(file_syntax("python"), "text/python");
        assert_eq!(file_syntax("text/python"), "text/python");
        assert_eq!(file_syntax("sql"), "text/sql");
    }

    #[test]
    fn exports_note_bodies_with_electron_file_names() {
        let source = tempfile::tempdir().expect("vault");
        let vault = QuickNoteVault::open(source.path().to_path_buf()).expect("open");
        vault.create_folder("Work").expect("folder");
        let note = vault
            .create("API ideas", "Work", "ui-monospace", 14, true)
            .expect("create");
        let saved = vault
            .save(&QuickNoteFile {
                content: "# Hello\nneedle".into(),
                ..note
            })
            .expect("save");
        let exported = tempfile::tempdir().expect("export");
        super::super::vault::write_exported_vault_file(
            exported.path(),
            &saved.relative_path,
            &vault.read(&saved.relative_path).expect("read").content,
            Some(extension_for_syntax(&saved.metadata.syntax)),
        )
        .expect("export note");
        super::super::vault::write_exported_vault_file(
            exported.path(),
            "notes/example.md",
            "markdown body",
            Some("md"),
        )
        .expect("markdown");
        super::super::vault::write_exported_vault_file(
            exported.path(),
            "notes/legacy.txt",
            "legacy markdown",
            Some("md"),
        )
        .expect("legacy markdown");
        super::super::vault::write_exported_vault_file(
            exported.path(),
            "notes/example.JSON",
            "json body",
            Some("json"),
        )
        .expect("json");
        super::super::vault::write_exported_vault_file(
            exported.path(),
            "bad/a:b?.txt",
            "sanitized",
            Some("txt"),
        )
        .expect("sanitized");
        super::super::vault::write_exported_vault_file(
            exported.path(),
            "Work-API ideas.txt",
            "collision",
            Some("txt"),
        )
        .expect("collision");
        assert_eq!(
            std::fs::read_to_string(exported.path().join("Work-API ideas.txt")).expect("txt body"),
            "# Hello\nneedle"
        );
        assert!(
            !std::fs::read_to_string(exported.path().join("Work-API ideas.txt"))
                .expect("body")
                .contains("font_name")
        );
        assert_eq!(
            std::fs::read_to_string(exported.path().join("notes-example.md")).expect("md"),
            "markdown body"
        );
        assert_eq!(
            std::fs::read_to_string(exported.path().join("notes-legacy.md"))
                .expect("legacy suffix"),
            "legacy markdown"
        );
        assert_eq!(
            std::fs::read_to_string(exported.path().join("notes-example.JSON")).expect("json name"),
            "json body"
        );
        assert_eq!(
            std::fs::read_to_string(exported.path().join("bad-a_b_.txt")).expect("sanitized name"),
            "sanitized"
        );
        assert_eq!(
            std::fs::read_to_string(exported.path().join("Work-API ideas-1.txt"))
                .expect("collision"),
            "collision"
        );
    }
}
