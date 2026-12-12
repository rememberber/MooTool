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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn response_windows_keep_saved_panes_separate_from_live_headers() {
        let mut payload = serde_json::json!({
            "status": 200, "statusText": "OK", "finalUrl": "https://example.test",
            "headers": [["Set-Cookie", "item=one"]], "bodyText": "sample", "bodyBase64": "",
            "contentType": "text/plain", "sizeBytes": 6, "truncated": false, "durationMs": 10
        });
        let windows = HttpResponseWindows::default();
        let live = windows
            .insert(serde_json::from_value(payload.clone()).unwrap())
            .unwrap();
        payload["responseHeaders"] = "X-Example:  first".into();
        payload["responseCookies"] = "item=two".into();
        let saved = windows
            .insert(serde_json::from_value(payload.clone()).unwrap())
            .unwrap();
        assert_eq!(
            serde_json::to_value(windows.snapshot(&saved).unwrap()).unwrap(),
            payload
        );
        let original = serde_json::to_value(windows.snapshot(&live).unwrap()).unwrap();
        assert!(original.get("responseCookies").is_none());
        assert_eq!(original["headers"][0][1], "item=one");
    }
}
