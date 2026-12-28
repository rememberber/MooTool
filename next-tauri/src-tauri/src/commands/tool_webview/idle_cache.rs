use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, EventTarget, Manager, State, Webview, ipc::Invoke};

use crate::{
    contracts::{error::AppResult, tool_webview::ManagedToolId},
    repositories::window_state::WindowStateRepository,
    state::{CacheProbe, ToolWebviewManager},
};

const PROBE_EVENT: &str = "mootool://tool-cache-probe";
const CANCEL_EVENT: &str = "mootool://tool-cache-cancel";

pub(crate) fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(2)).await;
            sweep(&app);
        }
    });
}

fn workspace_active(app: &AppHandle) -> Option<String> {
    Some(
        app.state::<WindowStateRepository>()
            .active_tool_id()
            .ok()?
            .unwrap_or_else(|| "home".into()),
    )
}

pub(super) fn sweep(app: &AppHandle) {
    let Some(active) = workspace_active(app) else {
        return;
    };
    for probe in app
        .state::<ToolWebviewManager>()
        .cache_probes(Instant::now(), &active)
    {
        let _ = app.emit_to(
            EventTarget::webview(probe.tool.webview_label()),
            PROBE_EVENT,
            serde_json::json!({ "instance": probe.instance, "token": probe.token }),
        );
    }
}

fn cancel(app: &AppHandle, tool: ManagedToolId, token: Option<u64>) {
    if let Some(token) = token {
        let _ = app.emit_to(
            EventTarget::webview(tool.webview_label()),
            CANCEL_EVENT,
            token,
        );
    }
}

pub(super) fn reserve_use(app: &AppHandle, state: &ToolWebviewManager, tool: ManagedToolId) {
    cancel(app, tool, state.reserve_cache_use(tool));
}

pub(crate) fn protect_tool(app: &AppHandle, tool: ManagedToolId) {
    cancel(
        app,
        tool,
        app.state::<ToolWebviewManager>().protect_cache(tool, None),
    );
}

fn own_tool(caller: &Webview) -> AppResult<ManagedToolId> {
    let tool =
        ManagedToolId::from_webview_label(caller.label()).ok_or("expected managed tool WebView")?;
    if !super::PRODUCT_TOOLS.contains(&tool) {
        return Err("expected a product tool WebView".into());
    }
    Ok(tool)
}

#[tauri::command]
pub fn register_tool_cache_guard(
    caller: Webview,
    state: State<'_, ToolWebviewManager>,
    instance: u64,
) -> AppResult<()> {
    let tool = own_tool(&caller)?;
    if !state.register_cache_guard(tool, instance) {
        return Err("tool cache guard belongs to a retired renderer".into());
    }
    Ok(())
}

#[tauri::command]
pub fn protect_tool_cache(
    caller: Webview,
    app: AppHandle,
    state: State<'_, ToolWebviewManager>,
    instance: u64,
) -> AppResult<()> {
    let tool = own_tool(&caller)?;
    if state.instance(tool) != Some(instance) {
        return Err("tool cache guard belongs to a retired renderer".into());
    }
    cancel(&app, tool, state.protect_cache(tool, Some(instance)));
    Ok(())
}

#[tauri::command]
pub async fn acknowledge_tool_cache(
    caller: Webview,
    app: AppHandle,
    state: State<'_, ToolWebviewManager>,
    instance: u64,
    token: u64,
    result: String,
) -> AppResult<()> {
    let tool = own_tool(&caller)?;
    let Some(active) = workspace_active(&app) else {
        cancel(&app, tool, Some(token));
        return Ok(());
    };
    let probe = CacheProbe {
        tool,
        instance,
        token,
    };
    // The guard has frozen subsequent IPC before 'clean'. Never close a
    // detached native window; only the exact hidden owned child is removed.
    match state.finish_cache_probe(probe, &result, &active, Instant::now(), || {
        if app.get_window(tool.detached_window_label()).is_some() {
            return Err("tool became detached".into());
        }
        caller.close().map_err(|error| error.to_string())
    }) {
        Ok(true) => {
            // A clean probe cannot own selected files, a transfer or a job:
            // every such native command protects before dispatch. Do not run
            // owner-label cleanup here, which could target a newly opened view.
            super::publish_placement(
                &app,
                tool,
                crate::contracts::tool_webview::ToolWebviewPlacement::Closed,
            );
        }
        _ => cancel(&app, tool, Some(token)),
    }
    Ok(())
}

// Native defense in depth. Any new/mutating command is retained before it is
// dispatched. The frontend guard additionally tracks pending read-only IPC.
// No request body or user data is inspected or logged.
pub(crate) fn protect_unknown_command(invocation: &Invoke) {
    let command = invocation.message.command();
    if matches!(
        command,
        "register_tool_cache_guard"
            | "protect_tool_cache"
            | "acknowledge_tool_cache"
            | "get_settings"
            | "update_settings"
            | "get_local_data_workspace"
            | "get_window_material_status"
            | "get_tool_webview_snapshot"
            | "report_tool_webview_session"
            | "set_own_tool_window_title"
            | "get_runtime_info"
            | "get_tool_draft"
            | "save_tool_draft"
            | "list_tool_favorites"
            | "list_favorite_folders"
            | "list_named_favorites"
            | "list_func_history"
            | "list_saved_http_requests"
            | "list_http_request_history"
            | "get_proxy_credential_status"
            | "get_http_storage_status"
            | "list_http_environments"
            | "list_http_profiles"
            | "read_runtime_process"
            | "list_translation_words"
            | "list_translation_history"
            | "get_deepl_credential_status"
            | "list_host_profiles"
            | "read_system_hosts"
            | "list_board_messages"
            | "list_image_assets"
            | "read_image_asset"
            | "image_text_recognition_status"
            | "get_screen_capture_shortcut"
            | "take_pending_screen_color"
            | "get_display_sleep_status"
            | "get_batch_rename_status"
            | "get_batch_rename_presets"
            | "list_network_interfaces"
            | "read_network_interface_report"
            | "get_system_snapshot"
            | "get_environment_variables"
            | "read_persistent_environment"
            | "get_environment_snapshot"
            | "detect_code_runtimes"
            | "match_java_regex"
            | "cancel_java_regex"
            | "take_tool_destination"
            | "take_tool_operation_restore"
    ) {
        return;
    }
    let caller = invocation.message.webview_ref();
    if let Ok(tool) = own_tool(caller) {
        protect_tool(caller.app_handle(), tool);
    }
}
