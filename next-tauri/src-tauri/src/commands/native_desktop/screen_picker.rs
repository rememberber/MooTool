use std::{
    collections::{HashMap, HashSet},
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};

use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, EventTarget, LogicalPosition, LogicalSize, Manager, Monitor,
    PhysicalPosition, PhysicalSize, Webview, WebviewUrl, WebviewWindowBuilder, WindowEvent,
    webview::NewWindowResponse,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tokio::sync::oneshot;

use crate::{
    commands::images::{
        self,
        pinned_windows::{self, PinBounds},
    },
    contracts::{
        error::AppResult,
        image::{ImageAsset, ImageAssetInput},
        settings::AppLanguage,
        tool_webview::{ManagedToolId, ToolWebviewPlacement},
    },
    repositories::{local_data::LocalDataRepository, settings::SettingsRepository},
    state::ToolWebviewManager,
};

use super::{
    CapturedMonitor, HiddenWindow, MAX_CAPTURED_IMAGE_BYTES, NativeDesktopManager,
    ScreenCaptureFailure, capture_all_monitors, hide_visible_windows, restore_windows,
};
use crate::commands::native_acceptance::NativeAcceptanceConfig;

const PICKED_EVENT: &str = "mootool://screen-color-picked";
const CAPTURE_SAVED_EVENT: &str = "mootool://screen-capture-saved";

#[derive(Clone, Copy, PartialEq)]
enum PickerMode {
    Color,
    Region,
}

impl PickerMode {
    fn surface(self) -> &'static str {
        match self {
            Self::Color => "color-picker",
            Self::Region => "screen-capture",
        }
    }
}

#[derive(Default)]
pub(super) struct ScreenPicker {
    session: Mutex<Option<PickerSession>>,
    pending: Mutex<Option<String>>,
    capture_pin: tokio::sync::Mutex<()>,
    next_id: AtomicU64,
}

struct PickerSession {
    mode: PickerMode,
    frames: HashMap<String, PickerFrame>,
    unready: HashSet<String>,
    ready: Option<oneshot::Sender<()>>,
    decision: Option<oneshot::Sender<Option<PickerDecision>>>,
}

enum PickerDecision {
    Color(String),
    Region(Box<SelectedRegion>),
}

struct SelectedRegion {
    frame: PickerFrame,
    rect: CaptureRect,
    monitor: Option<Monitor>,
    bounds: PinBounds,
}

#[derive(Clone, Copy, Deserialize)]
pub(crate) struct CaptureRect {
    x: u32,
    y: u32,
    width: u32,
    height: u32,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PickerFrame {
    width: u32,
    height: u32,
    data_url: String,
}

struct PickerWindows<'a> {
    app: &'a AppHandle,
    picker: &'a ScreenPicker,
    hidden: Vec<HiddenWindow>,
    labels: Vec<String>,
}

impl Drop for PickerWindows<'_> {
    fn drop(&mut self) {
        if let Ok(mut session) = self.picker.session.lock() {
            session.take();
        }
        for label in &self.labels {
            if let Some(window) = self.app.get_webview_window(label) {
                let _ = window.destroy();
            }
        }
        restore_windows(self.app, &self.hidden);
    }
}

fn require_color_tool(caller: &Webview) -> AppResult<()> {
    if caller.label() == ManagedToolId::Color.webview_label() {
        Ok(())
    } else {
        Err("screen color picking is restricted to the color tool".into())
    }
}

#[tauri::command]
pub(crate) async fn pick_screen_color(
    caller: Webview,
    app: AppHandle,
) -> AppResult<Option<String>> {
    require_color_tool(&caller)?;
    Ok(pick_color(&app).await?)
}

#[tauri::command]
pub(crate) fn take_pending_screen_color(
    caller: Webview,
    manager: tauri::State<'_, NativeDesktopManager>,
) -> AppResult<Option<String>> {
    require_color_tool(&caller)?;
    Ok(manager
        .picker
        .pending
        .lock()
        .map_err(|_| "pending screen color is unavailable")?
        .take())
}

pub(crate) async fn pick_screen_color_from_tray(app: &AppHandle) -> Result<(), String> {
    let Some(color) = pick_color(app).await? else {
        return Ok(());
    };
    let manager = app.state::<NativeDesktopManager>();
    *manager
        .picker
        .pending
        .lock()
        .map_err(|_| "pending screen color is unavailable")? = Some(color);
    let tool = ManagedToolId::Color;
    super::super::tool_webview::idle_cache::protect_tool(app, tool);
    if app.state::<ToolWebviewManager>().snapshot(tool).placement == ToolWebviewPlacement::Detached
    {
        super::super::tool_webview::focus_detached_tool_webview_owned(app, tool)
            .map_err(|error| error.to_string())?;
    } else {
        super::super::desktop::show_main_window(app)?;
        super::super::desktop::emit_open_tool(app, tool.as_str())?;
    }
    app.emit_to(EventTarget::webview(tool.webview_label()), PICKED_EVENT, ())
        .map_err(|error| format!("failed to publish screen color: {error}"))
}

async fn pick_color(app: &AppHandle) -> Result<Option<String>, String> {
    Ok(match pick(app, PickerMode::Color).await? {
        Some(PickerDecision::Color(color)) => Some(color),
        _ => None,
    })
}

#[tauri::command]
pub(crate) async fn capture_screen_region(
    caller: Webview,
    app: AppHandle,
) -> AppResult<Option<PickerFrame>> {
    images::require_image_tool(&caller)?;
    let Some(region) = pick_region(&app).await? else {
        return Ok(None);
    };
    Ok(Some(crop_frame(region.frame, region.rect).await?))
}

#[tauri::command]
pub(crate) async fn capture_and_pin_screen(caller: Webview, app: AppHandle) -> AppResult<()> {
    images::require_image_tool(&caller)?;
    capture_pin(&app).await
}

pub(crate) fn capture_and_pin_from_desktop(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(error) = capture_pin(&app).await {
            let title = capture_title(
                app.state::<SettingsRepository>()
                    .snapshot()
                    .general
                    .language,
            );
            app.dialog()
                .message(error.to_string())
                .title(title)
                .kind(MessageDialogKind::Error)
                .show(|_| {});
        }
    });
}

async fn capture_pin(app: &AppHandle) -> AppResult<()> {
    let desktop = app.state::<NativeDesktopManager>();
    let Ok(_exclusive) = desktop.picker.capture_pin.try_lock() else {
        return Ok(());
    };
    let workspace = app.state::<LocalDataRepository>().workspace()?.key;
    let Some(region) = pick_region(app).await? else {
        return Ok(());
    };
    let monitor = region
        .monitor
        .or(app.primary_monitor().map_err(|error| error.to_string())?)
        .ok_or("no display is available for pinned images")?;
    let frame = crop_frame(region.frame, region.rect).await?;
    let timestamp = time::OffsetDateTime::now_utc()
        .format(&time::format_description::well_known::Rfc3339)
        .map_err(|error| error.to_string())?;
    let summary = images::save_image_asset(
        app.clone(),
        app.state::<LocalDataRepository>(),
        ImageAssetInput {
            name: format!("Screenshot-{}.png", timestamp[..19].replace(':', "-")),
            data_url: frame.data_url.clone(),
            width: frame.width,
            height: frame.height,
            create_only: true,
            expected_updated_at: None,
        },
        workspace,
    )?;
    super::super::tool_webview::idle_cache::protect_tool(app, ManagedToolId::Image);
    let _ = app.emit_to(
        EventTarget::webview(ManagedToolId::Image.webview_label()),
        CAPTURE_SAVED_EVENT,
        &summary,
    );
    pinned_windows::open(
        app,
        vec![ImageAsset {
            summary,
            data_url: frame.data_url,
        }],
        &monitor,
        Some(region.bounds),
    )
    .await
}

async fn pick_region(app: &AppHandle) -> AppResult<Option<SelectedRegion>> {
    Ok(match pick(app, PickerMode::Region).await? {
        Some(PickerDecision::Region(region)) => Some(*region),
        _ => None,
    })
}

async fn crop_frame(frame: PickerFrame, rect: CaptureRect) -> AppResult<PickerFrame> {
    tauri::async_runtime::spawn_blocking(move || {
        use image::{ExtendedColorType, ImageEncoder, codecs::png::PngEncoder};

        let png = frame
            .data_url
            .strip_prefix("data:image/png;base64,")
            .ok_or("invalid screen capture")?;
        let bytes = STANDARD.decode(png).map_err(|error| error.to_string())?;
        let image = image::load_from_memory_with_format(&bytes, image::ImageFormat::Png)
            .map_err(|error| error.to_string())?;
        let selection = image
            .crop_imm(rect.x, rect.y, rect.width, rect.height)
            .into_rgba8();
        let mut png = Vec::new();
        PngEncoder::new(&mut png)
            .write_image(
                selection.as_raw(),
                rect.width,
                rect.height,
                ExtendedColorType::Rgba8,
            )
            .map_err(|error| error.to_string())?;
        Ok(PickerFrame {
            width: rect.width,
            height: rect.height,
            data_url: format!("data:image/png;base64,{}", STANDARD.encode(png)),
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

async fn pick(app: &AppHandle, mode: PickerMode) -> Result<Option<PickerDecision>, String> {
    let manager = app.state::<NativeDesktopManager>();
    let Ok(_exclusive) = manager.capture.try_lock() else {
        return Ok(None);
    };
    let mut windows = PickerWindows {
        app,
        picker: &manager.picker,
        hidden: hide_visible_windows(app)?,
        labels: Vec::new(),
    };
    tokio::time::sleep(Duration::from_millis(180)).await;
    let captures = if app.try_state::<NativeAcceptanceConfig>().is_some() {
        vec![acceptance_capture(mode)?]
    } else {
        let captured = tauri::async_runtime::spawn_blocking(capture_all_monitors)
            .await
            .map_err(|error| {
                ScreenCaptureFailure::Read(format!("screen capture worker failed: {error}"))
            })
            .and_then(|result| result);
        #[cfg(target_os = "macos")]
        let needs_permission = !objc2_core_graphics::CGPreflightScreenCaptureAccess();
        #[cfg(not(target_os = "macos"))]
        let needs_permission = false;
        match captured {
            Ok(captures) if !needs_permission => captures,
            result => {
                let owner = windows
                    .hidden
                    .iter()
                    .find(|window| window.focused)
                    .and_then(|window| app.get_window(&window.label));
                drop(windows);
                let failure = result.err();
                if let Some(error) = &failure {
                    tracing::warn!(%error, "unable to read displays for screen color picking");
                }
                show_capture_warning(app, owner, mode, needs_permission, failure.as_ref()).await;
                return Ok(None);
            }
        }
    };
    open_picker_windows(&mut windows, captures, mode).await
}

struct CaptureWarningText {
    title: &'static str,
    failed: &'static str,
    no_display: &'static str,
    permission: &'static str,
    open_settings: &'static str,
    close: &'static str,
}

async fn show_capture_warning(
    app: &AppHandle,
    owner: Option<tauri::Window>,
    mode: PickerMode,
    needs_permission: bool,
    failure: Option<&ScreenCaptureFailure>,
) {
    let language = app
        .state::<SettingsRepository>()
        .snapshot()
        .general
        .language;
    let text = match language {
        AppLanguage::SimplifiedChinese => CaptureWarningText {
            title: "屏幕取色",
            failed: "无法读取屏幕画面，请稍后重试。",
            no_display: "未找到可截图的显示器",
            permission: "MooTool 需要录屏权限\n\n请在「系统设置 → 隐私与安全 → 录屏与系统录音」中允许 MooTool 录屏，然后完全退出并重新打开 MooTool。",
            open_settings: "打开系统设置",
            close: "关闭",
        },
        AppLanguage::English => CaptureWarningText {
            title: "Screen picker",
            failed: "Could not capture the screen. Please try again.",
            no_display: "No display is available for capture",
            permission: "MooTool needs screen recording permission\n\nAllow MooTool under System Settings → Privacy & Security → Screen & System Audio Recording. Then quit and reopen MooTool.",
            open_settings: "Open System Settings",
            close: "Close",
        },
        AppLanguage::Japanese => CaptureWarningText {
            title: "画面から採色",
            failed: "画面をキャプチャできませんでした。もう一度お試しください。",
            no_display: "キャプチャ可能な画面がありません",
            permission: "MooTool に画面収録の許可が必要です\n\n「システム設定 → プライバシーとセキュリティ → 画面とシステムオーディオの収録」で MooTool を許可し、MooTool を終了して開き直してください。",
            open_settings: "システム設定を開く",
            close: "閉じる",
        },
    };
    let (message, buttons) = if needs_permission {
        (
            text.permission,
            MessageDialogButtons::OkCancelCustom(text.open_settings.into(), text.close.into()),
        )
    } else {
        let message = match failure {
            Some(ScreenCaptureFailure::NoDisplay) => text.no_display,
            _ => text.failed,
        };
        (message, MessageDialogButtons::OkCustom(text.close.into()))
    };
    let mut dialog = app
        .dialog()
        .message(message)
        .title(if mode == PickerMode::Color {
            text.title
        } else {
            capture_title(language)
        })
        .kind(MessageDialogKind::Warning)
        .buttons(buttons);
    if let Some(owner) = owner
        .as_ref()
        .filter(|window| window.is_visible().unwrap_or(false))
    {
        dialog = dialog.parent(owner);
    }
    let (completed, choice) = oneshot::channel();
    dialog.show(move |open_settings| {
        let _ = completed.send(open_settings);
    });
    let open_settings = choice.await.unwrap_or_default() && needs_permission;
    #[cfg(target_os = "macos")]
    if open_settings {
        let major_version = sysinfo::System::os_version()
            .and_then(|version| version.split('.').next()?.parse::<u32>().ok())
            .unwrap_or(13);
        let pane = if major_version >= 13 {
            "com.apple.settings.PrivacySecurity.extension"
        } else {
            "com.apple.preference.security"
        };
        let url = format!("x-apple.systempreferences:{pane}?Privacy_ScreenCapture");
        match tokio::process::Command::new("/usr/bin/open")
            .arg(url)
            .status()
            .await
        {
            Ok(status) if status.success() => {}
            result => tracing::warn!(?result, "unable to open screen recording settings"),
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = open_settings;
}

fn capture_title(language: AppLanguage) -> &'static str {
    match language {
        AppLanguage::SimplifiedChinese => "截图",
        AppLanguage::English => "Screenshot",
        AppLanguage::Japanese => "スクリーンショット",
    }
}

fn acceptance_capture(mode: PickerMode) -> Result<CapturedMonitor, String> {
    use image::{ExtendedColorType, ImageEncoder, codecs::png::PngEncoder};

    let mut png = Vec::new();
    let width = 2;
    let height = if mode == PickerMode::Color { 1 } else { 2 };
    let row = [0x11, 0x22, 0x33, 255, 0x44, 0x55, 0x66, 255];
    PngEncoder::new(&mut png)
        .write_image(
            &row.repeat(height as usize),
            width,
            height,
            ExtendedColorType::Rgba8,
        )
        .map_err(|error| error.to_string())?;
    Ok(CapturedMonitor {
        display_id: 0,
        width,
        height,
        png,
        bounds: Some((40, 60, 640, 400)),
    })
}

async fn open_picker_windows(
    windows: &mut PickerWindows<'_>,
    captures: Vec<CapturedMonitor>,
    mode: PickerMode,
) -> Result<Option<PickerDecision>, String> {
    let id = windows.picker.next_id.fetch_add(1, Ordering::Relaxed);
    let surface = mode.surface();
    let prefix = format!("{surface}-{id}");
    let mut frames = HashMap::new();
    let mut placements = Vec::with_capacity(captures.len());
    for (index, capture) in captures.into_iter().enumerate() {
        if capture.png.len() > MAX_CAPTURED_IMAGE_BYTES {
            return Err("a captured display exceeds the screen picker size limit".into());
        }
        let bounds = capture
            .bounds
            .ok_or("display bounds are unavailable for the screen picker")?;
        let label = format!("{prefix}-{index}");
        placements.push(bounds);
        frames.insert(
            label.clone(),
            PickerFrame {
                width: capture.width,
                height: capture.height,
                data_url: format!("data:image/png;base64,{}", STANDARD.encode(capture.png)),
            },
        );
        windows.labels.push(label);
    }
    let (ready, rendered) = oneshot::channel();
    let (decision, mut selection) = oneshot::channel();
    *windows
        .picker
        .session
        .lock()
        .map_err(|_| "screen picker is unavailable")? = Some(PickerSession {
        mode,
        unready: frames.keys().cloned().collect(),
        frames,
        ready: Some(ready),
        decision: Some(decision),
    });

    for (label, (x, y, width, height)) in windows.labels.iter().zip(placements) {
        let builder = WebviewWindowBuilder::new(
            windows.app,
            label,
            WebviewUrl::App(format!("index.html?surface={surface}").into()),
        )
        .title("MooTool")
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .minimizable(false)
        .maximizable(false)
        .visible(false)
        .focused(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .on_new_window(|_, _| NewWindowResponse::Deny);
        #[cfg(target_os = "macos")]
        let builder = builder
            .visible_on_all_workspaces(true)
            .accept_first_mouse(true);
        let overlay = builder
            .build()
            .map_err(|error| format!("failed to open screen picker: {error}"))?;
        if cfg!(target_os = "macos") {
            overlay
                .set_position(LogicalPosition::new(x as f64, y as f64))
                .and_then(|_| overlay.set_size(LogicalSize::new(width as f64, height as f64)))
        } else {
            overlay
                .set_position(PhysicalPosition::new(x, y))
                .and_then(|_| overlay.set_size(PhysicalSize::new(width, height)))
        }
        .map_err(|error| format!("failed to size screen picker: {error}"))?;
        let app = windows.app.clone();
        let label = label.clone();
        overlay.on_window_event(move |event| {
            if matches!(
                event,
                WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed
            ) {
                let _ = finish(&app.state::<NativeDesktopManager>().picker, &label, None);
            }
        });
    }

    tokio::select! {
        decision = &mut selection => return decision.map_err(|_| "screen picker closed unexpectedly".into()),
        loaded = tokio::time::timeout(Duration::from_secs(15), rendered) => {
            loaded.map_err(|_| "screen picker did not finish loading")?
                .map_err(|_| "screen picker closed unexpectedly")?;
        }
    }
    let cursor = windows.app.cursor_position().ok();
    let mut focused_overlay = None;
    for label in &windows.labels {
        let overlay = windows
            .app
            .get_webview_window(label)
            .ok_or("screen picker window was closed")?;
        overlay.show().map_err(|error| error.to_string())?;
        if let Some(cursor) = cursor
            && let (Ok(position), Ok(size)) = (overlay.outer_position(), overlay.inner_size())
            && (f64::from(position.x)..f64::from(position.x) + f64::from(size.width))
                .contains(&cursor.x)
            && (f64::from(position.y)..f64::from(position.y) + f64::from(size.height))
                .contains(&cursor.y)
        {
            focused_overlay = Some(overlay);
        }
    }
    if let Some(overlay) = focused_overlay.or_else(|| {
        windows
            .labels
            .first()
            .and_then(|label| windows.app.get_webview_window(label))
    }) {
        overlay.set_focus().map_err(|error| error.to_string())?;
    }
    selection
        .await
        .map_err(|_| "screen picker closed unexpectedly".into())
}

#[tauri::command]
pub(crate) fn get_screen_picker_frame(
    caller: Webview,
    manager: tauri::State<'_, NativeDesktopManager>,
) -> AppResult<PickerFrame> {
    Ok(manager
        .picker
        .session
        .lock()
        .map_err(|_| "screen picker is unavailable")?
        .as_ref()
        .and_then(|session| session.frames.get(caller.label()))
        .cloned()
        .ok_or("screen picker frame is unavailable")?)
}

#[tauri::command]
pub(crate) fn screen_picker_ready(
    caller: Webview,
    manager: tauri::State<'_, NativeDesktopManager>,
) -> AppResult<()> {
    let mut state = manager
        .picker
        .session
        .lock()
        .map_err(|_| "screen picker is unavailable")?;
    let session = state
        .as_mut()
        .filter(|session| session.frames.contains_key(caller.label()))
        .ok_or("screen picker is unavailable")?;
    session.unready.remove(caller.label());
    if session.unready.is_empty()
        && let Some(ready) = session.ready.take()
    {
        let _ = ready.send(());
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn finish_screen_picker(
    caller: Webview,
    manager: tauri::State<'_, NativeDesktopManager>,
    color: Option<String>,
) -> AppResult<()> {
    if color.as_ref().is_some_and(|hex| {
        hex.len() != 7
            || !hex.starts_with('#')
            || !hex.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
    }) {
        return Err("screen picker color must be a six-digit HEX value".into());
    }
    Ok(finish(
        &manager.picker,
        caller.label(),
        color.map(|hex| PickerDecision::Color(hex.to_ascii_uppercase())),
    )?)
}

#[tauri::command]
pub(crate) async fn confirm_screen_region(
    caller: Webview,
    manager: tauri::State<'_, NativeDesktopManager>,
    rect: CaptureRect,
) -> AppResult<()> {
    let window = caller.window();
    let position = window.outer_position().map_err(|error| error.to_string())?;
    let size = window.inner_size().map_err(|error| error.to_string())?;
    let monitor = window
        .current_monitor()
        .map_err(|error| error.to_string())?;
    let mut state = manager
        .picker
        .session
        .lock()
        .map_err(|_| "screen picker is unavailable")?;
    let session = state
        .as_mut()
        .filter(|session| session.mode == PickerMode::Region)
        .ok_or("screen capture is unavailable")?;
    let frame = session
        .frames
        .get(caller.label())
        .ok_or("screen capture frame is unavailable")?;
    if rect.width == 0
        || rect.height == 0
        || rect.x.saturating_add(rect.width) > frame.width
        || rect.y.saturating_add(rect.height) > frame.height
    {
        return Err("screen capture selection is outside the captured display".into());
    }
    let x_scale = f64::from(size.width) / f64::from(frame.width);
    let y_scale = f64::from(size.height) / f64::from(frame.height);
    let bounds = PinBounds {
        position: PhysicalPosition::new(
            position.x + (f64::from(rect.x) * x_scale).round() as i32,
            position.y + (f64::from(rect.y) * y_scale).round() as i32,
        ),
        size: PhysicalSize::new(
            (f64::from(rect.width) * x_scale).round() as u32,
            (f64::from(rect.height) * y_scale).round() as u32,
        ),
    };
    if let Some(decision) = session.decision.take() {
        let _ = decision.send(Some(PickerDecision::Region(Box::new(SelectedRegion {
            frame: frame.clone(),
            rect,
            monitor,
            bounds,
        }))));
    }
    Ok(())
}

fn finish(
    picker: &ScreenPicker,
    label: &str,
    result: Option<PickerDecision>,
) -> Result<(), String> {
    let mut state = picker
        .session
        .lock()
        .map_err(|_| "screen picker is unavailable")?;
    if let Some(session) = state.as_mut().filter(|session| {
        session.frames.contains_key(label)
            && (result.is_none() || session.mode == PickerMode::Color)
    }) && let Some(decision) = session.decision.take()
    {
        let _ = decision.send(result);
    }
    Ok(())
}
