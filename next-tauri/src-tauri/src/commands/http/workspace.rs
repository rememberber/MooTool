use crate::{
    contracts::{
        error::AppResult,
        network::{HttpRequestSpec, SaveHttpRequestInput, SavedHttpRequest},
    },
    repositories::local_data::LocalDataRepository,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use ring::{
    aead,
    rand::{SecureRandom, SystemRandom},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, sync::Mutex};
use tauri::Webview;

const PREFIX: &str = "mootool-http-encrypted-v1:";
const KEY_ACCOUNT: &str = "http.workspace.encryption.v1";
const STORE_ERROR: &str = "HTTP protected storage unavailable; no plaintext fallback";
static KEY_LOCK: Mutex<()> = Mutex::new(());

fn key(create: bool) -> Result<[u8; 32], String> {
    let _guard = KEY_LOCK.lock().map_err(|_| STORE_ERROR)?;
    let entry =
        super::super::secure_credentials::credential_entry(KEY_ACCOUNT).map_err(|_| STORE_ERROR)?;
    match entry.get_password() {
        Ok(value) => STANDARD
            .decode(value)
            .ok()
            .and_then(|v| v.try_into().ok())
            .ok_or_else(|| STORE_ERROR.into()),
        Err(keyring::Error::NoEntry) if create => {
            let mut bytes = [0; 32];
            SystemRandom::new()
                .fill(&mut bytes)
                .map_err(|_| STORE_ERROR)?;
            entry
                .set_password(&STANDARD.encode(bytes))
                .map_err(|_| STORE_ERROR)?;
            Ok(bytes)
        }
        _ => Err(STORE_ERROR.into()),
    }
}
fn cipher(bytes: &[u8; 32]) -> Result<aead::LessSafeKey, String> {
    Ok(aead::LessSafeKey::new(
        aead::UnboundKey::new(&aead::AES_256_GCM, bytes).map_err(|_| STORE_ERROR)?,
    ))
}
fn seal<T: Serialize>(value: &T, bytes: &[u8; 32], aad: &[u8]) -> Result<String, String> {
    let mut payload = serde_json::to_vec(value).map_err(|_| STORE_ERROR)?;
    let mut nonce = [0; 12];
    SystemRandom::new()
        .fill(&mut nonce)
        .map_err(|_| STORE_ERROR)?;
    cipher(bytes)?
        .seal_in_place_append_tag(
            aead::Nonce::assume_unique_for_key(nonce),
            aead::Aad::from(aad),
            &mut payload,
        )
        .map_err(|_| STORE_ERROR)?;
    Ok(format!(
        "{PREFIX}{}",
        STANDARD.encode([nonce.as_slice(), payload.as_slice()].concat())
    ))
}
fn open<T: for<'de> Deserialize<'de>>(
    value: &str,
    bytes: &[u8; 32],
    aad: &[u8],
) -> Result<T, String> {
    let mut raw = STANDARD
        .decode(value.strip_prefix(PREFIX).ok_or(STORE_ERROR)?)
        .map_err(|_| STORE_ERROR)?;
    if raw.len() < 28 {
        return Err(STORE_ERROR.into());
    }
    let nonce = raw[..12].try_into().map_err(|_| STORE_ERROR)?;
    let body = cipher(bytes)?
        .open_in_place(
            aead::Nonce::assume_unique_for_key(nonce),
            aead::Aad::from(aad),
            &mut raw[12..],
        )
        .map_err(|_| STORE_ERROR)?;
    serde_json::from_slice(body).map_err(|_| STORE_ERROR.into())
}
fn protected_request(
    mut row: SavedHttpRequest,
    bytes: &[u8; 32],
) -> Result<SavedHttpRequest, String> {
    if row.body_type == "application/x-mootool-encrypted" {
        let item: SaveHttpRequestInput = open(&row.body, bytes, b"saved-http-request")?;
        row.url = item.url;
        row.params = item.params;
        row.headers = item.headers;
        row.cookies = item.cookies;
        row.body = item.body;
        row.body_type = item.body_type;
        row.response_body = item.response_body;
        row.response_headers = item.response_headers;
        row.response_cookies = item.response_cookies;
    }
    Ok(row)
}
pub fn load_saved(
    repository: &LocalDataRepository,
    query: &str,
) -> Result<Vec<SavedHttpRequest>, String> {
    let rows = repository.list_http_requests(query)?;
    if rows
        .iter()
        .all(|r| r.body_type != "application/x-mootool-encrypted")
    {
        return Ok(rows);
    }
    let key = key(false).ok();
    Ok(rows
        .into_iter()
        .map(|row| {
            if row.body_type != "application/x-mootool-encrypted" {
                return row;
            }
            if let Some(bytes) = &key
                && let Ok(unlocked) = protected_request(row.clone(), bytes)
            {
                return unlocked;
            }
            locked_request(row)
        })
        .collect())
}
fn locked_request(mut row: SavedHttpRequest) -> SavedHttpRequest {
    row.locked = true;
    row.url.clear();
    row.params.clear();
    row.headers.clear();
    row.cookies.clear();
    row.body.clear();
    row.body_type = "application/json".into();
    row.response_body.clear();
    row.response_headers.clear();
    row.response_cookies.clear();
    row
}
pub fn save_request(
    repository: &LocalDataRepository,
    mut item: SaveHttpRequestInput,
) -> Result<SavedHttpRequest, String> {
    item.normalize()?;
    if item.folder.len() > 200 || item.folder.chars().any(char::is_control) {
        return Err("Invalid HTTP folder".into());
    }
    // Never replace an inaccessible protected row with an empty draft.
    let existing = repository.list_http_requests("")?;
    if existing
        .iter()
        .any(|r| r.name == item.name && item.id != Some(r.id) && r.folder != item.folder)
    {
        return Err("HTTP request names must be unique across folders".into());
    }
    let bytes = key(!existing
        .iter()
        .any(|r| r.body_type == "application/x-mootool-encrypted")
        && repository.http_profiles()?.is_empty())?;
    for row in existing
        .into_iter()
        .filter(|r| r.name == item.name || Some(r.id) == item.id)
    {
        protected_request(row, &bytes)?;
    }
    if let Some(id) = &item.profile_id
        && !profiles(repository)?.iter().any(|p| &p.id == id)
    {
        return Err("HTTP environment not found".into());
    }
    persist_encrypted(repository, item, &bytes)
}
fn persist_encrypted(
    repository: &LocalDataRepository,
    mut item: SaveHttpRequestInput,
    bytes: &[u8; 32],
) -> Result<SavedHttpRequest, String> {
    let encrypted = seal(&item, bytes, b"saved-http-request")?;
    item.url.clear();
    item.params.clear();
    item.headers.clear();
    item.cookies.clear();
    item.body = encrypted;
    item.body_type = "application/x-mootool-encrypted".into();
    item.response_body.clear();
    item.response_headers.clear();
    item.response_cookies.clear();
    protected_request(repository.save_http_record(item)?, bytes)
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpProfile {
    id: String,
    name: String,
    origin: String,
    variables: BTreeMap<String, String>,
    #[serde(default)]
    secrets: Vec<String>,
}
fn valid_name(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 80
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_')
}
fn origin(value: &str) -> Result<String, String> {
    let url = reqwest::Url::parse(value).map_err(|_| "Invalid HTTP environment origin")?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.host_str().is_none()
    {
        return Err("Invalid HTTP environment origin".into());
    }
    Ok(url.origin().ascii_serialization())
}
fn profiles(repository: &LocalDataRepository) -> Result<Vec<HttpProfile>, String> {
    let rows = repository.http_profiles()?;
    if rows.is_empty() {
        return Ok(vec![]);
    }
    let bytes = key(false)?;
    rows.into_iter()
        .map(|(id, payload)| open(&payload, &bytes, id.as_bytes()))
        .collect()
}
fn save_profile(
    repository: &LocalDataRepository,
    mut profile: HttpProfile,
) -> Result<HttpProfile, String> {
    if uuid::Uuid::parse_str(&profile.id).is_err()
        || profile.name.trim().is_empty()
        || profile.name.len() > 200
        || profile.variables.len() > 100
        || profile
            .variables
            .iter()
            .any(|(k, v)| !valid_name(k) || k == "baseUrl" || v.len() > 8192 || v.contains("{{"))
    {
        return Err("Invalid HTTP environment".into());
    }
    profile.origin = origin(&profile.origin)?;
    let rows = profiles(repository)?;
    if let Some(old) = rows.iter().find(|p| p.id == profile.id) {
        if old.origin != profile.origin {
            return Err("Create a new HTTP environment to change the origin".into());
        }
        profile.secrets = old.secrets.clone();
    } else {
        profile.secrets.clear();
    }
    let bytes = key(rows.is_empty()
        && !repository
            .list_http_requests("")?
            .iter()
            .any(|r| r.body_type == "application/x-mootool-encrypted"))?;
    repository.put_http_profile(&profile.id, &seal(&profile, &bytes, profile.id.as_bytes())?)?;
    Ok(profile)
}
fn account(profile: &HttpProfile, name: &str) -> String {
    let data = format!("{}:{}:{name}", profile.id, profile.origin);
    format!("http.secret.{:x}", Sha256::digest(data.as_bytes()))
}
pub(super) fn check_view(view: &Webview) -> Result<(), String> {
    if !matches!(view.label(), "main" | "tool-http") {
        return Err("HTTP workspace permission denied".into());
    }
    Ok(())
}
#[tauri::command]
pub fn list_http_profiles(
    webview: Webview,
    repository: tauri::State<'_, LocalDataRepository>,
    workspace: Option<String>,
) -> AppResult<Vec<HttpProfile>> {
    check_view(&webview)?;
    Ok(profiles(&repository.for_workspace(workspace))?)
}
#[tauri::command]
pub fn save_http_profile(
    webview: Webview,
    repository: tauri::State<'_, LocalDataRepository>,
    profile: HttpProfile,
    workspace: Option<String>,
) -> AppResult<HttpProfile> {
    check_view(&webview)?;
    Ok(save_profile(&repository.for_workspace(workspace), profile)?)
}
#[tauri::command]
pub fn set_http_profile_secret(
    webview: Webview,
    repository: tauri::State<'_, LocalDataRepository>,
    profile_id: String,
    name: String,
    value: String,
    workspace: Option<String>,
) -> AppResult<HttpProfile> {
    check_view(&webview)?;
    let repository = repository.for_workspace(workspace);
    let mut profile = profiles(&repository)?
        .into_iter()
        .find(|p| p.id == profile_id)
        .ok_or("HTTP environment not found")?;
    if !valid_name(&name)
        || value.len() > 2048
        || value.contains(['\r', '\n'])
        || (!profile.secrets.contains(&name) && profile.secrets.len() >= 100)
    {
        return Err("Invalid HTTP credential".into());
    }
    if !profile.origin.starts_with("https://") {
        return Err("HTTP credentials require HTTPS".into());
    }
    let entry = super::super::secure_credentials::credential_entry(&account(&profile, &name))
        .map_err(|_| STORE_ERROR)?;
    if value.is_empty() {
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => {}
            Err(_) => return Err(STORE_ERROR.into()),
        }
        profile.secrets.retain(|n| n != &name);
    } else {
        entry.set_password(&value).map_err(|_| STORE_ERROR)?;
        if !profile.secrets.contains(&name) {
            profile.secrets.push(name);
        }
    }
    repository.put_http_profile(
        &profile.id,
        &seal(&profile, &key(false)?, profile.id.as_bytes())?,
    )?;
    Ok(profile)
}
#[tauri::command]
pub fn delete_http_profile(
    webview: Webview,
    repository: tauri::State<'_, LocalDataRepository>,
    profile_id: String,
    workspace: Option<String>,
) -> AppResult<bool> {
    check_view(&webview)?;
    let repository = repository.for_workspace(workspace);
    let profile = profiles(&repository)?
        .into_iter()
        .find(|p| p.id == profile_id)
        .ok_or("HTTP environment not found")?;
    if !profile.secrets.is_empty() {
        return Err("Remove HTTP credentials before deleting the environment".into());
    }
    Ok(repository.delete_http_profile(&profile_id)?)
}
fn expand(
    value: &str,
    profile: Option<&HttpProfile>,
    allow_secret: bool,
    load: &impl Fn(&HttpProfile, &str) -> Result<String, String>,
) -> Result<String, String> {
    let mut result = String::new();
    let mut tail = value;
    while let Some((head, after)) = tail.split_once("{{") {
        result.push_str(head);
        let (reference, rest) = after
            .split_once("}}")
            .ok_or("Invalid HTTP environment reference")?;
        let p = profile.ok_or("Select an HTTP environment for references")?;
        if let Some(name) = reference.strip_prefix("secret:") {
            if !allow_secret || !p.secrets.iter().any(|n| n == name) {
                return Err("Invalid or unavailable HTTP credential reference".into());
            }
            result.push_str(&load(p, name)?);
        } else if reference == "baseUrl" {
            result.push_str(&p.origin);
        } else {
            result.push_str(
                p.variables
                    .get(reference)
                    .ok_or("Unknown HTTP environment variable")?,
            );
        }
        tail = rest;
    }
    result.push_str(tail);
    Ok(result)
}
fn resolve(
    request: &HttpRequestSpec,
    profile: Option<&HttpProfile>,
    load: impl Fn(&HttpProfile, &str) -> Result<String, String>,
) -> Result<HttpRequestSpec, String> {
    let mut copy = request.clone();
    copy.url = expand(&copy.url, profile, false, &load)?;
    if let Some(p) = profile
        && origin(&copy.url)? != p.origin
    {
        return Err("HTTP environment origin mismatch".into());
    }
    // All HTTP sends opt out of redirects when a credential can be present. This
    // also protects arbitrary header names, bodies, cookie values, and URL paths.
    copy.follow_redirects = false;
    for entry in &mut copy.headers {
        if entry.name.contains("{{")
            || entry.name.eq_ignore_ascii_case("host")
            || entry.name.eq_ignore_ascii_case("proxy-authorization")
        {
            return Err("Invalid HTTP header name".into());
        }
        if entry.enabled {
            entry.value = expand(&entry.value, profile, true, &load)?;
        }
    }
    for entry in &mut copy.params {
        if entry.name.contains("{{") {
            return Err("Invalid HTTP parameter name".into());
        }
        if entry.enabled {
            entry.value = expand(&entry.value, profile, false, &load)?;
        }
    }
    for entry in &mut copy.cookies {
        if entry.name.contains("{{") {
            return Err("Invalid HTTP cookie name".into());
        }
        if entry.enabled {
            entry.value = expand(&entry.value, profile, true, &load)?;
        }
    }
    copy.body = expand(&copy.body, profile, false, &load)?;
    copy.normalize()?;
    Ok(copy)
}
pub fn resolve_request(
    repository: &LocalDataRepository,
    request: &HttpRequestSpec,
) -> Result<HttpRequestSpec, String> {
    let profile = match &request.profile_id {
        Some(id) => Some(
            profiles(repository)?
                .into_iter()
                .find(|p| &p.id == id)
                .ok_or("HTTP environment not found")?,
        ),
        None => None,
    };
    resolve(request, profile.as_ref(), |profile, name| {
        if !profile.origin.starts_with("https://") {
            return Err("HTTP credentials require HTTPS".into());
        }
        super::super::secure_credentials::credential_entry(&account(profile, name))
            .map_err(|_| STORE_ERROR)?
            .get_password()
            .map_err(|_| "HTTP credential unavailable".into())
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn encryption_authenticates_and_does_not_store_plaintext() {
        let key = [42; 32];
        let encrypted = seal(&"synthetic-password", &key, b"test").unwrap();
        assert!(!encrypted.contains("synthetic-password"));
        assert_eq!(
            open::<String>(&encrypted, &key, b"test").unwrap(),
            "synthetic-password"
        );
        assert!(open::<String>(&encrypted, &[0; 32], b"test").is_err());
        assert!(open::<String>(&encrypted, &key, b"other").is_err());
    }
    #[test]
    fn protected_repository_roundtrip_never_writes_raw_sample_to_columns() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("http-protected-test.db");
        let repo = LocalDataRepository::open(path.clone()).unwrap();
        let item:SaveHttpRequestInput=serde_json::from_value(serde_json::json!({
            "name":"Test", "folder":"Examples","method":"POST","url":"https://example.invalid/synthetic-secret",
            "params":[],"headers":[{"name":"Authorization","value":"synthetic-header","enabled":true}],"cookies":[],
            "body":"synthetic-body","responseBody":"synthetic-response"
        })).unwrap();
        let unlocked = persist_encrypted(&repo, item, &[3; 32]).unwrap();
        assert_eq!(unlocked.url, "https://example.invalid/synthetic-secret");
        assert_eq!(unlocked.response_body, "synthetic-response");
        assert_eq!(unlocked.folder, "Examples");
        drop(repo);
        let repo = LocalDataRepository::open(path.clone()).unwrap();
        let raw = repo.list_http_requests("").unwrap().pop().unwrap();
        let reopened = protected_request(raw.clone(), &[3; 32]).unwrap();
        assert_eq!(reopened.response_body, "synthetic-response");
        assert_eq!(reopened.headers[0].value, "synthetic-header");
        let database_bytes = std::fs::read(path).unwrap();
        assert!(
            !database_bytes
                .windows(b"synthetic-".len())
                .any(|bytes| bytes == b"synthetic-")
        );
        assert!(raw.url.is_empty() && raw.headers.is_empty() && raw.response_body.is_empty());
        assert!(raw.body.starts_with(PREFIX) && !raw.body.contains("synthetic-"));
        assert!(protected_request(raw.clone(), &[4; 32]).is_err());
        let locked = locked_request(raw);
        assert!(locked.locked && locked.body.is_empty() && locked.url.is_empty());
        assert_eq!(locked.name, "Test");
        assert!(repo.delete_http_request(locked.id).unwrap());
    }
    #[test]
    fn references_are_origin_bound() {
        let profile = HttpProfile {
            id: uuid::Uuid::new_v4().to_string(),
            name: "test".into(),
            origin: "https://example.invalid".into(),
            variables: BTreeMap::from([("version".into(), "v1".into())]),
            secrets: vec!["TOKEN".into()],
        };
        let request:HttpRequestSpec=serde_json::from_value(serde_json::json!({"requestId":"a","method":"GET","url":"{{baseUrl}}/{{version}}","headers":[{"name":"Authorization","value":"Bearer {{secret:TOKEN}}","enabled":true}],"body":"","timeoutMs":1000,"followRedirects":true})).unwrap();
        let resolved = resolve(&request, Some(&profile), |_, _| Ok("sample".into())).unwrap();
        assert_eq!(resolved.url, "https://example.invalid/v1");
        assert_eq!(resolved.headers[0].value, "Bearer sample");
        assert!(!resolved.follow_redirects);
        let mut other = request;
        other.url = "https://wrong.invalid/".into();
        assert!(
            resolve(&other, Some(&profile), |_, _| panic!(
                "secret must not be read"
            ))
            .is_err()
        );
        other.url = "{{baseUrl}}/{{secret:TOKEN}}".into();
        assert!(
            resolve(&other, Some(&profile), |_, _| panic!(
                "secret must not be read"
            ))
            .is_err()
        );
    }
}
