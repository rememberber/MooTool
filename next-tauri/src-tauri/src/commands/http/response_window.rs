use std::{
    collections::HashMap,
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
};

use tauri::{AppHandle, Webview, WebviewUrl, WebviewWindowBuilder, webview::NewWindowResponse};

use crate::contracts::{error::AppResult, network::HttpResponseData};

const PREFIX: &str = "http-response-";

#[derive(Default)]
pub(crate) struct HttpResponseWindows {
    next_id: AtomicU64,
    snapshots: Mutex<HashMap<String, HttpResponseData>>,
}

impl HttpResponseWindows {
    fn insert(&self, response: HttpResponseData) -> Result<String, String> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let label = format!("{PREFIX}{id}");
        self.snapshots
            .lock()
            .map_err(|_| "HTTP response windows are unavailable")?
            .insert(label.clone(), response);
        Ok(label)
    }

    pub(crate) fn snapshot(&self, label: &str) -> Result<Option<HttpResponseData>, String> {
        Ok(self
            .snapshots
            .lock()
            .map_err(|_| "HTTP response windows are unavailable")?
            .get(label)
            .cloned())
    }

    pub(crate) fn remove(&self, label: &str) {
        if let Ok(mut snapshots) = self.snapshots.lock() {
            snapshots.remove(label);
        }
    }
}

pub(crate) fn is_response_window(label: &str) -> bool {
    label.starts_with(PREFIX)
}

#[tauri::command]
pub(crate) async fn open_http_response_window(
    app: AppHandle,
    windows: tauri::State<'_, HttpResponseWindows>,
    response: HttpResponseData,
) -> AppResult<()> {
    let label = windows.insert(response)?;
    let result = WebviewWindowBuilder::new(
        &app,
        &label,
        WebviewUrl::App("index.html?surface=http-response".into()),
    )
    .title("HTTP Response")
    .inner_size(1000.0, 760.0)
    .min_inner_size(560.0, 400.0)
    .center()
    .on_new_window(|_, _| NewWindowResponse::Deny)
    .build();
    if let Err(error) = result {
        windows.remove(&label);
        return Err(format!("failed to open HTTP response window: {error}").into());
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn get_http_response_snapshot(
    caller: Webview,
    windows: tauri::State<'_, HttpResponseWindows>,
) -> AppResult<Option<HttpResponseData>> {
    Ok(windows.snapshot(caller.label())?)
}
