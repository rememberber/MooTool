//! Independent native verification. Never trust a Dart boolean, unsigned
//! descriptor or caller-supplied root. Provisioning the compiled product root
//! is a distinct release gate; empty means disabled on all platforms.
use base64::{Engine, engine::general_purpose::STANDARD};
use ring::signature::{ED25519, UnparsedPublicKey};
use serde::Deserialize;
#[cfg(target_os = "macos")]
use std::path::PathBuf;
use std::{
    collections::BTreeSet,
    fs,
    io::Read,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};
const ROOT_HEX: &str = "bd6efe3039332b987431f891363fad99bfe8bd4717c1edb27dd58fb4a3218d0c";
const PRODUCT: &str = "next-flutter";
const META: usize = 64 * 1024;
const MAX_ASSET: u64 = 256 * 1024 * 1024;
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Version(u32, u32, u32);
impl Version {
    pub fn parse(s: &str) -> Result<Self, String> {
        if s.len() > 32 {
            return Err("Invalid stable version".into());
        }
        let parts: Vec<_> = s.split('.').collect();
        if parts.len() != 3
            || parts.iter().any(|x| {
                x.is_empty()
                    || x.len() > 10
                    || !x.bytes().all(|b| b.is_ascii_digit())
                    || x.len() > 1 && x.starts_with('0')
            })
        {
            return Err("Invalid stable version".into());
        }
        Ok(Self(
            parts[0].parse().map_err(|_| "Invalid version")?,
            parts[1].parse().map_err(|_| "Invalid version")?,
            parts[2].parse().map_err(|_| "Invalid version")?,
        ))
    }
}
pub fn compiled_version() -> Result<&'static str, String> {
    let v = include_str!("../../../pubspec.yaml")
        .lines()
        .find_map(|s| s.strip_prefix("version:"))
        .ok_or("Missing compiled product version")?
        .trim()
        .split('+')
        .next()
        .ok_or("Invalid product version")?;
    Version::parse(v)?;
    Ok(v)
}
fn decode_root(root: &str) -> Result<[u8; 32], String> {
    let raw = hex::decode(root).map_err(|_| "Invalid independent trust root")?;
    let key: [u8; 32] = raw
        .try_into()
        .map_err(|_| "Independent Flutter trust root is not configured")?;
    if key.iter().all(|x| *x == 0) {
        return Err("Independent Flutter trust root is not configured".into());
    }
    Ok(key)
}
fn key() -> Result<[u8; 32], String> {
    decode_root(ROOT_HEX)
}
pub fn configured() -> bool {
    key().is_ok() && host().is_ok()
}
fn host() -> Result<(&'static str, &'static str), String> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => Ok(("darwin", "arm64")),
        ("macos", "x86_64") => Ok(("darwin", "x64")),
        ("windows", "x86_64") => Ok(("win32", "x64")),
        ("linux", "x86_64") => Ok(("linux", "x64")),
        _ => Err("Unsupported update host".into()),
    }
}
fn now() -> Result<i64, String> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "Invalid system clock")?
        .as_secs()
        .try_into()
        .map_err(|_| "Invalid system clock".into())
}
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    payload: String,
    signature: String,
}
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct Manifest {
    schema: u32,
    product: String,
    channel: String,
    version: String,
    issued_at: i64,
    expires_at: i64,
    notes: String,
    assets: Vec<Asset>,
}
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct Asset {
    platform: String,
    arch: String,
    kind: String,
    name: String,
    size: u64,
    sha512: String,
}
fn expected_name(v: &str, p: &str, a: &str, k: &str) -> Option<String> {
    let suffix = match (p, a, k) {
        ("darwin", "arm64" | "x64", "app_zip") => format!("mac-{a}.zip"),
        ("darwin", "arm64" | "x64", "dmg") => format!("mac-{a}.dmg"),
        ("win32", "x64", "portable") => "win-x64-portable.zip".into(),
        ("win32", "x64", "nsis") => "win-x64-setup.exe".into(),
        ("linux", "x64", "appimage") => "linux-x64.AppImage".into(),
        ("linux", "x64", "deb") => "linux-x64.deb".into(),
        _ => return None,
    };
    Some(format!("MooTool-Next-Flutter-{v}-{suffix}"))
}
#[derive(Debug)]
pub struct Verified {
    manifest: Manifest,
    asset: Asset,
    envelope: Vec<u8>,
    digest_hex: String,
}
impl Verified {
    pub fn version(&self) -> &str {
        &self.manifest.version
    }
    pub fn name(&self) -> &str {
        &self.asset.name
    }
    pub fn kind(&self) -> &str {
        &self.asset.kind
    }
    pub fn size(&self) -> u64 {
        self.asset.size
    }
    pub fn digest_hex(&self) -> &str {
        &self.digest_hex
    }
    pub fn envelope(&self) -> &[u8] {
        &self.envelope
    }
}
fn verify(
    raw: &[u8],
    public: &[u8; 32],
    platform: &str,
    arch: &str,
    installed: Version,
    highest: Option<Version>,
    time: i64,
) -> Result<Verified, String> {
    if raw.is_empty() || raw.len() > META || public.iter().all(|b| *b == 0) {
        return Err("Invalid signed envelope".into());
    }
    let envelope: Envelope = serde_json::from_slice(raw).map_err(|_| "Invalid strict envelope")?;
    let bytes = STANDARD
        .decode(&envelope.payload)
        .map_err(|_| "Invalid payload encoding")?;
    if bytes.is_empty()
        || bytes.len() > META / 2
        || STANDARD.encode(&bytes) != envelope.payload
        || envelope.signature.len() != 128
        || !envelope
            .signature
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    {
        return Err("Invalid signed envelope encoding".into());
    }
    let signature = hex::decode(&envelope.signature).map_err(|_| "Invalid Ed25519 encoding")?;
    UnparsedPublicKey::new(&ED25519, public)
        .verify(&bytes, &signature)
        .map_err(|_| "Untrusted Flutter release signature")?;
    let manifest: Manifest =
        serde_json::from_slice(&bytes).map_err(|_| "Invalid strict signed manifest")?;
    let version = Version::parse(&manifest.version)?;
    if manifest.schema != 1
        || manifest.product != PRODUCT
        || manifest.channel != "stable"
        || version <= installed
        || highest.is_some_and(|h| version < h)
        || manifest.issued_at <= 0
        || manifest.issued_at > time.saturating_add(300)
        || manifest.expires_at <= time
        || manifest.expires_at <= manifest.issued_at
        || manifest.expires_at.saturating_sub(manifest.issued_at) > 366 * 86400
        || manifest.notes.len() > 8192
        || manifest.assets.is_empty()
        || manifest.assets.len() > 8
    {
        return Err("Release identity, expiry or version floor rejected".into());
    }
    let mut ids = BTreeSet::new();
    let mut selected: Option<(&Asset, u8, Vec<u8>)> = None;
    for a in &manifest.assets {
        let name = expected_name(&manifest.version, &a.platform, &a.arch, &a.kind)
            .ok_or("Unsupported asset identity")?;
        let digest = STANDARD
            .decode(&a.sha512)
            .map_err(|_| "Invalid SHA-512 encoding")?;
        if name != a.name
            || a.size == 0
            || a.size > MAX_ASSET
            || digest.len() != 64
            || STANDARD.encode(&digest) != a.sha512
            || !ids.insert((&a.platform, &a.arch, &a.kind))
        {
            return Err("Invalid duplicate or mismatched asset".into());
        }
        if a.platform == platform && a.arch == arch {
            let rank = if matches!(a.kind.as_str(), "app_zip" | "portable" | "appimage") {
                2
            } else {
                1
            };
            if selected.as_ref().is_none_or(|(_, old, _)| rank > *old) {
                selected = Some((a, rank, digest));
            }
        }
    }
    let (asset, _, digest) = selected.ok_or("No signed asset for this host")?;
    Ok(Verified {
        asset: asset.clone(),
        manifest,
        envelope: raw.to_vec(),
        digest_hex: hex::encode(digest),
    })
}
fn read_regular(path: &Path, limit: u64) -> Result<Vec<u8>, String> {
    let mut file = super::files::open_regular(path)?;
    let id = super::files::identity(&file)?;
    if id.size > limit {
        return Err("Update record exceeds bounds".into());
    }
    let mut raw = Vec::with_capacity(id.size as usize);
    (&mut file)
        .take(limit + 1)
        .read_to_end(&mut raw)
        .map_err(|_| "Cannot read update record")?;
    if raw.len() as u64 != id.size
        || super::files::identity(&file)? != id
        || super::files::fingerprint(path)? != id
    {
        return Err("Update record changed".into());
    }
    Ok(raw)
}
pub fn highest(profile: &Path) -> Result<Option<Version>, String> {
    let mut floor = None;
    for leaf in [
        ".trusted-update-highwater",
        ".trusted-update-highwater.prev",
    ] {
        let path = profile.join(leaf);
        match fs::symlink_metadata(&path) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(_) => return Err("Cannot inspect highwater".into()),
            Ok(_) => {}
        }
        let raw = read_regular(&path, 128)?;
        let s = std::str::from_utf8(&raw).map_err(|_| "Invalid highwater encoding")?;
        let v = Version::parse(s.trim())?;
        floor = Some(floor.map_or(v, |old: Version| old.max(v)));
    }
    Ok(floor)
}
pub fn verify_before_ack(raw: &[u8], new_version: &str) -> Result<Verified, String> {
    let key = key()?;
    let (platform, arch) = host()?;
    let v = verify(
        raw,
        &key,
        platform,
        arch,
        Version::parse(compiled_version()?)?,
        None,
        now()?,
    )?;
    if v.version() != new_version || v.kind() != "app_zip" {
        return Err("Release is not a newer supported app ZIP".into());
    }
    Ok(v)
}
pub fn verify_compiled(raw: &[u8], profile: &Path) -> Result<Verified, String> {
    // Gate before inspecting any private profile; a missing root fails closed.
    let key = key()?;
    let (platform, arch) = host()?;
    verify(
        raw,
        &key,
        platform,
        arch,
        Version::parse(compiled_version()?)?,
        highest(profile)?,
        now()?,
    )
}
#[cfg(target_os = "macos")]
fn private_folder(path: &Path) -> Result<(), String> {
    use std::os::unix::fs::MetadataExt;
    let m = fs::symlink_metadata(path).map_err(|_| "Missing private cache directory")?;
    if !m.is_dir()
        || m.file_type().is_symlink()
        || m.uid() != unsafe { libc::geteuid() }
        || m.mode() & 0o077 != 0
        || fs::canonicalize(path).map_err(|_| "Cannot resolve private cache")? != path
    {
        return Err("Untrusted update cache directory".into());
    }
    Ok(())
}
#[cfg(target_os = "macos")]
pub fn asset_path(profile: &Path, cache_leaf: &str, v: &Verified) -> Result<PathBuf, String> {
    if !cache_leaf.starts_with("verified-")
        || cache_leaf.len() > 128
        || !cache_leaf
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err("Invalid verified cache leaf".into());
    }
    let cache = profile.join("cache");
    let updates = cache.join("updates");
    let directory = updates.join(cache_leaf);
    for p in [profile, &cache, &updates, &directory] {
        private_folder(p)?;
    }
    let path = directory.join(v.name());
    // actual ZIP hash/handle is frozen and reverified by preflight; never
    // use an arbitrary supplied file path.
    super::files::open_regular(&path)?;
    Ok(path)
}
#[cfg(target_os = "macos")]
pub fn prepare_signed_zip(
    raw: &[u8],
    profile: &Path,
    cache_leaf: &str,
    parent: &Path,
    c: &super::task::Cancel,
) -> Result<super::update_package::Candidate, String> {
    let v = verify_compiled(raw, profile)?;
    if v.kind() != "app_zip" {
        return Err("Manual verified installer required".into());
    }
    let path = asset_path(profile, cache_leaf, &v)?;
    super::update_package::preflight(&path, v.size(), v.digest_hex(), v.version(), parent, c)
}
#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{Ed25519KeyPair, KeyPair};
    fn fixture() -> (Vec<u8>, [u8; 32], i64) {
        let v: serde_json::Value = serde_json::from_str(include_str!(
            "../../../test/fixtures/p4-synthetic-signed-envelope.json"
        ))
        .unwrap();
        let raw = serde_json::to_vec(
            &serde_json::json!({"payload":v["payload"],"signature":v["signature"]}),
        )
        .unwrap();
        let key = hex::decode(v["root"].as_str().unwrap())
            .unwrap()
            .try_into()
            .unwrap();
        let manifest: Manifest =
            serde_json::from_slice(&STANDARD.decode(v["payload"].as_str().unwrap()).unwrap())
                .unwrap();
        (raw, key, manifest.issued_at + 30)
    }
    fn attempt(
        raw: &[u8],
        key: &[u8; 32],
        time: i64,
        highest: Option<Version>,
    ) -> Result<Verified, String> {
        verify(
            raw,
            key,
            "darwin",
            "arm64",
            Version::parse("0.5.0").unwrap(),
            highest,
            time,
        )
    }
    #[test]
    fn actual_swift_signed_fixture_and_native_floor() {
        let (raw, key, time) = fixture();
        let result = attempt(&raw, &key, time, None).unwrap();
        assert_eq!(result.name(), "MooTool-Next-Flutter-0.6.0-mac-arm64.zip");
        assert_eq!(result.size(), 3);
        assert!(attempt(&raw, &key, time + 7200, None).is_err());
        assert!(attempt(&raw, &key, time, Some(Version::parse("0.7.0").unwrap())).is_err());
        assert!(attempt(&raw, &[1; 32], time, None).is_err());
        let mut envelope: serde_json::Value = serde_json::from_slice(&raw).unwrap();
        envelope["signature"] = serde_json::Value::String("00".repeat(64));
        assert!(attempt(&serde_json::to_vec(&envelope).unwrap(), &key, time, None).is_err());
        assert!(decode_root("").is_err());
        assert!(decode_root(&"00".repeat(32)).is_err());
        assert!(decode_root("not-a-key").is_err());
        assert_eq!(configured(), super::key().is_ok() && host().is_ok());
        if let Ok(compiled) = super::key() {
            assert_ne!(compiled, key);
            assert!(attempt(&raw, &compiled, time, None).is_err());
        }
    }
    #[test]
    #[ignore = "explicit synthetic Node signer fixture only"]
    fn actual_flutter_node_signer_verifies_all_platforms() {
        use sha2::{Digest, Sha512};
        let root = std::path::PathBuf::from(
            std::env::var_os("MOOTOOL_FLUTTER_SIGN_FIXTURE_DIR").expect("fixture"),
        );
        assert_eq!(
            fs::read(root.join("fixture-marker")).unwrap(),
            b"Flutter synthetic signer fixture"
        );
        let public: [u8; 32] = hex::decode(fs::read_to_string(root.join("public.hex")).unwrap())
            .unwrap()
            .try_into()
            .unwrap();
        let raw = fs::read(root.join("signed-release.json")).unwrap();
        for (p, a) in [
            ("darwin", "arm64"),
            ("darwin", "x64"),
            ("win32", "x64"),
            ("linux", "x64"),
        ] {
            let v = verify(
                &raw,
                &public,
                p,
                a,
                Version::parse("0.5.0").unwrap(),
                None,
                1_700_000_001,
            )
            .unwrap();
            assert_eq!(v.version(), "0.6.0");
            let bytes = fs::read(root.join(v.name())).unwrap();
            assert_eq!(v.size(), bytes.len() as u64);
            assert_eq!(v.digest_hex(), hex::encode(Sha512::digest(bytes)));
        }
        let mut bad: serde_json::Value = serde_json::from_slice(&raw).unwrap();
        bad["signature"] = serde_json::Value::String("00".repeat(64));
        assert!(
            verify(
                &serde_json::to_vec(&bad).unwrap(),
                &public,
                "darwin",
                "arm64",
                Version::parse("0.5.0").unwrap(),
                None,
                1_700_000_001
            )
            .is_err()
        );
    }
    #[test]
    fn strict_duplicate_signed_fields_rejected() {
        let (raw, _, time) = fixture();
        let e: Envelope = serde_json::from_slice(&raw).unwrap();
        let mut text = String::from_utf8(STANDARD.decode(e.payload).unwrap()).unwrap();
        text.insert_str(1, "\"product\":\"next-flutter\",");
        let test_key = Ed25519KeyPair::from_seed_unchecked(&[0x42; 32]).unwrap();
        let signed=serde_json::to_vec(&serde_json::json!({"payload":STANDARD.encode(text.as_bytes()),"signature":hex::encode(test_key.sign(text.as_bytes()).as_ref())})).unwrap();
        assert!(
            attempt(
                &signed,
                &test_key.public_key().as_ref().try_into().unwrap(),
                time,
                None
            )
            .is_err()
        );
    }
    #[test]
    fn highwater_reads_both_and_rejects_corruption() {
        let t = tempfile::tempdir().unwrap();
        assert_eq!(highest(t.path()).unwrap(), None);
        fs::write(t.path().join(".trusted-update-highwater"), "0.6.0").unwrap();
        fs::write(t.path().join(".trusted-update-highwater.prev"), "0.7.0").unwrap();
        assert_eq!(
            highest(t.path()).unwrap(),
            Some(Version::parse("0.7.0").unwrap())
        );
        fs::write(t.path().join(".trusted-update-highwater"), "invalid").unwrap();
        assert!(highest(t.path()).is_err());
    }
}
