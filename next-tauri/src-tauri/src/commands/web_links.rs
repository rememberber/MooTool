use std::process::{Command, Stdio};

use tauri::{Url, Webview};

use crate::contracts::{error::AppResult, tool_webview::ManagedToolId};

fn preview_web_url(href: &str) -> Option<Url> {
    let href = href.trim();
    let url = if href.starts_with("//") {
        Url::parse(&format!("https:{href}"))
    } else {
        Url::parse(href)
    }
    .ok()?;
    matches!(url.scheme(), "http" | "https").then_some(url)
}

pub(super) fn system_browser_command(url: &str) -> Command {
    let mut command = if cfg!(target_os = "macos") {
        Command::new("open")
    } else if cfg!(target_os = "windows") {
        let mut command = Command::new("rundll32.exe");
        command.arg("url.dll,FileProtocolHandler");
        command
    } else {
        Command::new("xdg-open")
    };
    command.arg(url);
    command
}

#[tauri::command]
pub async fn open_quick_note_link(caller: Webview, href: String) -> AppResult<()> {
    if caller.label() != ManagedToolId::QuickNote.webview_label() {
        return Err("opening a preview link requires the Quick Note WebView".into());
    }
    let Some(url) = preview_web_url(&href) else {
        return Ok(());
    };
    open_in_browser(url.as_str()).await
}

fn external_page(page_id: &str) -> Option<Url> {
    let pages: std::collections::HashMap<&str, &str> = serde_json::from_str(include_str!(
        "../../../src/platform/contracts/externalPages.json"
    ))
    .ok()?;
    Url::parse(pages.get(page_id)?)
        .ok()
        .filter(|url| url.scheme() == "https")
}

#[tauri::command]
pub async fn open_external_page(caller: Webview, page_id: String) -> AppResult<()> {
    if caller.label() != "main" {
        return Err("external pages require the main WebView".into());
    }
    let url = external_page(&page_id).ok_or("unknown external page")?;
    open_in_browser(url.as_str()).await
}

async fn open_in_browser(url: &str) -> AppResult<()> {
    let status = tokio::process::Command::from(system_browser_command(url))
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .await
        .map_err(|error| format!("failed to open the system browser: {error}"))?;
    if !status.success() {
        return Err(format!("the system browser could not be opened ({status})").into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn external_pages_accept_only_known_ids() {
        assert_eq!(
            external_page("gitee").unwrap().as_str(),
            "https://gitee.com/zhoubochina/MooTool"
        );
        assert!(external_page("https://example.org/").is_none());
        assert!(external_page("unknown").is_none());
    }

    #[test]
    fn quick_note_opens_only_web_links_in_the_system_browser() {
        for (href, expected) in [
            (
                "  http://example.test/page?q=note#intro  ",
                "http://example.test/page?q=note#intro",
            ),
            ("HTTPS://example.test/", "https://example.test/"),
            (
                "//example.test/文档",
                "https://example.test/%E6%96%87%E6%A1%A3",
            ),
        ] {
            let url = preview_web_url(href).unwrap();
            assert_eq!(url.as_str(), expected);
            assert_eq!(
                system_browser_command(url.as_str())
                    .get_args()
                    .last()
                    .unwrap(),
                expected
            );
        }
        for href in [
            "#section",
            "Other.md",
            "",
            "https://",
            "file:///tmp/notes.md",
            "mailto:notes@example.test",
            "javascript:alert(1)",
            "mootool:settings",
        ] {
            assert!(
                preview_web_url(href).is_none(),
                "unexpected web link {href}"
            );
        }
    }
}
