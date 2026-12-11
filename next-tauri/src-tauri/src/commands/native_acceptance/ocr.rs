use super::{
    SESSION_TIMEOUT, acceptance_bounds, evaluate_webview, require, sleep, wait_for_session,
    wait_for_webview_predicate_until,
};
use crate::{
    commands::{
        ocr::{component, image_text_recognition_status},
        tool_webview::open_tool_webview_owned,
    },
    contracts::tool_webview::ManagedToolId,
    repositories::local_data::LocalDataRepository,
    state::ToolWebviewManager,
};
use serde::Serialize;
use serde_json::Value;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, Webview};

const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(380);
const RECOGNITION_TIMEOUT: Duration = Duration::from_secs(130);
const CAPTURE_BUTTON: &str = ".image-toolbar button:has(.lucide-scan-text)";
const RECOGNIZE_BUTTON: &str = ".image-toolbar-spacer + button:has(.lucide-scan-text)";
const PRIMARY_ACTION: &str = "dialog[open] .tool-dialog-command--primary";
const OCR_EDITOR: &str = "dialog[open] .image-ocr-editor textarea";

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Phase {
    Install,
    Recognize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Report {
    phase: Phase,
    pub passed: bool,
    platform: &'static str,
    architecture: &'static str,
    engine: &'static str,
    duration_ms: u128,
    error: Option<String>,
}

pub(super) async fn run(app: &AppHandle, phase: Phase) -> Report {
    let started_at = Instant::now();
    let engine = if component::supported() {
        "pp-ocrv6-small"
    } else {
        "apple-vision"
    };
    let result = check(app, phase, engine).await;
    Report {
        phase,
        passed: result.is_ok(),
        platform: std::env::consts::OS,
        architecture: std::env::consts::ARCH,
        engine,
        duration_ms: started_at.elapsed().as_millis(),
        error: result.err(),
    }
}

async fn check(app: &AppHandle, phase: Phase, engine: &str) -> Result<(), String> {
    let state = app.state::<ToolWebviewManager>();
    let tool_id = ManagedToolId::Image;
    let status = status(app).await?;
    match phase {
        Phase::Install => require(
            component::supported()
                && status["available"] == false
                && status["component"]["status"] == "missing",
            "the isolated OCR component did not start in the missing state",
        )?,
        Phase::Recognize => require(
            status["available"] == true
                && status["engine"] == engine
                && (engine == "apple-vision" || status["component"]["status"] == "installed"),
            &format!("the restarted application did not enable {engine}: {status}"),
        )?,
    }
    // Opening the managed Image surface exercises its own WebView and IPC permissions.
    sleep(Duration::from_millis(1_500)).await;
    open_tool_webview_owned(app, state.inner(), tool_id, acceptance_bounds())
        .map_err(|error| error.to_string())?;
    wait_for_session(state.inner(), tool_id).await?;
    let view = app
        .get_webview(tool_id.webview_label())
        .ok_or("Image WebView is unavailable")?;
    match phase {
        Phase::Install => install_from_dialog(app, &view).await,
        Phase::Recognize => recognize_image_and_capture(app, &view, engine).await,
    }
}

async fn status(app: &AppHandle) -> Result<Value, String> {
    let status = image_text_recognition_status(app.clone(), app.state())
        .await
        .map_err(|error| error.to_string())?;
    serde_json::to_value(status).map_err(|error| error.to_string())
}

async fn install_from_dialog(app: &AppHandle, view: &Webview) -> Result<(), String> {
    click(view, CAPTURE_BUTTON).await?;
    require(
        status(app).await?["component"]["status"] == "missing",
        "opening the dialog started an unsolicited download",
    )?;
    click(view, PRIMARY_ACTION).await?;
    tokio::time::timeout(DOWNLOAD_TIMEOUT, async {
        loop {
            let current = status(app).await?;
            match current["component"]["status"].as_str() {
                Some("restart") => return require(
                    current["available"] == false && current["component"]["percent"] == 100.0,
                    "OCR became available before the restart or reported incomplete installation",
                ),
                Some("error") => return Err("downloading or verifying the OCR component failed".into()),
                _ => sleep(Duration::from_millis(250)).await,
            }
        }
    }).await.map_err(|_| "OCR component download timed out".to_string())??;
    wait_in_view(
        view,
        "Boolean(document.querySelector('dialog[open] [role=status]')?.textContent.trim()) && !document.querySelector('dialog[open] .tool-dialog-command--primary')?.disabled",
        SESSION_TIMEOUT,
        "the download dialog did not offer restart",
    ).await
}

async fn recognize_image_and_capture(
    app: &AppHandle,
    view: &Webview,
    engine: &str,
) -> Result<(), String> {
    click(view, ".image-toolbar button:has(.lucide-image-down)").await?;
    wait_in_view(
        view,
        "Boolean(document.querySelector('dialog[open] textarea'))",
        SESSION_TIMEOUT,
        "Base64 import did not open",
    )
    .await?;
    view.eval(r#"(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 1050;
        canvas.height = 190;
        const context = canvas.getContext('2d');
        context.fillStyle = '#fff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.fillStyle = '#000';
        context.font = 'bold 90px sans-serif';
        context.fillText('MOOTOOL 483026', 26, 128, canvas.width - 52);
        const input = document.querySelector('dialog[open] textarea');
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, canvas.toDataURL('image/png'));
        input.dispatchEvent(new Event('input', { bubbles: true }));
    })()"#).map_err(|error| error.to_string())?;
    click(view, PRIMARY_ACTION).await?;
    click(view, RECOGNIZE_BUTTON).await?;
    wait_in_view(
        view,
        &format!("Boolean(document.querySelector('{OCR_EDITOR}'))"),
        SESSION_TIMEOUT,
        "image OCR dialog did not open",
    )
    .await?;
    click(view, PRIMARY_ACTION).await?;
    let engine_label = if engine == "apple-vision" {
        "macOS Vision"
    } else {
        "PP-OCRv6 small"
    };
    wait_in_view(
        view,
        &format!("Boolean(document.querySelector('{OCR_EDITOR}')?.value.replace(/\\s+/g, '').includes('483026') && document.querySelector('.image-ocr-metadata')?.textContent.includes('{engine_label}'))"),
        RECOGNITION_TIMEOUT,
        "OCR did not return the expected number from the imported image",
    ).await?;
    click(view, "dialog[open] .tool-dialog__close").await?;

    let gallery = app.state::<LocalDataRepository>();
    let before = gallery.list_image_assets()?;
    click(view, CAPTURE_BUTTON).await?;
    let overlay = tokio::time::timeout(SESSION_TIMEOUT, async {
        loop {
            if let Some((_, overlay)) = app.webview_windows().into_iter().find(|(label, window)| {
                label.starts_with("screen-capture-") && window.is_visible().unwrap_or(false)
            }) {
                break overlay;
            }
            sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .map_err(|_| "screenshot OCR did not open the capture overlay")?;
    overlay.eval("void window.__TAURI_INTERNALS__.invoke('confirm_screen_region', { rect: { x: 1, y: 0, width: 1, height: 2 } })")
        .map_err(|error| error.to_string())?;
    wait_in_view(view, "Boolean(document.querySelector('dialog[open] .image-ocr-workspace figcaption')?.textContent.includes('1 × 2'))", SESSION_TIMEOUT, "OCR dialog did not receive the selected screenshot")
        .await?;
    require(
        gallery.list_image_assets()? == before,
        "screenshot OCR added an image to the gallery",
    )
}

async fn click(view: &Webview, selector: &str) -> Result<(), String> {
    wait_in_view(
        view,
        &format!("document.querySelector('{selector}')?.disabled === false"),
        SESSION_TIMEOUT,
        &format!("OCR button is unavailable: {selector}"),
    )
    .await?;
    view.eval(format!("document.querySelector('{selector}').click()"))
        .map_err(|error| error.to_string())
}

async fn wait_in_view(
    view: &Webview,
    condition: &str,
    timeout: Duration,
    message: &str,
) -> Result<(), String> {
    let outcome = format!(
        "Boolean(({condition}) || document.querySelector('dialog[open] [role=alert]')?.textContent.trim())"
    );
    let ready = wait_for_webview_predicate_until(view, &outcome, timeout).await?;
    if ready && evaluate_webview(view, condition).await?.as_deref() == Some("true") {
        return Ok(());
    }
    let detail = evaluate_webview(
        view,
        "document.querySelector('dialog[open] [role=alert]')?.textContent.trim() ?? ''",
    )
    .await?;
    Err(format!(
        "{message}; dialog error: {}",
        detail.as_deref().unwrap_or("unavailable")
    ))
}
