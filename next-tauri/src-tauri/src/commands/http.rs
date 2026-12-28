use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use futures_util::StreamExt;
use reqwest::{
    Method, Url,
    header::{
        ACCEPT_ENCODING, CONTENT_ENCODING, CONTENT_TYPE, COOKIE, HeaderMap, HeaderName,
        HeaderValue, SET_COOKIE,
    },
    redirect::Policy,
};
use tauri::{Emitter, Manager, ipc::Channel};
use tokio::sync::Notify;

use crate::contracts::{
    error::AppResult,
    network::{
        HttpProgressEvent, HttpRequestHistory, HttpRequestSpec, HttpResponseData,
        SaveHttpRequestInput, SavedHttpRequest,
    },
    settings::NetworkSettings,
};
use crate::repositories::{local_data::LocalDataRepository, settings::SettingsRepository};

mod compression;
pub(crate) mod response_window;
pub(crate) mod workspace;

const MAX_RESPONSE_BYTES: usize = 10 * 1024 * 1024;

#[derive(Default)]
pub struct HttpRequestManager {
    active: Mutex<HashMap<String, Arc<Notify>>>,
}

impl HttpRequestManager {
    fn register(&self, request_id: &str) -> Result<Arc<Notify>, String> {
        if request_id.is_empty() || request_id.len() > 128 {
            return Err("invalid HTTP request ID".into());
        }
        let mut active = self
            .active
            .lock()
            .map_err(|_| "HTTP manager state poisoned")?;
        if active.contains_key(request_id) {
            return Err("HTTP request ID is already active".into());
        }
        let notify = Arc::new(Notify::new());
        active.insert(request_id.into(), notify.clone());
        Ok(notify)
    }

    fn finish(&self, request_id: &str) {
        if let Ok(mut active) = self.active.lock() {
            active.remove(request_id);
        }
    }

    fn cancel(&self, request_id: &str) -> bool {
        let notify = self
            .active
            .lock()
            .ok()
            .and_then(|active| active.get(request_id).cloned());
        if let Some(notify) = notify {
            // `notify_one` stores a permit when cancellation races the first
            // `notified()` poll, so an immediately cancelled request cannot
            // accidentally continue to the network.
            notify.notify_one();
            true
        } else {
            false
        }
    }
}

#[tauri::command]
pub async fn execute_http_request(
    webview: tauri::Webview,
    manager: tauri::State<'_, HttpRequestManager>,
    repository: tauri::State<'_, LocalDataRepository>,
    settings: tauri::State<'_, SettingsRepository>,
    request: HttpRequestSpec,
    progress: Channel<HttpProgressEvent>,
    workspace: Option<String>,
) -> AppResult<HttpResponseData> {
    workspace::check_view(&webview)?;
    let app = webview.app_handle().clone();
    let current = repository.workspace()?;
    if workspace.is_some_and(|key| key != current.key) {
        return Err("The active database changed. Reopen this request.".into());
    }
    let repository = repository.for_workspace(Some(current.key));
    let mut request = request;
    // Reject oversized drafts before they can be written into history.
    request.normalize()?;
    let snapshot = settings.snapshot();
    let private = request.private_mode || snapshot.privacy.private_mode;
    let settings_revision = snapshot.revision;
    let persist = settings.allows_automatic_persistence();
    let resolved = workspace::resolve_request(&repository, &request)?;
    let notify = manager.register(&request.request_id)?;
    let response = run_exchange(&resolved, notify, progress, settings.snapshot().network).await;
    manager.finish(&request.request_id);
    if private || !persist || settings_revision != settings.snapshot().revision {
        return Ok(response);
    }
    if let Err(error) = settings.with_automatic_persistence_at_revision(settings_revision, || {
        repository.record_http_history(&resolved, &response)
    }) {
        tracing::warn!(error = %error, "HTTP request completed but history could not be saved");
    } else if let Err(error) = app.emit("mootool://local-data-changed", "http-history") {
        tracing::warn!(error = %error, "HTTP history saved but synchronization event failed");
    }
    Ok(response)
}

#[tauri::command]
pub fn cancel_http_request(
    webview: tauri::Webview,
    manager: tauri::State<'_, HttpRequestManager>,
    request_id: String,
) -> bool {
    workspace::check_view(&webview).is_ok() && manager.cancel(&request_id)
}

#[tauri::command]
pub fn list_saved_http_requests(
    webview: tauri::Webview,
    repository: tauri::State<'_, LocalDataRepository>,
    query: String,
    workspace: Option<String>,
) -> AppResult<Vec<SavedHttpRequest>> {
    workspace::check_view(&webview)?;
    let repository = repository.for_workspace(workspace);
    workspace::load_saved(&repository, &query).map_err(Into::into)
}

#[tauri::command]
pub fn save_http_request(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    repository: tauri::State<'_, LocalDataRepository>,
    item: SaveHttpRequestInput,
    workspace: Option<String>,
) -> AppResult<SavedHttpRequest> {
    workspace::check_view(&webview)?;
    let repository = repository.for_workspace(workspace);
    let saved = workspace::save_request(&repository, item)?;
    let _ = app.emit("mootool://local-data-changed", "http-saved");
    Ok(saved)
}

#[tauri::command]
pub fn delete_saved_http_request(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    repository: tauri::State<'_, LocalDataRepository>,
    id: i64,
    workspace: Option<String>,
) -> AppResult<bool> {
    workspace::check_view(&webview)?;
    let repository = repository.for_workspace(workspace);
    let deleted = repository.delete_http_request(id)?;
    if deleted {
        let _ = app.emit("mootool://local-data-changed", "http-saved");
    }
    Ok(deleted)
}

#[tauri::command]
pub fn list_http_request_history(
    webview: tauri::Webview,
    repository: tauri::State<'_, LocalDataRepository>,
    query: String,
    workspace: Option<String>,
) -> AppResult<Vec<HttpRequestHistory>> {
    workspace::check_view(&webview)?;
    let repository = repository.for_workspace(workspace);
    Ok(repository.list_http_history(&query)?)
}

#[tauri::command]
pub fn delete_http_request_history(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    repository: tauri::State<'_, LocalDataRepository>,
    id: i64,
    workspace: Option<String>,
) -> AppResult<bool> {
    workspace::check_view(&webview)?;
    let repository = repository.for_workspace(workspace);
    let deleted = repository.delete_http_history(id)?;
    if deleted {
        let _ = app.emit("mootool://local-data-changed", "http-history");
    }
    Ok(deleted)
}

#[tauri::command]
pub fn clear_http_request_history(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    repository: tauri::State<'_, LocalDataRepository>,
    workspace: Option<String>,
) -> AppResult<usize> {
    workspace::check_view(&webview)?;
    let repository = repository.for_workspace(workspace);
    let deleted = repository.clear_http_history()?;
    if deleted > 0 {
        let _ = app.emit("mootool://local-data-changed", "http-history");
    }
    Ok(deleted)
}

async fn run_exchange(
    request: &HttpRequestSpec,
    cancelled: Arc<Notify>,
    progress: Channel<HttpProgressEvent>,
    network: NetworkSettings,
) -> HttpResponseData {
    let started = Instant::now();
    let timeout = Duration::from_millis(request.timeout_ms);
    let result = tokio::select! {
        biased;
        _ = cancelled.notified() => Err("ABORTED".into()),
        _ = tokio::time::sleep(timeout) => Err("TIMEOUT".into()),
        result = execute(request, progress, network, timeout) => result,
    };
    let duration = started.elapsed().as_millis();
    match result {
        Ok(mut response) => {
            response.duration_ms = duration;
            response
        }
        Err(message) => http_failure(&request.url, &message, duration),
    }
}

async fn execute(
    request: &HttpRequestSpec,
    progress: Channel<HttpProgressEvent>,
    network: NetworkSettings,
    timeout: Duration,
) -> Result<HttpResponseData, String> {
    let prepared = prepare_http_exchange(request)?;
    let headers = request_headers(request, prepared.content_type.as_deref())?;
    let mut client_builder = reqwest::Client::builder()
        .redirect(if request.follow_redirects {
            Policy::limited(20)
        } else {
            Policy::none()
        })
        .connect_timeout(timeout);
    if !network.proxy_enabled {
        client_builder = client_builder.no_proxy();
    } else {
        client_builder =
            client_builder.proxy(super::network_proxy::configured_proxy(&network).await?);
    }
    let client = client_builder
        .build()
        .map_err(|error| format!("failed to create HTTP client: {error}"))?;
    let method = Method::from_bytes(request.method.as_bytes())
        .map_err(|_| "invalid HTTP method".to_string())?;
    let mut builder = client.request(method, prepared.url).headers(headers);
    if let Some(body) = prepared.body {
        builder = builder.body(body);
    }
    let _ = progress.send(HttpProgressEvent::Started);
    let response = builder.send().await.map_err(transport_error)?;
    let status = response.status().as_u16();
    let status_text = match response.extensions().get::<hyper::ext::ReasonPhrase>() {
        Some(reason) => String::from_utf8_lossy(reason.as_bytes()).into_owned(),
        None => response
            .status()
            .canonical_reason()
            .unwrap_or("")
            .to_string(),
    };
    let final_url = response.url().to_string();
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_string();
    let headers = response_headers(response.headers());
    let coding = response
        .headers()
        .get(CONTENT_ENCODING)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_owned();
    let _ = progress.send(HttpProgressEvent::Headers { status });
    if let Some(length) = response.content_length()
        && length > MAX_RESPONSE_BYTES as u64
    {
        return Err("RESPONSE_TOO_LARGE".into());
    }
    let mut bytes = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(transport_error)?;
        let remaining = MAX_RESPONSE_BYTES.saturating_sub(bytes.len());
        if chunk.len() > remaining {
            return Err("RESPONSE_TOO_LARGE".into());
        }
        bytes.extend_from_slice(&chunk);
        let _ = progress.send(HttpProgressEvent::Download {
            received_bytes: bytes.len(),
        });
    }
    let bytes = compression::decode(bytes, coding).await?;
    let text = decode_http_body(&bytes, &content_type)?;
    Ok(HttpResponseData {
        status,
        final_url,
        headers,
        body_text: pretty_json(&text),
        body_base64: String::new(),
        content_type,
        size_bytes: bytes.len(),
        truncated: false,
        duration_ms: 0,
        status_text,
        response_headers: None,
        response_cookies: None,
    })
}

fn transport_error(error: reqwest::Error) -> String {
    if error.is_timeout() {
        "TIMEOUT"
    } else {
        "NETWORK"
    }
    .into()
}

fn request_headers(
    request: &HttpRequestSpec,
    content_type: Option<&str>,
) -> Result<HeaderMap, String> {
    let mut headers = HeaderMap::new();
    for header in request
        .headers
        .iter()
        .filter(|h| h.enabled && !h.name.trim().is_empty())
    {
        let name = HeaderName::from_bytes(header.name.trim().as_bytes())
            .map_err(|_| "invalid HTTP header name")?;
        let value = HeaderValue::from_str(header.value.trim_matches([' ', '\t']))
            .map_err(|_| "invalid HTTP header value")?;
        headers.insert(name, value);
    }
    let cookies = request
        .cookies
        .iter()
        .filter(|cookie| cookie.enabled && !cookie.name.trim().is_empty())
        .map(|cookie| format!("{}={}", cookie.name.trim(), cookie.value))
        .collect::<Vec<_>>()
        .join("; ");
    if !cookies.is_empty() {
        headers.insert(
            COOKIE,
            HeaderValue::from_str(&cookies).map_err(|_| "invalid HTTP cookie")?,
        );
    }
    if !headers.contains_key(CONTENT_TYPE)
        && let Some(content_type) = content_type
    {
        headers.insert(
            CONTENT_TYPE,
            HeaderValue::from_str(content_type).map_err(|_| "invalid HTTP body content type")?,
        );
    }
    let encodings = if request
        .url
        .trim_start()
        .to_ascii_lowercase()
        .starts_with("https://")
    {
        "br, gzip, deflate"
    } else {
        "gzip, deflate"
    };
    headers
        .entry(ACCEPT_ENCODING)
        .or_insert(HeaderValue::from_static(encodings));
    Ok(headers)
}

// Fetch iterates headers in name order and coalesces repeated values,
// except for Set-Cookie, where each line must remain independent.
fn response_headers(headers: &HeaderMap) -> Vec<(String, String)> {
    let mut names: Vec<_> = headers.keys().collect();
    names.sort_unstable_by_key(|name| name.as_str());
    let mut result = Vec::new();
    for name in names {
        let values = headers.get_all(name).iter().map(|value| {
            value
                .as_bytes()
                .iter()
                .copied()
                .map(char::from)
                .collect::<String>()
        });
        if name == SET_COOKIE {
            result.extend(values.map(|value| (name.to_string(), value)));
        } else {
            result.push((name.to_string(), values.collect::<Vec<_>>().join(", ")));
        }
    }
    result
}

fn decode_http_body(bytes: &[u8], content_type: &str) -> Result<String, String> {
    let label = content_type_charset(content_type).unwrap_or_else(|| "utf-8".to_string());
    let encoding = encoding_rs::Encoding::for_label(label.as_bytes())
        .ok_or_else(|| format!("Invalid charset: {label}"))?;
    Ok(encoding.decode(bytes).0.into_owned())
}

fn content_type_charset(content_type: &str) -> Option<String> {
    let lower = content_type.to_ascii_lowercase();
    let start = lower.find("charset=")? + "charset=".len();
    let rest = content_type[start..].trim();
    let end = rest.find(';').unwrap_or(rest.len());
    let label = rest[..end]
        .trim()
        .trim_matches(|character| character == '"' || character == '\'');
    if label.is_empty() {
        None
    } else {
        Some(label.to_string())
    }
}

fn classify_http_failure(message: &str) -> &'static str {
    if message.contains("RESPONSE_TOO_LARGE") {
        "RESPONSE_TOO_LARGE"
    } else if message.contains("TIMEOUT") || message.to_ascii_lowercase().contains("timed out") {
        "TIMEOUT"
    } else if message.contains("ABORTED") || message.to_ascii_lowercase().contains("cancel") {
        "ABORTED"
    } else if message.contains("invalid HTTP")
        || message.contains("Invalid proxy")
        || message.contains("Invalid charset")
        || message.contains("HTTP URL must")
        || message.contains("Unsupported")
    {
        "INVALID_REQUEST"
    } else {
        "NETWORK"
    }
}

fn http_failure(url: &str, message: &str, duration_ms: u128) -> HttpResponseData {
    HttpResponseData {
        status: 0,
        final_url: url.to_string(),
        headers: Vec::new(),
        body_text: String::new(),
        body_base64: String::new(),
        content_type: String::new(),
        size_bytes: 0,
        truncated: false,
        duration_ms,
        status_text: classify_http_failure(message).to_string(),
        response_headers: None,
        response_cookies: None,
    }
}

fn pretty_json(value: &str) -> String {
    match serde_json::from_str::<serde_json::Value>(value) {
        Ok(parsed) => serde_json::to_string_pretty(&parsed).unwrap_or_else(|_| value.to_string()),
        Err(_) => value.to_string(),
    }
}

struct PreparedHttpExchange {
    url: Url,
    body: Option<String>,
    content_type: Option<String>,
}

fn normalize_http_url(value: &str) -> String {
    let trimmed = value.trim();
    if trimmed
        .split_once("://")
        .is_some_and(|(scheme, _)| !scheme.contains(['/', '?', '#']))
    {
        trimmed.to_string()
    } else {
        format!("http://{trimmed}")
    }
}

fn prepare_http_exchange(request: &HttpRequestSpec) -> Result<PreparedHttpExchange, String> {
    let mut url = Url::parse(&normalize_http_url(&request.url))
        .map_err(|error| format!("invalid HTTP URL: {error}"))?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err("HTTP URL must use http/https and include a host".into());
    }
    let params = request
        .params
        .iter()
        .filter(|entry| entry.enabled && !entry.name.trim().is_empty())
        .collect::<Vec<_>>();
    let method = request.method.to_ascii_uppercase();
    if matches!(method.as_str(), "GET" | "HEAD" | "OPTIONS") {
        if !params.is_empty() {
            // URLSearchParams re-encodes existing pairs when appending entries.
            let previous = url.query_pairs().into_owned().collect::<Vec<_>>();
            let mut pairs = url.query_pairs_mut();
            pairs.clear().extend_pairs(previous);
            for entry in params {
                pairs.append_pair(&entry.name, &entry.value);
            }
        }
        return Ok(PreparedHttpExchange {
            url,
            body: None,
            content_type: None,
        });
    }
    if !request.body.is_empty() {
        let content_type = if request.body_type.trim().is_empty() {
            "text/plain".to_string()
        } else {
            request.body_type.trim().to_string()
        };
        return Ok(PreparedHttpExchange {
            url,
            body: Some(request.body.clone()),
            content_type: Some(content_type),
        });
    }
    if params.is_empty() {
        return Ok(PreparedHttpExchange {
            url,
            body: None,
            content_type: None,
        });
    }
    let mut form = Url::parse("http://form.invalid/").expect("form encoder");
    {
        let mut pairs = form.query_pairs_mut();
        for entry in params {
            pairs.append_pair(&entry.name, &entry.value);
        }
    }
    Ok(PreparedHttpExchange {
        url,
        body: Some(form.query().unwrap_or_default().to_string()),
        content_type: Some("application/x-www-form-urlencoded".to_string()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(url: &str) -> HttpRequestSpec {
        HttpRequestSpec {
            request_id: "request-1".into(),
            name: String::new(),
            method: "GET".into(),
            url: url.into(),
            params: vec![],
            headers: vec![],
            cookies: vec![],
            body: String::new(),
            body_type: "application/json".into(),
            timeout_ms: 30_000,
            follow_redirects: true,
            saved_id: None,
            profile_id: None,
            folder: String::new(),
            private_mode: false,
        }
    }

    #[test]
    fn builds_get_query_and_post_form_like_electron() {
        let mut get = request("example.com/api");
        get.params.push(header("q", "moo tool"));
        get.body = "ignored".into();
        let prepared = prepare_http_exchange(&get).expect("get");
        assert_eq!(prepared.url.as_str(), "http://example.com/api?q=moo+tool");
        assert!(prepared.body.is_none());

        let mut post = request("https://example.com/api");
        post.method = "POST".into();
        post.params.push(header("q", "1"));
        post.body = "{\"ok\":true}".into();
        post.body_type = "application/json".into();
        let prepared = prepare_http_exchange(&post).expect("post body");
        assert_eq!(prepared.url.as_str(), "https://example.com/api");
        assert_eq!(prepared.body.as_deref(), Some("{\"ok\":true}"));
        assert_eq!(prepared.content_type.as_deref(), Some("application/json"));

        post.body.clear();
        let prepared = prepare_http_exchange(&post).expect("post form");
        assert_eq!(prepared.body.as_deref(), Some("q=1"));
        assert_eq!(
            prepared.content_type.as_deref(),
            Some("application/x-www-form-urlencoded")
        );
    }

    fn header(name: &str, value: &str) -> crate::contracts::network::HttpHeader {
        crate::contracts::network::HttpHeader {
            id: String::new(),
            name: name.into(),
            value: value.into(),
            enabled: true,
        }
    }

    #[test]
    fn decodes_response_bodies_with_the_content_type_charset() {
        assert_eq!(
            decode_http_body(b"{\"a\":1}", "application/json").expect("utf-8"),
            "{\"a\":1}"
        );
        assert_eq!(
            decode_http_body(&[0xC4, 0xE3, 0xBA, 0xC3], "text/plain; charset=gbk").expect("gbk"),
            "你好"
        );
        assert!(decode_http_body(b"moo", "text/plain; charset=not-a-charset").is_err());
    }

    #[test]
    fn classifies_transport_failures_like_electron() {
        assert_eq!(classify_http_failure("ABORTED"), "ABORTED");
        assert_eq!(classify_http_failure("operation timed out"), "TIMEOUT");
        assert_eq!(
            classify_http_failure("RESPONSE_TOO_LARGE"),
            "RESPONSE_TOO_LARGE"
        );
        assert_eq!(
            classify_http_failure("invalid HTTP URL: relative URL"),
            "INVALID_REQUEST"
        );
        assert_eq!(classify_http_failure("connection refused"), "NETWORK");
        assert_eq!(
            http_failure("https://example.com", "ABORTED", 12).status_text,
            "ABORTED"
        );
    }

    #[test]
    fn pretty_prints_json_response_bodies() {
        assert_eq!(pretty_json("{\"a\":1}"), "{\n  \"a\": 1\n}");
        assert_eq!(pretty_json("not json"), "not json");
    }

    #[test]
    fn rejects_unsafe_or_unsupported_urls() {
        assert!(prepare_http_exchange(&request("https://example.com")).is_ok());
        assert!(prepare_http_exchange(&request("example.com")).is_ok());
        assert!(prepare_http_exchange(&request("file:///etc/passwd")).is_err());
        assert!(prepare_http_exchange(&request("https://user:pass@example.com")).is_ok());
    }

    #[test]
    fn normalizes_and_limits_drafts_in_utf16_for_both_save_and_send() {
        let mut draft = request("   example.test  ");
        draft.body_type = " ".into();
        draft.body = "汉".repeat(2 * 1024 * 1024);
        draft.params.push(header("q", &"😀".repeat(25_000)));
        draft.timeout_ms = 50;
        draft.normalize().unwrap();
        assert_eq!(draft.url, "example.test");
        assert_eq!(draft.name, "Untitled");
        assert_eq!(draft.timeout_ms, 1000);
        assert_eq!(draft.body_type, "application/json");
        assert_eq!(draft.params[0].id, "entry-0");
        let mut saved: SaveHttpRequestInput =
            serde_json::from_value(serde_json::to_value(&draft).unwrap()).unwrap();
        saved.normalize().unwrap();
        saved.params[0].value.push('a');
        draft.params[0].value.push('a');
        assert!(draft.normalize().is_err());
        assert!(saved.normalize().is_err());
        draft.params = vec![header("a", "b"); 101];
        assert!(draft.normalize().is_err());
        draft.params.clear();
        draft.method = "BAD".into();
        assert!(draft.normalize().is_err());
    }

    #[test]
    fn replaces_duplicate_request_headers_and_preserves_explicit_content_type() {
        let mut draft = request("example.test/?to=https://example.test");
        draft.headers = vec![
            header("X-Test", "1"),
            header("X-Test", "2"),
            header("Cookie", "old=x"),
            header("content-type", "text/plain"),
        ];
        draft.cookies.push(crate::contracts::network::HttpCookie {
            name: "mode".into(),
            value: "dark".into(),
            enabled: true,
            ..Default::default()
        });
        let headers = request_headers(&draft, Some("application/json")).unwrap();
        assert_eq!(headers.get_all("x-test").iter().count(), 1);
        assert_eq!(headers["x-test"], "2");
        assert_eq!(headers["cookie"], "mode=dark");
        assert_eq!(headers["content-type"], "text/plain");
        assert_eq!(
            prepare_http_exchange(&draft).unwrap().url.as_str(),
            "http://example.test/?to=https://example.test"
        );
        draft.url = "example.test/api".into();
        assert_eq!(
            prepare_http_exchange(&draft).unwrap().url.as_str(),
            "http://example.test/api"
        );
        draft.url.push_str("?q=a%20b&f=~");
        draft.params.push(header("more", "x y"));
        assert_eq!(
            prepare_http_exchange(&draft).unwrap().url.as_str(),
            "http://example.test/api?q=a+b&f=%7E&more=x+y"
        );
    }

    async fn fixture() -> (tokio::net::TcpListener, HttpRequestSpec) {
        crate::install_tls_provider();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let draft = request(&format!("http://{}/", listener.local_addr().unwrap()));
        (listener, draft)
    }

    #[tokio::test]
    async fn fetches_compressed_text_and_keeps_custom_status_and_all_cookies() {
        use std::io::Read;
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let (listener, draft) = fixture().await;
        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut buf = [0; 2048];
            stream.read_exact(&mut buf[..1]).await.unwrap();
            let mut size = 1;
            while !buf[..size].ends_with(b"\r\n\r\n") {
                let n = stream.read(&mut buf[size..]).await.unwrap();
                assert_ne!(n, 0);
                size += n;
            }
            let mut bytes = Vec::new();
            flate2::read::GzEncoder::new(
                &[0xc4u8, 0xe3, 0xba, 0xc3][..],
                flate2::Compression::fast(),
            )
            .read_to_end(&mut bytes)
            .unwrap();
            let headers = format!(
                "HTTP/1.1 404 Missing Item\r\nX-Moo: a\r\nSet-Cookie: a=1\r\nContent-Type: text/plain; charset=gbk\r\nSet-Cookie: b=2\r\nX-Moo: b\r\nContent-Encoding: gzip\r\nContent-Length: {}\r\n\r\n",
                bytes.len()
            );
            stream.write_all(headers.as_bytes()).await.unwrap();
            stream.write_all(&bytes).await.unwrap();
        });
        let result = run_exchange(
            &draft,
            Arc::new(Notify::new()),
            Channel::new(|_| Ok(())),
            NetworkSettings::default(),
        )
        .await;
        assert_eq!(result.status, 404);
        assert_eq!(result.status_text, "Missing Item");
        assert_eq!(result.body_text, "你好");
        assert_eq!(result.size_bytes, 4);
        assert_eq!(
            result
                .headers
                .iter()
                .map(|(key, value)| format!("{key}: {value}"))
                .collect::<Vec<_>>()[2..],
            [
                "content-type: text/plain; charset=gbk",
                "set-cookie: a=1",
                "set-cookie: b=2",
                "x-moo: a, b"
            ]
        );
        server.await.unwrap();
    }

    #[tokio::test]
    async fn timeout_and_cancel_keep_elapsed_time() {
        for cancel in [true, false] {
            let (_listener, mut draft) = fixture().await;
            let signal = Arc::new(Notify::new());
            draft.timeout_ms = if cancel { 2000 } else { 60 };
            if cancel {
                let signal = signal.clone();
                tokio::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(40)).await;
                    signal.notify_one();
                });
            }
            let response = run_exchange(
                &draft,
                signal,
                Channel::new(|_| Ok(())),
                NetworkSettings::default(),
            )
            .await;
            assert_eq!(response.status, 0);
            assert_eq!(
                response.status_text,
                if cancel { "ABORTED" } else { "TIMEOUT" }
            );
            assert!(response.duration_ms >= 30);
        }
    }

    #[test]
    fn tracks_and_cancels_owned_request_ids() {
        let manager = HttpRequestManager::default();
        assert!(manager.register("one").is_ok());
        assert!(manager.register("one").is_err());
        assert!(manager.cancel("one"));
        manager.finish("one");
        assert!(!manager.cancel("one"));
    }
}
