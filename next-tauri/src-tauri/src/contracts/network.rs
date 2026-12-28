use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpHeader {
    #[serde(default)]
    pub id: String,
    pub name: String,
    pub value: String,
    pub enabled: bool,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpCookie {
    #[serde(default)]
    pub id: String,
    pub name: String,
    pub value: String,
    pub domain: String,
    pub path: String,
    pub expires: String,
    pub enabled: bool,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpRequestSpec {
    pub request_id: String,
    #[serde(default)]
    pub name: String,
    pub method: String,
    pub url: String,
    #[serde(default)]
    pub params: Vec<HttpHeader>,
    pub headers: Vec<HttpHeader>,
    #[serde(default)]
    pub cookies: Vec<HttpCookie>,
    pub body: String,
    #[serde(default = "default_body_type")]
    pub body_type: String,
    pub timeout_ms: u64,
    pub follow_redirects: bool,
    #[serde(default)]
    pub saved_id: Option<i64>,
    #[serde(default)]
    pub profile_id: Option<String>,
    #[serde(default)]
    pub folder: String,
    #[serde(default)]
    pub private_mode: bool,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpResponseData {
    pub status: u16,
    pub final_url: String,
    pub headers: Vec<(String, String)>,
    pub body_text: String,
    pub body_base64: String,
    pub content_type: String,
    pub size_bytes: usize,
    pub truncated: bool,
    pub duration_ms: u128,
    #[serde(default)]
    pub status_text: String,
    // Imported and saved responses can have independently formatted header and cookie panes.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub response_headers: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub response_cookies: Option<String>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveHttpRequestInput {
    #[serde(default)]
    pub id: Option<i64>,
    #[serde(default)]
    pub profile_id: Option<String>,
    #[serde(default)]
    pub folder: String,
    pub name: String,
    pub method: String,
    pub url: String,
    #[serde(default)]
    pub params: Vec<HttpHeader>,
    #[serde(default)]
    pub headers: Vec<HttpHeader>,
    #[serde(default)]
    pub cookies: Vec<HttpCookie>,
    pub body: String,
    #[serde(default = "default_body_type")]
    pub body_type: String,
    #[serde(default)]
    pub response_body: String,
    #[serde(default)]
    pub response_headers: String,
    #[serde(default)]
    pub response_cookies: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedHttpRequest {
    pub id: i64,
    #[serde(default)]
    pub locked: bool,
    pub profile_id: Option<String>,
    pub folder: String,
    pub name: String,
    pub method: String,
    pub url: String,
    pub params: Vec<HttpHeader>,
    pub headers: Vec<HttpHeader>,
    pub cookies: Vec<HttpCookie>,
    pub body: String,
    pub body_type: String,
    pub response_body: String,
    pub response_headers: String,
    pub response_cookies: String,
    pub create_time: String,
    pub modified_time: String,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpRequestHistory {
    pub id: i64,
    pub request_id_value: Option<i64>,
    pub title: String,
    pub name: String,
    pub method: String,
    pub url: String,
    pub params: Vec<HttpHeader>,
    pub headers: Vec<HttpHeader>,
    pub cookies: Vec<HttpCookie>,
    pub body: String,
    pub body_type: String,
    pub response_body: String,
    pub response_headers: String,
    pub response_cookies: String,
    pub status: String,
    pub cost_time: i64,
    pub create_time: String,
    pub modified_time: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum HttpProgressEvent {
    Started,
    Headers { status: u16 },
    Download { received_bytes: usize },
}

impl HttpRequestSpec {
    pub fn normalize(&mut self) -> Result<(), String> {
        if self.request_id.is_empty()
            || self.request_id.len() > 100
            || !self
                .request_id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"._:-".contains(&byte))
        {
            return Err("invalid HTTP request ID".into());
        }
        self.timeout_ms = self.timeout_ms.clamp(1_000, 120_000);
        validate_fields(
            &self.method,
            &self.name,
            &self.url,
            &self.body,
            &self.body_type,
        )?;
        normalize_fields(
            &mut self.name,
            &mut self.url,
            &mut self.body_type,
            &mut self.params,
            &mut self.headers,
            &mut self.cookies,
        )
    }
}

impl SaveHttpRequestInput {
    pub fn normalize(&mut self) -> Result<(), String> {
        if utf16_len(&self.response_body) > 10 * 1024 * 1024
            || utf16_len(&self.response_headers) > 2 * 1024 * 1024
            || utf16_len(&self.response_cookies) > 2 * 1024 * 1024
        {
            return Err("Invalid string value".into());
        }
        validate_fields(
            &self.method,
            &self.name,
            &self.url,
            &self.body,
            &self.body_type,
        )?;
        normalize_fields(
            &mut self.name,
            &mut self.url,
            &mut self.body_type,
            &mut self.params,
            &mut self.headers,
            &mut self.cookies,
        )
    }
}

fn validate_fields(
    method: &str,
    name: &str,
    url: &str,
    body: &str,
    body_type: &str,
) -> Result<(), String> {
    if !matches!(
        method,
        "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS"
    ) {
        return Err("Unsupported HTTP method".into());
    }
    if utf16_len(name) > 200
        || utf16_len(url) > 8192
        || utf16_len(body) > 5 * 1024 * 1024
        || utf16_len(body_type) > 200
    {
        return Err("Invalid string value".into());
    }
    Ok(())
}

fn normalize_fields(
    name: &mut String,
    url: &mut String,
    body_type: &mut String,
    params: &mut [HttpHeader],
    headers: &mut [HttpHeader],
    cookies: &mut [HttpCookie],
) -> Result<(), String> {
    if params.len() > 100 || headers.len() > 100 || cookies.len() > 100 {
        return Err("Invalid HTTP entries".into());
    }
    for entries in [params, headers] {
        for (index, entry) in entries.iter_mut().enumerate() {
            normalize_entry(&mut entry.id, &entry.name, &entry.value, "entry", index)?;
        }
    }
    for (index, cookie) in cookies.iter_mut().enumerate() {
        normalize_entry(&mut cookie.id, &cookie.name, &cookie.value, "cookie", index)?;
        if utf16_len(&cookie.domain) > 1000
            || utf16_len(&cookie.path) > 1000
            || utf16_len(&cookie.expires) > 100
        {
            return Err("Invalid HTTP cookie".into());
        }
    }
    *url = url.trim().to_string();
    *name = name.trim().to_string();
    if name.is_empty() {
        *name = "Untitled".into();
    }
    *body_type = body_type.trim().to_string();
    if body_type.is_empty() {
        *body_type = default_body_type();
    }
    Ok(())
}

fn normalize_entry(
    id: &mut String,
    name: &str,
    value: &str,
    prefix: &str,
    index: usize,
) -> Result<(), String> {
    if utf16_len(id) > 100 || utf16_len(name) > 1000 || utf16_len(value) > 50_000 {
        return Err("Invalid HTTP entry".into());
    }
    if id.is_empty() {
        *id = format!("{prefix}-{index}");
    }
    Ok(())
}

fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

fn default_body_type() -> String {
    "application/json".into()
}
