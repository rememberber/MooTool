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
    release: Option<Version>,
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
    version: String,
    prerelease: bool,
    #[serde(default)]
    title: String,
    notes: String,
    #[serde(default)]
    assets: Vec<RegistryAsset>,
}

#[derive(Debug, Deserialize)]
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
        .filter_map(|release| {
            let version = Version::parse(&release.version).ok()?;
            if release.prerelease == version.pre.is_empty()
                || (current.pre.is_empty() && release.prerelease)
                || !version.cmp_precedence(current).is_gt()
            {
                return None;
            }
            Some((version, release))
        })
        .collect();
    eligible.sort_by(|a, b| b.0.cmp_precedence(&a.0));
    // Keep the most recent sections within the limit, then show changes in upgrade order.
    let mut sections = Vec::new();
    let mut length = 0;
    for (_, release) in &eligible {
        let title = if release.title.is_empty() {
            release.version.clone()
        } else if release.title.contains(&release.version) {
            release.title.clone()
        } else {
            format!("{} — {}", release.version, release.title)
        };
        let section = format!("{title}\n{}", release.notes);
        length += section.len() + if sections.is_empty() { 0 } else { 2 };
        if !sections.is_empty() && length > MAX_RELEASE_NOTES_BYTES {
            break;
        }
        sections.push(limit_release_notes(&section));
    }
    sections.reverse();
    let (version, release) = eligible.into_iter().next()?;
    Some(SelectedRelease {
        version,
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
    ) -> AppResult<()> {
        let name = format!("MooTool-Next-Tauri-{version}-{}", self.updater);
        let metadata = &raw["platforms"][self.key];
        // macOS publishes a DMG for manual installs and a separate signed application archive.
        if url.as_str() != asset_url(version, &name)
            || metadata["url"] != url.as_str()
            || metadata["size"].as_u64().unwrap_or_default() == 0
            || !metadata["sha512"].as_str().is_some_and(valid_digest)
            || (self.installer == self.updater
                && (metadata["size"] != asset.size || metadata["sha512"] != asset.sha512))
        {
            return Err(update_error(
                "Unexpected Tauri update asset or integrity metadata",
            ));
        }
        Ok(())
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

#[tauri::command]
pub async fn check_for_product_update(
    app: AppHandle,
    manager: tauri::State<'_, ProductUpdateManager>,
) -> AppResult<ProductUpdateCheck> {
    let _checking = manager.begin(UpdateOperation::Checking)?;
    let current_version = app.package_info().version.to_string();
    let ProductFeed::Active(releases) = fetch_product_feed().await? else {
        manager.replace_pending(None, None)?;
        return Ok(ProductUpdateCheck::inactive(current_version));
    };

    let Some(release) = select_release(&app.package_info().version, releases) else {
        manager.replace_pending(None, None)?;
        return Ok(ProductUpdateCheck::up_to_date(current_version));
    };
    let update = find_signed_update(&app, &release).await?;
    present_release(&manager, current_version, release, update)
}

async fn find_signed_update(
    app: &AppHandle,
    release: &SelectedRelease,
) -> AppResult<Option<Update>> {
    let Some(target) = tauri_plugin_updater::target()
        .and_then(|base| UpdateTarget::for_bundle(&base, bundle_type()))
    else {
        return Ok(None);
    };
    let Some(asset) = target.asset(release)? else {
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
    target.validate(
        &release.version,
        asset,
        &update.download_url,
        &update.raw_json,
    )?;
    Ok(Some(update))
}

fn present_release(
    manager: &ProductUpdateManager,
    current_version: String,
    release: SelectedRelease,
    update: Option<Update>,
) -> AppResult<ProductUpdateCheck> {
    let result = ProductUpdateCheck {
        status: ProductUpdateStatus::Available,
        current_version,
        latest_version: Some(release.version.to_string()),
        release_notes: Some(release.notes),
        published_at: update_publication_date(update.as_ref().and_then(|u| u.date))?,
        release_url: Some(update_release_url(&release.version)),
        download_file_name: update
            .as_ref()
            .and_then(|u| u.download_url.path_segments())
            .and_then(Iterator::last)
            .filter(|name| !name.is_empty())
            .map(str::to_owned),
        download_ready: manager.replace_pending(Some(release.version), update)?,
    };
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
    verify_download(&update.raw_json["platforms"][&update.target], &bytes)?;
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
                    title: format!("MooTool {v}"),
                    assets: vec![],
                })
                .collect()
        };
        let stable = select_release(&Version::new(1, 0, 0), releases()).unwrap();
        assert_eq!(stable.version, Version::new(1, 0, 1));
        assert_eq!(stable.notes, "MooTool 1.0.1\nchanges for 1.0.1");
        assert!(select_release(&stable.version, releases()).is_none());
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
            target
                .validate(&release.version, asset, &url, &raw)
                .unwrap();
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
