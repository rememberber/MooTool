use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, State, Webview};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

use crate::{
    contracts::{
        error::AppResult,
        settings::AppLanguage,
        tool_webview::{ManagedToolId, ToolWebviewPlacement, ToolWebviewSnapshot},
    },
    repositories::settings::SettingsRepository,
    state::{RendererExitAction, ToolWebviewManager},
};

use super::{PRODUCT_TOOLS, release_tool_session_resources, require_shell, tool_webview};

const RECOVERY_TIMEOUT: Duration = Duration::from_secs(15);

#[cfg(target_os = "macos")]
pub fn web_content_terminated(webview: &Webview) {
    let app = webview.app_handle();
    if let Some(tool_id) = ManagedToolId::from_webview_label(webview.label())
        && PRODUCT_TOOLS.contains(&tool_id)
        && let Some(instance) = app.state::<ToolWebviewManager>().instance(tool_id)
    {
        queue_renderer_exit(app.clone(), tool_id, instance);
    } else {
        // Preserve the platform runtime's default reload for shell and auxiliary WebViews.
        let webview = webview.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(error) = webview.reload() {
                tracing::warn!(%error, "Could not reload the application WebView");
            }
        });
    }
}

#[cfg(any(target_os = "windows", target_os = "linux"))]
pub(super) fn attach_process_listener(webview: &Webview, tool_id: ManagedToolId, instance: u64) {
    let app = webview.app_handle().clone();
    let result = webview.with_webview(move |native| {
        #[cfg(target_os = "linux")]
        {
            use webkit2gtk::WebViewExt;
            native.inner().connect_web_process_terminated(move |_, _| {
                queue_renderer_exit(app.clone(), tool_id, instance);
            });
        }
        #[cfg(target_os = "windows")]
        {
            use webview2_com::{
                ProcessFailedEventHandler,
                Microsoft::Web::WebView2::Win32::{COREWEBVIEW2_PROCESS_FAILED_KIND, COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED},
            };

            // `with_webview` runs on the thread that owns this WebView2 controller.
            let attached = unsafe {
                native.controller().CoreWebView2().and_then(|core| {
                    let handler = ProcessFailedEventHandler::create(Box::new(move |_, args| {
                        if let Some(args) = args {
                            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
                            args.ProcessFailedKind(&mut kind)?;
                            if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED {
                                queue_renderer_exit(app.clone(), tool_id, instance);
                            }
                        }
                        Ok(())
                    }));
                    let mut token = 0;
                    core.add_ProcessFailed(&handler, &mut token)
                })
            };
            if let Err(error) = attached {
                tracing::warn!(%error, ?tool_id, "Could not attach the WebView2 renderer exit listener");
            }
        }
    });
    if let Err(error) = result {
        tracing::warn!(%error, ?tool_id, "Could not access the tool WebView for renderer recovery");
    }
}

pub(crate) fn queue_renderer_exit(app: AppHandle, tool_id: ManagedToolId, instance: u64) {
    tauri::async_runtime::spawn(async move {
        let state = app.state::<ToolWebviewManager>();
        let Some(action) = state.renderer_exited(tool_id, instance, Instant::now()) else {
            return;
        };
        tracing::warn!(?tool_id, ?action, "Tool renderer exited");
        release_tool_session_resources(&app, tool_id);
        if let Ok(webview) = tool_webview(&app, tool_id)
            && let Err(error) = webview.hide()
        {
            tracing::warn!(%error, ?tool_id, "Could not hide the interrupted tool WebView");
        }
        match action {
            RendererExitAction::Reload(attempt) => {
                let _ = reload_renderer(&app, tool_id, attempt);
            }
            RendererExitAction::AwaitRetry => show_detached_retry(&app, tool_id),
        }
    });
}

#[tauri::command]
pub async fn retry_tool_renderer(
    caller: Webview,
    app: AppHandle,
    state: State<'_, ToolWebviewManager>,
    tool_id: ManagedToolId,
) -> AppResult<ToolWebviewSnapshot> {
    require_shell(&caller)?;
    retry_renderer(&app, tool_id)?;
    Ok(state.snapshot(tool_id))
}

pub(crate) fn retry_renderer(app: &AppHandle, tool_id: ManagedToolId) -> AppResult<()> {
    if let Some(attempt) = app.state::<ToolWebviewManager>().retry_renderer(tool_id) {
        reload_renderer(app, tool_id, attempt)?;
    }
    Ok(())
}

fn reload_renderer(app: &AppHandle, tool_id: ManagedToolId, attempt: u64) -> AppResult<()> {
    let result = tool_webview(app, tool_id)
        .and_then(|webview| webview.reload().map_err(|error| error.to_string()));
    if let Err(error) = result {
        tracing::warn!(%error, ?tool_id, "Could not reload the tool WebView");
        fail_recovery(app, tool_id, attempt);
        return Err(error.into());
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(RECOVERY_TIMEOUT).await;
        fail_recovery(&app, tool_id, attempt);
    });
    Ok(())
}

fn fail_recovery(app: &AppHandle, tool_id: ManagedToolId, attempt: u64) {
    if app
        .state::<ToolWebviewManager>()
        .fail_renderer_recovery(tool_id, attempt)
    {
        show_detached_retry(app, tool_id);
    }
}

fn show_detached_retry(app: &AppHandle, tool_id: ManagedToolId) {
    if app
        .state::<ToolWebviewManager>()
        .snapshot(tool_id)
        .placement
        != ToolWebviewPlacement::Detached
    {
        return;
    }
    let Some(window) = app.get_window(tool_id.detached_window_label()) else {
        return;
    };
    let (message, reload, close) = match app
        .state::<SettingsRepository>()
        .snapshot()
        .general
        .language
    {
        AppLanguage::SimplifiedChinese => (
            "工具已中断。重新加载后可继续使用已保存的内容。",
            "重新加载",
            "稍后",
        ),
        AppLanguage::English => (
            "The tool was interrupted. Reload to continue with your saved work.",
            "Reload",
            "Later",
        ),
        AppLanguage::Japanese => (
            "ツールが中断しました。再読み込みすると保存済みの内容から続けられます。",
            "再読み込み",
            "後で",
        ),
    };
    let app = app.clone();
    app.dialog()
        .message(message)
        .title("MooTool")
        .parent(&window)
        .kind(MessageDialogKind::Error)
        .buttons(MessageDialogButtons::OkCancelCustom(
            reload.into(),
            close.into(),
        ))
        .show(move |reload| {
            if reload {
                tauri::async_runtime::spawn(async move {
                    let _ = retry_renderer(&app, tool_id);
                });
            }
        });
}
