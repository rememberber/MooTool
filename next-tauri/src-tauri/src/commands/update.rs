use std::{
    collections::{HashMap, HashSet},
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
#[cfg(target_os = "macos")]
use tauri::Manager;
use tauri::{
    AppHandle,
    ipc::Channel,
    utils::{config::BundleType, platform::bundle_type},
};
use tauri_plugin_updater::{Update, UpdaterExt};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};
use tokio::sync::Notify;

use crate::contracts::{
    error::{AppError, AppResult},
    runtime::{PRODUCT_ID, PRODUCT_NAME},
    update::{
        ProductUpdateCheck, ProductUpdateEvent, ProductUpdateStatus, UpdateDownload, UpdatePlatform,
    },
};

const UPDATE_REGISTRY_URL: &str =
    "https://raw.githubusercontent.com/rememberber/MooTool/master/update-manifest.json";
const UPDATE_MANIFEST_URL: &str =
    "https://github.com/rememberber/MooTool/releases/download/next-tauri-updater/latest.json";
const MAX_REGISTRY_BYTES: usize = 1024 * 1024;
const MAX_SIGNATURE_BYTES: usize = 16 * 1024;
const MAX_UPDATE_BYTES: u64 = 512 * 1024 * 1024;

fn trusted_url(url: &Url) -> bool {
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && matches!(
            url.host_str(),
            Some(
                "github.com"
                    | "raw.githubusercontent.com"
                    | "release-assets.githubusercontent.com"
                    | "objects.githubusercontent.com"
            )
        )
}
fn trusted_redirect() -> Policy {
    Policy::custom(|attempt| {
        if attempt.previous().len() >= 5 || !trusted_url(attempt.url()) {
            attempt.error("Untrusted MooTool release redirect")
        } else {
            attempt.follow()
        }
    })
}
fn release_client(timeout: Duration) -> AppResult<Client> {
    Client::builder()
        .https_only(true)
        .redirect(trusted_redirect())
        .timeout(timeout)
        .user_agent("MooTool-Next-Tauri-Updater")
        .build()
        .map_err(update_error)
}
// Only the bounded, read-only metadata requests are retried. A failed signature,
// unexpected release identity, or oversized body is never accepted or retried.
fn transient_metadata_status(status: reqwest::StatusCode) -> bool {
    matches!(status.as_u16(), 408 | 429 | 500 | 502 | 503 | 504)
}

async fn fetch_metadata(
    client: &Client,
    url: impl AsRef<str>,
    limit: usize,
    missing_allowed: bool,
) -> AppResult<Option<Vec<u8>>> {
    let url = Url::parse(url.as_ref()).map_err(update_error)?;
    if !trusted_url(&url) {
        return Err(update_error("Untrusted update metadata URL"));
    }
    fetch_metadata_with_retry(client, url, limit, missing_allowed).await
}

async fn fetch_metadata_with_retry(
    client: &Client,
    url: Url,
    limit: usize,
    missing_allowed: bool,
) -> AppResult<Option<Vec<u8>>> {
    let backoff = [Duration::from_millis(400), Duration::from_millis(1100)];
    for attempt in 0..=backoff.len() {
        let response = client
            .get(url.clone())
            .header(
                "Accept",
                "application/json, text/plain, application/octet-stream",
            )
            .send()
            .await;
        let result = match response {
            Ok(response) => {
                let status = response.status();
                if missing_allowed && status == reqwest::StatusCode::NOT_FOUND {
                    return Ok(None);
                }
                if transient_metadata_status(status) && attempt < backoff.len() {
                    let retry_after = response
                        .headers()
                        .get(reqwest::header::RETRY_AFTER)
                        .and_then(|value| value.to_str().ok())
                        .and_then(|value| value.parse::<u64>().ok())
                        .map(|seconds| Duration::from_secs(seconds.min(4)))
                        .unwrap_or(backoff[attempt]);
                    drop(response);
                    tokio::time::sleep(retry_after.max(backoff[attempt])).await;
                    continue;
                }
                match response.error_for_status() {
                    Ok(response) => read_limited(response, limit).await.map(Some),
                    Err(error) => {
                        return Err(AppError::new(
                            "update_network",
                            format!("Failed to fetch update metadata: {error}"),
                            transient_metadata_status(status),
                        ));
                    }
                }
            }
            Err(error) => {
                // A redirect-policy or malformed URL error is not transient.
                let retryable = error.is_timeout()
                    || error.is_connect()
                    || (!error.is_redirect() && !error.is_builder() && error.is_request());
                Err(AppError::new(
                    "update_network",
                    format!("Failed to fetch update metadata: {error}"),
                    retryable,
                ))
            }
        };
        match result {
            Err(error)
                if error.code == "update_network" && error.retryable && attempt < backoff.len() =>
            {
                tokio::time::sleep(backoff[attempt]).await;
            }
            result => return result,
        }
    }
    Err(update_network_error(
        "fetch update metadata",
        "retry limit reached",
    ))
}

fn pinned_key() -> AppResult<String> {
    let config: Value =
        serde_json::from_str(include_str!("../../tauri.conf.json")).map_err(update_error)?;
    config["plugins"]["updater"]["pubkey"]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| update_error("Missing embedded Tauri trust anchor"))
}
fn verify_signature_with_key(bytes: &[u8], signature: &str, public_key: &str) -> AppResult<()> {
    if signature.len() > MAX_SIGNATURE_BYTES {
        return Err(update_error("Update signature is too large"));
    }
    let key = String::from_utf8(STANDARD.decode(public_key).map_err(update_error)?)
        .map_err(update_error)?;
    let signature = String::from_utf8(STANDARD.decode(signature.trim()).map_err(update_error)?)
        .map_err(update_error)?;
    let key = minisign_verify::PublicKey::decode(&key).map_err(update_error)?;
    let signature = minisign_verify::Signature::decode(&signature).map_err(update_error)?;
    key.verify(bytes, &signature, true)
        .map_err(|_| update_error("Tauri update signature verification failed"))
}
fn verify_signature(bytes: &[u8], signature: &str) -> AppResult<()> {
    verify_signature_with_key(bytes, signature, &pinned_key()?)
}
async fn signed_manifest(
    version: &Version,
    expected_asset: &RegistryAsset,
) -> AppResult<Option<Value>> {
    let client = release_client(Duration::from_secs(12))?;
    // Older releases without a metadata signature remain manually installable.
    // A transient failure is never mistaken for an unsigned legacy release.
    let Some(signature) = fetch_metadata(
        &client,
        asset_url(version, "latest.json.sig"),
        MAX_SIGNATURE_BYTES,
        true,
    )
    .await?
    else {
        return Ok(None);
    };
    let bytes = fetch_metadata(
        &client,
        asset_url(version, "latest.json"),
        MAX_REGISTRY_BYTES,
        false,
    )
    .await?
    .ok_or_else(|| update_error("Missing signed update metadata"))?;
    verify_signature(
        &bytes,
        std::str::from_utf8(&signature).map_err(update_error)?,
    )?;
    let raw: Value = serde_json::from_slice(&bytes).map_err(update_error)?;
    if raw["schema_version"] != 1
        || raw["product_id"] != PRODUCT_ID
        || raw["version"] != version.to_string()
        || raw["release_tag"] != format!("next-tauri-v{version}")
        || raw["release_url"] != update_release_url(version)
        || !raw["registry_sha512"].as_str().is_some_and(valid_digest)
    {
        return Err(update_error(
            "Signed update metadata has an unexpected product, version or release identity",
        ));
    }
    let registry = fetch_metadata(
        &client,
        asset_url(version, "next-tauri-release.json"),
        MAX_REGISTRY_BYTES,
        false,
    )
    .await?
    .ok_or_else(|| update_error("Missing signed release registry"))?;
    if raw["registry_sha512"] != STANDARD.encode(Sha512::digest(&registry)) {
        return Err(update_error(
            "Signed Tauri release registry digest mismatch",
        ));
    }
    let signed_release: RegistryRelease =
        serde_json::from_slice(&registry).map_err(update_error)?;
    if signed_release.version != *version
        || signed_release.prerelease == version.pre.is_empty()
        || raw["notes"] != signed_release.notes
        || signed_release
            .assets
            .iter()
            .filter(|asset| *asset == expected_asset)
            .count()
            != 1
    {
        return Err(update_error(
            "Signed Tauri release registry does not match the selected product/platform installer",
        ));
    }
    Ok(Some(raw))
}
// Electron's limits count UTF-16 code units, including the separators.
const MAX_RELEASE_NOTES: usize = 12_000;
const MAX_VERSION_NOTES: usize = 5_000;
const MAX_VERSION_TITLE: usize = 300;

#[derive(Default)]
pub struct ProductUpdateManager {
    state: Arc<Mutex<UpdateState>>,
}

#[derive(Default)]
struct UpdateState {
    release: Option<Version>,
    pending: Option<Update>,
    prepared: Option<Arc<Vec<u8>>>,
    operation: UpdateOperation,
    #[cfg(target_os = "macos")]
    install_plan: Option<super::mac_update::InstallPlan>,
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

    fn replace_pending(&self, release: Option<Version>, update: Option<Update>) -> AppResult<bool> {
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
            #[cfg(target_os = "macos")]
            {
                state.install_plan = None;
            }
        }
        state.release = release;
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
    version: Version,
    prerelease: bool,
    #[serde(default)]
    title: String,
    #[serde(default)]
    notes: String,
    #[serde(default)]
    assets: Vec<RegistryAsset>,
}

#[derive(Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct RegistryAsset {
    platform: String,
    architecture: String,
    package_type: String,
    file_name: String,
    url: String,
    size: u64,
    sha512: String,
}

#[derive(Debug)]
enum ProductFeed {
    Inactive,
    Active(Vec<RegistryRelease>),
}

struct SelectedRelease {
    version: Version,
    notes: String,
    assets: Vec<RegistryAsset>,
}

fn select_release(current: &Version, releases: Vec<RegistryRelease>) -> Option<SelectedRelease> {
    let mut eligible: Vec<_> = releases
        .into_iter()
        .filter(|release| !current.pre.is_empty() || !release.prerelease)
        .collect();
    eligible.sort_by(|a, b| b.version.cmp_precedence(&a.version));
    // Keep the most recent sections within the limit, then show changes in upgrade order.
    let mut sections = Vec::new();
    let mut length = 0;
    for release in &eligible {
        if !release.version.cmp_precedence(current).is_gt() {
            break;
        }
        let version = release.version.to_string();
        let title = limit_text(&release.title, MAX_VERSION_TITLE);
        let heading = if title.is_empty() {
            version
        } else if title.contains(&version) {
            title.to_owned()
        } else {
            format!("{} — {title}", release.version)
        };
        let body = limit_text(&release.notes, MAX_VERSION_NOTES);
        let section = if body.is_empty() {
            heading
        } else {
            format!("{heading}\n{body}")
        };
        length += section.encode_utf16().count() + if sections.is_empty() { 0 } else { 2 };
        if !sections.is_empty() && length > MAX_RELEASE_NOTES {
            break;
        }
        sections.push(limit_text(&section, MAX_RELEASE_NOTES).to_owned());
    }
    sections.reverse();
    let release = eligible.into_iter().next()?;
    Some(SelectedRelease {
        version: release.version,
        notes: sections.join("\n\n"),
        assets: release.assets,
    })
}

#[derive(Clone, Copy)]
struct UpdateTarget {
    key: &'static str,
    platform: &'static str,
    architecture: &'static str,
    package_type: &'static str,
    installer: &'static str,
    updater: &'static str,
}

impl UpdateTarget {
    fn for_bundle(base: &str, bundle: Option<BundleType>) -> Option<Self> {
        // The plugin normally falls back to the generic Linux key (AppImage) even for DEB.
        // Pin one key so the downloaded bytes always match the native install method.
        let (key, platform, architecture, package_type, installer, updater) = match (base, bundle) {
            ("darwin-aarch64", _) => (
                "darwin-aarch64",
                "darwin",
                "arm64",
                "dmg",
                "mac-arm64.dmg",
                "mac-arm64.app.tar.gz",
            ),
            ("darwin-x86_64", _) => (
                "darwin-x86_64",
                "darwin",
                "x64",
                "dmg",
                "mac-x64.dmg",
                "mac-x64.app.tar.gz",
            ),
            ("windows-x86_64", Some(BundleType::Nsis) | None) => (
                "windows-x86_64",
                "win32",
                "x64",
                "nsis",
                "win-x64-setup.exe",
                "win-x64-setup.exe",
            ),
            ("linux-x86_64", Some(BundleType::Deb)) => (
                "linux-x86_64-deb",
                "linux",
                "x64",
                "deb",
                "linux-x64.deb",
                "linux-x64.deb",
            ),
            ("linux-x86_64", Some(BundleType::AppImage) | None) => (
                "linux-x86_64",
                "linux",
                "x64",
                "appimage",
                "linux-x64.AppImage",
                "linux-x64.AppImage",
            ),
            _ => return None,
        };
        Some(Self {
            key,
            platform,
            architecture,
            package_type,
            installer,
            updater,
        })
    }

    fn asset(self, release: &SelectedRelease) -> AppResult<Option<&RegistryAsset>> {
        let Some(asset) = release.assets.iter().find(|a| {
            a.platform == self.platform
                && a.architecture == self.architecture
                && a.package_type == self.package_type
        }) else {
            return Ok(None);
        };
        let name = format!("MooTool-Next-Tauri-{}-{}", release.version, self.installer);
        if asset.file_name != name
            || asset.url != asset_url(&release.version, &name)
            || asset.size == 0
            || !valid_digest(&asset.sha512)
        {
            return Err(update_error("Invalid Tauri installer in product registry"));
        }
        Ok(Some(asset))
    }

    fn validate(
        self,
        version: &Version,
        asset: &RegistryAsset,
        url: &Url,
        raw: &Value,
    ) -> AppResult<UpdateDownload> {
        let name = format!("MooTool-Next-Tauri-{version}-{}", self.updater);
        let metadata = &raw["platforms"][self.key];
        let size = metadata["size"].as_u64().unwrap_or_default();
        let sha512 = metadata["sha512"].as_str().unwrap_or_default();
        // macOS publishes a DMG for manual installs and a separate signed application archive.
        if url.as_str() != asset_url(version, &name)
            || metadata["url"] != url.as_str()
            || size == 0
            || size > MAX_UPDATE_BYTES
            || !valid_digest(sha512)
            || (self.installer == self.updater
                && (metadata["size"] != asset.size || metadata["sha512"] != asset.sha512))
        {
            return Err(update_error(
                "Unexpected Tauri update asset or integrity metadata",
            ));
        }
        Ok(UpdateDownload {
            file_name: name,
            package_type: if self.platform == "darwin" {
                "app.tar.gz"
            } else {
                self.package_type
            },
            url: url.to_string(),
            size,
            sha512: sha512.to_owned(),
        })
    }
}

fn valid_digest(value: &str) -> bool {
    value.len() == 88 && STANDARD.decode(value).is_ok_and(|bytes| bytes.len() == 64)
}

fn asset_url(version: &Version, name: &str) -> String {
    format!("{RELEASES_URL}/download/next-tauri-v{version}/{name}")
}

fn verify_download(metadata: &Value, bytes: &[u8]) -> AppResult<()> {
    if metadata["size"].as_u64() != Some(bytes.len() as u64)
        || metadata["sha512"] != STANDARD.encode(Sha512::digest(bytes))
    {
        return Err(update_error("Update size or SHA-512 mismatch"));
    }
    Ok(())
}

fn check_result(
    current_version: String,
    status: ProductUpdateStatus,
) -> AppResult<ProductUpdateCheck> {
    Ok(ProductUpdateCheck {
        product_id: PRODUCT_ID,
        product_name: PRODUCT_NAME,
        target: UpdatePlatform::current(),
        checked_at: OffsetDateTime::now_utc()
            .format(&Rfc3339)
            .map_err(update_error)?,
        current_version,
        status,
        latest_version: None,
        release_notes: None,
        published_at: None,
        release_url: None,
        download: None,
        download_file_name: None,
        download_ready: false,
    })
}

#[tauri::command]
pub async fn check_for_product_update(
    app: AppHandle,
    manager: tauri::State<'_, ProductUpdateManager>,
) -> AppResult<ProductUpdateCheck> {
    let _checking = manager.begin(UpdateOperation::Checking)?;
    let current_version = app.package_info().version.to_string();
    let ProductFeed::Active(releases) = fetch_product_feed().await? else {
        manager.replace_pending(None, None)?;
        return check_result(current_version, ProductUpdateStatus::Inactive);
    };

    let Some(release) = select_release(&app.package_info().version, releases) else {
        manager.replace_pending(None, None)?;
        return check_result(current_version, ProductUpdateStatus::UpToDate);
    };
    if !release
        .version
        .cmp_precedence(&app.package_info().version)
        .is_gt()
    {
        let mut result = check_result(current_version, ProductUpdateStatus::UpToDate)?;
        result.latest_version = Some(release.version.to_string());
        result.release_url = Some(update_release_url(&release.version));
        manager.replace_pending(Some(release.version), None)?;
        return Ok(result);
    }
    let update = find_signed_update(&app, &release).await?;
    present_release(&manager, current_version, release, update)
}

async fn find_signed_update(
    app: &AppHandle,
    release: &SelectedRelease,
) -> AppResult<Option<(Update, UpdateDownload)>> {
    let Some(target) = tauri_plugin_updater::target()
        .and_then(|base| UpdateTarget::for_bundle(&base, bundle_type()))
    else {
        return Ok(None);
    };
    let Some(asset) = target.asset(release)? else {
        return Ok(None);
    };
    let Some(verified_manifest) = signed_manifest(&release.version, asset).await? else {
        return Ok(None);
    };
    // Pin the selected release. A newer RC may already be on the legacy rolling feed.
    let endpoint = Url::parse(&asset_url(&release.version, "latest.json")).map_err(update_error)?;
    let updater = app
        .updater_builder()
        .target(target.key)
        .endpoints(vec![endpoint])
        .map_err(update_error)?
        .timeout(Duration::from_secs(30))
        .configure_client(|builder| builder.https_only(true).redirect(trusted_redirect()))
        .build()
        .map_err(update_error)?;
    let update = match updater.check().await {
        Err(tauri_plugin_updater::Error::TargetNotFound(_)) => return Ok(None),
        Err(error) => return Err(update_error(error)),
        Ok(Some(update)) if update.version == release.version.to_string() => update,
        _ => {
            return Err(update_error(
                "Updater version does not match the product registry",
            ));
        }
    };
    if verified_manifest != update.raw_json {
        return Err(update_error(
            "Tauri updater metadata changed after signature verification",
        ));
    }
    let download = target.validate(
        &release.version,
        asset,
        &update.download_url,
        &update.raw_json,
    )?;
    Ok(Some((update, download)))
}

fn present_release(
    manager: &ProductUpdateManager,
    current_version: String,
    release: SelectedRelease,
    payload: Option<(Update, UpdateDownload)>,
) -> AppResult<ProductUpdateCheck> {
    let (update, download) = payload.unzip();
    let mut result = check_result(current_version, ProductUpdateStatus::Available)?;
    result.latest_version = Some(release.version.to_string());
    result.release_notes = Some(release.notes);
    result.published_at = update_publication_date(update.as_ref().and_then(|u| u.date))?;
    result.release_url = Some(update_release_url(&release.version));
    result.download_file_name = download.as_ref().map(|package| package.file_name.clone());
    result.download = download;
    result.download_ready = manager.replace_pending(Some(release.version), update)?;
    tracing::info!(
        product.id = PRODUCT_ID,
        update.current_version = %result.current_version,
        update.latest_version = %result.latest_version.as_deref().unwrap_or_default(),
        "Tauri product update is available"
    );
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
    let metadata = &update.raw_json["platforms"][&update.target];
    let expected = metadata["size"]
        .as_u64()
        .filter(|n| *n > 0 && *n <= MAX_UPDATE_BYTES)
        .ok_or_else(|| update_error("Invalid signed update size"))?;
    let download = async {
        if !trusted_url(&update.download_url) {
            return Err(update_error("Untrusted update asset URL"));
        }
        let client = release_client(Duration::from_secs(20 * 60))?;
        let response = client
            .get(update.download_url.clone())
            .send()
            .await
            .map_err(update_error)?
            .error_for_status()
            .map_err(update_error)?;
        if response
            .content_length()
            .is_some_and(|size| size != expected)
        {
            return Err(update_error("Update size differs from signed metadata"));
        }
        let mut bytes = Vec::new();
        let mut stream = response.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(update_error)?;
            if bytes.len() as u64 + chunk.len() as u64 > expected {
                return Err(update_error("Update exceeds signed size"));
            }
            bytes.extend_from_slice(&chunk);
            send_event(
                on_event,
                ProductUpdateEvent::Progress {
                    chunk_length: chunk.len(),
                    downloaded_bytes: bytes.len() as u64,
                    content_length: Some(expected),
                },
            );
        }
        verify_download(metadata, &bytes)?;
        verify_signature(&bytes, &update.signature)?;
        Ok::<_, AppError>(bytes)
    };
    let bytes = tokio::select! {
        biased;
        _=cancel.notified()=>{
            send_event(on_event,ProductUpdateEvent::Cancelled);
            return Err(AppError::new("cancelled","Update download cancelled",false));
        }
        result=download=>result?,
    };
    send_event(on_event, ProductUpdateEvent::Finished);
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
    #[cfg(target_os = "macos")]
    let (version, profile) = {
        let settings = app.state::<crate::repositories::settings::SettingsRepository>();
        let snapshot = settings.snapshot();
        let data = super::settings::data_directory(app, &snapshot).map_err(update_error)?;
        let db = super::settings::database_file(app, &snapshot).map_err(update_error)?;
        let config = settings.file_path().to_owned();
        let mut roots = vec![
            data.clone(),
            app.path().app_data_dir().map_err(update_error)?,
            app.path().app_config_dir().map_err(update_error)?,
            snapshot.vault.resolved_json_vault(&data),
        ];
        if !snapshot.vault.quick_note_path.trim().is_empty() {
            roots.push(std::path::PathBuf::from(&snapshot.vault.quick_note_path));
        }
        let profile = super::mac_update::Profile { config, db, roots };
        (app.package_info().version.to_string(), profile)
    };
    tauri::async_runtime::spawn_blocking(move || {
        verify_download(
            &update.raw_json["platforms"][&update.target],
            bytes.as_slice(),
        )?;
        verify_signature(bytes.as_slice(), &update.signature)?;
        #[cfg(target_os = "macos")]
        {
            let plan =
                super::mac_update::prepare(bytes.as_slice(), &version, &update.version, profile)
                    .map_err(update_error)?;
            let mut state = installing
                .0
                .lock()
                .map_err(|_| update_error("Update state is unavailable"))?;
            state.install_plan = Some(plan);
        }
        #[cfg(not(target_os = "macos"))]
        {
            update.install(bytes.as_slice()).map_err(update_error)?;
            let mut state = installing
                .0
                .lock()
                .map_err(|_| update_error("Update state is unavailable"))?;
            state.pending = None;
            state.prepared = None;
        }
        Ok::<_, AppError>(())
    })
    .await
    .map_err(update_error)??;
    tracing::info!(product.id = PRODUCT_ID, "Tauri product update prepared");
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
pub fn product_update_recovery() -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        super::mac_update::recovery_notice()
    }
    #[cfg(not(target_os = "macos"))]
    {
        None
    }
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
            .release
            .as_ref()
            .map_or_else(|| RELEASES_URL.to_owned(), update_release_url),
    };
    super::web_links::system_browser_command(&url)
        .spawn()
        .map_err(update_error)?;
    Ok(())
}

fn update_release_url(version: &Version) -> String {
    format!("{RELEASES_URL}/tag/next-tauri-v{version}")
}

#[tauri::command]
pub async fn relaunch_after_product_update(
    app: AppHandle,
    manager: tauri::State<'_, ProductUpdateManager>,
) -> AppResult<()> {
    commands_before_restart(&app);
    #[cfg(target_os = "macos")]
    {
        let mut plan = manager.lock()?.install_plan.take().ok_or_else(|| {
            update_error("No verified staged macOS update. Please download again.")
        })?;
        tauri::async_runtime::spawn_blocking(move || plan.launch().map_err(update_error))
            .await
            .map_err(update_error)??;
        app.exit(0);
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = manager;
        app.restart()
    }
}

pub(super) fn restart_application(app: AppHandle) -> AppResult<()> {
    commands_before_restart(&app);
    app.restart()
}
fn commands_before_restart(app: &AppHandle) {
    super::desktop::flush_window_state(app);
}

async fn fetch_product_feed() -> AppResult<ProductFeed> {
    let client = release_client(Duration::from_secs(12))?;
    let registry_bytes = fetch_metadata(
        &client,
        Url::parse(UPDATE_REGISTRY_URL).map_err(update_error)?,
        MAX_REGISTRY_BYTES,
        false,
    )
    .await?
    .ok_or_else(|| update_error("Missing update registry"))?;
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
    let mut versions = HashSet::new();
    for entry in &product.releases {
        if entry.prerelease == entry.version.pre.is_empty() || !versions.insert(&entry.version) {
            return Err(update_error(
                "Duplicate version or incorrect prerelease flag in Tauri registry",
            ));
        }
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

fn limit_text(value: &str, units: usize) -> &str {
    let mut remaining = units;
    for (offset, character) in value.char_indices() {
        if character.len_utf16() > remaining {
            return &value[..offset];
        }
        remaining -= character.len_utf16();
    }
    value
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

    #[tokio::test(flavor = "current_thread")]
    async fn update_metadata_retries_transient_response_but_not_missing_or_oversized() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = Url::parse(&format!(
            "http://{}/registry",
            listener.local_addr().unwrap()
        ))
        .unwrap();
        let server = tokio::spawn(async move {
            for reply in [
                "HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}",
                "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                "HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\n1234",
            ] {
                let (mut stream, _) = listener.accept().await.unwrap();
                let mut request = [0u8; 4096];
                let _ = stream.read(&mut request).await.unwrap();
                stream.write_all(reply.as_bytes()).await.unwrap();
            }
        });
        let client = Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(2))
            .build()
            .unwrap();
        assert!(
            fetch_metadata(&client, url.clone(), 8, false)
                .await
                .is_err()
        );
        assert_eq!(
            fetch_metadata_with_retry(&client, url.clone(), 8, false)
                .await
                .unwrap(),
            Some(b"{}".to_vec())
        );
        assert_eq!(
            fetch_metadata_with_retry(&client, url.clone(), 8, true)
                .await
                .unwrap(),
            None
        );
        let error = fetch_metadata_with_retry(&client, url, 2, false)
            .await
            .unwrap_err();
        assert_eq!(error.code, "update_manifest_too_large");
        server.await.unwrap();
    }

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
    fn pinned_protocol_rejects_tampered_payload_and_wrong_key() {
        // Public minisign-verify test vector (no release key).
        let public_key=STANDARD.encode("untrusted comment: test public key\nRWQf6LRCGA9i53mlYecO4IzT51TGPpvWucNSCh1CBM0QTaLn73Y7GFO3");
        let signature=STANDARD.encode("untrusted comment: signature from minisign secret key\nRWQf6LRCGA9i59SLOFxz6NxvASXDJeRtuZykwQepbDEGt87ig1BNpWaVWuNrm73YiIiJbq71Wi+dP9eKL8OC351vwIasSSbXxwA=\ntrusted comment: timestamp:1555779966\tfile:test\nQtKMXWyYcwdpZAlPF7tE2ENJkRd1ujvKjlj1m9RtHTBnZPa5WKU5uWRs5GoP5M/VqE81QFuMKI5k/SfNQUaOAA==");
        assert!(verify_signature_with_key(b"test", &signature, &public_key).is_ok());
        assert!(verify_signature_with_key(b"tampered", &signature, &public_key).is_err());
        assert!(verify_signature(b"test", &signature).is_err());
    }
    #[test]
    fn selects_only_newer_versions_in_channel_and_collects_skipped_notes() {
        let releases = || {
            ["1.0.1", "1.0.0", "1.0.2-rc.9", "1.0.2-rc.10", "0.9.9"]
                .into_iter()
                .map(|v| RegistryRelease {
                    version: Version::parse(v).unwrap(),
                    prerelease: v.contains('-'),
                    notes: format!("changes for {v}"),
                    title: format!("MooTool {v}"),
                    assets: vec![],
                })
                .collect()
        };
        let stable = select_release(&Version::new(1, 0, 0), releases()).unwrap();
        assert_eq!(stable.version, Version::new(1, 0, 1));
        assert_eq!(stable.notes, "MooTool 1.0.1\nchanges for 1.0.1");
        let current = select_release(&stable.version, releases()).unwrap();
        assert_eq!(current.version, stable.version);
        assert!(current.notes.is_empty());
        let ahead = select_release(&Version::new(2, 0, 0), releases()).unwrap();
        assert_eq!(ahead.version, stable.version);
        assert!(ahead.notes.is_empty());
        let current = Version::parse("1.0.0-rc.1").unwrap();
        let rc = select_release(&current, releases()).unwrap();
        assert_eq!(rc.version.to_string(), "1.0.2-rc.10");
        assert!(rc.notes.starts_with("MooTool 1.0.0\n"));
        assert!(rc.notes.contains("changes for 1.0.2-rc.9"));
        assert!(rc.notes.ends_with("changes for 1.0.2-rc.10"));
        assert!(!rc.notes.contains("0.9.9"));
    }

    fn sample_release() -> SelectedRelease {
        let registry =
            serde_json::from_str(include_str!("../../../../update-manifest.json")).unwrap();
        let ProductFeed::Active(releases) = product_feed_from_registry(registry).unwrap() else {
            panic!("missing Tauri releases")
        };
        select_release(&Version::parse("0.1.0-rc.1").unwrap(), releases).unwrap()
    }

    #[test]
    fn published_installers_match_native_update_targets() {
        let release = sample_release();
        for (base, bundle, key, suffix) in [
            (
                "darwin-aarch64",
                BundleType::App,
                "darwin-aarch64",
                "mac-arm64.app.tar.gz",
            ),
            (
                "darwin-x86_64",
                BundleType::App,
                "darwin-x86_64",
                "mac-x64.app.tar.gz",
            ),
            (
                "windows-x86_64",
                BundleType::Nsis,
                "windows-x86_64",
                "win-x64-setup.exe",
            ),
            (
                "linux-x86_64",
                BundleType::AppImage,
                "linux-x86_64",
                "linux-x64.AppImage",
            ),
            (
                "linux-x86_64",
                BundleType::Deb,
                "linux-x86_64-deb",
                "linux-x64.deb",
            ),
        ] {
            let target = UpdateTarget::for_bundle(base, Some(bundle)).unwrap();
            assert_eq!(target.key, key);
            let asset = target.asset(&release).unwrap().unwrap();
            let name = format!("MooTool-Next-Tauri-{}-{suffix}", release.version);
            let url = Url::parse(&asset_url(&release.version, &name)).unwrap();
            let mut raw = serde_json::json!({"platforms": { (key): {
                "url": url.as_str(), "size": asset.size, "sha512": asset.sha512,
            }}});
            let download = target
                .validate(&release.version, asset, &url, &raw)
                .unwrap();
            assert_eq!(download.file_name, name);
            assert_eq!(download.size, asset.size);
            assert_eq!(download.sha512, asset.sha512);
            assert_eq!(download.url, url.as_str());
            assert_eq!(
                download.package_type,
                if base.starts_with("darwin") {
                    "app.tar.gz"
                } else {
                    asset.package_type.as_str()
                }
            );
            raw["platforms"][key]["sha512"] = STANDARD.encode([1; 64]).into();
            assert_eq!(
                target.validate(&release.version, asset, &url, &raw).is_ok(),
                base.starts_with("darwin")
            );
            raw["platforms"][key]["url"] = "https://example.invalid/fake".into();
            assert!(
                target
                    .validate(&release.version, asset, &url, &raw)
                    .is_err()
            );
        }
    }

    #[test]
    fn missing_deb_does_not_select_appimage_or_keep_a_stale_download() {
        let mut release = sample_release();
        release
            .assets
            .retain(|asset| asset.package_type == "appimage");
        let deb = UpdateTarget::for_bundle("linux-x86_64", Some(BundleType::Deb)).unwrap();
        assert!(deb.asset(&release).unwrap().is_none());
        assert!(UpdateTarget::for_bundle("linux-x86_64", Some(BundleType::Rpm)).is_none());
        assert!(UpdateTarget::for_bundle("linux-aarch64", Some(BundleType::Deb)).is_none());
        let manager = ProductUpdateManager::default();
        manager.lock().unwrap().prepared = Some(Arc::new(vec![1]));
        let url = format!("{RELEASES_URL}/tag/next-tauri-v{}", release.version);
        let result = present_release(&manager, "0.1.0-rc.1".into(), release, None).unwrap();
        assert_eq!(result.status, ProductUpdateStatus::Available);
        assert!(!result.download_ready);
        assert!(result.download_file_name.is_none());
        let dto = serde_json::to_value(&result).unwrap();
        assert_eq!(dto["productId"], "next-tauri");
        assert_eq!(dto["productName"], "MooTool Next Tauri");
        assert!(dto["target"]["platform"].is_string());
        assert!(dto["target"]["architecture"].is_string());
        assert!(dto["download"].is_null());
        assert!(OffsetDateTime::parse(&result.checked_at, &Rfc3339).is_ok());
        assert_eq!(result.release_url.as_ref(), Some(&url));
        let state = manager.lock().unwrap();
        assert_eq!(state.release.as_ref().map(update_release_url), Some(url));
        assert!(state.pending.is_none() && state.prepared.is_none());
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
        assert_eq!(limit_text("界😀abc", 2), "界");
        assert_eq!(limit_text("界😀abc", 3), "界😀");
        let releases = (1..=3)
            .map(|i| RegistryRelease {
                version: Version::new(1, 0, i),
                prerelease: false,
                title: "a".repeat(301),
                notes: "界".repeat(5001),
                assets: vec![],
            })
            .collect();
        let notes = select_release(&Version::new(1, 0, 0), releases)
            .unwrap()
            .notes;
        assert!(notes.starts_with("1.0.2 — "));
        assert!(notes.contains("1.0.3 — "));
        assert_eq!(notes.matches('界').count(), 10_000);
        assert_eq!(notes.matches('a').count(), 600);
    }

    #[test]
    fn rejects_duplicate_or_mislabeled_versions_before_choosing_a_download() {
        for releases in [
            serde_json::json!([{"version":"1.0.0","prerelease":true}]),
            serde_json::json!([{"version":"bad","prerelease":false}]),
            serde_json::json!([{"version":"1.0.0","prerelease":false},{"version":"1.0.0","prerelease":false}]),
        ] {
            let mut feed = registry("active", Some(UPDATE_MANIFEST_URL));
            feed.products.get_mut(PRODUCT_ID).unwrap()["releases"] = releases;
            assert!(product_feed_from_registry(feed).is_err());
        }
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
