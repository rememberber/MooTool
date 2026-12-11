use arboard::{Clipboard, Error};
use serde::{Deserialize, Serialize};
use tauri::Webview;

use super::tool_webview::require_shell;

const MAX_COMMAND_CLIPBOARD_LENGTH: usize = 100_000;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum CommandClipboardKind {
    Text,
    Html,
    RichText,
}

#[derive(Serialize)]
pub struct CommandClipboard {
    text: String,
    html: String,
}

#[derive(Clone, Copy)]
enum ClipboardFormat {
    Text,
    Html,
}

#[tauri::command]
pub async fn read_command_clipboard(
    caller: Webview,
    kind: CommandClipboardKind,
) -> Result<CommandClipboard, String> {
    require_shell(&caller)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut clipboard = Clipboard::new().map_err(|_| "clipboardFailed")?;
        read_clipboard_content(kind, |format| match format {
            ClipboardFormat::Text => clipboard.get_text(),
            ClipboardFormat::Html => read_html(&mut clipboard),
        })
    })
    .await
    .map_err(|_| "clipboardFailed".to_string())?
    .map_err(str::to_string)
}

fn read_html(clipboard: &mut Clipboard) -> Result<String, Error> {
    #[cfg(target_os = "windows")]
    {
        // Arboard reports missing CF_HTML as a generic read error on Windows.
        let format =
            clipboard_win::register_format("HTML Format").ok_or(Error::ClipboardNotSupported)?;
        if !clipboard_win::is_format_avail(format.get()) {
            return Err(Error::ContentNotAvailable);
        }
    }
    clipboard.get().html()
}

fn read_clipboard_content(
    kind: CommandClipboardKind,
    mut read: impl FnMut(ClipboardFormat) -> Result<String, Error>,
) -> Result<CommandClipboard, &'static str> {
    let text = match kind {
        CommandClipboardKind::Text | CommandClipboardKind::RichText => {
            read_part(read(ClipboardFormat::Text))?
        }
        CommandClipboardKind::Html => String::new(),
    };
    let html = match kind {
        CommandClipboardKind::Html | CommandClipboardKind::RichText => {
            read_part(read(ClipboardFormat::Html))?
        }
        CommandClipboardKind::Text => String::new(),
    };
    Ok(CommandClipboard { text, html })
}

fn read_part(result: Result<String, Error>) -> Result<String, &'static str> {
    match result {
        Ok(value) => {
            if value.len() > MAX_COMMAND_CLIPBOARD_LENGTH
                && value
                    .encode_utf16()
                    .take(MAX_COMMAND_CLIPBOARD_LENGTH + 1)
                    .count()
                    > MAX_COMMAND_CLIPBOARD_LENGTH
            {
                return Err("tooLarge");
            }
            Ok(value)
        }
        Err(Error::ContentNotAvailable) => Ok(String::new()),
        Err(_) => Err("clipboardFailed"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_requested_formats_and_allows_a_missing_plain_text_alternative() {
        let text = read_clipboard_content(CommandClipboardKind::Text, |format| {
            assert!(matches!(format, ClipboardFormat::Text));
            Ok("clipboard text".into())
        })
        .unwrap();
        assert_eq!(text.text, "clipboard text");
        assert!(text.html.is_empty());

        let rich = read_clipboard_content(CommandClipboardKind::RichText, |format| match format {
            ClipboardFormat::Html => Ok("<p>clipboard HTML</p>".into()),
            ClipboardFormat::Text => Err(Error::ContentNotAvailable),
        })
        .unwrap();
        assert!(rich.text.is_empty());
        assert_eq!(rich.html, "<p>clipboard HTML</p>");
    }

    #[test]
    fn checks_character_limits_and_distinguishes_unavailable_clipboards_from_empty_data() {
        assert!(read_part(Ok("界".repeat(MAX_COMMAND_CLIPBOARD_LENGTH))).is_ok());
        let emoji = "😀".repeat(MAX_COMMAND_CLIPBOARD_LENGTH / 2 + 1);
        assert_eq!(read_part(Ok(emoji)), Err("tooLarge"));
        assert_eq!(
            read_part(Err(Error::ClipboardOccupied)),
            Err("clipboardFailed")
        );
    }
}
