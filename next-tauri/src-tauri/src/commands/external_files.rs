use std::{
    collections::{HashMap, VecDeque},
    ffi::OsString,
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
    sync::Mutex,
};

use tauri::{AppHandle, Emitter, EventTarget, Manager, Url, Webview};
use tauri_plugin_dialog::{
    DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult,
};

use crate::{
    contracts::{error::AppResult, settings::AppLanguage, tool_webview::ManagedToolId},
    repositories::{
        local_data::LocalDataRepository, quick_note_vault::NewQuickNote,
        settings::SettingsRepository, vault::VaultRepository,
    },
};

const MAX_BYTES: usize = 20 * 1024 * 1024;
const IMPORTED_EVENT: &str = "mootool://external-file-imported";

#[derive(Default)]
pub struct ExternalFiles(Mutex<Queue>);

#[derive(Default)]
struct Queue {
    ready: bool,
    active: Option<PathBuf>,
    pending: VecDeque<PathBuf>,
    imported: HashMap<&'static str, String>,
}

pub fn enqueue_args(app: &AppHandle, args: impl IntoIterator<Item = OsString>, cwd: &Path) {
    enqueue(
        app,
        args.into_iter().skip(1).filter_map(|arg| {
            if let Some(text) = arg.to_str() {
                if text.starts_with('-') {
                    return None;
                }
                if text.starts_with("file:") {
                    return Url::parse(text).ok()?.to_file_path().ok();
                }
                if text.contains("://") {
                    return None;
                }
            }
            Some(cwd.join(arg))
        }),
    );
}

pub fn enqueue(app: &AppHandle, paths: impl IntoIterator<Item = PathBuf>) {
    {
        let state = app.state::<ExternalFiles>();
        let Ok(mut queue) = state.0.lock() else {
            return;
        };
        for path in paths {
            if syntax_for(&path).is_some()
                && queue.active.as_ref() != Some(&path)
                && !queue.pending.contains(&path)
            {
                queue.pending.push_back(path);
            }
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
    Ok(())
}

#[tauri::command]
pub fn take_external_file_import(caller: Webview, app: AppHandle) -> AppResult<Option<String>> {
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
        .imported
        .remove(label))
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
    let (tool, path) = match input {
        CommandResultImport::Json { content } => {
            validate_command_result_length(&content)?;
            serde_json::from_str::<serde::de::IgnoredAny>(&content)
                .map_err(|_| "Command result is not valid JSON")?;
            let path = app
                .state::<VaultRepository>()
                .import_document("snippet", &content)?;
            (ManagedToolId::Json, path)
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
            let editor = app.state::<SettingsRepository>().snapshot().editor;
            let vault = super::quick_note_files::open_vault_with_migration(
                app,
                &app.state::<LocalDataRepository>(),
            )?;
            let note = vault.create_with_content(NewQuickNote {
                title: &title,
                parent: "",
                content: &content,
                syntax: &syntax,
                font_name: &editor.quick_note_font_name,
                font_size: editor.quick_note_font_size.into(),
                line_wrap: editor.soft_wrap,
            })?;
            (ManagedToolId::QuickNote, note.relative_path)
        }
    };
    publish_imported_file(app, tool, path)?;
    Ok(())
}

fn validate_command_result_length(content: &str) -> Result<(), String> {
    if content.encode_utf16().count() > 1_000_000 {
        return Err("Command result exceeds 1000000 characters".into());
    }
    Ok(())
}

fn publish_imported_file(app: &AppHandle, tool: ManagedToolId, path: String) -> Result<(), String> {
    let label = tool.webview_label();
    app.state::<ExternalFiles>()
        .0
        .lock()
        .map_err(|_| "External file queue is unavailable")?
        .imported
        .insert(label, path);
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
            .message(format!("{}\n\n{}", labels.detail, path.display()))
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

        let name = source_name(path);
        let (tool, imported) = if json {
            let relative = app
                .state::<VaultRepository>()
                .import_document(if name.is_empty() { "snippet" } else { &name }, &source)?;
            (ManagedToolId::Json, relative)
        } else {
            let editor = &settings.editor;
            let vault = super::quick_note_files::open_vault_with_migration(
                app,
                &app.state::<LocalDataRepository>(),
            )?;
            let note = vault.create_with_content(NewQuickNote {
                title: if name.is_empty() { "Note" } else { &name },
                parent: "",
                content: &source,
                syntax,
                font_name: &editor.quick_note_font_name,
                font_size: editor.quick_note_font_size.into(),
                line_wrap: editor.soft_wrap,
            })?;
            (ManagedToolId::QuickNote, note.relative_path)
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
            .title(labels.failed)
            .kind(MessageDialogKind::Error);
        if let Some(main) = app.get_webview_window("main") {
            dialog.parent(&main).blocking_show();
        }
    }
}

fn source_name(path: &Path) -> String {
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    // Limit bytes as well as characters so an extension and collision suffix fit on disk.
    let mut name = String::new();
    for character in stem.trim_start_matches('.').chars().take(160) {
        let character = if character.is_ascii_control() || "<>:\"/\\|?*".contains(character) {
            '_'
        } else {
            character
        };
        if name.len() + character.len_utf8() > 200 {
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
enum SourceError {
    Unreadable,
    TooLarge,
    Encoding,
}

fn read_source(path: &Path) -> Result<String, SourceError> {
    let metadata = fs::metadata(path).map_err(|_| SourceError::Unreadable)?;
    if !metadata.is_file() {
        return Err(SourceError::Unreadable);
    }
    if metadata.len() > MAX_BYTES as u64 {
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
    file.take(MAX_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| SourceError::Unreadable)?;
    if bytes.len() > MAX_BYTES {
        return Err(SourceError::TooLarge);
    }
    decode_source(&bytes)
}

fn decode_source(bytes: &[u8]) -> Result<String, SourceError> {
    let (encoding, skip) = encoding_rs::Encoding::for_bom(bytes).unwrap_or((encoding_rs::UTF_8, 0));
    let value = encoding
        .decode_without_bom_handling_and_without_replacement(&bytes[skip..])
        .ok_or(SourceError::Encoding)?;
    if value.contains('\0') {
        return Err(SourceError::Encoding);
    }
    if value.len() > MAX_BYTES {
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
    failed: &'static str,
    unreadable: &'static str,
    too_large: &'static str,
    encoding: &'static str,
}

impl Labels {
    fn for_language(language: AppLanguage) -> Self {
        match language {
            AppLanguage::SimplifiedChinese => Self {
                title: "打开文件",
                detail: "选择将文件副本导入的位置。原文件将保留。",
                json: "JSON 工作台",
                note: "随手记",
                cancel: "取消",
                failed: "无法导入文件",
                unreadable: "无法读取文件",
                too_large: "文件超过 20 MiB",
                encoding: "文件必须是 UTF-8 或带 BOM 的 UTF-16 文本",
            },
            AppLanguage::English => Self {
                title: "Open file",
                detail: "Choose where to import a copy. The original file is kept.",
                json: "JSON Workbench",
                note: "Quick Note",
                cancel: "Cancel",
                failed: "Could not import file",
                unreadable: "The file could not be read",
                too_large: "The file exceeds 20 MiB",
                encoding: "The file must be UTF-8 or UTF-16 text with a BOM",
            },
            AppLanguage::Japanese => Self {
                title: "ファイルを開く",
                detail: "ファイルのコピーの取り込み先を選択してください。元のファイルは保持されます。",
                json: "JSON ワークベンチ",
                note: "クイックノート",
                cancel: "キャンセル",
                failed: "ファイルを取り込めませんでした",
                unreadable: "ファイルを読み込めません",
                too_large: "ファイルが 20 MiB を超えています",
                encoding: "ファイルは UTF-8 または BOM 付き UTF-16 である必要があります",
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_regular_text_files_and_rejects_directories_and_oversized_files() {
        let directory = tempfile::tempdir().expect("test directory");
        let source = directory.path().join("file.txt");
        fs::write(&source, b"example").expect("write text");
        assert_eq!(read_source(&source), Ok("example".into()));
        assert_eq!(read_source(directory.path()), Err(SourceError::Unreadable));
        File::create(&source)
            .expect("create sparse file")
            .set_len(MAX_BYTES as u64 + 1)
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
        assert_eq!(source_name(Path::new(".data:log.txt")), "data_log");
        assert_eq!(decode_source(b"\xef\xbb\xbfnote"), Ok("note".into()));
        assert_eq!(decode_source(&[0xff, 0xfe, 0x2d, 0x4e]), Ok("中".into()));
        assert_eq!(decode_source(&[0xfe, 0xff, 0x4e, 0x2d]), Ok("中".into()));
        assert_eq!(decode_source(b"a\0b"), Err(SourceError::Encoding));
        assert_eq!(decode_source(&[0xff]), Err(SourceError::Encoding));
    }
}
