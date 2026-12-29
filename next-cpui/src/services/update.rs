//! Independent signed CPUI release feed. There is deliberately no key in an
//! experimental checkout. Only a separately provisioned compile-time public
//! root can enable the production network path; tests use isolated test keys.
use super::task::{Cancel, Progress};
use crate::store::{Store, atomic, read_bounded};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use ring::signature::{ED25519, UnparsedPublicKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    time::Duration,
};
use url::Url;
const ROOT_HEX: &str = "2f78a47fecd8e7c646a0fa0eee105ee3c074ab9b41a5fb52e47f5ac794d7ba52";
const PRODUCT: &str = "next-cpui";
const REGISTRY: &str = "https://github.com/rememberber/MooTool/releases/download/next-cpui-updater/signed-release.json";
const BASE: &str = "https://github.com/rememberber/MooTool/releases/download/";
const MAX_META: usize = 64 * 1024;
const MAX_ASSET: u64 = 256 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Version(u32, u32, u32);
impl Version {
    pub fn parse(s: &str) -> Result<Self, String> {
        if s.len() > 32 {
            return Err("Invalid stable version".into());
        }
        let parts = s
            .split('.')
            .map(|p| {
                if p.is_empty()
                    || p.len() > 1 && p.starts_with('0')
                    || !p.bytes().all(|b| b.is_ascii_digit())
                {
                    return Err("Invalid stable version".to_owned());
                }
                p.parse::<u32>()
                    .map_err(|_| "Invalid stable version".into())
            })
            .collect::<Result<Vec<_>, String>>()?;
        match parts.as_slice() {
            [a, b, c] => Ok(Self(*a, *b, *c)),
            _ => Err("Expected major.minor.patch".into()),
        }
    }
}
#[derive(Clone, Copy, Debug, Eq, PartialEq, Ord, PartialOrd, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Platform {
    Macos,
    Windows,
    Linux,
}
#[derive(Clone, Copy, Debug, Eq, PartialEq, Ord, PartialOrd, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Arch {
    Arm64,
    X64,
}
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    AppZip,
    PortableZip,
    Deb,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Asset {
    platform: Platform,
    arch: Arch,
    kind: Kind,
    name: String,
    size: u64,
    sha256: String,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Manifest {
    schema: u32,
    product: String,
    channel: String,
    version: String,
    issued_at: i64,
    expires_at: i64,
    assets: Vec<Asset>,
    notes: String,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    payload: String,
    signature: String,
}
#[derive(Clone, Debug)]
pub struct Verified {
    manifest: Manifest,
    asset: Asset,
    envelope: Vec<u8>,
}
impl Verified {
    pub fn version(&self) -> &str {
        &self.manifest.version
    }
    pub fn notes(&self) -> &str {
        &self.manifest.notes
    }
    pub fn size(&self) -> u64 {
        self.asset.size
    }
    pub fn name(&self) -> &str {
        &self.asset.name
    }
    pub fn kind(&self) -> Kind {
        self.asset.kind
    }
    #[cfg(target_os = "macos")]
    #[allow(dead_code)] // Used by private helper handoff once the workflow is wired.
    pub(super) fn signed_envelope(&self) -> &[u8] {
        &self.envelope
    }
    fn url(&self) -> Result<Url, String> {
        Url::parse(&format!(
            "{BASE}next-cpui-v{}/{}",
            self.version(),
            self.name()
        ))
        .map_err(|_| "Invalid signed asset URL".into())
    }
}
fn kind_name(platform: Platform, arch: Arch, version: &str) -> Option<(Kind, String)> {
    match (platform, arch) {
        (Platform::Macos, Arch::Arm64) => Some((
            Kind::AppZip,
            format!("mootool-next-cpui-{version}-macos-arm64.zip"),
        )),
        (Platform::Macos, Arch::X64) => Some((
            Kind::AppZip,
            format!("mootool-next-cpui-{version}-macos-x64.zip"),
        )),
        (Platform::Windows, Arch::X64) => Some((
            Kind::PortableZip,
            format!("mootool-next-cpui-{version}-windows-x64-portable.zip"),
        )),
        (Platform::Linux, Arch::X64) => Some((
            Kind::Deb,
            format!("mootool-next-cpui-{version}-linux-x64.deb"),
        )),
        _ => None,
    }
}
fn host() -> Result<(Platform, Arch), String> {
    let platform = match std::env::consts::OS {
        "macos" => Platform::Macos,
        "windows" => Platform::Windows,
        "linux" => Platform::Linux,
        _ => return Err("Unsupported update platform".into()),
    };
    let arch = match std::env::consts::ARCH {
        "aarch64" => Arch::Arm64,
        "x86_64" => Arch::X64,
        _ => return Err("Unsupported update architecture".into()),
    };
    if kind_name(platform, arch, "0.0.0").is_none() {
        return Err("No trusted package for this platform".into());
    }
    Ok((platform, arch))
}
fn decode_root(root: &str) -> Result<[u8; 32], String> {
    hex::decode(root)
        .ok()
        .and_then(|v| v.try_into().ok())
        .filter(|k: &[u8; 32]| k.iter().any(|v| *v != 0))
        .ok_or("CPUI independent production update trust root is not provisioned.".into())
}
fn key() -> Result<[u8; 32], String> {
    decode_root(ROOT_HEX)
}
pub fn configured() -> bool {
    key().is_ok() && host().is_ok()
}
fn verify(
    raw: &[u8],
    public: &[u8; 32],
    platform: Platform,
    arch: Arch,
    installed: Version,
    highest: Option<Version>,
    now: i64,
) -> Result<Verified, String> {
    if raw.is_empty() || raw.len() > MAX_META {
        return Err("Signed release envelope exceeds bounds".into());
    }
    let envelope: Envelope =
        serde_json::from_slice(raw).map_err(|_| "Invalid signed release envelope")?;
    let bytes = STANDARD
        .decode(&envelope.payload)
        .map_err(|_| "Invalid release bytes")?;
    let sig = hex::decode(&envelope.signature).map_err(|_| "Invalid signature encoding")?;
    if bytes.is_empty() || bytes.len() > MAX_META / 2 || sig.len() != 64 {
        return Err("Invalid signed release size or signature".into());
    }
    UnparsedPublicKey::new(&ED25519, public)
        .verify(&bytes, &sig)
        .map_err(|_| "Untrusted release signature")?;
    let manifest: Manifest =
        serde_json::from_slice(&bytes).map_err(|_| "Invalid signed manifest")?;
    let v = Version::parse(&manifest.version)?;
    if manifest.schema != 1
        || manifest.product != PRODUCT
        || manifest.channel != "stable"
        || v < installed
        || highest.is_some_and(|h| v < h)
        || manifest.issued_at <= 0
        || manifest.issued_at > now.saturating_add(300)
        || manifest.expires_at <= now
        || manifest.expires_at <= manifest.issued_at
        || manifest.expires_at - manifest.issued_at > 366 * 24 * 3600
        || manifest.notes.len() > 8192
        || manifest.assets.is_empty()
        || manifest.assets.len() > 4
    {
        return Err("Release identity, lifetime or monotonic version rejected".into());
    }
    let mut seen = BTreeSet::new();
    for a in &manifest.assets {
        let expected = kind_name(a.platform, a.arch, &manifest.version)
            .ok_or("Unsupported signed asset platform")?;
        if (a.kind, a.name.as_str()) != (expected.0, expected.1.as_str())
            || !seen.insert((a.platform, a.arch))
            || a.size == 0
            || a.size > MAX_ASSET
            || a.sha256.len() != 64
            || !a
                .sha256
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        {
            return Err("Invalid or duplicate signed asset".into());
        }
    }
    let asset = manifest
        .assets
        .iter()
        .find(|a| a.platform == platform && a.arch == arch)
        .ok_or("No matching signed platform asset")?
        .clone();
    Ok(Verified {
        manifest,
        asset,
        envelope: raw.to_vec(),
    })
}
fn initial_allowed(url: &Url) -> bool {
    url.scheme() == "https"
        && url.host_str() == Some("github.com")
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && url.fragment().is_none()
        && url.query().is_none()
        && url
            .path()
            .starts_with("/rememberber/MooTool/releases/download/next-cpui-")
}
fn redirect_allowed(url: &Url) -> bool {
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && url.fragment().is_none()
        && matches!(
            url.host_str(),
            Some("release-assets.githubusercontent.com" | "objects.githubusercontent.com")
        )
        && url.path().len() > 1
}
fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(180))
        .user_agent("MooToolNextCPUI-Updater/1")
        .build()
        .map_err(|_| "Cannot create secure updater client".into())
}
async fn cancellable<F, T>(future: F, c: &Cancel) -> Result<T, String>
where
    F: std::future::Future<Output = Result<T, reqwest::Error>>,
{
    tokio::pin!(future);
    loop {
        c.check()?;
        tokio::select! {result=&mut future=>return result.map_err(|_|"Update connection failed or timed out".into()),_ = tokio::time::sleep(Duration::from_millis(100))=>()}
    }
}
async fn fetch(
    client: &reqwest::Client,
    mut url: Url,
    c: &Cancel,
) -> Result<reqwest::Response, String> {
    if !initial_allowed(&url) {
        return Err("Unexpected update origin".into());
    }
    for _ in 0..4 {
        c.check()?;
        let response = cancellable(client.get(url.clone()).send(), c).await?;
        if response.status().is_redirection() {
            let location = response
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or("Missing redirect target")?;
            let target = url.join(location).map_err(|_| "Invalid update redirect")?;
            if !redirect_allowed(&target) {
                return Err("Update redirect was not an allowed HTTPS asset origin".into());
            }
            url = target;
            continue;
        }
        if response.status() != reqwest::StatusCode::OK {
            return Err("Update repository returned a non-success response".into());
        }
        return Ok(response);
    }
    Err("Too many update redirects".into())
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Highwater {
    product: String,
    version: String,
}
fn highest(store: &Store) -> Result<Option<Version>, String> {
    match read_bounded(&store.root.join("update-highwater.json"), 1024) {
        Ok(bytes) => {
            let h: Highwater = serde_json::from_slice(&bytes)
                .map_err(|_| "Invalid local update highwater; manual review needed")?;
            if h.product != PRODUCT {
                return Err("Wrong update highwater product".into());
            }
            Ok(Some(Version::parse(&h.version)?))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err("Cannot read local update highwater".into()),
    }
}
fn save_highest(store: &Store, v: &Verified) -> Result<(), String> {
    let data = serde_json::to_vec(&Highwater {
        product: PRODUCT.into(),
        version: v.version().into(),
    })
    .map_err(|_| "Cannot encode highwater")?;
    atomic(&store.root.join("update-highwater.json"), &data)
        .map_err(|_| "Cannot save local update highwater".into())
}
pub fn check(store: Store, c: Cancel, p: Progress) -> Result<Option<Verified>, String> {
    let key = key()?;
    let (platform, arch) = host()?;
    let installed = Version::parse(env!("CARGO_PKG_VERSION"))?;
    let high = highest(&store)?;
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|_| "Cannot start secure updater")?;
    let verified = runtime.block_on(async {
        let client = client()?;
        let mut response = fetch(
            &client,
            Url::parse(REGISTRY).map_err(|_| "Invalid registry")?,
            &c,
        )
        .await?;
        if response
            .content_length()
            .is_some_and(|n| n > MAX_META as u64)
        {
            return Err("Registry exceeds bounds".into());
        }
        let mut data = Vec::new();
        while let Some(chunk) = cancellable(response.chunk(), &c).await? {
            if chunk.len() > MAX_META - data.len() {
                return Err("Registry exceeds bounds".into());
            }
            data.extend_from_slice(&chunk);
        }
        c.check()?;
        verify(
            &data,
            &key,
            platform,
            arch,
            installed,
            high,
            chrono::Utc::now().timestamp(),
        )
    })?;
    c.check()?;
    save_highest(&store, &verified)?;
    p.set(100);
    if Version::parse(verified.version())? == installed {
        Ok(None)
    } else {
        Ok(Some(verified))
    }
}
#[derive(Clone, Debug)]
pub struct Prepared {
    pub verified: Verified,
    pub path: PathBuf,
    pub package_validated: bool,
}
/// Early independent check before acknowledging a helper handoff. The
/// profile is not yet locked; helper must recheck the durable floor later.
#[cfg(target_os = "macos")]
pub(super) fn check_handoff_envelope(raw: &[u8], new_version: &str) -> Result<(), String> {
    let old = Version::parse(env!("CARGO_PKG_VERSION"))?;
    let (platform, arch) = host()?;
    let release = verify(
        raw,
        &key()?,
        platform,
        arch,
        old,
        None,
        chrono::Utc::now().timestamp(),
    )?;
    if release.version() != new_version
        || Version::parse(release.version())? <= old
        || release.kind() != Kind::AppZip
    {
        return Err("Wrong helper release identity".into());
    }
    Ok(())
}
/// Reconstruct a candidate from its original signed envelope after acquiring
/// the exact profile lock. No caller-supplied cache path or stale Verified
/// object is trusted, and the local monotonic floor is re-read.
#[cfg(target_os = "macos")]
#[allow(dead_code)] // External helper integration pending.
pub(super) fn prepared_from_handoff(
    store: &Store,
    envelope: &[u8],
    c: &Cancel,
) -> Result<Prepared, String> {
    let public = key()?;
    let (platform, arch) = host()?;
    let installed = Version::parse(env!("CARGO_PKG_VERSION"))?;
    let verified = verify(
        envelope,
        &public,
        platform,
        arch,
        installed,
        highest(store)?,
        chrono::Utc::now().timestamp(),
    )?;
    if verified.kind() != Kind::AppZip || Version::parse(verified.version())? <= installed {
        return Err("Install candidate is not a newer supported app".into());
    }
    let path = update_dir(store)?.join(verified.name());
    verify_file(&path, &verified, c)?;
    Ok(Prepared {
        verified,
        path,
        package_validated: false,
    })
}
fn update_dir(store: &Store) -> Result<PathBuf, String> {
    let path = store.root.join("updates");
    match fs::symlink_metadata(&path) {
        Ok(m) if m.is_dir() && !m.file_type().is_symlink() => (),
        Ok(_) => return Err("Unsafe local updates directory".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            #[cfg(not(unix))]
            let created = fs::create_dir(&path);
            #[cfg(unix)]
            let created = {
                use std::os::unix::fs::DirBuilderExt;
                fs::DirBuilder::new().mode(0o700).create(&path)
            };
            created.map_err(|_| "Cannot create private updates directory")?;
        }
        Err(_) => return Err("Cannot inspect updates directory".into()),
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if fs::symlink_metadata(&path)
            .map_err(|_| "Cannot inspect updates directory")?
            .file_attributes()
            & 0x400
            != 0
        {
            return Err("Updates directory is a reparse point".into());
        }
    }
    if fs::canonicalize(&path)
        .map_err(|_| "Cannot resolve update directory")?
        .parent()
        != Some(store.root.as_path())
    {
        return Err("Update directory escaped local app storage".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if fs::symlink_metadata(&path)
            .map_err(|_| "Cannot inspect updates directory")?
            .permissions()
            .mode()
            & 0o077
            != 0
        {
            return Err("Updates directory is not private".into());
        }
    }
    Ok(path)
}
fn verify_file(path: &Path, v: &Verified, c: &Cancel) -> Result<(), String> {
    let mut file = super::files::open_regular(path)?;
    let before = super::files::identity(&file)?;
    if before.size != v.asset.size {
        return Err("Downloaded size mismatch".into());
    }
    let mut bytes = 0u64;
    let mut hash = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        c.check()?;
        let n = file
            .read(&mut buffer)
            .map_err(|_| "Cannot read update asset")?;
        if n == 0 {
            break;
        }
        bytes += n as u64;
        if bytes > v.asset.size {
            return Err("Downloaded asset grew".into());
        }
        hash.update(&buffer[..n]);
    }
    if bytes != v.asset.size
        || super::files::identity(&file)? != before
        || super::files::fingerprint(path)? != before
        || hex::encode(hash.finalize()) != v.asset.sha256
    {
        return Err("Update asset verification failed".into());
    }
    Ok(())
}
/// Freeze and rehash the signed archive using the same opened handle. The
/// resulting anonymous file is independent of later changes to the cache.
pub(super) fn copy_verified_for_install(
    prepared: &Prepared,
    store: &Store,
    stage: &Path,
    c: &Cancel,
) -> Result<fs::File, String> {
    let (platform, arch) = host()?;
    let installed = Version::parse(env!("CARGO_PKG_VERSION"))?;
    let v = verify(
        &prepared.verified.envelope,
        &key()?,
        platform,
        arch,
        installed,
        highest(store)?,
        chrono::Utc::now().timestamp(),
    )?;
    if Version::parse(v.version())? <= installed {
        return Err("Install candidate is not newer".into());
    }
    freeze_verified(&prepared.path, &v, stage, c)
}
fn freeze_verified(
    path: &Path,
    v: &Verified,
    stage: &Path,
    c: &Cancel,
) -> Result<fs::File, String> {
    let mut input = super::files::open_regular(path)?;
    let before = super::files::identity(&input)?;
    if before.size != v.asset.size {
        return Err("Update file size changed".into());
    }
    let mut output = tempfile::tempfile_in(stage).map_err(|_| "Cannot freeze update file")?;
    let mut hash = Sha256::new();
    let mut bytes = 0u64;
    let mut buf = [0u8; 64 * 1024];
    loop {
        c.check()?;
        let n = input
            .read(&mut buf)
            .map_err(|_| "Cannot read update file")?;
        if n == 0 {
            break;
        }
        bytes += n as u64;
        if bytes > v.asset.size {
            return Err("Update file grew".into());
        }
        hash.update(&buf[..n]);
        output
            .write_all(&buf[..n])
            .map_err(|_| "Cannot freeze update bytes")?;
    }
    if bytes != v.asset.size
        || hex::encode(hash.finalize()) != v.asset.sha256
        || super::files::identity(&input)? != before
        || super::files::fingerprint(path)? != before
    {
        return Err("Update asset integrity failed".into());
    }
    output
        .sync_all()
        .map_err(|_| "Cannot flush frozen package")?;
    Ok(output)
}
async fn stream_verified(
    mut response: reqwest::Response,
    v: &Verified,
    stage: &mut impl Write,
    c: &Cancel,
    p: &Progress,
) -> Result<(), String> {
    if response.content_length().is_some_and(|n| n != v.size()) {
        return Err("Asset length differs from signed manifest".into());
    }
    let mut total = 0u64;
    let mut hash = Sha256::new();
    while let Some(chunk) = cancellable(response.chunk(), c).await? {
        total += chunk.len() as u64;
        if total > v.size() {
            return Err("Asset exceeds signed size".into());
        }
        hash.update(&chunk);
        stage
            .write_all(&chunk)
            .map_err(|_| "Cannot save update bytes")?;
        p.set((total * 95 / v.size()) as usize);
    }
    if total != v.size() || hex::encode(hash.finalize()) != v.asset.sha256 {
        return Err("Update SHA-256 or size mismatch".into());
    }
    c.check()?;
    Ok(())
}

pub fn download(store: Store, v: Verified, c: Cancel, p: Progress) -> Result<Prepared, String> {
    let key = key()?;
    let (platform, arch) = host()?;
    let installed = Version::parse(env!("CARGO_PKG_VERSION"))?;
    let v = verify(
        &v.envelope,
        &key,
        platform,
        arch,
        installed,
        highest(&store)?,
        chrono::Utc::now().timestamp(),
    )?;
    if Version::parse(v.version())? <= installed {
        return Err("Install candidate is no longer newer".into());
    }
    let dir = update_dir(&store)?;
    let path = dir.join(v.name());
    if fs::symlink_metadata(&path).is_ok() {
        verify_file(&path, &v, &c)?;
        p.set(100);
        return inspect_package(
            Prepared {
                verified: v,
                path,
                package_validated: false,
            },
            &dir,
            &store,
            &c,
        );
    }
    let mut stage = tempfile::NamedTempFile::new_in(&dir).map_err(|_| "Cannot stage update")?;
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|_| "Cannot start update downloader")?;
    runtime.block_on(async {
        let client = client()?;
        let response = fetch(&client, v.url()?, &c).await?;
        stream_verified(response, &v, &mut stage, &c, &p).await
    })?;
    stage
        .as_file()
        .sync_all()
        .map_err(|_| "Cannot flush update")?;
    c.check()?;
    stage
        .persist_noclobber(&path)
        .map_err(|_| "Cannot publish update without overwriting")?;
    verify_file(&path, &v, &c)?;
    p.set(100);
    inspect_package(
        Prepared {
            verified: v,
            path,
            package_validated: false,
        },
        &dir,
        &store,
        &c,
    )
}

fn inspect_package(
    mut prepared: Prepared,
    private: &Path,
    store: &Store,
    c: &Cancel,
) -> Result<Prepared, String> {
    if prepared.verified.kind() == Kind::AppZip && cfg!(target_os = "macos") {
        let candidate = super::update_package::prepare(&prepared, store, private, c)?;
        if candidate.app.parent() != Some(candidate.stage.path()) {
            return Err("Invalid validated package staging".into());
        }
        prepared.package_validated = true;
        // This is inspection only. A user-confirmed install must re-stage
        // and re-verify in the target's filesystem, never adopt this copy.
    }
    Ok(prepared)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{Ed25519KeyPair, KeyPair};
    fn signed(manifest: &Manifest, seed: u8) -> (Vec<u8>, [u8; 32]) {
        let pair = Ed25519KeyPair::from_seed_unchecked(&[seed; 32]).unwrap();
        let raw = serde_json::to_vec(manifest).unwrap();
        let envelope = Envelope {
            payload: STANDARD.encode(&raw),
            signature: hex::encode(pair.sign(&raw).as_ref()),
        };
        (
            serde_json::to_vec(&envelope).unwrap(),
            pair.public_key().as_ref().try_into().unwrap(),
        )
    }
    fn manifest(data: &[u8]) -> Manifest {
        let (kind, name) = kind_name(Platform::Macos, Arch::Arm64, "0.8.0").unwrap();
        Manifest {
            schema: 1,
            product: PRODUCT.into(),
            channel: "stable".into(),
            version: "0.8.0".into(),
            issued_at: 10_000,
            expires_at: 20_000,
            notes: "Synthetic fixture only".into(),
            assets: vec![Asset {
                platform: Platform::Macos,
                arch: Arch::Arm64,
                kind,
                name,
                size: data.len() as u64,
                sha256: hex::encode(Sha256::digest(data)),
            }],
        }
    }
    fn attempt(raw: &[u8], key: &[u8; 32]) -> Result<Verified, String> {
        verify(
            raw,
            key,
            Platform::Macos,
            Arch::Arm64,
            Version::parse("0.7.0").unwrap(),
            None,
            15_000,
        )
    }
    #[test]
    #[ignore = "synthetic Node signer cross-language fixture supplied explicitly"]
    fn actual_node_signer_manifest_verifies_all_platforms() {
        let root = PathBuf::from(
            std::env::var_os("MOOTOOL_CPUI_SIGN_FIXTURE_DIR").expect("fixture directory"),
        );
        assert_eq!(
            fs::read(root.join("fixture-marker")).unwrap(),
            b"CPUI synthetic signer fixture"
        );
        let public: [u8; 32] = hex::decode(fs::read_to_string(root.join("public.hex")).unwrap())
            .unwrap()
            .try_into()
            .unwrap();
        let raw = fs::read(root.join("signed-release.json")).unwrap();
        for (platform, arch) in [
            (Platform::Macos, Arch::Arm64),
            (Platform::Macos, Arch::X64),
            (Platform::Windows, Arch::X64),
            (Platform::Linux, Arch::X64),
        ] {
            let verified = verify(
                &raw,
                &public,
                platform,
                arch,
                Version::parse("0.9.0").unwrap(),
                None,
                1_700_000_001,
            )
            .unwrap();
            assert_eq!(verified.version(), "1.0.0");
            let bytes = fs::read(root.join(verified.name())).unwrap();
            assert_eq!(verified.size(), bytes.len() as u64);
            assert_eq!(verified.asset.sha256, hex::encode(Sha256::digest(bytes)));
        }
    }
    #[test]
    fn first_stable_linux_uses_verified_debian_not_unbuilt_appimage() {
        let mut m = manifest(b"synthetic");
        let (kind, name) = kind_name(Platform::Linux, Arch::X64, &m.version).unwrap();
        assert_eq!(kind, Kind::Deb);
        assert_eq!(name, "mootool-next-cpui-0.8.0-linux-x64.deb");
        let a = &mut m.assets[0];
        a.platform = Platform::Linux;
        a.arch = Arch::X64;
        a.kind = kind;
        a.name = name;
        let (raw, key) = signed(&m, 22);
        assert!(
            verify(
                &raw,
                &key,
                Platform::Linux,
                Arch::X64,
                Version::parse("0.7.0").unwrap(),
                None,
                15_000
            )
            .is_ok()
        );
        m.assets[0].name = "mootool-next-cpui-0.8.0-linux-x64.AppImage".into();
        let (bad, key) = signed(&m, 22);
        assert!(
            verify(
                &bad,
                &key,
                Platform::Linux,
                Arch::X64,
                Version::parse("0.7.0").unwrap(),
                None,
                15_000
            )
            .is_err()
        );
    }
    #[test]
    fn frozen_copy_rechecks_signed_bytes_and_is_independent() {
        let t = tempfile::tempdir().unwrap();
        let p = t.path().join("candidate.zip");
        let bytes = b"synthetic package";
        fs::write(&p, bytes).unwrap();
        let (raw, key) = signed(&manifest(bytes), 44);
        let verified = attempt(&raw, &key).unwrap();
        let mut frozen = freeze_verified(&p, &verified, t.path(), &Cancel::default()).unwrap();
        fs::write(&p, b"synthetic changed").unwrap();
        assert!(freeze_verified(&p, &verified, t.path(), &Cancel::default()).is_err());
        use std::io::{Seek, SeekFrom};
        frozen.seek(SeekFrom::Start(0)).unwrap();
        let mut got = vec![];
        frozen.read_to_end(&mut got).unwrap();
        assert_eq!(got, bytes);
    }
    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "Supply a locally built isolated CPUI package with CPUI_TEST_SIGNED_APP_ZIP"]
    fn real_signed_application_package_preflight() {
        let path = PathBuf::from(
            std::env::var_os("CPUI_TEST_SIGNED_APP_ZIP").expect("isolated fixture ZIP"),
        );
        let bytes = fs::read(&path).unwrap();
        let mut m = manifest(&bytes);
        m.version = "0.7.0".into();
        let (platform, arch) = host().unwrap();
        let (kind, name) = kind_name(platform, arch, &m.version).unwrap();
        m.assets[0].platform = platform;
        m.assets[0].arch = arch;
        m.assets[0].kind = kind;
        m.assets[0].name = name;
        let (raw, key) = signed(&m, 99);
        let verified = verify(
            &raw,
            &key,
            platform,
            arch,
            Version::parse("0.6.0").unwrap(),
            None,
            15_000,
        )
        .unwrap();
        let stage = tempfile::tempdir().unwrap();
        let frozen = freeze_verified(&path, &verified, stage.path(), &Cancel::default()).unwrap();
        let app = super::super::update_package::validate_frozen(
            frozen,
            stage.path(),
            verified.version(),
            &Cancel::default(),
        )
        .unwrap();
        assert!(app.join("Contents/MacOS/MooToolNextCPUI").is_file());
        assert!(super::super::update_package::verify_app(&app, "0.9.0").is_err());
        fs::write(app.join("Contents/Resources/LICENSE.txt"), b"tamper").unwrap();
        assert!(super::super::update_package::verify_app(&app, "0.7.0").is_err());
    }
    #[test]
    fn signed_identity_and_version_replay_tamper_rejected() {
        let m = manifest(b"synthetic archive");
        let (raw, key) = signed(&m, 7);
        let v = attempt(&raw, &key).unwrap();
        assert_eq!(v.version(), "0.8.0");
        assert_eq!(
            v.url().unwrap().as_str(),
            "https://github.com/rememberber/MooTool/releases/download/next-cpui-v0.8.0/mootool-next-cpui-0.8.0-macos-arm64.zip"
        );
        let (_, wrong) = signed(&m, 8);
        assert!(attempt(&raw, &wrong).is_err());
        let mut env: Envelope = serde_json::from_slice(&raw).unwrap();
        let mut data = STANDARD.decode(&env.payload).unwrap();
        let index = data.iter().position(|b| *b == b'8').unwrap();
        data[index] = b'9';
        env.payload = STANDARD.encode(&data);
        assert!(attempt(&serde_json::to_vec(&env).unwrap(), &key).is_err());
        assert!(
            verify(
                &raw,
                &key,
                Platform::Macos,
                Arch::X64,
                Version::parse("0.7.0").unwrap(),
                None,
                15_000
            )
            .is_err()
        );
        assert!(
            verify(
                &raw,
                &key,
                Platform::Macos,
                Arch::Arm64,
                Version::parse("0.9.0").unwrap(),
                None,
                15_000
            )
            .is_err()
        );
        assert!(
            verify(
                &raw,
                &key,
                Platform::Macos,
                Arch::Arm64,
                Version::parse("0.7.0").unwrap(),
                Some(Version::parse("0.9.0").unwrap()),
                15_000
            )
            .is_err()
        );
        assert!(
            verify(
                &raw,
                &key,
                Platform::Macos,
                Arch::Arm64,
                Version::parse("0.7.0").unwrap(),
                None,
                20_000
            )
            .is_err()
        );
        for change in 0..7 {
            let mut changed = manifest(b"synthetic archive");
            match change {
                0 => changed.product = "next-tauri".into(),
                1 => changed.channel = "preview".into(),
                2 => changed.assets[0].name = "../outside.zip".into(),
                3 => changed.assets[0].size = MAX_ASSET + 1,
                4 => changed.assets.push(changed.assets[0].clone()),
                5 => changed.assets[0].sha256 = "bad".into(),
                _ => changed.schema = 2,
            }
            let (r, k) = signed(&changed, 7);
            assert!(attempt(&r, &k).is_err(), "change {change}");
        }
        for raw in ["01.2.3", "v1.2.3", "1.2.3-rc.1", "1.2", "1.2.3+1", "1.-2.3"] {
            assert!(Version::parse(raw).is_err());
        }
    }
    #[test]
    fn frozen_asset_and_highwater_and_default_prefs() {
        let t = tempfile::tempdir().unwrap();
        let store = Store::open(t.path().join("cpui")).unwrap();
        let bytes = b"synthetic package";
        let (raw, key) = signed(&manifest(bytes), 4);
        let v = attempt(&raw, &key).unwrap();
        assert!(highest(&store).unwrap().is_none());
        save_highest(&store, &v).unwrap();
        assert_eq!(highest(&store).unwrap(), Some(Version(0, 8, 0)));
        let dir = update_dir(&store).unwrap();
        let path = dir.join(v.name());
        fs::write(&path, bytes).unwrap();
        assert!(verify_file(&path, &v, &Cancel::default()).is_ok());
        fs::write(&path, b"synthetic altered").unwrap();
        assert!(verify_file(&path, &v, &Cancel::default()).is_err());
        fs::write(&path, bytes).unwrap();
        let c = Cancel::default();
        c.request();
        assert!(verify_file(&path, &v, &c).is_err());
        let defaults = store.load_settings().unwrap();
        assert!(defaults.auto_check_updates && defaults.silent_download_updates);
        let raw = serde_json::to_string(&defaults).unwrap();
        assert!(!raw.contains("auto_check_updates"));
        assert!(!raw.contains("silent_download_updates"));
        let mut explicit = defaults;
        explicit.auto_check_updates = false;
        explicit.silent_download_updates = false;
        store.save_settings(&explicit).unwrap();
        assert_eq!(store.load_settings().unwrap(), explicit);
        assert!(decode_root("").is_err());
        assert!(decode_root(&"00".repeat(32)).is_err());
        assert!(decode_root("not-hex").is_err());
        assert!(decode_root(&"01".repeat(31)).is_err());
        assert!(decode_root(&"01".repeat(32)).is_ok());
        assert_eq!(configured(), super::key().is_ok() && host().is_ok());
        // Never access the actual registry in unit tests for a configured
        // release candidate. Retain the fail-closed empty-root test.
        if !configured() && super::key().is_err() {
            assert!(
                check(store, Cancel::default(), Progress::default())
                    .unwrap_err()
                    .contains("not provisioned")
            );
        }
    }
    #[test]
    fn network_policy_strict_https_product_and_asset_hosts() {
        assert!(initial_allowed(&Url::parse(REGISTRY).unwrap()));
        for x in [
            "http://github.com/rememberber/MooTool/releases/download/next-cpui-updater/signed-release.json",
            "https://github.com/rememberber/MooTool/releases/download/next-tauri-updater/latest.json",
            "https://evil.invalid/rememberber/MooTool/releases/download/next-cpui-updater/signed-release.json",
            "https://user@github.com/rememberber/MooTool/releases/download/next-cpui-v1.0.0/file",
        ] {
            assert!(!initial_allowed(&Url::parse(x).unwrap()));
        }
        assert!(redirect_allowed(
            &Url::parse("https://release-assets.githubusercontent.com/example?token=synthetic")
                .unwrap()
        ));
        for x in [
            "http://release-assets.githubusercontent.com/example",
            "https://release-assets.githubusercontent.com.evil.invalid/example",
            "https://user@release-assets.githubusercontent.com/example",
            "https://objects.githubusercontent.com:444/example",
            "https://github.com/other/example",
        ] {
            assert!(!redirect_allowed(&Url::parse(x).unwrap()));
        }
    }
    #[test]
    fn synthetic_http_stream_verifies_bytes_bounds_and_digest() {
        use std::io::{Read as _, Write as _};
        use std::net::TcpListener;
        fn serve(response: Vec<u8>) -> (String, std::thread::JoinHandle<()>) {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let url = format!("http://{}/", listener.local_addr().unwrap());
            let worker = std::thread::spawn(move || {
                let (mut conn, _) = listener.accept().unwrap();
                conn.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
                let _ = conn.read(&mut [0; 2048]);
                let _ = conn.write_all(&response);
            });
            (url, worker)
        }
        let expected = b"synthetic";
        let (raw, key) = signed(&manifest(expected), 3);
        let v = attempt(&raw, &key).unwrap();
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        for (response,success) in [
            (b"HTTP/1.1 200 OK\r\nContent-Length: 9\r\nConnection: close\r\n\r\nsynthetic".to_vec(),true),
            (b"HTTP/1.1 200 OK\r\nContent-Length: 9\r\nConnection: close\r\n\r\nsynthETic".to_vec(),false),
            (b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\na\r\nsynthetic!\r\n0\r\n\r\n".to_vec(),false),
            (b"HTTP/1.1 200 OK\r\nContent-Length: 10\r\nConnection: close\r\n\r\nsynthetic!".to_vec(),false),
        ]{
            let (url,worker)=serve(response);
            let mut output=vec![];
            let result=runtime.block_on(async{
                // Explicit loopback test injection; production always calls
                // fetch() with the fixed HTTPS origin and trusted signature.
                let client=reqwest::Client::builder().no_proxy().build().unwrap();
                let response=client.get(url).send().await.unwrap();
                stream_verified(response,&v,&mut output,&Cancel::default(),&Progress::default()).await
            });
            worker.join().unwrap();
            assert_eq!(result.is_ok(),success);
            if success{assert_eq!(output,expected)}
        }
    }
}
