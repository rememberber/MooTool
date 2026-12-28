//! Explicit, in-memory HTTP workbench. No shell execution, implicit replay,
//! redirects, cookies, persistent history, or credential forwarding.
use super::task::{Cancel, Progress};
use reqwest::{
    Client, Method,
    header::{HeaderMap, HeaderName, HeaderValue},
    redirect::Policy,
};
use std::{collections::BTreeMap, time::Duration};
use url::{Origin, Url};

const MAX_BODY: usize = 1024 * 1024;
const MAX_RESPONSE: usize = 2 * 1024 * 1024;
const MAX_FIELD: usize = 16 * 1024;
const MAX_FIELDS: usize = 64;
const TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Clone, Default, PartialEq, Eq)]
pub struct HttpDraft {
    pub method: String,
    pub url: String,
    pub params: String,
    pub headers: String,
    pub body: String,
    pub environment: String,
    pub allow_plain_http: bool,
}
impl HttpDraft {
    pub fn fresh() -> Self {
        Self {
            method: "GET".into(),
            ..Default::default()
        }
    }
}

/// Validated immutable request: construction is network-free. Do not Debug,
/// serialize, or display raw URL parameters/headers from this structure.
pub struct Prepared {
    method: Method,
    url: Url,
    headers: HeaderMap,
    body: String,
}
pub struct HttpResult {
    pub status: u16,
    pub bytes: usize,
    pub elapsed_ms: u128,
    pub headers: String,
    pub body: String,
}

pub fn parse_pairs(text: &str, delimiter: char) -> Result<BTreeMap<String, String>, String> {
    if text.len() > MAX_FIELD {
        return Err("Fields exceed 16 KiB".into());
    }
    let mut out = BTreeMap::new();
    for line in text.lines().filter(|s| !s.trim().is_empty()) {
        if out.len() >= MAX_FIELDS {
            return Err("At most 64 fields".into());
        }
        let (name, value) = line
            .split_once(delimiter)
            .ok_or("Expected name/value pairs, one per line")?;
        let name = name.trim();
        let value = value.trim();
        if name.is_empty()
            || name.len() > 256
            || value.len() > 4096
            || name.chars().any(char::is_control)
            || value.chars().any(char::is_control)
        {
            return Err("Invalid field name/value".into());
        }
        if out.insert(name.to_owned(), value.to_owned()).is_some() {
            return Err("Duplicate field".into());
        }
    }
    Ok(out)
}

fn expand(text: &str, env: &BTreeMap<String, String>, limit: usize) -> Result<String, String> {
    let mut out = String::new();
    let mut remaining = text;
    while let Some(start) = remaining.find("${") {
        out.push_str(&remaining[..start]);
        let tail = &remaining[start + 2..];
        let end = tail.find('}').ok_or("Unclosed environment placeholder")?;
        let key = &tail[..end];
        if key.is_empty() || !key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') {
            return Err("Invalid placeholder".into());
        }
        out.push_str(env.get(key).ok_or("Unknown environment variable")?);
        if out.len() > limit {
            return Err("Expanded value exceeds limit".into());
        }
        remaining = &tail[end + 1..];
    }
    out.push_str(remaining);
    if out.len() > limit {
        return Err("Expanded value exceeds limit".into());
    }
    Ok(out)
}
fn sensitive(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    [
        "authorization",
        "cookie",
        "token",
        "secret",
        "password",
        "key",
        "session",
        "credential",
    ]
    .iter()
    .any(|x| n.contains(x))
}
fn is_loopback(url: &Url) -> bool {
    match url.host() {
        Some(url::Host::Ipv4(ip)) => ip.is_loopback(),
        Some(url::Host::Ipv6(ip)) => ip.is_loopback(),
        Some(url::Host::Domain(d)) => d == "localhost",
        _ => false,
    }
}
fn validate_url(url: &Url) -> Result<(), String> {
    if !matches!(url.scheme(), "http" | "https")
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return Err("Use only HTTP/HTTPS URLs without built-in credentials or fragments".into());
    }
    Ok(())
}
pub fn origin_key(raw: &str) -> Result<String, String> {
    let u = Url::parse(raw).map_err(|_| "Invalid URL")?;
    validate_url(&u)?;
    match u.origin() {
        Origin::Tuple(..) => Ok(u.origin().ascii_serialization()),
        _ => Err("Origin is not a network origin".into()),
    }
}

pub fn prepare(d: &HttpDraft) -> Result<Prepared, String> {
    if d.url.len() > 8192 || d.body.len() > MAX_BODY {
        return Err("URL/body exceeds limit".into());
    }
    let env = parse_pairs(&d.environment, '=')?;
    let method = match d.method.trim().to_ascii_uppercase().as_str() {
        "GET" => Method::GET,
        "POST" => Method::POST,
        "PUT" => Method::PUT,
        "PATCH" => Method::PATCH,
        "DELETE" => Method::DELETE,
        "HEAD" => Method::HEAD,
        "OPTIONS" => Method::OPTIONS,
        _ => return Err("Unsupported HTTP method".into()),
    };
    let expanded = expand(&d.url, &env, 8192)?;
    let mut url = Url::parse(&expanded).map_err(|_| "Invalid URL")?;
    validate_url(&url)?;
    // For origin-bound credentials, never let environment substitutions
    // dynamically change an origin: the literal origin must already parse.
    let original = Url::parse(&d.url)
        .map_err(|_| "Origin must be literal; variables belong in path/query only")?;
    if original.origin() != url.origin() {
        return Err("Environment cannot change request origin".into());
    }
    let params = parse_pairs(&d.params, '=')?;
    for (k, v) in params {
        url.query_pairs_mut()
            .append_pair(&k, &expand(&v, &env, 4096)?);
    }
    if url.as_str().len() > 8192 {
        return Err("Expanded URL exceeds limit".into());
    }
    let mut headers = HeaderMap::new();
    for (name, value) in parse_pairs(&d.headers, ':')? {
        let lower = name.to_ascii_lowercase();
        if matches!(
            lower.as_str(),
            "host"
                | "content-length"
                | "transfer-encoding"
                | "connection"
                | "upgrade"
                | "proxy-authorization"
                | "proxy-connection"
                | "expect"
                | "te"
                | "trailer"
        ) {
            return Err("Reserved transport header is managed by HTTP client".into());
        }
        let key = HeaderName::from_bytes(name.as_bytes()).map_err(|_| "Invalid header name")?;
        if headers.contains_key(&key) {
            return Err("Duplicate header names (case-insensitive)".into());
        }
        let mut val = HeaderValue::from_str(&expand(&value, &env, 4096)?)
            .map_err(|_| "Invalid header value")?;
        if sensitive(&lower) {
            val.set_sensitive(true);
        }
        headers.insert(key, val);
    }
    let body = expand(&d.body, &env, MAX_BODY)?;
    if matches!(method, Method::GET | Method::HEAD) && !body.is_empty() {
        return Err("GET/HEAD with a body is not supported".into());
    }
    if url.scheme() == "http" && !is_loopback(&url) {
        if !d.allow_plain_http {
            return Err("Plain HTTP requires explicit opt-in; prefer HTTPS".into());
        }
        if headers.keys().any(|k| sensitive(k.as_str())) || !env.is_empty() {
            return Err(
                "Sensitive headers or variables cannot be transmitted over remote plain HTTP"
                    .into(),
            );
        }
    }
    Ok(Prepared {
        method,
        url,
        headers,
        body,
    })
}
impl Prepared {
    pub fn origin(&self) -> String {
        self.url.origin().ascii_serialization()
    }
    pub fn with_bearer(mut self, origin: &str, token: &str) -> Result<Self, String> {
        if self.origin() != origin || self.url.scheme() != "https" {
            return Err("Stored credentials require their exact HTTPS origin".into());
        }
        if self.headers.contains_key(reqwest::header::AUTHORIZATION) {
            return Err("Authorization header already present".into());
        }
        if token.is_empty() || token.len() > 4096 || token.chars().any(char::is_control) {
            return Err("Invalid credential".into());
        }
        let mut value =
            HeaderValue::from_str(&format!("Bearer {token}")).map_err(|_| "Invalid credential")?;
        value.set_sensitive(true);
        self.headers.insert(reqwest::header::AUTHORIZATION, value);
        Ok(self)
    }
    pub fn preview(&self) -> String {
        let mut text = format!(
            "{} {}\nPath/query values hidden; {} query pairs\nBody: {} bytes\nRedirects: disabled · No automatic retries/history\n",
            self.method,
            self.origin(),
            self.url.query_pairs().count(),
            self.body.len()
        );
        for name in self.headers.keys() {
            text.push_str(&format!("{}: [value hidden]\n", name.as_str()));
        }
        text
    }
}
fn header_summary(headers: &HeaderMap) -> String {
    let mut s = String::new();
    for (name, value) in headers.iter().take(MAX_FIELDS) {
        let v = if sensitive(name.as_str())
            || matches!(name.as_str(), "location" | "www-authenticate")
        {
            "[redacted]"
        } else {
            value.to_str().unwrap_or("[non-text]")
        };
        if s.len() + name.as_str().len() + v.len() > MAX_FIELD {
            break;
        }
        s.push_str(&format!("{name}: {v}\n"));
    }
    s
}
pub fn execute(
    request: Prepared,
    cancel: Cancel,
    progress: Progress,
) -> Result<HttpResult, String> {
    cancel.check()?;
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|_| "Could not start HTTP worker")?;
    runtime.block_on(async move {
        tokio::select!{
            result=send(request,progress,TIMEOUT) => result,
            _=async {loop {if cancel.check().is_err(){break}tokio::time::sleep(Duration::from_millis(30)).await}}=>Err("Cancelled".into()),
        }
    })
}
async fn send(p: Prepared, progress: Progress, timeout: Duration) -> Result<HttpResult, String> {
    let client = Client::builder()
        .redirect(Policy::none())
        .retry(reqwest::retry::never())
        .no_proxy()
        .connect_timeout(Duration::from_secs(5))
        .timeout(timeout)
        // A modified Hosts file or DNS resolver cannot redirect an HTTP
        // request that was accepted as a local-only localhost destination.
        .resolve("localhost", std::net::SocketAddr::from(([127, 0, 0, 1], 0)))
        .build()
        .map_err(|_| "TLS/HTTP initialization failed")?;
    let started = std::time::Instant::now();
    progress.set(5);
    let mut response = client
        .request(p.method, p.url)
        .headers(p.headers)
        .body(p.body)
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                "Request timed out"
            } else {
                "Request failed (connection/TLS/server error)"
            }
        })?;
    progress.set(30);
    let status = response.status().as_u16();
    let headers = header_summary(response.headers());
    if response
        .content_length()
        .is_some_and(|n| n > MAX_RESPONSE as u64)
    {
        return Err("Response exceeds 2 MiB".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| {
        if e.is_timeout() {
            "Response timed out"
        } else {
            "Response read failed"
        }
    })? {
        if bytes.len() + chunk.len() > MAX_RESPONSE {
            return Err("Response exceeds 2 MiB".into());
        }
        bytes.extend_from_slice(&chunk);
        progress.set(30 + bytes.len() * 60 / MAX_RESPONSE);
    }
    let len = bytes.len();
    let body = String::from_utf8(bytes)
        .unwrap_or_else(|_| "[Non-UTF-8 response: binary preview not supported]".into());
    progress.set(100);
    Ok(HttpResult {
        status,
        bytes: len,
        elapsed_ms: started.elapsed().as_millis(),
        headers,
        body,
    })
}

// A deliberately small POSIX-like lexer for paste-only curl import. Shell
// operators, substitutions, file reads, and unsupported flags are rejected.
fn words(input: &str) -> Result<Vec<String>, String> {
    if input.len() > MAX_BODY {
        return Err("cURL input too large".into());
    }
    let mut tokens = Vec::new();
    let mut token = String::new();
    let mut quote = None;
    let mut escaping = false;
    let mut present = false;
    for c in input.chars() {
        if escaping {
            if c != '\n' {
                token.push(c);
                present = true
            }
            escaping = false;
            continue;
        }
        match quote {
            Some(q) => {
                if c == q {
                    quote = None
                } else if q == '"' && c == '\\' {
                    escaping = true
                } else {
                    if q == '"' && matches!(c, '$' | '`') {
                        return Err("Shell substitution not supported".into());
                    }
                    token.push(c)
                }
            }
            None => match c {
                '\'' | '"' => {
                    quote = Some(c);
                    present = true
                }
                '\\' => escaping = true,
                c if c.is_whitespace() => {
                    if present {
                        tokens.push(std::mem::take(&mut token));
                        present = false
                    }
                }
                '|' | '&' | ';' | '<' | '>' | '`' | '$' | '(' | ')' => {
                    return Err("Shell execution syntax is not supported".into());
                }
                _ => {
                    token.push(c);
                    present = true
                }
            },
        }
        if tokens.len() > 128 {
            return Err("Too many cURL arguments".into());
        }
    }
    if quote.is_some() || escaping {
        return Err("Incomplete cURL quoting".into());
    }
    if present {
        tokens.push(token)
    }
    Ok(tokens)
}
pub fn import_curl(input: &str) -> Result<HttpDraft, String> {
    let args = words(input)?;
    if args.first().map(String::as_str) != Some("curl") {
        return Err("Expected a curl command".into());
    }
    let mut d = HttpDraft::fresh();
    let mut method_explicit = false;
    let mut i = 1;
    while i < args.len() {
        let arg = &args[i];
        i += 1;
        let mut next = || {
            let v = args.get(i).cloned().ok_or("Missing cURL argument");
            i += 1;
            v
        };
        match arg.as_str() {
            "-X" | "--request" => { d.method=next()?; method_explicit=true; }
            "--url" => {
                if !d.url.is_empty() { return Err("One URL only".into()); }
                d.url=next()?;
            }
            "-H" | "--header" => {
                let v=next()?;
                if v.starts_with('@') || v.contains(['\r','\n']) {
                    return Err("Header file reads and multiline headers are not supported".into());
                }
                if !d.headers.is_empty() { d.headers.push('\n'); }
                d.headers.push_str(&v);
            }
            "-d" | "--data" | "--data-raw" => {
                let v=next()?;
                if v.starts_with('@') {return Err("cURL file reads are not supported".into());}
                if !d.body.is_empty(){return Err("Multiple data arguments are not supported".into());}
                d.body=v;
                if !method_explicit {d.method="POST".into();}
            }
            v if !v.starts_with('-') && d.url.is_empty()=>d.url=v.to_owned(),
            _=>return Err("Unsupported cURL argument; only URL, method, headers and one inline body are allowed".into()),
        }
    }
    prepare(&d)?;
    Ok(d)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    fn server(response: String) -> (String, std::thread::JoinHandle<()>) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let t = std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            s.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
            let mut buf = [0; 8192];
            let _ = s.read(&mut buf);
            let _ = s.write_all(response.as_bytes());
        });
        (format!("http://127.0.0.1:{port}/fixture"), t)
    }
    #[test]
    fn preparation_is_redacted_and_restricts_origin() {
        let mut d = HttpDraft::fresh();
        d.url = "https://example.invalid/api/${thing}".into();
        d.environment = "thing=top-secret".into();
        d.params = "token=${thing}".into();
        d.headers = "Authorization: Bearer ${thing}".into();
        let p = prepare(&d).unwrap();
        assert_eq!(p.origin(), "https://example.invalid");
        assert!(!p.preview().contains("top-secret"));
        d.url = "https://${thing}.invalid/api".into();
        assert!(prepare(&d).is_err());
        d.url = "http://example.invalid/".into();
        assert!(prepare(&d).is_err());
        d.allow_plain_http = true;
        assert!(prepare(&d).is_err());
        for url in [
            "file:///etc/hosts",
            "https://u:p@example.invalid",
            "https://example.invalid/#fragment",
        ] {
            d.url = url.into();
            assert!(prepare(&d).is_err())
        }
    }
    #[test]
    fn stored_secret_is_origin_bound_and_hidden() {
        let mut d = HttpDraft::fresh();
        d.url = "https://example.invalid/path".into();
        assert!(
            prepare(&d)
                .unwrap()
                .with_bearer("https://other.invalid", "synthetic-secret")
                .is_err()
        );
        let p = prepare(&d)
            .unwrap()
            .with_bearer("https://example.invalid", "synthetic-secret")
            .unwrap();
        assert!(!p.preview().contains("synthetic-secret"));
        assert!(p.headers[reqwest::header::AUTHORIZATION].is_sensitive());
    }
    #[test]
    fn curl_only_parses_no_shell_or_files() {
        let d=import_curl("curl -X POST 'https://example.invalid/a' -H 'Content-Type: application/json' -d '{\"hello\":true}'").unwrap();
        assert_eq!(d.method, "POST");
        assert_eq!(d.body, "{\"hello\":true}");
        for s in [
            "curl https://example.invalid; whoami",
            "curl -d @secret https://example.invalid",
            "curl -L https://example.invalid",
            "curl https://example.invalid | cat",
            "curl `echo a`",
        ] {
            assert!(import_curl(s).is_err())
        }
    }
    #[test]
    fn local_response_and_sensitive_headers_redacted() {
        let (url,t)=server("HTTP/1.1 200 OK\r\nContent-Length: 5\r\nSet-Cookie: secret=abc\r\nConnection: close\r\n\r\nhello".into());
        let mut d = HttpDraft::fresh();
        d.url = url;
        let r = execute(prepare(&d).unwrap(), Cancel::default(), Progress::default()).unwrap();
        t.join().unwrap();
        assert_eq!(r.body, "hello");
        assert_eq!(r.status, 200);
        assert!(!r.headers.contains("secret=abc"));
    }
    #[test]
    fn no_redirect_or_automatic_follow() {
        let (url,t)=server("HTTP/1.1 302 Found\r\nLocation: https://example.invalid/secret\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into());
        let mut d = HttpDraft::fresh();
        d.url = url;
        let r = execute(prepare(&d).unwrap(), Cancel::default(), Progress::default()).unwrap();
        t.join().unwrap();
        assert_eq!(r.status, 302);
        assert!(!r.headers.contains("example.invalid"));
    }
    #[test]
    fn cancellation_and_body_bounds() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        l.set_nonblocking(true).unwrap();
        let port = l.local_addr().unwrap().port();
        let (accepted, ready) = std::sync::mpsc::sync_channel(1);
        let stalled = std::thread::spawn(move || {
            let deadline = std::time::Instant::now() + Duration::from_secs(3);
            while std::time::Instant::now() < deadline {
                match l.accept() {
                    Ok((socket, _)) => {
                        let _ = accepted.send(());
                        std::thread::sleep(Duration::from_millis(400));
                        drop(socket);
                        return;
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(10))
                    }
                    Err(e) => panic!("Synthetic listener failed: {e}"),
                }
            }
        });
        let mut d = HttpDraft::fresh();
        d.url = format!("http://127.0.0.1:{port}/");
        let c = Cancel::default();
        let c2 = c.clone();
        let trigger = std::thread::spawn(move || {
            let result = ready.recv_timeout(Duration::from_secs(3));
            c2.request();
            assert!(result.is_ok(), "Request never reached synthetic listener");
        });
        let r = execute(prepare(&d).unwrap(), c, Progress::default());
        trigger.join().unwrap();
        stalled.join().unwrap();
        assert_eq!(r.err().unwrap(), "Cancelled");
        let (url, t) = server_fixture_oversize();
        d.url = url;
        assert!(execute(prepare(&d).unwrap(), Cancel::default(), Progress::default()).is_err());
        t.join().unwrap();
    }
    #[test]
    fn genuine_deadline_against_stalled_loopback() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let port = listener.local_addr().unwrap().port();
        let worker = std::thread::spawn(move || {
            let deadline = std::time::Instant::now() + Duration::from_secs(3);
            while std::time::Instant::now() < deadline {
                match listener.accept() {
                    Ok((socket, _)) => {
                        std::thread::sleep(Duration::from_millis(400));
                        drop(socket);
                        return true;
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(5));
                    }
                    Err(_) => return false,
                }
            }
            false
        });
        let mut draft = HttpDraft::fresh();
        draft.url = format!("http://localhost:{port}/");
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let result = runtime.block_on(send(
            prepare(&draft).unwrap(),
            Progress::default(),
            Duration::from_millis(100),
        ));
        assert!(worker.join().unwrap(), "fixture never received connection");
        assert_eq!(result.err().as_deref(), Some("Request timed out"));
    }
    #[test]
    #[allow(
        deprecated,
        reason = "Loopback test-only server uses existing ring provider; no production TLS configuration override"
    )]
    fn rejects_self_signed_tls_without_sending_http_data() {
        use rustls::{
            ServerConfig, ServerConnection, StreamOwned,
            pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer},
        };
        let cert =
            CertificateDer::from(include_bytes!("fixtures/untrusted-localhost-cert.der").to_vec());
        let key = PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(
            include_bytes!("fixtures/untrusted-localhost-test-key.der").to_vec(),
        ));
        let config = ServerConfig::builder()
            .with_no_client_auth()
            .with_single_cert(vec![cert], key)
            .unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let port = listener.local_addr().unwrap().port();
        let worker = std::thread::spawn(move || {
            let deadline = std::time::Instant::now() + Duration::from_secs(3);
            loop {
                match listener.accept() {
                    Ok((stream, _)) => {
                        stream
                            .set_read_timeout(Some(Duration::from_secs(2)))
                            .unwrap();
                        stream
                            .set_write_timeout(Some(Duration::from_secs(2)))
                            .unwrap();
                        let mut tls = StreamOwned::new(
                            ServerConnection::new(std::sync::Arc::new(config)).unwrap(),
                            stream,
                        );
                        let mut data = [0u8; 1024];
                        // The expected client certificate alert must terminate the
                        // handshake before HTTP or any origin-bound credential.
                        assert!(tls.read(&mut data).is_err());
                        assert!(tls.conn.is_handshaking());
                        return true;
                    }
                    Err(e)
                        if e.kind() == std::io::ErrorKind::WouldBlock
                            && std::time::Instant::now() < deadline =>
                    {
                        std::thread::sleep(Duration::from_millis(5))
                    }
                    _ => return false,
                }
            }
        });
        let mut d = HttpDraft::fresh();
        d.url = format!("https://localhost:{port}/");
        let prepared = prepare(&d).unwrap();
        let origin = prepared.origin();
        let prepared = prepared.with_bearer(&origin, "synthetic-token").unwrap();
        let result = execute(prepared, Cancel::default(), Progress::default());
        assert!(
            worker.join().unwrap(),
            "client never reached synthetic TLS fixture"
        );
        assert_eq!(
            result.err().as_deref(),
            Some("Request failed (connection/TLS/server error)")
        );
    }
    fn server_fixture_oversize() -> (String, std::thread::JoinHandle<()>) {
        server(format!(
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            MAX_RESPONSE + 1
        ))
    }
}
