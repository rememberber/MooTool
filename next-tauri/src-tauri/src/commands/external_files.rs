use std::{
    collections::{HashMap, VecDeque},
    ffi::OsString,
    fs::{self, File},
    io::Read,
    path::{Component, Path, PathBuf},
    sync::Mutex,
};

use tauri::{AppHandle, Emitter, EventTarget, Manager, Url, Webview};
use tauri_plugin_dialog::{
    DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult,
};

use crate::{
    contracts::{error::AppResult, settings::AppLanguage, tool_webview::ManagedToolId},
    repositories::{
        local_data::LocalDataRepository,
        quick_note_vault::NewQuickNote,
        settings::{SettingsRepository, vault_active_files::VaultKind},
        vault::VaultRepository,
    },
};

pub(super) const MAX_TEXT_BYTES: u64 = 20 * 1024 * 1024;
const IMPORTED_EVENT: &str = "mootool://external-file-imported";

#[derive(Default)]
pub struct ExternalFiles(Mutex<Queue>);

#[derive(Default)]
struct Queue {
    ready: bool,
    active: Option<PathBuf>,
    pending: VecDeque<PathBuf>,
    imported: HashMap<&'static str, Vec<ImportedFile>>,
}

#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedFile {
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    select_only: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    command_result: bool,
    root_directory: String,
    relative_path: String,
}

impl Queue {
    fn enqueue(&mut self, path: PathBuf) {
        // Match path.resolve without resolving symlinks or requiring the file
        // to exist. OS events and command-line arguments share this queue.
        let mut absolute = PathBuf::new();
        for component in path.components() {
            match component {
                Component::CurDir => continue,
                Component::ParentDir => {
                    absolute.pop();
                }
                _ => absolute.push(component),
            }
        }
        if syntax_for(&absolute).is_some()
            && self.active.as_ref() != Some(&absolute)
            && !self.pending.contains(&absolute)
        {
            self.pending.push_back(absolute);
        }
    }

    fn publish(&mut self, label: &'static str, file: ImportedFile) {
        self.imported.entry(label).or_default().push(file);
    }

    fn take(&mut self, label: &str) -> Vec<ImportedFile> {
        self.imported.remove(label).unwrap_or_default()
    }
}

pub fn enqueue_args(app: &AppHandle, args: impl IntoIterator<Item = OsString>, cwd: &Path) {
    enqueue(
        app,
        args.into_iter()
            .skip(1)
            .filter_map(|arg| argument_path(arg, cwd)),
    );
}

fn argument_path(arg: OsString, cwd: &Path) -> Option<PathBuf> {
    if let Some(text) = arg.to_str() {
        if text.starts_with('-') || text.contains('\0') {
            return None;
        }
        if text.starts_with("file:") {
            let url = Url::parse(text).ok()?;
            // An escaped separator must not turn a filename into a different path.
            let path = url.path().to_ascii_lowercase();
            if path.contains("%2f")
                || path.contains("%00")
                || (cfg!(windows) && path.contains("%5c"))
            {
                return None;
            }
            return url.to_file_path().ok();
        }
        if text.contains("://") {
            return None;
        }
    }
    Some(cwd.join(arg))
}

pub fn enqueue(app: &AppHandle, paths: impl IntoIterator<Item = PathBuf>) {
    {
        let state = app.state::<ExternalFiles>();
        let Ok(mut queue) = state.0.lock() else {
            return;
        };
        for path in paths {
            queue.enqueue(path);
        }
    }
    start_queue(app);
}

#[tauri::command]
pub fn external_files_ready(caller: Webview, app: AppHandle) -> AppResult<()> {
    if caller.label() != "main" {
        return Err("External file readiness belongs to the main workbench".into());
    }
    app.state::<ExternalFiles>()
        .0
        .lock()
        .map_err(|_| "External file queue is unavailable")?
        .ready = true;
    start_queue(&app);
    #[cfg(target_os = "macos")]
    super::mac_update::mark_ready();
    Ok(())
}

#[tauri::command]
pub fn take_external_file_import(caller: Webview, app: AppHandle) -> AppResult<Vec<ImportedFile>> {
    let label = caller.label();
    if label != ManagedToolId::Json.webview_label()
        && label != ManagedToolId::QuickNote.webview_label()
    {
        return Err("This tool cannot receive an external file import".into());
    }
    Ok(app
        .state::<ExternalFiles>()
        .0
        .lock()
        .map_err(|_| "External file queue is unavailable")?
        .take(label))
}

#[derive(serde::Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum CommandResultImport {
    Json {
        content: String,
    },
    QuickNote {
        title: String,
        content: String,
        syntax: String,
    },
}

fn tool_text_target(
    source: ManagedToolId,
    input: &CommandResultImport,
) -> Result<ManagedToolId, String> {
    use ManagedToolId::*;
    if !matches!(
        source,
        Encode | Crypto | Reformat | Http | Protobuf | Config
    ) {
        return Err("Unsupported tool text source".into());
    }
    let (target, content) = match input {
        CommandResultImport::Json { content } => (Json, content),
        CommandResultImport::QuickNote {
            content, syntax, ..
        } if syntax == "text/plain" => (QuickNote, content),
        _ => return Err("Expected plain text".into()),
    };
    if content.trim().is_empty() {
        return Err("No text to send".into());
    }
    validate_command_result_length(content)?;
    Ok(target)
}

#[tauri::command]
pub async fn send_tool_text(
    caller: Webview,
    app: AppHandle,
    input: CommandResultImport,
) -> AppResult<()> {
    let source =
        ManagedToolId::from_webview_label(caller.label()).ok_or("Expected a tool WebView")?;
    let target = tool_text_target(source, &input)?;
    tauri::async_runtime::spawn_blocking(move || {
        import_command_result_owned(&app, input)?;
        super::desktop::show_main_window(&app)?;
        super::desktop::emit_open_tool(&app, target.as_str())?;
        Ok(())
    })
    .await
    .map_err(|error| format!("Tool text transfer failed: {error}"))?
}

#[test]
fn tool_text_checks_source_and_utf16_length() {
    let input = |content: String| CommandResultImport::Json { content };
    assert!(tool_text_target(ManagedToolId::Json, &input("{}".into())).is_err());
    assert!(tool_text_target(ManagedToolId::Encode, &input("  ".into())).is_err());
    assert!(tool_text_target(ManagedToolId::Http, &input("🐮".repeat(500_000))).is_ok());
    assert!(tool_text_target(ManagedToolId::Http, &input("🐮".repeat(500_001))).is_err());
}

#[tauri::command]
pub async fn import_command_result(
    caller: Webview,
    app: AppHandle,
    input: CommandResultImport,
) -> AppResult<()> {
    if caller.label() != "main" {
        return Err("Command result import belongs to the main workbench".into());
    }
    tauri::async_runtime::spawn_blocking(move || import_command_result_owned(&app, input))
        .await
        .map_err(|error| format!("Command result import failed: {error}"))?
}

pub(crate) fn import_command_result_owned(
    app: &AppHandle,
    input: CommandResultImport,
) -> AppResult<()> {
    let (tool, mut path) = match input {
        CommandResultImport::Json { content } => {
            validate_command_result_length(&content)?;
            serde_json::from_str::<serde::de::IgnoredAny>(&content)
                .map_err(|_| "Command result is not valid JSON")?;
            (ManagedToolId::Json, import_json(app, "snippet", &content)?)
        }
        CommandResultImport::QuickNote {
            title,
            content,
            syntax,
        } => {
            validate_command_result_length(&content)?;
            if !matches!(
                syntax.as_str(),
                "text/plain" | "text/markdown" | "text/html"
            ) {
                return Err("Invalid command result note format".into());
            }
            (
                ManagedToolId::QuickNote,
                import_note(app, &title, &content, &syntax)?,
            )
        }
    };
    path.command_result = true;
    publish_imported_file(app, tool, path)?;
    Ok(())
}

fn import_json(app: &AppHandle, name: &str, content: &str) -> Result<ImportedFile, String> {
    let (root, relative_path) = app
        .state::<VaultRepository>()
        .import_document(name, content)?;
    app.state::<SettingsRepository>()
        .active_files
        .remember(VaultKind::Json, &root, &relative_path);
    Ok(ImportedFile {
        select_only: false,
        command_result: false,
        root_directory: root.to_string_lossy().into_owned(),
        relative_path,
    })
}

fn import_note(
    app: &AppHandle,
    title: &str,
    content: &str,
    syntax: &str,
) -> Result<ImportedFile, String> {
    let settings = app.state::<SettingsRepository>().snapshot();
    let editor = &settings.editor;
    let vault = super::quick_note_files::open_vault_for_settings(
        app,
        &app.state::<LocalDataRepository>(),
        &settings,
    )?;
    let note = vault.create_with_content(NewQuickNote {
        title,
        parent: "",
        content,
        syntax,
        font_name: &editor.quick_note_font_name,
        font_size: editor.quick_note_font_size.into(),
        line_wrap: editor.soft_wrap,
    })?;
    app.state::<SettingsRepository>().active_files.remember(
        VaultKind::QuickNote,
        vault.root(),
        &note.relative_path,
    );
    Ok(ImportedFile {
        select_only: false,
        command_result: false,
        root_directory: super::quick_note_files::workspace_key(&settings),
        relative_path: note.relative_path,
    })
}

fn validate_command_result_length(content: &str) -> Result<(), String> {
    if content.encode_utf16().count() > 1_000_000 {
        return Err("Command result exceeds 1000000 characters".into());
    }
    Ok(())
}

// Reuse the open-file queue for both a cold start and a running detached
// tool. This selects an existing file and must not write a second copy.
#[tauri::command]
pub fn open_product_import_file(
    caller: Webview,
    app: AppHandle,
    expected_target: String,
    tool: ManagedToolId,
    relative_path: String,
) -> AppResult<()> {
    super::tool_webview::require_shell(&caller)?;
    let target = super::product_import::current_target(&app, &app.state::<LocalDataRepository>())?;
    if target.confirmation != expected_target {
        return Err(crate::contracts::error::AppError::new(
            "product_import_target_changed",
            "The destination changed after import.",
            false,
        ));
    }
    let root_directory = match tool {
        ManagedToolId::Json => {
            let root = app.state::<VaultRepository>().root()?;
            crate::repositories::vault::check_document(&root, &relative_path)?;
            root.to_string_lossy().into_owned()
        }
        ManagedToolId::QuickNote => {
            let settings = app.state::<SettingsRepository>().snapshot();
            let key = super::quick_note_files::workspace_key(&settings);
            super::quick_note_files::open_vault_in_workspace(&app, &key)?
                .check_document(&relative_path)?;
            key
        }
        _ => return Err("Expected a JSON document or Quick Note".into()),
    };
    publish_imported_file(
        &app,
        tool,
        ImportedFile {
            root_directory,
            relative_path,
            command_result: false,
            select_only: true,
        },
    )?;
    super::desktop::emit_open_tool(&app, tool.as_str())?;
    Ok(())
}

fn publish_imported_file(
    app: &AppHandle,
    tool: ManagedToolId,
    file: ImportedFile,
) -> Result<(), String> {
    let label = tool.webview_label();
    app.state::<ExternalFiles>()
        .0
        .lock()
        .map_err(|_| "External file queue is unavailable")?
        .publish(label, file);
    let _ = app.emit_to(EventTarget::webview(label), IMPORTED_EVENT, ());
    Ok(())
}

fn start_queue(app: &AppHandle) {
    let app = app.clone();
    let state = app.state::<ExternalFiles>();
    let Ok(mut queue) = state.0.lock() else {
        return;
    };
    if !queue.ready || queue.active.is_some() {
        return;
    }
    let Some(first) = queue.pending.pop_front() else {
        return;
    };
    queue.active = Some(first.clone());
    drop(queue);

    tauri::async_runtime::spawn_blocking(move || {
        let mut path = first;
        loop {
            process_file(&app, &path);
            let state = app.state::<ExternalFiles>();
            let Ok(mut queue) = state.0.lock() else { break };
            queue.active = queue.pending.pop_front();
            match &queue.active {
                Some(next) => path = next.clone(),
                None => break,
            }
        }
    });
}

fn process_file(app: &AppHandle, path: &Path) {
    let settings = app.state::<SettingsRepository>().snapshot();
    let labels = Labels::for_language(settings.general.language);
    let result = (|| -> Result<(), String> {
        super::desktop::show_main_window(app)?;
        let main = app
            .get_webview_window("main")
            .ok_or("Main workbench is unavailable")?;
        let syntax = syntax_for(path).ok_or(labels.unreadable)?;
        let source = read_source(path).map_err(|error| match error {
            SourceError::Unreadable => labels.unreadable,
            SourceError::TooLarge => labels.too_large,
            SourceError::Encoding => labels.encoding,
        })?;
        let default_json = syntax == "application/json";
        let (first, second) = if default_json {
            (labels.json, labels.note)
        } else {
            (labels.note, labels.json)
        };
        let chosen = app
            .dialog()
            .message(format!(
                "{}\n\n{}\n\n{}",
                path.file_name().unwrap_or_default().to_string_lossy(),
                labels.detail,
                path.display()
            ))
            .title(labels.title)
            .parent(&main)
            .buttons(MessageDialogButtons::YesNoCancelCustom(
                first.into(),
                second.into(),
                labels.cancel.into(),
            ))
            .blocking_show_with_result();
        let json = match chosen {
            MessageDialogResult::Yes => default_json,
            MessageDialogResult::No => !default_json,
            MessageDialogResult::Custom(label) if label == labels.json => true,
            MessageDialogResult::Custom(label) if label == labels.note => false,
            _ => return Ok(()),
        };

        let name = source_name(path, json);
        let (tool, imported) = if json {
            (
                ManagedToolId::Json,
                import_json(
                    app,
                    if name.is_empty() { "snippet" } else { &name },
                    &source,
                )?,
            )
        } else {
            (
                ManagedToolId::QuickNote,
                import_note(
                    app,
                    if name.is_empty() { "Note" } else { &name },
                    &source,
                    syntax,
                )?,
            )
        };
        let label = tool.webview_label();
        publish_imported_file(app, tool, imported)?;
        super::desktop::emit_open_tool(app, if json { "json" } else { "quick-note" })?;
        if let Some(webview) = app.get_webview(label) {
            let window = webview.window();
            if window.label() != "main" {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }
        Ok(())
    })();
    if let Err(error) = result {
        let dialog = app
            .dialog()
            .message(format!("{}\n\n{error}", path.display()))
            .title(labels.title)
            .kind(MessageDialogKind::Error);
        if let Some(main) = app.get_webview_window("main") {
            dialog.parent(&main).blocking_show();
        }
    }
}

fn source_name(path: &Path, json: bool) -> String {
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let mut stem = stem.trim_start_matches('.').trim();
    if json && stem.to_ascii_lowercase().ends_with(".json") {
        stem = &stem[..stem.len() - 5];
    }
    // Reserve room for a collision suffix and extension. Quick Note sanitizes
    // the filename separately so its display title can keep punctuation.
    let mut name = String::new();
    let mut units = 0;
    for character in stem.chars() {
        let character =
            if character.is_ascii_control() || (json && "<>:\"/\\|?*".contains(character)) {
                '_'
            } else {
                character
            };
        units += character.len_utf16();
        if units > 160 || name.len() + character.len_utf8() > 240 {
            break;
        }
        name.push(character);
    }
    name.trim().trim_start_matches('.').trim().to_string()
}

fn syntax_for(path: &Path) -> Option<&'static str> {
    Some(
        match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
            "json" | "jsonc" => "application/json",
            "txt" | "log" => "text/plain",
            "md" | "markdown" => "text/markdown",
            "xml" => "text/xml",
            "yaml" | "yml" => "text/yaml",
            "html" | "htm" => "text/html",
            "js" => "text/javascript",
            "ts" => "text/typescript",
            "java" => "text/java",
            "py" => "text/python",
            "sql" => "text/sql",
            _ => return None,
        },
    )
}

#[derive(Debug, PartialEq, Eq)]
pub(super) enum SourceError {
    Unreadable,
    TooLarge,
    Encoding,
}

fn read_source(path: &Path) -> Result<String, SourceError> {
    decode_source(&read_bytes(path, true)?)
}

pub(super) fn read_bytes(path: &Path, follow_symlinks: bool) -> Result<Vec<u8>, SourceError> {
    let metadata = if follow_symlinks {
        fs::metadata(path)
    } else {
        fs::symlink_metadata(path)
    }
    .map_err(|_| SourceError::Unreadable)?;
    if !metadata.is_file() {
        return Err(SourceError::Unreadable);
    }
    if metadata.len() > MAX_TEXT_BYTES {
        return Err(SourceError::TooLarge);
    }
    let file = File::open(path).map_err(|_| SourceError::Unreadable)?;
    if !file
        .metadata()
        .map_err(|_| SourceError::Unreadable)?
        .is_file()
    {
        return Err(SourceError::Unreadable);
    }
    let mut bytes = Vec::new();
    file.take(MAX_TEXT_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| SourceError::Unreadable)?;
    if bytes.len() > MAX_TEXT_BYTES as usize {
        return Err(SourceError::TooLarge);
    }
    Ok(bytes)
}

pub(super) fn decode_source(bytes: &[u8]) -> Result<String, SourceError> {
    let (encoding, skip) = encoding_rs::Encoding::for_bom(bytes).unwrap_or((encoding_rs::UTF_8, 0));
    let value = encoding
        .decode_without_bom_handling_and_without_replacement(&bytes[skip..])
        .ok_or(SourceError::Encoding)?;
    if value.contains('\0') {
        return Err(SourceError::Encoding);
    }
    if value.len() > MAX_TEXT_BYTES as usize {
        return Err(SourceError::TooLarge);
    }
    Ok(value.into_owned())
}

struct Labels {
    title: &'static str,
    detail: &'static str,
    json: &'static str,
    note: &'static str,
    cancel: &'static str,
    unreadable: &'static str,
    too_large: &'static str,
    encoding: &'static str,
}

impl Labels {
    fn for_language(language: AppLanguage) -> Self {
        match language {
            AppLanguage::SimplifiedChinese => Self {
                title: "用 MooTool 打开文件",
                detail: "选择添加到随手记或 JSON 工作台。将创建独立副本，同名文件会自动编号，原文件不会被修改。",
                json: "添加到 JSON 工作台",
                note: "添加到随手记",
                cancel: "取消",
                unreadable: "无法读取或导入文件，请检查文件是否存在及访问权限后重试。",
                too_large: "文件超过 20 MB，无法导入。",
                encoding: "无法读取此文本文件，请使用 UTF-8 或带 BOM 的 UTF-16 编码，并确认文件不含二进制内容。",
            },
            AppLanguage::English => Self {
                title: "Open file with MooTool",
                detail: "Add a copy to Quick Notes or the JSON workspace. Duplicate names are numbered automatically. The source file stays unchanged.",
                json: "Add to JSON workspace",
                note: "Add to Quick Notes",
                cancel: "Cancel",
                unreadable: "Could not read or import the file. Check that it exists and that you have access, then try again.",
                too_large: "The file exceeds the 20 MB import limit.",
                encoding: "Cannot decode this text file. Use UTF-8 or UTF-16 with a BOM and check for binary content.",
            },
            AppLanguage::Japanese => Self {
                title: "MooTool でファイルを開く",
                detail: "クイックノートまたは JSON ワークスペースにコピーを追加します。同名のファイルには連番が付きます。元のファイルは変更しません。",
                json: "JSON ワークスペースに追加",
                note: "クイックノートに追加",
                cancel: "キャンセル",
                unreadable: "ファイルを読み取り、またはインポートできません。ファイルの存在とアクセス権を確認して再試行してください。",
                too_large: "ファイルがインポート上限の 20 MB を超えています。",
                encoding: "テキストを読み取れません。UTF-8 または BOM 付き UTF-16 を使用し、バイナリを含まないことを確認してください。",
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn queues_argument_aliases_only_once_until_processing_finishes() {
        let cwd = std::env::current_dir().unwrap();
        let first = cwd.join("中文 file.JSON");
        let second = cwd.join("b.md");
        let url = Url::from_file_path(&first).unwrap();
        let mut queue = Queue::default();
        for arg in [
            "--data-dir=ignored.json",
            "foo/../中文 file.JSON",
            "./b.md",
            "https://example.org/a.txt",
            url.as_str(),
            "file://%",
            "bad.zip",
            "file:///docs/a%2fb.json",
            "file:///docs/%00.json",
            "-x.md",
            "bad\0.json",
        ] {
            if let Some(path) = argument_path(arg.into(), &cwd) {
                queue.enqueue(path);
            }
        }
        assert_eq!(queue.pending, [first.clone(), second.clone()]);
        queue.active = queue.pending.pop_front();
        queue.enqueue(cwd.join("dir/../中文 file.JSON"));
        assert_eq!(queue.pending, std::slice::from_ref(&second));
        queue.active = None;
        queue.enqueue(first.clone());
        assert_eq!(queue.pending, [second, first]);
    }

    #[test]
    fn preserves_note_titles_and_normalizes_json_import_extensions() {
        let path = Path::new(".version:2.JSON.txt");
        assert_eq!(source_name(path, true), "version_2");
        assert_eq!(source_name(path, false), "version:2.JSON");
        let stem = "文".repeat(78);
        assert_eq!(source_name(Path::new(&format!("{stem}.txt")), true), stem);
        let prefix = "a".repeat(159);
        assert_eq!(
            source_name(Path::new(&format!("{prefix}😀.txt")), false),
            prefix
        );
    }

    #[test]
    fn delivers_all_imports_in_order_per_tool_and_preserves_the_root() {
        let mut queue = Queue::default();
        let file = |root: &str| ImportedFile {
            select_only: false,
            command_result: false,
            root_directory: root.to_owned(),
            relative_path: "same.json".into(),
        };
        let existing = ImportedFile {
            select_only: true,
            ..file("/existing")
        };
        assert_eq!(
            serde_json::to_value(existing).unwrap(),
            serde_json::json!({
                "rootDirectory":"/existing", "relativePath":"same.json", "selectOnly":true
            })
        );
        queue.publish("json", file("/one"));
        queue.publish("note", file("/notes"));
        queue.publish("json", file("/two"));
        assert_eq!(queue.take("json"), [file("/one"), file("/two")]);
        assert!(queue.take("json").is_empty());
        assert_eq!(
            serde_json::to_value(queue.take("note")).unwrap(),
            serde_json::json!([{"rootDirectory":"/notes", "relativePath":"same.json"}])
        );
    }

    #[test]
    fn accepts_regular_text_files_and_rejects_directories_and_oversized_files() {
        let directory = tempfile::tempdir().expect("test directory");
        let source = directory.path().join("file.txt");
        fs::write(&source, b"example").expect("write text");
        assert_eq!(read_source(&source), Ok("example".into()));
        assert_eq!(read_source(directory.path()), Err(SourceError::Unreadable));
        File::create(&source)
            .expect("create sparse file")
            .set_len(MAX_TEXT_BYTES + 1)
            .expect("set length");
        assert_eq!(read_source(&source), Err(SourceError::TooLarge));
    }

    #[test]
    fn recognises_supported_suffixes_and_decodes_text_strictly() {
        assert_eq!(
            syntax_for(Path::new("source.JSONC")),
            Some("application/json")
        );
        assert_eq!(
            syntax_for(Path::new("README.markdown")),
            Some("text/markdown")
        );
        assert_eq!(syntax_for(Path::new("binary.zip")), None);
        assert_eq!(source_name(Path::new(".data:log.txt"), true), "data_log");
        assert_eq!(decode_source(b"\xef\xbb\xbfnote"), Ok("note".into()));
        assert_eq!(decode_source(&[0xff, 0xfe, 0x2d, 0x4e]), Ok("中".into()));
        assert_eq!(decode_source(&[0xfe, 0xff, 0x4e, 0x2d]), Ok("中".into()));
        assert_eq!(decode_source(b"a\0b"), Err(SourceError::Encoding));
        assert_eq!(decode_source(&[0xff]), Err(SourceError::Encoding));
    }
}
