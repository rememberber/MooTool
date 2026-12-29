use std::{collections::HashMap, path::PathBuf, sync::Mutex};

use tauri::{
    AppHandle, Emitter, EventTarget, LogicalPosition, LogicalSize, Manager, State, Webview,
    WebviewUrl, WindowEvent,
    webview::{PageLoadEvent, WebviewBuilder},
    window::WindowBuilder,
};

use crate::{
    contracts::{
        error::AppResult,
        local_data::OperationHistory,
        tool_webview::{
            ManagedToolId, ToolRendererStatus, ToolSessionReport, ToolWebviewBounds,
            ToolWebviewPlacement, ToolWebviewSnapshot,
        },
    },
    repositories::window_state::WindowStateRepository,
    state::ToolWebviewManager,
};

#[cfg(target_os = "linux")]
pub(crate) mod gtk_layout;
pub(crate) mod idle_cache;
pub(crate) mod renderer_recovery;

const MAIN_WINDOW_LABEL: &str = "main";
const SHELL_WEBVIEW_LABEL: &str = "main";
const TOOL_OPERATION_RESTORE_EVENT: &str = "mootool://tool-operation-restore";
const TOOL_WEBVIEW_PLACEMENT_EVENT: &str = "mootool://tool-webview-placement";
const DETACHED_MIN_WIDTH: f64 = 760.0;
const DETACHED_MIN_HEIGHT: f64 = 560.0;

// A tool may still be loading when the shell opens it. Keep the latest
// destination until that tool's own WebView has installed its listener.
#[derive(Default)]
pub struct ToolDestinations(Mutex<HashMap<ManagedToolId, String>>);

fn valid_destination(tool_id: ManagedToolId, destination: &str) -> bool {
    match tool_id {
        ManagedToolId::Encode => matches!(destination, "url" | "unicode" | "hex" | "ascii"),
        ManagedToolId::Crypto => matches!(
            destination,
            "Base64" | "Base32" | "MD5" | "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512" | "SM3"
        ),
        _ => false,
    }
}

#[tauri::command]
pub fn queue_tool_destination(
    caller: Webview,
    app: AppHandle,
    tool_id: ManagedToolId,
    destination: String,
) -> AppResult<()> {
    require_shell(&caller)?;
    queue_tool_destination_owned(&app, tool_id, destination)
}

pub(crate) fn queue_tool_destination_owned(
    app: &AppHandle,
    tool_id: ManagedToolId,
    destination: String,
) -> AppResult<()> {
    if !valid_destination(tool_id, &destination) {
        return Err("Invalid tool destination".into());
    }
    idle_cache::protect_tool(app, tool_id);
    app.state::<ToolDestinations>()
        .0
        .lock()
        .map_err(|_| "Tool navigation is unavailable")?
        .insert(tool_id, destination);
    app.emit_to(
        EventTarget::webview(tool_id.webview_label()),
        "mootool://tool-destination",
        (),
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn take_tool_destination(
    caller: Webview,
    state: State<'_, ToolDestinations>,
) -> AppResult<Option<String>> {
    let tool =
        ManagedToolId::from_webview_label(caller.label()).ok_or("Expected a tool WebView")?;
    Ok(state
        .0
        .lock()
        .map_err(|_| "Tool navigation is unavailable")?
        .remove(&tool))
}

#[test]
fn restricts_destinations_to_their_own_tool() {
    assert!(valid_destination(ManagedToolId::Crypto, "SHA-256"));
    assert!(valid_destination(ManagedToolId::Encode, "hex"));
    assert!(!valid_destination(ManagedToolId::Encode, "Base32"));
    assert!(!valid_destination(ManagedToolId::Json, "hex"));
}

#[derive(Default)]
pub struct ToolOperationRestores(Mutex<HashMap<ManagedToolId, OperationHistory>>);

#[tauri::command]
pub fn queue_tool_operation_restore(
    caller: Webview,
    app: AppHandle,
    entry: OperationHistory,
) -> AppResult<()> {
    require_shell(&caller)?;
    queue_tool_operation_restore_owned(&app, entry)
}

pub(crate) fn queue_tool_operation_restore_owned(
    app: &AppHandle,
    entry: OperationHistory,
) -> AppResult<()> {
    entry.validate()?;
    let tool_id = PRODUCT_TOOLS
        .into_iter()
        .find(|tool_id| tool_id.as_str() == entry.tool_id)
        .ok_or("operation restore must target a product tool")?;
    idle_cache::protect_tool(app, tool_id);
    app.state::<ToolOperationRestores>()
        .0
        .lock()
        .map_err(|_| "operation restore queue is unavailable")?
        .insert(tool_id, entry);
    app.emit_to(
        EventTarget::webview(tool_id.webview_label()),
        TOOL_OPERATION_RESTORE_EVENT,
        (),
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn take_tool_operation_restore(
    caller: Webview,
    state: State<'_, ToolOperationRestores>,
) -> AppResult<Option<OperationHistory>> {
    let tool_id = ManagedToolId::from_webview_label(caller.label())
        .ok_or("operation restore must be received by an owned tool WebView")?;
    Ok(state
        .0
        .lock()
        .map_err(|_| "operation restore queue is unavailable")?
        .remove(&tool_id))
}

pub(crate) const PRODUCT_TOOLS: [ManagedToolId; 27] = [
    ManagedToolId::Calculator,
    ManagedToolId::Color,
    ManagedToolId::Config,
    ManagedToolId::Cron,
    ManagedToolId::Crypto,
    ManagedToolId::Host,
    ManagedToolId::Http,
    ManagedToolId::Image,
    ManagedToolId::Encode,
    ManagedToolId::Json,
    ManagedToolId::MessageBoard,
    ManagedToolId::Network,
    ManagedToolId::Pdf,
    ManagedToolId::FilePreview,
    ManagedToolId::BatchRename,
    ManagedToolId::Protobuf,
    ManagedToolId::QuickNote,
    ManagedToolId::Qrcode,
    ManagedToolId::Reformat,
    ManagedToolId::Regex,
    ManagedToolId::Runtime,
    ManagedToolId::Timestamp,
    ManagedToolId::TextDiff,
    ManagedToolId::Translation,
    ManagedToolId::Ua,
    ManagedToolId::Variables,
    ManagedToolId::System,
];

#[tauri::command]
pub async fn get_tool_webview_snapshot(
    caller: Webview,
    state: State<'_, ToolWebviewManager>,
    tool_id: ManagedToolId,
) -> AppResult<ToolWebviewSnapshot> {
    if ManagedToolId::from_webview_label(caller.label()) != Some(tool_id) {
        require_shell(&caller)?;
    }
    Ok(state.snapshot(tool_id))
}

#[tauri::command]
pub fn get_detached_tool_webviews(
    caller: Webview,
    state: State<'_, ToolWebviewManager>,
) -> AppResult<Vec<ManagedToolId>> {
    require_shell(&caller)?;
    Ok(PRODUCT_TOOLS
        .into_iter()
        .filter(|id| state.snapshot(*id).placement == ToolWebviewPlacement::Detached)
        .collect())
}

#[tauri::command]
pub async fn open_detached_tool_webview(
    caller: Webview,
    app: AppHandle,
    state: State<'_, ToolWebviewManager>,
    tool_id: ManagedToolId,
    bounds: ToolWebviewBounds,
) -> AppResult<ToolWebviewSnapshot> {
    require_shell(&caller)?;
    open_detached_tool_webview_owned(&app, state.inner(), tool_id, bounds)
}

fn open_detached_tool_webview_owned(
    app: &AppHandle,
    state: &ToolWebviewManager,
    tool_id: ManagedToolId,
    bounds: ToolWebviewBounds,
) -> AppResult<ToolWebviewSnapshot> {
    let cold = !state.snapshot(tool_id).exists;
    if cold {
        open_tool_webview_owned(app, state, tool_id, bounds)?;
    }
    let result = (|| {
        if cold {
            set_tool_webview_visible_owned(app, state, tool_id, false)?;
        }
        detach_tool_webview_owned(app, state, tool_id)
    })();
    if cold && result.is_err() {
        let _ = close_tool_webview_owned(app, state, tool_id);
    }
    result
}

#[tauri::command]
pub async fn focus_detached_tool_webview(
    caller: Webview,
    app: AppHandle,
    tool_id: ManagedToolId,
) -> AppResult<()> {
    require_shell(&caller)?;
    focus_detached_tool_webview_owned(&app, tool_id)
}

pub(super) fn focus_detached_tool_webview_owned(
    app: &AppHandle,
    tool_id: ManagedToolId,
) -> AppResult<()> {
    let window = app
        .get_window(tool_id.detached_window_label())
        .ok_or("Detached tool window is unavailable")?;
    window.unminimize().map_err(|error| error.to_string())?;
    window.show().map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())?;
    if app.state::<ToolWebviewManager>().snapshot(tool_id).visible {
        tool_webview(app, tool_id)?
            .set_focus()
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn publish_placement(app: &AppHandle, tool_id: ManagedToolId, placement: ToolWebviewPlacement) {
    let payload = serde_json::json!({ "toolId": tool_id, "placement": placement });
    for label in [SHELL_WEBVIEW_LABEL, tool_id.webview_label()] {
        let _ = app.emit_to(
            EventTarget::webview(label),
            TOOL_WEBVIEW_PLACEMENT_EVENT,
            &payload,
        );
    }
}

#[tauri::command]
pub async fn open_tool_webview(
    caller: Webview,
    app: AppHandle,
    state: State<'_, ToolWebviewManager>,
    tool_id: ManagedToolId,
    bounds: ToolWebviewBounds,
    start_hidden: Option<bool>,
) -> AppResult<ToolWebviewSnapshot> {
    require_shell(&caller)?;
    if start_hidden != Some(true) {
        return open_tool_webview_owned(&app, state.inner(), tool_id, bounds);
    }

    // Tauri creates child WebViews visible. Create and hide in a single UI task
    // so the compositor never presents the empty WebView or its bootstrap page.
    let (send, receive) = tokio::sync::oneshot::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let state = handle.state::<ToolWebviewManager>();
        let _ = send.send(open_tool_webview_inner(
            &handle, &state, tool_id, bounds, true,
        ));
    })
    .map_err(|error| error.to_string())?;
    let snapshot = receive.await.map_err(|error| error.to_string())??;
    if snapshot.placement == ToolWebviewPlacement::Docked
        && !snapshot.visible
        && snapshot.session_id.is_none()
        && let Some(ready) = state.first_session(tool_id)
    {
        // A slow or failed renderer must still be able to show its loading/error UI.
        let _ = tokio::time::timeout(std::time::Duration::from_millis(500), ready).await;
        return Ok(state.snapshot(tool_id));
    }
    Ok(snapshot)
}

pub(crate) fn open_tool_webview_owned(
    app: &AppHandle,
    state: &ToolWebviewManager,
    tool_id: ManagedToolId,
    bounds: ToolWebviewBounds,
) -> AppResult<ToolWebviewSnapshot> {
    open_tool_webview_inner(app, state, tool_id, bounds, false)
}

fn open_tool_webview_inner(
    app: &AppHandle,
    state: &ToolWebviewManager,
    tool_id: ManagedToolId,
    bounds: ToolWebviewBounds,
    start_hidden: bool,
) -> AppResult<ToolWebviewSnapshot> {
    let bounds = bounds.validate()?;
    idle_cache::reserve_use(app, state, tool_id);
    if app.get_webview(tool_id.webview_label()).is_some() {
        return Ok(state.snapshot(tool_id));
    }

    let main = main_window(app)?;
    let instance = state.begin_open(tool_id, bounds);
    let builder = WebviewBuilder::new(
        tool_id.webview_label(),
        WebviewUrl::App(PathBuf::from(tool_id.app_path())),
    )
    .initialization_script(format!(
        "Object.defineProperty(window, '__MOOTOOL_CACHE_INSTANCE__', {{value: {instance}}});"
    ))
    .on_page_load(move |webview, payload| {
        if payload.event() == PageLoadEvent::Finished {
            webview
                .app_handle()
                .state::<ToolWebviewManager>()
                .record_page_load(tool_id);
        }
    });

    // Give each fixture a clean store on every cold open, including recovery tests.
    let builder = if matches!(
        tool_id,
        ManagedToolId::Calculator
            | ManagedToolId::Json
            | ManagedToolId::QuickNote
            | ManagedToolId::Regex
            | ManagedToolId::TextDiff
    ) && let Some(config) =
        app.try_state::<super::native_acceptance::NativeAcceptanceConfig>()
    {
        if cfg!(target_os = "linux") {
            // Wry's ephemeral WebKitGTK context bypasses Tauri's protocol
            // registry. A unique directory keys a real context with its own
            // tauri:// and ipc:// handlers under the disposable test root.
            builder.data_directory(
                config
                    .data_root
                    .join("webview-fixtures")
                    .join(format!("{}-{instance}", tool_id.as_str())),
            )
        } else {
            builder.incognito(true)
        }
    } else {
        builder
    };

    // Quick Note uses DOM coordinates for insertion, and File Preview reads DOM File objects.
    let uses_html_drop = matches!(
        tool_id,
        ManagedToolId::QuickNote | ManagedToolId::FilePreview
    );
    let builder = if uses_html_drop {
        builder.disable_drag_drop_handler()
    } else {
        builder
    };

    let builder = if start_hidden {
        builder.focused(false)
    } else {
        builder
    };
    let zoom = super::desktop::workspace_zoom(app);
    let native_bounds = scaled_bounds(bounds, zoom);
    let result = main.add_child(
        builder,
        LogicalPosition::new(native_bounds.x, native_bounds.y),
        LogicalSize::new(native_bounds.width, native_bounds.height),
    );
    let webview = match result {
        Ok(webview) => webview,
        Err(error) => {
            state.mark_open_failed(tool_id);
            return Err(format!("failed to create tool WebView: {error}").into());
        }
    };
    if start_hidden {
        webview.hide().map_err(|error| error.to_string())?;
        state.mark_visible(tool_id, false);
    }
    webview
        .set_auto_resize(false)
        .map_err(|error| format!("failed to configure tool WebView resize: {error}"))?;
    if zoom != 1.0 {
        webview.set_zoom(zoom).map_err(|error| error.to_string())?;
    }
    #[cfg(target_os = "linux")]
    gtk_layout::dock(&webview, native_bounds)?;
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    if PRODUCT_TOOLS.contains(&tool_id) {
        renderer_recovery::attach_process_listener(&webview, tool_id, instance);
    }
    Ok(state.snapshot(tool_id))
}

#[tauri::command]
pub async fn update_tool_webview_bounds(
    caller: Webview,
    app: AppHandle,
    state: State<'_, ToolWebviewManager>,
    tool_id: ManagedToolId,
    bounds: ToolWebviewBounds,
) -> AppResult<ToolWebviewSnapshot> {
    require_shell(&caller)?;
    update_tool_webview_bounds_owned(&app, state.inner(), tool_id, bounds)
}

pub(crate) fn update_tool_webview_bounds_owned(
    app: &AppHandle,
    state: &ToolWebviewManager,
    tool_id: ManagedToolId,
    bounds: ToolWebviewBounds,
) -> AppResult<ToolWebviewSnapshot> {
    let bounds = bounds.validate()?;
    idle_cache::reserve_use(app, state, tool_id);
    let snapshot = state.snapshot(tool_id);
    if snapshot.exists && snapshot.placement == ToolWebviewPlacement::Docked {
        let webview = tool_webview(app, tool_id)?;
        apply_docked_bounds(&webview, bounds)?;
        state.update_bounds(tool_id, bounds);
    }
    Ok(state.snapshot(tool_id))
}

#[tauri::command]
pub async fn set_tool_webview_visible(
    caller: Webview,
    app: AppHandle,
    state: State<'_, ToolWebviewManager>,
    tool_id: ManagedToolId,
    visible: bool,
    shell_has_focus: Option<bool>,
) -> AppResult<ToolWebviewSnapshot> {
    require_shell(&caller)?;
    let snapshot = set_tool_webview_visible_owned(&app, state.inner(), tool_id, visible)?;
    if snapshot.visible
        && snapshot.placement == ToolWebviewPlacement::Docked
        && app
            .state::<WindowStateRepository>()
            .active_tool_id()?
            .as_deref()
            == Some(tool_id.as_str())
        // WebView2 can give focus to the shell child HWND instead of the frame.
        && (main_window(&app)?.is_focused().unwrap_or(false) || shell_has_focus == Some(true))
    {
        tool_webview(&app, tool_id)?
            .set_focus()
            .map_err(|error| format!("failed to focus docked tool WebView: {error}"))?;
    }
    Ok(snapshot)
}

pub(crate) fn set_tool_webview_visible_owned(
    app: &AppHandle,
    state: &ToolWebviewManager,
    tool_id: ManagedToolId,
    visible: bool,
) -> AppResult<ToolWebviewSnapshot> {
    if visible {
        idle_cache::reserve_use(app, state, tool_id);
    }
    let snapshot = state.snapshot(tool_id);
    if snapshot.exists && snapshot.placement == ToolWebviewPlacement::Docked {
        let webview = tool_webview(app, tool_id)?;
        if visible && snapshot.renderer_status == ToolRendererStatus::Ready {
            webview
                .show()
                .map_err(|error| format!("failed to show tool WebView: {error}"))?;
        } else {
            webview
                .hide()
                .map_err(|error| format!("failed to hide tool WebView: {error}"))?;
        }
        state.mark_visible(tool_id, visible);
        if tool_id == ManagedToolId::MessageBoard && !visible {
            super::native_desktop::end_message_board_presentation(app);
        }
    }
    Ok(state.snapshot(tool_id))
}

#[tauri::command]
pub async fn detach_tool_webview(
    caller: Webview,
    app: AppHandle,
    state: State<'_, ToolWebviewManager>,
    tool_id: ManagedToolId,
) -> AppResult<ToolWebviewSnapshot> {
    require_shell(&caller)?;
    detach_tool_webview_owned(&app, state.inner(), tool_id)
}

pub(crate) fn detach_tool_webview_owned(
    app: &AppHandle,
    state: &ToolWebviewManager,
    tool_id: ManagedToolId,
) -> AppResult<ToolWebviewSnapshot> {
    idle_cache::reserve_use(app, state, tool_id);
    let snapshot = state.snapshot(tool_id);
    if !snapshot.exists {
        return Err("tool WebView has not been created".into());
    }
    if snapshot.placement == ToolWebviewPlacement::Detached {
        focus_detached_tool_webview_owned(app, tool_id)?;
        return Ok(snapshot);
    }

    let detached = ensure_detached_window(app, tool_id)?;
    let webview = tool_webview(app, tool_id)?;
    #[cfg(target_os = "linux")]
    gtk_layout::prepare_detach(&webview)?;
    webview
        .reparent(&detached)
        .map_err(|error| format!("failed to detach tool WebView: {error}"))?;
    if super::desktop::workspace_zoom(app) != 1.0 {
        webview.set_zoom(1.0).map_err(|error| error.to_string())?;
    }
    fill_window(&webview, &detached)?;
    if snapshot.renderer_status == ToolRendererStatus::Ready {
        webview
            .show()
            .map_err(|error| format!("failed to show detached tool WebView: {error}"))?;
    }

    state.record_reparent_operations(tool_id, 1);
    state.mark_detached(tool_id);
    publish_placement(app, tool_id, ToolWebviewPlacement::Detached);
    focus_detached_tool_webview_owned(app, tool_id)?;
    remember_detached_window(&detached);
    Ok(state.snapshot(tool_id))
}

#[tauri::command]
pub async fn toggle_own_tool_webview(
    caller: Webview,
    app: AppHandle,
    state: State<'_, ToolWebviewManager>,
) -> AppResult<ToolWebviewSnapshot> {
    let tool_id = ManagedToolId::from_webview_label(caller.label())
        .ok_or("Window placement can only be changed by an owned tool WebView")?;
    if state.snapshot(tool_id).placement == ToolWebviewPlacement::Detached {
        let bounds = state
            .stored_bounds(tool_id)
            .ok_or("Docked tool bounds are unavailable")?;
        let snapshot =
            dock_tool_webview_with_visibility(&app, state.inner(), tool_id, bounds, false)?;
        super::desktop::show_main_window(&app)?;
        super::desktop::emit_open_tool(&app, tool_id.as_str())?;
        Ok(snapshot)
    } else {
        detach_tool_webview_owned(&app, state.inner(), tool_id)
    }
}

#[tauri::command]
pub async fn set_own_tool_window_title(caller: Webview, title: String) -> AppResult<()> {
    let tool_id = ManagedToolId::from_webview_label(caller.label())
        .ok_or("Only an owned tool WebView can set its window title")?;
    let window = caller.window();
    // A late title update after docking must never rename the main window.
    if window.label() == tool_id.detached_window_label() {
        let title = title.replace(char::is_control, " ");
        let title: String = title.trim().chars().take(160).collect();
        let caption = if title.is_empty() {
            "MooTool".to_owned()
        } else {
            format!("MooTool — {title}")
        };
        window
            .set_title(&caption)
            .map_err(|error| format!("failed to set detached window title: {error}"))?;
    }
    Ok(())
}

#[tauri::command]
pub async fn close_own_tool_webview(
    caller: Webview,
    app: AppHandle,
    state: State<'_, ToolWebviewManager>,
) -> AppResult<()> {
    let tool_id = ManagedToolId::from_webview_label(caller.label())
        .ok_or("Only an owned tool WebView can close its session")?;
    close_tool_webview_owned(&app, state.inner(), tool_id)?;
    Ok(())
}

#[tauri::command]
pub async fn dismiss_escape_window(
    caller: Webview,
    app: AppHandle,
    state: State<'_, ToolWebviewManager>,
) -> AppResult<()> {
    if super::http::response_window::is_response_window(caller.label()) {
        caller
            .window()
            .close()
            .map_err(|error| format!("failed to close HTTP response window: {error}"))?;
        return Ok(());
    }
    if let Some(tool_id) = ManagedToolId::from_webview_label(caller.label()) {
        let snapshot = state.snapshot(tool_id);
        if snapshot.placement == ToolWebviewPlacement::Detached {
            return return_detached_tool_to_main(&app, state.inner(), tool_id);
        }
    }
    caller
        .window()
        .hide()
        .map_err(|error| format!("failed to hide window: {error}"))?;
    Ok(())
}

#[tauri::command]
pub async fn dock_tool_webview(
    caller: Webview,
    app: AppHandle,
    state: State<'_, ToolWebviewManager>,
    tool_id: ManagedToolId,
    bounds: ToolWebviewBounds,
    visible: Option<bool>,
) -> AppResult<ToolWebviewSnapshot> {
    require_shell(&caller)?;
    dock_tool_webview_with_visibility(
        &app,
        state.inner(),
        tool_id,
        bounds,
        visible.unwrap_or(true),
    )
}

pub(crate) fn dock_tool_webview_owned(
    app: &AppHandle,
    state: &ToolWebviewManager,
    tool_id: ManagedToolId,
    bounds: ToolWebviewBounds,
) -> AppResult<ToolWebviewSnapshot> {
    dock_tool_webview_with_visibility(app, state, tool_id, bounds, true)
}

pub(crate) fn dock_tool_webview_with_visibility(
    app: &AppHandle,
    state: &ToolWebviewManager,
    tool_id: ManagedToolId,
    bounds: ToolWebviewBounds,
    visible: bool,
) -> AppResult<ToolWebviewSnapshot> {
    idle_cache::reserve_use(app, state, tool_id);
    let bounds = bounds.validate()?;
    let snapshot = state.snapshot(tool_id);
    if !snapshot.exists {
        return Err("tool WebView has not been created".into());
    }
    if snapshot.placement == ToolWebviewPlacement::Docked {
        let webview = tool_webview(app, tool_id)?;
        apply_docked_bounds(&webview, bounds)?;
        state.update_bounds(tool_id, bounds);
        return set_tool_webview_visible_owned(app, state, tool_id, visible);
    }

    let main = main_window(app)?;
    let webview = tool_webview(app, tool_id)?;
    let detached = app.get_window(tool_id.detached_window_label());
    if let Some(detached) = &detached {
        remember_detached_window(detached);
    }
    if !visible {
        webview.hide().map_err(|error| error.to_string())?;
    }
    webview
        .set_auto_resize(false)
        .map_err(|error| format!("failed to disable detached auto-resize: {error}"))?;
    webview
        .reparent(&main)
        .map_err(|error| format!("failed to dock tool WebView: {error}"))?;
    webview
        .set_zoom(super::desktop::workspace_zoom(app))
        .map_err(|error| error.to_string())?;
    apply_docked_bounds(&webview, bounds)?;
    if let Some(detached) = detached {
        detached
            .destroy()
            .map_err(|error| format!("failed to destroy detached tool window: {error}"))?;
    }

    state.record_reparent_operations(tool_id, 1);
    state.mark_docked(tool_id, bounds);
    let snapshot = set_tool_webview_visible_owned(app, state, tool_id, visible)?;
    publish_placement(app, tool_id, ToolWebviewPlacement::Docked);
    Ok(snapshot)
}

#[tauri::command]
pub async fn stress_tool_webview_reparent(
    caller: Webview,
    app: AppHandle,
    state: State<'_, ToolWebviewManager>,
    tool_id: ManagedToolId,
    bounds: ToolWebviewBounds,
    cycles: u32,
) -> AppResult<ToolWebviewSnapshot> {
    require_shell(&caller)?;
    stress_tool_webview_reparent_owned(&app, state.inner(), tool_id, bounds, cycles)
}

pub(crate) fn stress_tool_webview_reparent_owned(
    app: &AppHandle,
    state: &ToolWebviewManager,
    tool_id: ManagedToolId,
    bounds: ToolWebviewBounds,
    cycles: u32,
) -> AppResult<ToolWebviewSnapshot> {
    idle_cache::reserve_use(app, state, tool_id);
    let bounds = bounds.validate()?;
    if !(1..=500).contains(&cycles) {
        return Err("stress cycles must be between 1 and 500".into());
    }
    let before = state.snapshot(tool_id);
    if !before.exists {
        return Err("tool WebView has not been created".into());
    }

    let main = main_window(app)?;
    let detached = ensure_detached_window(app, tool_id)?;
    let webview = tool_webview(app, tool_id)?;

    if before.placement == ToolWebviewPlacement::Detached {
        webview
            .set_auto_resize(false)
            .map_err(|error| format!("failed to disable detached auto-resize: {error}"))?;
        webview
            .reparent(&main)
            .map_err(|error| format!("failed to prepare docked stress state: {error}"))?;
        apply_docked_bounds(&webview, bounds)?;
        state.record_reparent_operations(tool_id, 1);
    }

    for cycle in 0..cycles {
        #[cfg(target_os = "linux")]
        gtk_layout::prepare_detach(&webview)?;
        webview
            .reparent(&detached)
            .map_err(|error| format!("detach failed during stress cycle {}: {error}", cycle + 1))?;
        fill_window(&webview, &detached)?;
        webview.set_auto_resize(false).map_err(|error| {
            format!(
                "auto-resize reset failed during stress cycle {}: {error}",
                cycle + 1
            )
        })?;
        webview
            .reparent(&main)
            .map_err(|error| format!("dock failed during stress cycle {}: {error}", cycle + 1))?;
        apply_docked_bounds(&webview, bounds)?;
    }

    detached
        .destroy()
        .map_err(|error| format!("failed to destroy stress window: {error}"))?;
    state.record_reparent_operations(tool_id, cycles.saturating_mul(2));
    state.mark_docked(tool_id, bounds);
    set_tool_webview_visible_owned(app, state, tool_id, true)?;
    publish_placement(app, tool_id, ToolWebviewPlacement::Docked);
    state.finish_stress(
        tool_id,
        cycles,
        before.page_loads,
        before.session_id,
        before.state_digest,
    );
    webview
        .set_focus()
        .map_err(|error| format!("failed to focus tool WebView after stress: {error}"))?;
    Ok(state.snapshot(tool_id))
}

#[tauri::command]
pub async fn close_tool_webview(
    caller: Webview,
    app: AppHandle,
    state: State<'_, ToolWebviewManager>,
    tool_id: ManagedToolId,
) -> AppResult<ToolWebviewSnapshot> {
    require_shell(&caller)?;
    close_tool_webview_owned(&app, state.inner(), tool_id)
}

pub(crate) fn close_tool_webview_owned(
    app: &AppHandle,
    state: &ToolWebviewManager,
    tool_id: ManagedToolId,
) -> AppResult<ToolWebviewSnapshot> {
    idle_cache::reserve_use(app, state, tool_id);
    let detached = app.get_window(tool_id.detached_window_label());
    if let Some(detached) = &detached
        && state.snapshot(tool_id).placement == ToolWebviewPlacement::Detached
    {
        remember_detached_window(detached);
    }
    if let Some(webview) = app.get_webview(tool_id.webview_label()) {
        webview
            .close()
            .map_err(|error| format!("failed to close tool WebView: {error}"))?;
    }
    if tool_id == ManagedToolId::MessageBoard {
        state.mark_visible(tool_id, false);
    }
    release_tool_session_resources(app, tool_id);
    if let Some(detached) = detached {
        detached
            .destroy()
            .map_err(|error| format!("failed to destroy detached tool window: {error}"))?;
    }
    state.mark_closed(tool_id);
    publish_placement(app, tool_id, ToolWebviewPlacement::Closed);
    Ok(state.snapshot(tool_id))
}

fn release_tool_session_resources(app: &AppHandle, tool_id: ManagedToolId) {
    match tool_id {
        ManagedToolId::BatchRename => super::batch_rename::release_workspace(app),
        ManagedToolId::MessageBoard => super::native_desktop::end_message_board_presentation(app),
        ManagedToolId::QuickNote => app
            .state::<super::quick_note_files::QuickNoteWatch>()
            .stop(),
        ManagedToolId::Pdf => app
            .state::<super::pdf_files::PdfExportManager>()
            .close_workspace(tool_id.webview_label()),
        ManagedToolId::Image => app
            .state::<super::images::vectorization::ImageVectorizeJobs>()
            .close_workspace(tool_id.webview_label()),
        _ => (),
    }
}

#[tauri::command]
pub async fn report_tool_webview_session(
    caller: Webview,
    state: State<'_, ToolWebviewManager>,
    report: ToolSessionReport,
) -> AppResult<ToolWebviewSnapshot> {
    let tool_id = ManagedToolId::from_webview_label(caller.label())
        .ok_or_else(|| "session state can only be reported by an owned tool WebView".to_string())?;
    if report.session_id.trim().is_empty() || report.session_id.len() > 128 {
        return Err("invalid tool WebView session ID".into());
    }
    if report.state_digest.len() > 100_000 {
        return Err("tool WebView state digest is too large".into());
    }
    if report.state_summary.len() > 512 {
        return Err("tool WebView state summary is too large".into());
    }
    let restored = state.report_session(tool_id, report);
    let snapshot = state.snapshot(tool_id);
    if restored && snapshot.visible {
        caller.show().map_err(|error| error.to_string())?;
    }
    Ok(snapshot)
}

impl ManagedToolId {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Calculator => "calculator",
            Self::Color => "color",
            Self::Config => "config",
            Self::Cron => "cron",
            Self::Crypto => "crypto",
            Self::Host => "host",
            Self::Http => "http",
            Self::Image => "image",
            Self::Encode => "encode",
            Self::EditorLab => "editor-lab",
            Self::Json => "json",
            Self::MessageBoard => "message-board",
            Self::Network => "network",
            Self::Pdf => "pdf",
            Self::FilePreview => "file-preview",
            Self::BatchRename => "batch-rename",
            Self::Protobuf => "protobuf",
            Self::QuickNote => "quick-note",
            Self::Qrcode => "qrcode",
            Self::Reformat => "reformat",
            Self::Regex => "regex",
            Self::Runtime => "runtime",
            Self::Timestamp => "timestamp",
            Self::TextDiff => "text-diff",
            Self::Translation => "translation",
            Self::Ua => "ua",
            Self::Variables => "variables",
            Self::System => "system",
            Self::WebviewProbe => "webview-probe",
        }
    }

    pub(crate) fn webview_label(self) -> &'static str {
        match self {
            Self::Calculator => "tool-calculator",
            Self::Color => "tool-color",
            Self::Config => "tool-config",
            Self::Cron => "tool-cron",
            Self::Crypto => "tool-crypto",
            Self::Host => "tool-host",
            Self::Http => "tool-http",
            Self::Image => "tool-image",
            Self::Encode => "tool-encode",
            Self::EditorLab => "tool-editor-lab",
            Self::Json => "tool-json",
            Self::MessageBoard => "tool-message-board",
            Self::Network => "tool-network",
            Self::Pdf => "tool-pdf",
            Self::FilePreview => "tool-file-preview",
            Self::BatchRename => "tool-batch-rename",
            Self::Protobuf => "tool-protobuf",
            Self::QuickNote => "tool-quick-note",
            Self::Qrcode => "tool-qrcode",
            Self::Reformat => "tool-reformat",
            Self::Regex => "tool-regex",
            Self::Runtime => "tool-runtime",
            Self::Timestamp => "tool-timestamp",
            Self::TextDiff => "tool-text-diff",
            Self::Translation => "tool-translation",
            Self::Ua => "tool-ua",
            Self::Variables => "tool-variables",
            Self::System => "tool-system",
            Self::WebviewProbe => "p0-tool-probe",
        }
    }

    fn detached_window_label(self) -> &'static str {
        match self {
            Self::Calculator => "tool-detached-calculator",
            Self::Color => "tool-detached-color",
            Self::Config => "tool-detached-config",
            Self::Cron => "tool-detached-cron",
            Self::Crypto => "tool-detached-crypto",
            Self::Host => "tool-detached-host",
            Self::Http => "tool-detached-http",
            Self::Image => "tool-detached-image",
            Self::Encode => "tool-detached-encode",
            Self::EditorLab => "tool-detached-editor-lab",
            Self::Json => "tool-detached-json",
            Self::MessageBoard => "tool-detached-message-board",
            Self::Network => "tool-detached-network",
            Self::Pdf => "tool-detached-pdf",
            Self::FilePreview => "tool-detached-file-preview",
            Self::BatchRename => "tool-detached-batch-rename",
            Self::Protobuf => "tool-detached-protobuf",
            Self::QuickNote => "tool-detached-quick-note",
            Self::Qrcode => "tool-detached-qrcode",
            Self::Reformat => "tool-detached-reformat",
            Self::Regex => "tool-detached-regex",
            Self::Runtime => "tool-detached-runtime",
            Self::Timestamp => "tool-detached-timestamp",
            Self::TextDiff => "tool-detached-text-diff",
            Self::Translation => "tool-detached-translation",
            Self::Ua => "tool-detached-ua",
            Self::Variables => "tool-detached-variables",
            Self::System => "tool-detached-system",
            Self::WebviewProbe => "tool-detached-webview-probe",
        }
    }

    fn app_path(self) -> &'static str {
        match self {
            Self::Calculator => "index.html?surface=calculator",
            Self::Color => "index.html?surface=color",
            Self::Config => "index.html?surface=config",
            Self::Cron => "index.html?surface=cron",
            Self::Crypto => "index.html?surface=crypto",
            Self::Host => "index.html?surface=host",
            Self::Http => "index.html?surface=http",
            Self::Image => "index.html?surface=image",
            Self::Encode => "index.html?surface=encode",
            Self::EditorLab => "index.html?surface=editor-lab",
            Self::Json => "index.html?surface=json",
            Self::MessageBoard => "index.html?surface=message-board",
            Self::Network => "index.html?surface=network",
            Self::Pdf => "index.html?surface=pdf",
            Self::FilePreview => "index.html?surface=file-preview",
            Self::BatchRename => "index.html?surface=batch-rename",
            Self::Protobuf => "index.html?surface=protobuf",
            Self::QuickNote => "index.html?surface=quick-note",
            Self::Qrcode => "index.html?surface=qrcode",
            Self::Reformat => "index.html?surface=reformat",
            Self::Regex => "index.html?surface=regex",
            Self::Runtime => "index.html?surface=runtime",
            Self::Timestamp => "index.html?surface=timestamp",
            Self::TextDiff => "index.html?surface=text-diff",
            Self::Translation => "index.html?surface=translation",
            Self::Ua => "index.html?surface=ua",
            Self::Variables => "index.html?surface=variables",
            Self::System => "index.html?surface=system",
            Self::WebviewProbe => "index.html?surface=tool-probe",
        }
    }

    fn detached_window_title(self) -> &'static str {
        match self {
            Self::Calculator => "MooTool Calculator",
            Self::Color => "MooTool Color Palette",
            Self::Config => "MooTool YAML / Properties",
            Self::Cron => "MooTool Cron",
            Self::Crypto => "MooTool Crypto & Random",
            Self::Host => "MooTool Host",
            Self::Http => "MooTool HTTP Client",
            Self::Image => "MooTool Image Tools",
            Self::Encode => "MooTool Encode & Decode",
            Self::EditorLab => "MooTool CodeMirror Lab",
            Self::Json => "MooTool JSON",
            Self::MessageBoard => "MooTool Message Board",
            Self::Network => "MooTool Network & IP",
            Self::Pdf => "MooTool PDF",
            Self::FilePreview => "MooTool File Preview",
            Self::BatchRename => "MooTool Batch Rename",
            Self::Protobuf => "MooTool Protobuf",
            Self::QuickNote => "MooTool Quick Note",
            Self::Qrcode => "MooTool QR Code",
            Self::Reformat => "MooTool Reformat",
            Self::Regex => "MooTool Regex",
            Self::Runtime => "MooTool Code Runner",
            Self::Timestamp => "MooTool Time Convert",
            Self::TextDiff => "MooTool Text Diff",
            Self::Translation => "MooTool Translation",
            Self::Ua => "MooTool User-Agent Analyzer",
            Self::Variables => "MooTool Environment Variables",
            Self::System => "MooTool Hardware & System",
            Self::WebviewProbe => "MooTool WebView Reparent Probe",
        }
    }

    pub(crate) fn from_webview_label(label: &str) -> Option<Self> {
        match label {
            "tool-calculator" => Some(Self::Calculator),
            "tool-color" => Some(Self::Color),
            "tool-config" => Some(Self::Config),
            "tool-cron" => Some(Self::Cron),
            "tool-crypto" => Some(Self::Crypto),
            "tool-host" => Some(Self::Host),
            "tool-http" => Some(Self::Http),
            "tool-image" => Some(Self::Image),
            "tool-encode" => Some(Self::Encode),
            "tool-editor-lab" => Some(Self::EditorLab),
            "tool-json" => Some(Self::Json),
            "tool-message-board" => Some(Self::MessageBoard),
            "tool-network" => Some(Self::Network),
            "tool-pdf" => Some(Self::Pdf),
            "tool-file-preview" => Some(Self::FilePreview),
            "tool-batch-rename" => Some(Self::BatchRename),
            "tool-protobuf" => Some(Self::Protobuf),
            "tool-quick-note" => Some(Self::QuickNote),
            "tool-qrcode" => Some(Self::Qrcode),
            "tool-reformat" => Some(Self::Reformat),
            "tool-regex" => Some(Self::Regex),
            "tool-runtime" => Some(Self::Runtime),
            "tool-timestamp" => Some(Self::Timestamp),
            "tool-text-diff" => Some(Self::TextDiff),
            "tool-translation" => Some(Self::Translation),
            "tool-ua" => Some(Self::Ua),
            "tool-variables" => Some(Self::Variables),
            "tool-system" => Some(Self::System),
            "p0-tool-probe" => Some(Self::WebviewProbe),
            _ => None,
        }
    }
}

pub(crate) fn require_shell(caller: &Webview) -> Result<(), String> {
    if caller.label() == SHELL_WEBVIEW_LABEL {
        Ok(())
    } else {
        Err("this command is restricted to the main shell".into())
    }
}

fn main_window(app: &AppHandle) -> Result<tauri::Window, String> {
    app.get_window(MAIN_WINDOW_LABEL)
        .ok_or_else(|| "main window is not available".into())
}

fn tool_webview(app: &AppHandle, tool_id: ManagedToolId) -> Result<Webview, String> {
    app.get_webview(tool_id.webview_label())
        .ok_or_else(|| "tool WebView is not available".into())
}

fn detached_size_for_work_area(area: LogicalSize<f64>) -> LogicalSize<f64> {
    // Leave room for the OS window frame and title bar on compact displays.
    LogicalSize::new(
        (area.width - 32.0).clamp(DETACHED_MIN_WIDTH, 1100.0),
        (area.height - 64.0).clamp(DETACHED_MIN_HEIGHT, 760.0),
    )
}

pub(super) fn initial_detached_size(app: &AppHandle) -> LogicalSize<f64> {
    app.primary_monitor()
        .ok()
        .flatten()
        .map(|monitor| {
            detached_size_for_work_area(monitor.work_area().size.to_logical(monitor.scale_factor()))
        })
        .unwrap_or(LogicalSize::new(1100.0, 760.0))
}

#[test]
fn detached_size_accounts_for_work_area_and_minimum_dimensions() {
    for (width, height, expected) in [
        (1440.0, 900.0, (1100.0, 760.0)),
        (1024.0, 720.0, (992.0, 656.0)),
        (760.0, 540.0, (760.0, 560.0)),
    ] {
        let size = detached_size_for_work_area(LogicalSize::new(width, height));
        assert_eq!((size.width, size.height), expected);
    }
}

fn ensure_detached_window(
    app: &AppHandle,
    tool_id: ManagedToolId,
) -> Result<tauri::Window, String> {
    if let Some(window) = app.get_window(tool_id.detached_window_label()) {
        return Ok(window);
    }

    let size = initial_detached_size(app);
    let window = WindowBuilder::new(app, tool_id.detached_window_label())
        .title(tool_id.detached_window_title())
        .inner_size(size.width, size.height)
        .min_inner_size(DETACHED_MIN_WIDTH, DETACHED_MIN_HEIGHT)
        .center()
        .visible(false)
        .build()
        .map_err(|error| format!("failed to create detached tool window: {error}"))?;
    #[cfg(target_os = "macos")]
    super::window_material::initialize_detached(&window);
    if let Some(repository) = app.try_state::<WindowStateRepository>()
        && let Err(error) = repository.restore_window(
            &window,
            Some(LogicalSize::new(DETACHED_MIN_WIDTH, DETACHED_MIN_HEIGHT)),
        )
    {
        eprintln!("MooTool Next Tauri could not restore detached window state: {error}");
    }
    let app = app.clone();
    window.on_window_event(move |event| {
        if matches!(
            event,
            WindowEvent::Moved(_)
                | WindowEvent::Resized(_)
                | WindowEvent::ScaleFactorChanged { .. }
        ) && app
            .state::<ToolWebviewManager>()
            .snapshot(tool_id)
            .placement
            == ToolWebviewPlacement::Detached
            && let Some(window) = app.get_window(tool_id.detached_window_label())
        {
            remember_detached_window(&window);
        }
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                let state = app.state::<ToolWebviewManager>();
                if let Err(error) = return_detached_tool_to_main(&app, state.inner(), tool_id) {
                    eprintln!("Failed to return the detached tool window: {error:?}");
                }
            });
        }
    });
    Ok(window)
}

fn remember_detached_window(window: &tauri::Window) {
    if window.is_minimized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false) {
        return;
    }
    if let Some(repository) = window.app_handle().try_state::<WindowStateRepository>()
        && let Err(error) = repository.remember_window(window)
    {
        eprintln!("MooTool Next Tauri could not save detached window state: {error}");
    }
}

fn return_detached_tool_to_main(
    app: &AppHandle,
    state: &ToolWebviewManager,
    tool_id: ManagedToolId,
) -> AppResult<()> {
    if state.snapshot(tool_id).placement != ToolWebviewPlacement::Detached {
        return Ok(());
    }
    let bounds = state
        .stored_bounds(tool_id)
        .ok_or("Docked tool bounds are unavailable")?;
    dock_tool_webview_with_visibility(app, state, tool_id, bounds, false)?;
    super::desktop::show_main_window(app)?;
    Ok(())
}

fn fill_window(webview: &Webview, window: &tauri::Window) -> Result<(), String> {
    webview
        .set_position(LogicalPosition::new(0.0, 0.0))
        .map_err(|error| format!("failed to position detached tool WebView: {error}"))?;
    webview
        .set_size(
            window
                .inner_size()
                .map_err(|error| format!("failed to read detached tool window size: {error}"))?,
        )
        .map_err(|error| format!("failed to size detached tool WebView: {error}"))?;
    webview
        .set_auto_resize(true)
        .map_err(|error| format!("failed to enable detached auto-resize: {error}"))
}

// The shell reports CSS pixels. Scale both edges before rounding so adjacent
// native views share an edge, leaving the stored CSS bounds unchanged.
fn scaled_bounds(bounds: ToolWebviewBounds, zoom: f64) -> ToolWebviewBounds {
    let x = (bounds.x * zoom).round();
    let y = (bounds.y * zoom).round();
    ToolWebviewBounds {
        x,
        y,
        width: ((bounds.x + bounds.width) * zoom).round() - x,
        height: ((bounds.y + bounds.height) * zoom).round() - y,
    }
}

#[test]
fn zoomed_tool_bounds_preserve_the_workspace_edges() {
    let bounds = ToolWebviewBounds {
        x: 247.0,
        y: 42.0,
        width: 642.0,
        height: 432.0,
    };
    assert_eq!(scaled_bounds(bounds, 1.0), bounds);
    let scaled = scaled_bounds(bounds, 1.2);
    assert_eq!((scaled.x, scaled.y), (296.0, 50.0));
    assert_eq!((scaled.width, scaled.height), (771.0, 519.0));
}

fn apply_docked_bounds(webview: &Webview, bounds: ToolWebviewBounds) -> Result<(), String> {
    let bounds = scaled_bounds(bounds, super::desktop::workspace_zoom(webview.app_handle()));
    webview
        .set_auto_resize(false)
        .map_err(|error| format!("failed to disable docked auto-resize: {error}"))?;
    #[cfg(target_os = "linux")]
    gtk_layout::dock(webview, bounds)?;
    webview
        .set_position(LogicalPosition::new(bounds.x, bounds.y))
        .map_err(|error| format!("failed to position docked tool WebView: {error}"))?;
    webview
        .set_size(LogicalSize::new(bounds.width, bounds.height))
        .map_err(|error| format!("failed to size docked tool WebView: {error}"))
}

#[test]
fn drag_regions_work_in_the_shell_and_docked_and_detached_tools() {
    let mut context = crate::app_context();
    let authority = context.runtime_authority_mut();
    let check = |window: &str, webview: &str| {
        for command in [
            "plugin:window|start_dragging",
            "plugin:window|internal_toggle_maximize",
        ] {
            assert!(
                authority
                    .resolve_access(command, window, webview, &tauri::ipc::Origin::Local)
                    .is_some(),
                "{command} denied for {webview} in {window}"
            );
        }
    };
    check(MAIN_WINDOW_LABEL, SHELL_WEBVIEW_LABEL);
    for tool in PRODUCT_TOOLS {
        check(MAIN_WINDOW_LABEL, tool.webview_label());
        check(tool.detached_window_label(), tool.webview_label());
    }
}
