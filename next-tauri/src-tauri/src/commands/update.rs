use std::{
    collections::HashMap,
    sync::{Arc, Mutex, MutexGuard},
    time::Duration,
};

use base64::{Engine, engine::general_purpose::STANDARD};
use futures_util::StreamExt;
use reqwest::{Client, Url, redirect::Policy};
use semver::Version;
use serde::Deserialize;
use serde_json::Value;
use sha2::{Digest, Sha512};
use tauri::{AppHandle, ipc::Channel};
use tauri_plugin_updater::{Update, UpdaterExt};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};
use tokio::sync::Notify;

use crate::contracts::{
    error::{AppError, AppResult},
    update::{ProductUpdateCheck, ProductUpdateEvent, ProductUpdateStatus},
};

const PRODUCT_ID: &str = "next-tauri";
const PRODUCT_NAME: &str = "MooTool Next Tauri";
const UPDATE_REGISTRY_URL: &str =
    "https://raw.githubusercontent.com/rememberber/MooTool/master/update-manifest.json";
const UPDATE_MANIFEST_URL: &str =
    "https://github.com/rememberber/MooTool/releases/download/next-tauri-updater/latest.json";
const MAX_REGISTRY_BYTES: usize = 1024 * 1024;
const MAX_RELEASE_NOTES_BYTES: usize = 64 * 1024;

#[derive(Default)]
pub struct ProductUpdateManager {
    state: Arc<Mutex<UpdateState>>,
}

#[derive(Default)]
struct UpdateState {
    pending: Option<Update>,
    prepared: Option<Arc<Vec<u8>>>,
    operation: UpdateOperation,
}

#[derive(Default)]
enum UpdateOperation {
    #[default]
    Idle,
    Checking,
    Downloading(Arc<Notify>),
    Installing,
}

struct ActiveUpdate(Arc<Mutex<UpdateState>>);

impl Drop for ActiveUpdate {
    fn drop(&mut self) {
        if let Ok(mut state) = self.0.lock() {
            state.operation = UpdateOperation::Idle;
        }
    }
}

impl ProductUpdateManager {
    fn lock(&self) -> AppResult<MutexGuard<'_, UpdateState>> {
        self.state
            .lock()
            .map_err(|_| AppError::new("update_state", "Update state is unavailable", true))
    }

    fn begin(&self, operation: UpdateOperation) -> AppResult<ActiveUpdate> {
        let mut state = self.lock()?;
        if !matches!(state.operation, UpdateOperation::Idle) {
            return Err(AppError::new(
                "update_busy",
                "Another update operation is in progress",
                true,
            ));
        }
        state.operation = operation;
        Ok(ActiveUpdate(self.state.clone()))
    }

    fn replace_pending(&self, update: Option<Update>) -> AppResult<bool> {
        let mut state = self.lock()?;
        let same_download =
            state
                .pending
                .as_ref()
                .zip(update.as_ref())
                .is_some_and(|(current, next)| {
                    current.version == next.version
                        && current.download_url == next.download_url
                        && current.signature == next.signature
                        && current.raw_json["platforms"] == next.raw_json["platforms"]
                });
        if !same_download {
            state.prepared = None;
        }
        state.pending = update;
        Ok(state.prepared.is_some())
    }
}

#[derive(Debug, Deserialize)]
struct UpdateRegistry {
    #[serde(rename = "schemaVersion")]
    schema_version: u32,
    products: HashMap<String, Value>,
}

#[derive(Debug, Deserialize)]
struct ProductRegistry {
    #[serde(rename = "displayName")]
    display_name: String,
    status: String,
    #[serde(rename = "updaterManifestUrl")]
    updater_manifest_url: Option<String>,
    #[serde(default)]
    releases: Vec<RegistryRelease>,
}

#[derive(Debug, Deserialize)]
struct RegistryRelease {
    version: String,
    prerelease: bool,
    notes: String,
}

#[derive(Debug)]
enum ProductFeed {
    Inactive,
    Active(Vec<RegistryRelease>),
}

fn select_release(current: &Version, releases: Vec<RegistryRelease>) -> Option<(Version, String)> {
    let mut eligible: Vec<_> = releases
        .into_iter()
        .filter_map(|release| {
            let version = Version::parse(&release.version).ok()?;
            if release.prerelease == version.pre.is_empty()
                || (current.pre.is_empty() && release.prerelease)
                || !version.cmp_precedence(current).is_gt()
            {
                return None;
            }
            Some((version, release.notes))
        })
        .collect();
    eligible.sort_by(|a, b| b.0.cmp_precedence(&a.0));
    let (target, _) = eligible.first()?;
    let notes = if eligible.len() == 1 {
        eligible[0].1.clone()
    } else {
        eligible
            .iter()
            .map(|(version, notes)| format!("## {version}\n\n{notes}"))
            .collect::<Vec<_>>()
            .join("\n\n---\n\n")
    };
    Some((target.clone(), limit_release_notes(&notes)))
}

fn package_metadata<'a>(version: &str, url: &Url, raw: &'a Value) -> AppResult<&'a Value> {
    let target = match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => ("darwin-aarch64", "mac-arm64.app.tar.gz"),
        ("macos", "x86_64") => ("darwin-x86_64", "mac-x64.app.tar.gz"),
        ("windows", "x86_64") => ("windows-x86_64", "win-x64-setup.exe"),
        ("linux", "x86_64") if url.path().ends_with(".deb") => {
            ("linux-x86_64-deb", "linux-x64.deb")
        }
        ("linux", "x86_64") => ("linux-x86_64", "linux-x64.AppImage"),
        _ => return Err(update_error("Unsupported update platform")),
    };
    let expected = format!(
        "{RELEASES_URL}/download/next-tauri-v{version}/MooTool-Next-Tauri-{version}-{}",
        target.1
    );
    let metadata = &raw["platforms"][target.0];
    if url.as_str() != expected
        || metadata["url"] != expected
        || metadata["size"].as_u64().unwrap_or_default() == 0
        || metadata["sha512"]
            .as_str()
            .is_none_or(|hash| hash.len() != 88)
    {
        return Err(update_error(
            "Unexpected Tauri update asset or integrity metadata",
        ));
    }
    Ok(metadata)
}

fn verify_download(metadata: &Value, bytes: &[u8]) -> AppResult<()> {
    if metadata["size"].as_u64() != Some(bytes.len() as u64)
        || metadata["sha512"] != STANDARD.encode(Sha512::digest(bytes))
    {
        return Err(update_error("Update size or SHA-512 mismatch"));
    }
    Ok(())
}

#[tauri::command]
pub async fn check_for_product_update(
    app: AppHandle,
    manager: tauri::State<'_, ProductUpdateManager>,
) -> AppResult<ProductUpdateCheck> {
    let _checking = manager.begin(UpdateOperation::Checking)?;
    let current_version = app.package_info().version.to_string();
    let feed = fetch_product_feed().await?;
    let ProductFeed::Active(releases) = feed else {
        manager.replace_pending(None)?;
        return Ok(ProductUpdateCheck::inactive(current_version));
    };

    let Some((target, notes)) = select_release(&app.package_info().version, releases) else {
        manager.replace_pending(None)?;
        return Ok(ProductUpdateCheck::up_to_date(current_version));
    };
    // Pin the selected release. A newer RC may already be on the legacy rolling feed.
    let endpoint = Url::parse(&format!(
        "{RELEASES_URL}/download/next-tauri-v{target}/latest.json"
    ))
    .map_err(update_error)?;
    let updater = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(update_error)?
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(update_error)?;
    let update = updater.check().await.map_err(update_error)?;
    let Some(update) = update else {
        manager.replace_pending(None)?;
        return Ok(ProductUpdateCheck::up_to_date(current_version));
    };

    if update.version != target.to_string() {
        return Err(update_error(
            "Updater version does not match the product registry",
        ));
    }
    package_metadata(&update.version, &update.download_url, &update.raw_json)?;
    let mut result = ProductUpdateCheck {
        status: ProductUpdateStatus::Available,
        current_version,
        latest_version: Some(update.version.clone()),
        release_notes: Some(notes),
        published_at: update_publication_date(update.date)?,
        release_url: Some(update_release_url(&update)),
        download_file_name: update
            .download_url
            .path_segments()
            .and_then(Iterator::last)
            .filter(|name| !name.is_empty())
            .map(str::to_owned),
        download_ready: false,
    };
    tracing::info!(
        product.id = PRODUCT_ID,
        update.current_version = %result.current_version,
        update.latest_version = %result.latest_version.as_deref().unwrap_or_default(),
        "Tauri product update is available"
    );
    result.download_ready = manager.replace_pending(Some(update))?;
    Ok(result)
}

#[tauri::command]
pub async fn download_product_update(
    manager: tauri::State<'_, ProductUpdateManager>,
    on_event: Channel<ProductUpdateEvent>,
) -> AppResult<()> {
    download_signed_package(&manager, &on_event).await
}

async fn download_signed_package(
    manager: &ProductUpdateManager,
    on_event: &Channel<ProductUpdateEvent>,
) -> AppResult<()> {
    let cancel = Arc::new(Notify::new());
    let _downloading = manager.begin(UpdateOperation::Downloading(cancel.clone()))?;
    let update = {
        let state = manager.lock()?;
        if state.prepared.is_some() {
            send_event(on_event, ProductUpdateEvent::Ready);
            return Ok(());
        }
        state.pending.clone().ok_or_else(|| {
            AppError::new(
                "update_not_pending",
                "Check for updates before starting an update download",
                false,
            )
        })?
    };
    send_event(on_event, ProductUpdateEvent::Started);
    let mut downloaded_bytes = 0_u64;
    let download = update.download(
        |chunk_length, content_length| {
            downloaded_bytes = downloaded_bytes.saturating_add(chunk_length as u64);
            send_event(
                on_event,
                ProductUpdateEvent::Progress {
                    chunk_length,
                    downloaded_bytes,
                    content_length,
                },
            );
        },
        || send_event(on_event, ProductUpdateEvent::Finished),
    );
    let bytes = tokio::select! {
        biased;
        _ = cancel.notified() => {
            send_event(on_event, ProductUpdateEvent::Cancelled);
            return Err(AppError::new("cancelled", "Update download cancelled", false));
        }
        result = download => result.map_err(update_error)?,
    };
    let metadata = package_metadata(&update.version, &update.download_url, &update.raw_json)?;
    verify_download(metadata, &bytes)?;
    manager.lock()?.prepared = Some(bytes.into());
    send_event(on_event, ProductUpdateEvent::Ready);
    Ok(())
}

#[tauri::command]
pub async fn install_downloaded_product_update(
    app: AppHandle,
    manager: tauri::State<'_, ProductUpdateManager>,
) -> AppResult<()> {
    install_signed_package(&app, &manager).await
}

async fn install_signed_package(app: &AppHandle, manager: &ProductUpdateManager) -> AppResult<()> {
    let installing = manager.begin(UpdateOperation::Installing)?;
    let (update, bytes) = {
        let state = manager.lock()?;
        state
            .pending
            .clone()
            .zip(state.prepared.clone())
            .ok_or_else(|| {
                AppError::new(
                    "update_not_ready",
                    "Download the update before installing it",
                    false,
                )
            })?
    };
    commands_before_restart(app);
    tauri::async_runtime::spawn_blocking(move || {
        update.install(bytes.as_slice()).map_err(update_error)?;
        let mut state = installing
            .0
            .lock()
            .map_err(|_| AppError::new("update_state", "Update state is unavailable", true))?;
        state.pending = None;
        state.prepared = None;
        Ok::<_, AppError>(())
    })
    .await
    .map_err(update_error)??;
    tracing::info!(product.id = PRODUCT_ID, "Tauri product update installed");
    Ok(())
}

#[tauri::command]
pub async fn install_product_update(
    app: AppHandle,
    manager: tauri::State<'_, ProductUpdateManager>,
    on_event: Channel<ProductUpdateEvent>,
) -> AppResult<()> {
    download_signed_package(&manager, &on_event).await?;
    install_signed_package(&app, &manager).await?;
    send_event(&on_event, ProductUpdateEvent::Installed);
    Ok(())
}

#[tauri::command]
pub fn cancel_product_update(manager: tauri::State<'_, ProductUpdateManager>) -> AppResult<bool> {
    let state = manager.lock()?;
    if let UpdateOperation::Downloading(cancel) = &state.operation {
        cancel.notify_one();
        return Ok(true);
    }
    Ok(false)
}

const PROJECT_URL: &str = "https://github.com/rememberber/MooTool";
const RELEASES_URL: &str = "https://github.com/rememberber/MooTool/releases";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ProductUpdatePage {
    Project,
    Release,
}

#[tauri::command]
pub fn open_product_update_page(
    manager: tauri::State<'_, ProductUpdateManager>,
    page: ProductUpdatePage,
) -> AppResult<()> {
    let url = match page {
        ProductUpdatePage::Project => PROJECT_URL.to_owned(),
        ProductUpdatePage::Release => manager
            .lock()?
            .pending
            .as_ref()
            .map_or_else(|| RELEASES_URL.to_owned(), update_release_url),
    };
    super::web_links::system_browser_command(&url)
        .spawn()
        .map_err(update_error)?;
    Ok(())
}

fn update_release_url(update: &Update) -> String {
    format!("{RELEASES_URL}/tag/next-tauri-v{}", update.version)
}

#[tauri::command]
pub fn relaunch_after_product_update(app: AppHandle) -> AppResult<()> {
    commands_before_restart(&app);
    app.restart()
}

fn commands_before_restart(app: &AppHandle) {
    super::desktop::flush_window_state(app);
}

async fn fetch_product_feed() -> AppResult<ProductFeed> {
    let client = Client::builder()
        .https_only(true)
        .redirect(Policy::limited(3))
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|error| update_network_error("create update registry client", error))?;
    let response = client
        .get(UPDATE_REGISTRY_URL)
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(|error| update_network_error("fetch update registry", error))?
        .error_for_status()
        .map_err(|error| update_network_error("fetch update registry", error))?;
    let registry_bytes = read_limited(response, MAX_REGISTRY_BYTES).await?;
    let registry: UpdateRegistry = serde_json::from_slice(&registry_bytes).map_err(|error| {
        AppError::new(
            "update_manifest_invalid",
            format!("Tauri update registry is invalid: {error}"),
            false,
        )
    })?;
    product_feed_from_registry(registry)
}

fn product_feed_from_registry(mut registry: UpdateRegistry) -> AppResult<ProductFeed> {
    if registry.schema_version != 1 {
        return Err(AppError::new(
            "update_manifest_invalid",
            "Unsupported Tauri update registry schema",
            false,
        ));
    }
    let product_value = registry.products.remove(PRODUCT_ID).ok_or_else(|| {
        AppError::new(
            "update_product_missing",
            "The next-tauri update product is missing",
            false,
        )
    })?;
    let product: ProductRegistry = serde_json::from_value(product_value).map_err(|error| {
        AppError::new(
            "update_manifest_invalid",
            format!("The next-tauri update product is invalid: {error}"),
            false,
        )
    })?;
    if product.display_name != PRODUCT_NAME {
        return Err(AppError::new(
            "update_product_mismatch",
            "The update product identity does not match MooTool Next Tauri",
            false,
        ));
    }
    if product.status == "planned" {
        return Ok(ProductFeed::Inactive);
    }
    if product.status != "active" {
        return Err(AppError::new(
            "update_product_inactive",
            "The next-tauri update product is not active",
            false,
        ));
    }
    let endpoint = product.updater_manifest_url.ok_or_else(|| {
        AppError::new(
            "update_manifest_missing",
            "The next-tauri updater manifest URL is missing",
            false,
        )
    })?;
    if endpoint != UPDATE_MANIFEST_URL {
        return Err(AppError::new(
            "update_manifest_untrusted",
            "The next-tauri updater manifest URL is not trusted",
            false,
        ));
    }
    Ok(ProductFeed::Active(product.releases))
}

async fn read_limited(response: reqwest::Response, limit: usize) -> AppResult<Vec<u8>> {
    if response
        .content_length()
        .is_some_and(|length| length > limit as u64)
    {
        return Err(AppError::new(
            "update_manifest_too_large",
            "The Tauri update registry is too large",
            false,
        ));
    }
    let mut bytes = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|error| update_network_error("read update registry", error))?;
        if bytes.len().saturating_add(chunk.len()) > limit {
            return Err(AppError::new(
                "update_manifest_too_large",
                "The Tauri update registry is too large",
                false,
            ));
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

fn send_event(channel: &Channel<ProductUpdateEvent>, event: ProductUpdateEvent) {
    if let Err(error) = channel.send(event) {
        tracing::warn!(error = %error, "failed to publish update progress");
    }
}

fn update_publication_date(date: Option<OffsetDateTime>) -> AppResult<Option<String>> {
    date.map(|date| date.format(&Rfc3339))
        .transpose()
        .map_err(update_error)
}

fn limit_release_notes(value: &str) -> String {
    if value.len() <= MAX_RELEASE_NOTES_BYTES {
        return value.to_owned();
    }
    let mut boundary = MAX_RELEASE_NOTES_BYTES;
    while !value.is_char_boundary(boundary) {
        boundary -= 1;
    }
    format!("{}…", &value[..boundary])
}

fn update_network_error(action: &str, error: impl std::fmt::Display) -> AppError {
    AppError::new(
        "update_network",
        format!("Failed to {action}: {error}"),
        true,
    )
}

fn update_error(error: impl std::fmt::Display) -> AppError {
    AppError::new(
        "update_failed",
        format!("Tauri update operation failed: {error}"),
        true,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn registry(status: &str, endpoint: Option<&str>) -> UpdateRegistry {
        let mut products = HashMap::new();
        products.insert(
            PRODUCT_ID.to_owned(),
            serde_json::json!({
                "displayName": PRODUCT_NAME,
                "status": status,
                "updaterManifestUrl": endpoint,
                "releases": []
            }),
        );
        products.insert(
            "next-electron".to_owned(),
            serde_json::json!({
                "displayName": "MooTool Next Electron",
                "status": "active",
                "updaterManifestUrl": "https://example.invalid/electron.json"
            }),
        );
        UpdateRegistry {
            schema_version: 1,
            products,
        }
    }

    #[test]
    fn selects_only_newer_versions_in_channel_and_collects_skipped_notes() {
        let releases = || {
            ["1.0.1", "1.0.0", "1.0.2-rc.9", "1.0.2-rc.10", "0.9.9"]
                .into_iter()
                .map(|v| RegistryRelease {
                    version: v.into(),
                    prerelease: v.contains('-'),
                    notes: format!("changes for {v}"),
                })
                .collect()
        };
        let (target, notes) = select_release(&Version::new(1, 0, 0), releases()).unwrap();
        assert_eq!(target, Version::new(1, 0, 1));
        assert_eq!(notes, "changes for 1.0.1");
        assert!(select_release(&target, releases()).is_none());
        let current = Version::parse("1.0.0-rc.1").unwrap();
        let (target, notes) = select_release(&current, releases()).unwrap();
        assert_eq!(target.to_string(), "1.0.2-rc.10");
        assert!(notes.starts_with("## 1.0.2-rc.10"));
        assert!(notes.contains("changes for 1.0.2-rc.9"));
        assert!(notes.ends_with("changes for 1.0.0"));
        assert!(!notes.contains("0.9.9"));
    }

    #[test]
    fn download_requires_matching_length_and_digest() {
        let bytes = b"signed installer";
        let metadata = serde_json::json!({
            "size": bytes.len(),
            "sha512": STANDARD.encode(Sha512::digest(bytes))
        });
        assert!(verify_download(&metadata, bytes).is_ok());
        assert!(verify_download(&metadata, b"signed installe").is_err());
        assert!(verify_download(&metadata, b"signed installeR").is_err());
    }

    #[test]
    fn check_download_and_install_operations_do_not_overlap() {
        let manager = ProductUpdateManager::default();
        let check = manager.begin(UpdateOperation::Checking).unwrap();
        assert!(manager.begin(UpdateOperation::Installing).is_err());
        drop(check);
        let download = manager
            .begin(UpdateOperation::Downloading(Arc::new(Notify::new())))
            .unwrap();
        assert!(manager.begin(UpdateOperation::Checking).is_err());
        drop(download);
        assert!(manager.begin(UpdateOperation::Installing).is_ok());
    }

    #[test]
    fn planned_product_does_not_contact_an_update_endpoint() {
        assert!(matches!(
            product_feed_from_registry(registry("planned", Some(UPDATE_MANIFEST_URL)))
                .expect("planned feed"),
            ProductFeed::Inactive
        ));
    }

    #[test]
    fn active_product_accepts_only_the_tauri_channel_endpoint() {
        let feed = product_feed_from_registry(registry("active", Some(UPDATE_MANIFEST_URL)))
            .expect("active feed");
        assert!(matches!(feed, ProductFeed::Active(releases) if releases.is_empty()));
        let error = product_feed_from_registry(registry(
            "active",
            Some("https://example.invalid/electron.json"),
        ))
        .expect_err("foreign endpoint must be rejected");
        assert_eq!(error.code, "update_manifest_untrusted");
    }

    #[test]
    fn product_identity_and_schema_are_enforced() {
        let mut wrong_schema = registry("active", Some(UPDATE_MANIFEST_URL));
        wrong_schema.schema_version = 2;
        assert_eq!(
            product_feed_from_registry(wrong_schema)
                .expect_err("schema must be rejected")
                .code,
            "update_manifest_invalid"
        );

        let mut wrong_product = registry("active", Some(UPDATE_MANIFEST_URL));
        wrong_product.products.insert(
            PRODUCT_ID.to_owned(),
            serde_json::json!({
                "displayName": "MooTool Next Electron",
                "status": "active",
                "updaterManifestUrl": UPDATE_MANIFEST_URL
            }),
        );
        assert_eq!(
            product_feed_from_registry(wrong_product)
                .expect_err("identity must be rejected")
                .code,
            "update_product_mismatch"
        );
    }

    #[test]
    fn release_notes_are_truncated_on_a_unicode_boundary() {
        let notes = "界".repeat(MAX_RELEASE_NOTES_BYTES);
        let limited = limit_release_notes(&notes);
        assert!(limited.ends_with('…'));
        assert!(limited.len() <= MAX_RELEASE_NOTES_BYTES + '…'.len_utf8());
    }

    #[test]
    fn publication_date_uses_javascript_compatible_rfc3339() {
        let date = OffsetDateTime::from_unix_timestamp(1_788_647_469).expect("release timestamp");
        assert_eq!(
            update_publication_date(Some(date)).expect("UTC date"),
            Some("2026-09-05T22:31:09Z".to_owned())
        );
        let offset = time::UtcOffset::from_hms(8, 0, 0).expect("offset");
        assert_eq!(
            update_publication_date(Some(date.to_offset(offset))).expect("offset date"),
            Some("2026-09-06T06:31:09+08:00".to_owned())
        );
        assert_eq!(update_publication_date(None).expect("absent date"), None);
    }
}
