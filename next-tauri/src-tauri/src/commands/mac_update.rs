//! User-space macOS replacement for a previously authenticated Tauri archive.
//! No certificate bypass, elevated privileges, scripts, or user-data replacement.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha512};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    os::unix::fs::{MetadataExt, PermissionsExt},
    path::{Component, Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant, SystemTime},
};

type Result<T> = std::result::Result<T, String>;
const IDENTIFIER: &str = "com.rememberber.mootool.next.tauri";
const EXECUTABLE: &str = "mootool-next-tauri";
const PREFIX: &str = ".mootool-tauri-update-";
const MAX_EXPANDED: u64 = 2 * 1024 * 1024 * 1024;
const MAX_PROFILE: u64 = 2 * 1024 * 1024 * 1024;
fn err(e: impl std::fmt::Display) -> String {
    e.to_string().chars().take(500).collect()
}
fn manual(message: &str) -> String {
    format!("{message}. Download the official DMG, quit MooTool and replace the app manually.")
}
fn regular(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_file() && !m.file_type().is_symlink())
}
fn real_dir(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_dir() && !m.file_type().is_symlink())
        && fs::canonicalize(path).is_ok_and(|p| p == path)
}
fn exe(app: &Path) -> PathBuf {
    app.join("Contents/MacOS").join(EXECUTABLE)
}
fn plist_value(app: &Path, key: &str) -> Result<String> {
    let p = app.join("Contents/Info.plist");
    if !regular(&p) || fs::metadata(&p).map_err(err)?.len() > 1024 * 1024 {
        return Err(manual("Application identity is unavailable"));
    }
    plist::Value::from_file(p)
        .map_err(err)?
        .as_dictionary()
        .and_then(|d| d.get(key))
        .and_then(|v| v.as_string())
        .map(str::to_owned)
        .ok_or_else(|| manual("Application identity is unavailable"))
}
fn identity(app: &Path, version: &str) -> Result<()> {
    if !real_dir(app)
        || !regular(&exe(app))
        || plist_value(app, "CFBundleIdentifier")? != IDENTIFIER
        || plist_value(app, "CFBundleExecutable")? != EXECUTABLE
        || plist_value(app, "CFBundleShortVersionString")? != version
        || plist_value(app, "CFBundlePackageType")? != "APPL"
    {
        return Err(manual("Application product or version does not match"));
    }
    Ok(())
}
// Inspect the Mach-O header directly; users do not need Xcode/lipo.
fn native_architecture(path: &Path) -> Result<bool> {
    let wanted = if cfg!(target_arch = "aarch64") {
        0x0100000c_u32
    } else {
        0x01000007_u32
    };
    let mut file = File::open(path).map_err(err)?;
    let mut header = [0u8; 8];
    file.read_exact(&mut header).map_err(err)?;
    let magic = &header[..4];
    let value: [u8; 4] = header[4..8].try_into().map_err(err)?;
    if magic == [0xcf, 0xfa, 0xed, 0xfe] {
        return Ok(u32::from_le_bytes(value) == wanted);
    }
    if magic == [0xfe, 0xed, 0xfa, 0xcf] {
        return Ok(u32::from_be_bytes(value) == wanted);
    }
    let (little, wide) = match magic {
        [0xca, 0xfe, 0xba, 0xbe] => (false, false),
        [0xca, 0xfe, 0xba, 0xbf] => (false, true),
        [0xbe, 0xba, 0xfe, 0xca] => (true, false),
        [0xbf, 0xba, 0xfe, 0xca] => (true, true),
        _ => return Ok(false),
    };
    let read_u32 = |b: [u8; 4]| {
        if little {
            u32::from_le_bytes(b)
        } else {
            u32::from_be_bytes(b)
        }
    };
    let count = read_u32(value);
    if count == 0 || count > 128 {
        return Ok(false);
    }
    let entry_size = if wide { 32 } else { 20 };
    let mut entry = [0u8; 32];
    for _ in 0..count {
        file.read_exact(&mut entry[..entry_size]).map_err(err)?;
        let cpu = read_u32(entry[..4].try_into().map_err(err)?);
        if cpu == wanted {
            return Ok(true);
        }
    }
    Ok(false)
}
fn verify_app(app: &Path, version: &str) -> Result<()> {
    identity(app, version)?;
    if !native_architecture(&exe(app))? {
        return Err(manual("Application architecture does not match"));
    }
    let signed = Command::new("/usr/bin/codesign")
        .args(["--verify", "--deep", "--strict"])
        .arg(app)
        .output()
        .map_err(err)?;
    if !signed.status.success() {
        return Err(manual("Application code signature integrity check failed"));
    }
    Ok(())
}
fn installed(version: &str) -> Result<PathBuf> {
    let current = fs::canonicalize(std::env::current_exe().map_err(err)?).map_err(err)?;
    let app = current
        .ancestors()
        .nth(3)
        .ok_or_else(|| manual("Application is not installed as a bundle"))?
        .to_owned();
    if app.extension().and_then(|x| x.to_str()) != Some("app")
        || current != exe(&app)
        || app.to_string_lossy().contains("/AppTranslocation/")
        || app.to_string_lossy().starts_with("/Volumes/")
    {
        return Err(manual(
            "Move the application out of the mounted DMG or App Translocation before updating",
        ));
    }
    identity(&app, version)?;
    Ok(app)
}
fn safe_relative(path: &Path) -> Result<PathBuf> {
    let mut safe = PathBuf::new();
    for c in path.components() {
        match c {
            Component::CurDir => {}
            Component::Normal(s) => {
                if s.to_string_lossy().contains(['\\', ':', '\0', '\n', '\r']) {
                    return Err(manual("Archive path is invalid"));
                }
                safe.push(s);
            }
            _ => return Err(manual("Archive contains a path outside the application")),
        }
    }
    if safe.as_os_str().is_empty() {
        return Err(manual("Archive path is invalid"));
    }
    Ok(safe)
}
fn unpack(bytes: &[u8], destination: &Path) -> Result<PathBuf> {
    let archive = flate2::read::GzDecoder::new(bytes);
    let mut tar = tar::Archive::new(archive);
    let mut count = 0usize;
    let mut expanded = 0u64;
    for entry in tar.entries().map_err(err)? {
        let entry = entry.map_err(err)?;
        let relative = safe_relative(&entry.path().map_err(err)?)?;
        let kind = entry.header().entry_type();
        let size = entry.size();
        count += 1;
        expanded = expanded
            .checked_add(size)
            .ok_or_else(|| manual("Archive is too large"))?;
        if count > 100_000 || expanded > MAX_EXPANDED {
            return Err(manual("Archive is too large"));
        }
        let out = destination.join(relative);
        if kind.is_dir() {
            fs::create_dir_all(&out).map_err(err)?;
            continue;
        }
        // Tauri's standalone MooTool bundle contains ordinary files/directories
        // only; links, devices, hardlinks and other special entries fail closed.
        if !kind.is_file() {
            return Err(manual("Archive contains non-regular files"));
        }
        fs::create_dir_all(
            out.parent()
                .ok_or_else(|| manual("Archive path is invalid"))?,
        )
        .map_err(err)?;
        let mode = entry.header().mode().map_err(err)? & 0o777;
        let mut file = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&out)
            .map_err(err)?;
        if io::copy(&mut entry.take(size + 1), &mut file).map_err(err)? != size {
            return Err(manual("Archive entry is incomplete"));
        }
        fs::set_permissions(&out, fs::Permissions::from_mode(mode)).map_err(err)?;
    }
    let entries: Vec<_> = fs::read_dir(destination)
        .map_err(err)?
        .collect::<std::io::Result<_>>()
        .map_err(err)?;
    if entries.len() != 1 {
        return Err(manual("Archive must contain exactly one application"));
    }
    let path = entries[0].path();
    if path.file_name().and_then(|x| x.to_str()) != Some("MooTool Next Tauri.app")
        || !real_dir(&path)
    {
        return Err(manual("Archive application name is invalid"));
    }
    Ok(path)
}

pub struct Profile {
    pub config: PathBuf,
    pub db: PathBuf,
    pub roots: Vec<PathBuf>,
}
#[derive(Serialize, Deserialize)]
struct Plan {
    stage: PathBuf,
    target: PathBuf,
    staged: PathBuf,
    old_version: String,
    new_version: String,
    token: String,
    parent: u32,
    profile: Vec<PathBuf>,
}
pub struct InstallPlan {
    plan: Plan,
    launched: bool,
}
impl InstallPlan {
    pub fn launch(&mut self) -> Result<()> {
        if self.launched {
            return Err(manual("The update helper has already been started"));
        }
        let mut child = Command::new(self.plan.stage.join("helper"))
            .arg("--mootool-tauri-update-helper")
            .arg(&self.plan.stage)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(err)?;
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(10) {
            if receipt_matches(&self.plan.stage.join("started"), &self.plan.token) {
                self.launched = true;
                return Ok(());
            }
            if child.try_wait().map_err(err)?.is_some() {
                return Err(manual(
                    "Update helper did not start; current app remains open",
                ));
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        // Cancel the handoff before allowing a later app quit.
        write_receipt(&self.plan.stage.join("cancel"), &self.plan.token)?;
        Err(manual(
            "Update helper did not acknowledge startup; current app remains open",
        ))
    }
}
impl Drop for InstallPlan {
    fn drop(&mut self) {
        if !self.launched {
            let _ = fs::remove_dir_all(&self.plan.stage);
        }
    }
}
fn canonical_parent(path: &Path) -> Result<PathBuf> {
    if !path.is_absolute() {
        return Err(manual("User data path is not absolute"));
    }
    let mut ancestor = path;
    let mut suffix = Vec::new();
    while !ancestor.exists() {
        suffix.push(
            ancestor
                .file_name()
                .ok_or_else(|| manual("User data location cannot be resolved"))?
                .to_owned(),
        );
        ancestor = ancestor
            .parent()
            .ok_or_else(|| manual("User data location cannot be resolved"))?;
    }
    let mut canonical = fs::canonicalize(ancestor).map_err(err)?;
    for part in suffix.into_iter().rev() {
        canonical.push(part);
    }
    Ok(canonical)
}
fn safe_profile_file(path: &Path, target: &Path) -> Result<PathBuf> {
    let file = canonical_parent(path)?;
    if file.starts_with(target)
        || fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink() || !m.is_file())
    {
        return Err(manual("User data is inside the application or is linked"));
    }
    Ok(file)
}
pub fn prepare(
    bytes: &[u8],
    current: &str,
    version: &str,
    profile: Profile,
) -> Result<InstallPlan> {
    if semver::Version::parse(version)
        .map_err(err)?
        .cmp_precedence(&semver::Version::parse(current).map_err(err)?)
        .is_le()
    {
        return Err(manual("Update must be a newer version"));
    }
    let target = installed(current)?;
    for root in &profile.roots {
        if canonical_parent(root)?.starts_with(&target) {
            return Err(manual(
                "A configured data directory is inside the application bundle",
            ));
        }
    }
    let mut paths = vec![profile.config.clone(), profile.db.clone()];
    for suffix in ["-wal", "-shm", "-journal"] {
        let mut name = profile.db.as_os_str().to_owned();
        name.push(suffix);
        paths.push(PathBuf::from(name));
    }
    let profile = paths
        .iter()
        .map(|p| safe_profile_file(p, &target))
        .collect::<Result<Vec<_>>>()?;
    let parent = target
        .parent()
        .ok_or_else(|| manual("Installed app has no parent directory"))?;
    let token = uuid::Uuid::new_v4().to_string();
    let stage = parent.join(format!("{PREFIX}{token}"));
    let mut builder = fs::DirBuilder::new();
    use std::os::unix::fs::DirBuilderExt;
    builder.mode(0o700);
    builder
        .create(&stage)
        .map_err(|_| manual("The application directory is not writable"))?;
    let result = (|| {
        let extracted = stage.join("extracted");
        fs::create_dir(&extracted).map_err(err)?;
        let staged = unpack(bytes, &extracted)?;
        verify_app(&staged, version)?;
        fs::copy(exe(&target), stage.join("helper")).map_err(err)?;
        let plan = Plan {
            stage: stage.clone(),
            target,
            staged,
            old_version: current.into(),
            new_version: version.into(),
            token,
            parent: std::process::id(),
            profile,
        };
        let file = stage.join("plan.json");
        let mut out = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(file)
            .map_err(err)?;
        out.write_all(&serde_json::to_vec(&plan).map_err(err)?)
            .map_err(err)?;
        out.sync_all().map_err(err)?;
        Ok(InstallPlan {
            plan,
            launched: false,
        })
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&stage);
    }
    result
}
fn live(pid: u32) -> bool {
    // Signal 0 is a read-only existence probe. A reused PID only postpones the swap.
    unsafe {
        libc::kill(pid as i32, 0) == 0
            || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
    }
}
fn digest(path: &Path) -> Result<Option<String>> {
    if canonical_parent(path)? != path {
        return Err(manual("Profile path changed"));
    }
    match fs::symlink_metadata(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Ok(m) if m.is_file() && !m.file_type().is_symlink() && m.len() <= MAX_PROFILE => {}
        _ => return Err(manual("User data file cannot be safely verified")),
    }
    let file = File::open(path).map_err(err)?;
    let mut h = Sha512::new();
    let n = io::copy(&mut file.take(MAX_PROFILE + 1), &mut h).map_err(err)?;
    if n > MAX_PROFILE {
        return Err(manual("User data is too large to snapshot safely"));
    }
    Ok(Some(format!("{:x}", h.finalize())))
}
fn fingerprint(paths: &[PathBuf]) -> Result<Vec<Option<String>>> {
    paths.iter().map(|p| digest(p)).collect()
}
fn snapshot(plan: &Plan) -> Result<Vec<Option<String>>> {
    // The original desktop PID is already gone; SQLite DB/WAL/SHM/journal
    // are snapshotted as one closed profile. Verify again to detect external writes.
    let before = fingerprint(&plan.profile)?;
    let backup = plan.stage.join("profile-backup");
    fs::create_dir(&backup).map_err(err)?;
    let mut total = 0u64;
    for (i, path) in plan.profile.iter().enumerate() {
        if before[i].is_some() {
            total = total
                .checked_add(fs::metadata(path).map_err(err)?.len())
                .ok_or_else(|| manual("Profile snapshot is too large"))?;
            if total > MAX_PROFILE {
                return Err(manual("Profile snapshot is too large"));
            }
            let target = backup.join(i.to_string());
            fs::copy(path, &target).map_err(err)?;
            fs::set_permissions(&target, fs::Permissions::from_mode(0o600)).map_err(err)?;
            if digest(&target)? != before[i] {
                return Err(manual("User data changed while taking a snapshot"));
            }
        }
    }
    if fingerprint(&plan.profile)? != before {
        return Err(manual("User data changed while taking a snapshot"));
    }
    Ok(before)
}
fn launch(target: &Path, token: Option<&str>) -> io::Result<std::process::Child> {
    let mut cmd = Command::new("/usr/bin/open");
    cmd.args(["-n", "-W", "-a"]).arg(target);
    if let Some(token) = token {
        cmd.arg("--args")
            .arg(format!("--mootool-tauri-update-ready={token}"));
    }
    cmd.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
}
fn rollback(plan: &Plan, backup: &Path) -> Result<()> {
    if plan.target.exists() {
        fs::rename(&plan.target, plan.stage.join("failed-new")).map_err(err)?;
    }
    fs::rename(backup, &plan.target).map_err(err)
}
fn receipt_matches(path: &Path, token: &str) -> bool {
    regular(path)
        && fs::metadata(path).is_ok_and(|m| m.len() <= 128)
        && fs::read_to_string(path).ok().as_deref() == Some(token)
}
fn write_receipt(path: &Path, token: &str) -> Result<()> {
    let mut file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(path)
        .map_err(err)?;
    file.write_all(token.as_bytes()).map_err(err)?;
    file.sync_all().map_err(err)
}
fn record(plan: &Plan, text: &str) {
    let _ = fs::write(plan.stage.join("result.txt"), text);
}
fn install(plan: &Plan) -> Result<()> {
    let wait = Instant::now();
    while live(plan.parent) {
        if receipt_matches(&plan.stage.join("cancel"), &plan.token) {
            return Err("Update handoff cancelled; no app files changed".into());
        }
        if wait.elapsed() > Duration::from_secs(60) {
            return Err(manual(
                "Original desktop did not exit; no application files were replaced",
            ));
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    if receipt_matches(&plan.stage.join("cancel"), &plan.token) {
        return Err("Update handoff cancelled; no app files changed".into());
    }
    let before = match snapshot(plan) {
        Ok(state) => state,
        Err(e) => {
            if identity(&plan.target, &plan.old_version).is_ok() {
                let _ = launch(&plan.target, None);
            }
            return Err(e);
        }
    };
    identity(&plan.target, &plan.old_version)?;
    if let Err(error) = verify_app(&plan.staged, &plan.new_version) {
        let _ = launch(&plan.target, None);
        return Err(error);
    }

    let previous = plan.stage.join("previous.app");
    let ready = plan.stage.join("ready");
    if let Err(error) = fs::rename(&plan.target, &previous) {
        if identity(&plan.target, &plan.old_version).is_ok() {
            let _ = launch(&plan.target, None);
        }
        return Err(manual(&format!(
            "Original application could not be moved: {error}"
        )));
    }
    if let Err(e) = fs::rename(&plan.staged, &plan.target) {
        fs::rename(&previous, &plan.target).map_err(|restore| {
            format!(
                "Replacement and rollback failed: {restore}. Previous app retained in {}",
                plan.stage.display()
            )
        })?;
        let _ = launch(&plan.target, None);
        return Err(manual(&format!(
            "Replacement failed: {e}; previous application restored"
        )));
    }
    let child = launch(&plan.target, Some(&plan.token));
    if let Ok(mut child) = child {
        let start = Instant::now();
        loop {
            if fs::read_to_string(&ready).ok().as_deref() == Some(plan.token.as_str()) {
                record(plan, "Update completed; new workbench confirmed ready.");
                // Keep previous application and closed profile snapshot
                // for seven days; startup housekeeping validates the receipt.
                return Ok(());
            }
            if child.try_wait().map_err(err)?.is_some() {
                break;
            }
            if start.elapsed() > Duration::from_secs(90) {
                return Err(format!(
                    "New application is still running without readiness. Previous application and profile snapshot retained in {}. No live application or user data was overwritten.",
                    plan.stage.display()
                ));
            }
            std::thread::sleep(Duration::from_millis(250));
        }
    }
    // Only put the previous binary back if the profile is still identical.
    // If new startup changed data, retaining the new app avoids opening an
    // incompatible schema on the user's next manual start.
    if fingerprint(&plan.profile).is_ok_and(|after| after == before) {
        rollback(plan, &previous)?;
        let _ = launch(&plan.target, None);
        Err("New app did not become ready; original app restored and relaunched. User files were not changed by the updater.".into())
    } else {
        Err(format!(
            "Data changed during new startup. New application and previous app backup retained; no incompatible downgrade or profile overwrite. Recovery files: {}",
            plan.stage.display()
        ))
    }
}
fn load_plan(stage: &Path) -> Result<Plan> {
    if !real_dir(stage)
        || fs::metadata(stage).map_err(err)?.uid() != unsafe { libc::geteuid() }
        || fs::metadata(stage).map_err(err)?.mode() & 0o077 != 0
    {
        return Err("Invalid update stage".into());
    }
    let file = stage.join("plan.json");
    if !regular(&file) || fs::metadata(&file).map_err(err)?.len() > 64 * 1024 {
        return Err("Invalid update plan".into());
    }
    let plan: Plan = serde_json::from_slice(&fs::read(file).map_err(err)?).map_err(err)?;
    if plan.stage != stage
        || plan.target.parent() != stage.parent()
        || plan.staged != stage.join("extracted/MooTool Next Tauri.app")
        || uuid::Uuid::parse_str(&plan.token).is_err()
        || stage.file_name().and_then(|x| x.to_str())
            != Some(format!("{PREFIX}{}", plan.token).as_str())
        || plan.target.extension().and_then(|x| x.to_str()) != Some("app")
        || plan.parent == 0
        || plan.parent > i32::MAX as u32
        || plan.profile.len() != 5
    {
        return Err("Invalid update plan identity".into());
    }
    Ok(plan)
}
pub fn run_helper_if_requested() -> bool {
    let args: Vec<_> = std::env::args_os().collect();
    if args.get(1).and_then(|x| x.to_str()) != Some("--mootool-tauri-update-helper") {
        return false;
    }
    let result = (|| -> Result<()> {
        let stage = fs::canonicalize(PathBuf::from(args.get(2).ok_or("Missing update stage")?))
            .map_err(err)?;
        if fs::canonicalize(std::env::current_exe().map_err(err)?).map_err(err)?
            != stage.join("helper")
        {
            return Err("Invalid updater helper location".into());
        }
        let plan = load_plan(&stage)?;
        if !live(plan.parent) {
            return Err("Original desktop is not running; no update was started".into());
        }
        identity(&plan.target, &plan.old_version)?;
        verify_app(&plan.staged, &plan.new_version)?;
        if receipt_matches(&stage.join("cancel"), &plan.token) {
            return Err("Update handoff cancelled".into());
        }
        write_receipt(&stage.join("started"), &plan.token)?;
        let outcome = install(&plan);
        if let Err(ref e) = outcome {
            record(&plan, e);
        }
        let receipt = format!(
            "{}:{}",
            if outcome.is_ok() { "success" } else { "failed" },
            plan.token
        );
        if let Ok(mut f) = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(stage.join("completed"))
        {
            let _ = f.write_all(receipt.as_bytes());
            let _ = f.sync_all();
        }
        outcome
    })();
    if let Err(e) = result {
        eprintln!("MooTool restart updater: {e}");
    }
    true
}
pub fn mark_ready() {
    let Some(token) = std::env::args_os()
        .filter_map(|arg| arg.into_string().ok())
        .find_map(|arg| {
            arg.strip_prefix("--mootool-tauri-update-ready=")
                .map(str::to_owned)
        })
    else {
        return;
    };
    if uuid::Uuid::parse_str(&token).is_err() {
        return;
    }
    let Ok(executable) = std::env::current_exe().and_then(fs::canonicalize) else {
        return;
    };
    let Some(target) = executable.ancestors().nth(3) else {
        return;
    };
    let Some(parent) = target.parent() else {
        return;
    };
    let stage = parent.join(format!("{PREFIX}{token}"));
    let Ok(plan) = load_plan(&stage) else { return };
    if plan.token != token
        || plan.target != target
        || plan.new_version != env!("CARGO_PKG_VERSION")
        || identity(target, &plan.new_version).is_err()
    {
        return;
    }
    if let Ok(mut file) = OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(stage.join("ready"))
    {
        let _ = file.write_all(token.as_bytes());
        let _ = file.sync_all();
    }
}
/// When an older app has been restarted after a failed handoff, expose
/// only app-owned bounded recovery records. Never delete a failed stage.
pub fn recovery_notice() -> Option<String> {
    let executable = fs::canonicalize(std::env::current_exe().ok()?).ok()?;
    let target = executable.ancestors().nth(3)?;
    let parent = target.parent()?;
    let mut latest = None;
    for entry in fs::read_dir(parent).ok()?.take(128).flatten() {
        let stage = entry.path();
        if !stage
            .file_name()
            .and_then(|s| s.to_str())
            .is_some_and(|s| s.starts_with(PREFIX))
        {
            continue;
        }
        let Ok(plan) = load_plan(&stage) else {
            continue;
        };
        if plan.target != target {
            continue;
        }
        if env!("CARGO_PKG_VERSION") != plan.old_version
            && env!("CARGO_PKG_VERSION") != plan.new_version
        {
            continue;
        }
        let receipt = stage.join("completed");
        let result = stage.join("result.txt");
        let success = receipt_matches(&receipt, &format!("success:{}", plan.token));
        let failed = receipt_matches(&receipt, &format!("failed:{}", plan.token));
        if !success && !failed {
            continue;
        }
        let Ok(time) = fs::metadata(&receipt).and_then(|m| m.modified()) else {
            continue;
        };
        if latest.as_ref().is_none_or(|(before, _)| time > *before) {
            let notice = if failed
                && regular(&result)
                && fs::metadata(&result).is_ok_and(|m| m.len() <= 4096)
            {
                Some(format!(
                    "{}\n{}",
                    fs::read_to_string(&result).unwrap_or_default(),
                    stage.display()
                ))
            } else {
                None
            };
            latest = Some((time, notice));
        }
    }
    latest.and_then(|(_, notice)| notice)
}
/// Bounded, silent cleanup of proven successful stages only. No uncertain
/// backups, unrelated files, or incomplete update stages are ever deleted.
pub fn clean_completed_stages() {
    let Ok(exe) = std::env::current_exe().and_then(fs::canonicalize) else {
        return;
    };
    let Some(target) = exe.ancestors().nth(3) else {
        return;
    };
    let Some(parent) = target.parent() else {
        return;
    };
    if target.extension().and_then(|x| x.to_str()) != Some("app") {
        return;
    }
    let Ok(entries) = fs::read_dir(parent) else {
        return;
    };
    let mut removed = 0;
    for entry in entries.take(128).flatten() {
        if removed >= 2 {
            break;
        }
        let stage = entry.path();
        if !stage
            .file_name()
            .and_then(|s| s.to_str())
            .is_some_and(|s| s.starts_with(PREFIX))
        {
            continue;
        }
        let Ok(plan) = load_plan(&stage) else {
            continue;
        };
        let current = semver::Version::parse(env!("CARGO_PKG_VERSION"));
        let updated = semver::Version::parse(&plan.new_version);
        if plan.target != target
            || !matches!((current,updated),(Ok(current),Ok(updated)) if current.cmp_precedence(&updated).is_ge())
        {
            continue;
        }
        let receipt = stage.join("completed");
        if !receipt_matches(&receipt, &format!("success:{}", plan.token))
            || !receipt_matches(&stage.join("ready"), &plan.token)
            || fs::metadata(&receipt)
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| SystemTime::now().duration_since(t).ok())
                .is_none_or(|d| d < Duration::from_secs(7 * 86400))
            || identity(&stage.join("previous.app"), &plan.old_version).is_err()
            || !real_dir(&stage.join("profile-backup"))
        {
            continue;
        }
        // Refuse to delete a staging directory if unknown entries were added.
        let Ok(children) = fs::read_dir(&stage) else {
            continue;
        };
        if children.flatten().any(|e| {
            !e.file_name().to_str().is_some_and(|name| {
                matches!(
                    name,
                    "previous.app"
                        | "profile-backup"
                        | "extracted"
                        | "helper"
                        | "plan.json"
                        | "ready"
                        | "completed"
                        | "started"
                        | "result.txt"
                )
            })
        }) {
            continue;
        }
        if fs::remove_dir_all(&stage).is_ok() {
            removed += 1;
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_archive_path_traversal() {
        assert!(safe_relative(Path::new("../bad")).is_err());
        assert!(safe_relative(Path::new("/bad")).is_err());
        assert!(safe_relative(Path::new("MooTool Next Tauri.app/Contents/Info.plist")).is_ok());
    }
    fn fixture_app(path: &Path, version: &str, ready: bool, mutate: bool) -> Result<()> {
        fs::create_dir_all(path.join("Contents/MacOS")).map_err(err)?;
        let mut info = plist::Dictionary::new();
        for (key, value) in [
            ("CFBundleIdentifier", IDENTIFIER),
            ("CFBundleExecutable", EXECUTABLE),
            ("CFBundleShortVersionString", version),
            ("CFBundleVersion", version),
            ("CFBundlePackageType", "APPL"),
            ("CFBundleName", "MooTool Next Tauri OTA fixture"),
        ] {
            info.insert(key.into(), plist::Value::String(value.into()));
        }
        plist::Value::Dictionary(info)
            .to_file_xml(path.join("Contents/Info.plist"))
            .map_err(err)?;
        // Test-only native binary: never opens files except its own temporary
        // stage's readiness token; no actual user profile or application.
        let source = path
            .parent()
            .ok_or("Missing fixture parent")?
            .join("fixture.c");
        fs::write(
            &source,
            format!(
                r#"
#include <mach-o/dyld.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
int main(int argc,char**argv){{
 const int ready={},mutate={};
 const char* prefix="--mootool-tauri-update-ready=";
 for(int i=1;i<argc;i++) {{
  if(strncmp(argv[i],prefix,strlen(prefix)))continue;
  char executable[4096],path[4096]; uint32_t n=sizeof(executable);
  if(_NSGetExecutablePath(executable,&n))return 2;
  if(!realpath(executable,path))return 3;
  for(int j=0;j<4;j++){{char* p=strrchr(path,'/');if(!p)return 4;*p=0;}}
  if(mutate){{char data[8192];snprintf(data,sizeof(data),"%s/data.db",path);FILE*f=fopen(data,"w");if(!f)return 6;fputs("new data",f);fclose(f);}}
  if(!ready)return 1;
  const char*token=argv[i]+strlen(prefix);char marker[8192];
  snprintf(marker,sizeof(marker),"%s/.mootool-tauri-update-%s/ready",path,token);
  FILE*f=fopen(marker,"w"); if(!f)return 5;fputs(token,f);fclose(f);
 }}
 return 0;
}}"#,
                if ready { 1 } else { 0 }, if mutate {1}else{0}
            ),
        )
        .map_err(err)?;
        let status = Command::new("/usr/bin/clang")
            .arg(&source)
            .arg("-o")
            .arg(exe(path))
            .status()
            .map_err(err)?;
        fs::remove_file(source).map_err(err)?;
        if !status.success() {
            return Err("Fixture compilation failed".into());
        }
        let status = Command::new("/usr/bin/codesign")
            .args(["--force", "--deep", "--sign", "-"])
            .arg(path)
            .status()
            .map_err(err)?;
        if !status.success() {
            return Err("Fixture ad hoc signing failed".into());
        }
        Ok(())
    }
    #[test]
    #[ignore = "requires a macOS LaunchServices desktop session; launches only temporary ad-hoc-signed synthetic fixture apps"]
    fn launchservices_fixture_success_and_rollback() {
        for (candidate_ready, mutate, expected_version) in [
            (true, false, "1.0.1"),
            (false, false, "1.0.0"),
            (false, true, "1.0.1"),
        ] {
            let directory = tempfile::tempdir().unwrap();
            let root = fs::canonicalize(directory.path()).unwrap();
            let target = root.join("MooTool Next Tauri.app");
            let token = uuid::Uuid::new_v4().to_string();
            let stage = root.join(format!("{PREFIX}{token}"));
            let extracted = stage.join("extracted");
            fs::create_dir_all(&extracted).unwrap();
            fs::set_permissions(&stage, fs::Permissions::from_mode(0o700)).unwrap();
            let staged = extracted.join("MooTool Next Tauri.app");
            fixture_app(&target, "1.0.0", true, false).unwrap();
            fixture_app(&staged, "1.0.1", candidate_ready, mutate).unwrap();
            // Exercise the same archive parser used by the updater.
            let mut compressed = Vec::new();
            {
                let encoder =
                    flate2::write::GzEncoder::new(&mut compressed, flate2::Compression::default());
                let mut archive = tar::Builder::new(encoder);
                archive
                    .append_dir_all("MooTool Next Tauri.app", &staged)
                    .unwrap();
                archive.into_inner().unwrap().finish().unwrap();
            }
            fs::remove_dir_all(&staged).unwrap();
            let unpacked = unpack(&compressed, &extracted).unwrap();
            assert_eq!(unpacked, staged);
            verify_app(&unpacked, "1.0.1").unwrap();

            let config = root.join("settings.json");
            let db = root.join("data.db");
            let wal = root.join("data.db-wal");
            let shm = root.join("data.db-shm");
            fs::write(&config, b"settings").unwrap();
            fs::write(&db, b"old data").unwrap();
            fs::write(&wal, b"old wal").unwrap();
            fs::write(&shm, b"old shm").unwrap();
            // The optional built app executable lets local acceptance exercise
            // the real --mootool-tauri-update-helper entry point and handshake;
            // hosted unit runs can use the same replacement function directly.
            let helper = std::env::var_os("MOOTOOL_TEST_OTA_HELPER").map(PathBuf::from);
            let mut parent_process = if helper.is_some() {
                Command::new("/bin/sleep").arg("60").spawn().unwrap()
            } else {
                Command::new("/usr/bin/true").spawn().unwrap()
            };
            let parent = parent_process.id();
            if helper.is_none() {
                parent_process.wait().unwrap();
            }
            let plan = Plan {
                stage: stage.clone(),
                target: target.clone(),
                staged,
                old_version: "1.0.0".into(),
                new_version: "1.0.1".into(),
                token,
                parent,
                profile: vec![
                    config,
                    db.clone(),
                    wal.clone(),
                    shm,
                    root.join("data.db-journal"),
                ],
            };
            if let Some(helper) = helper {
                fs::copy(helper, stage.join("helper")).unwrap();
                fs::write(stage.join("plan.json"), serde_json::to_vec(&plan).unwrap()).unwrap();
                let mut handoff = InstallPlan {
                    plan,
                    launched: false,
                };
                let start = handoff.launch();
                let _ = parent_process.kill(); // only the test-owned /bin/sleep
                parent_process.wait().unwrap();
                start.unwrap();
                let wait = Instant::now();
                let receipt = stage.join("completed");
                let expected = format!(
                    "{}:{}",
                    if candidate_ready { "success" } else { "failed" },
                    handoff.plan.token
                );
                while !receipt_matches(&receipt, &expected)
                    && wait.elapsed() < Duration::from_secs(15)
                {
                    std::thread::sleep(Duration::from_millis(100));
                }
                assert!(
                    receipt_matches(&receipt, &expected),
                    "Actual helper did not complete as expected: {:?}",
                    fs::read_to_string(stage.join("result.txt"))
                );
            } else {
                let result = install(&plan);
                assert_eq!(result.is_ok(), candidate_ready, "{result:?}");
            }
            identity(&target, expected_version).unwrap();
            assert_eq!(
                fs::read(&db).unwrap(),
                if mutate { b"new data" } else { b"old data" }
            );
            assert_eq!(fs::read(&wal).unwrap(), b"old wal");
            assert!(stage.join("profile-backup/1").exists());
            if candidate_ready || mutate {
                assert!(stage.join("previous.app").exists());
            }
        }
    }
    #[test]
    fn snapshot_and_rollback_do_not_overwrite_data() {
        let root = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(root.path()).unwrap();
        let stage = root.join("stage");
        let target = root.join("app");
        let previous = stage.join("previous.app");
        fs::create_dir_all(&previous).unwrap();
        fs::create_dir(&target).unwrap();
        fs::write(previous.join("version"), "old").unwrap();
        fs::write(target.join("version"), "new").unwrap();
        let data = root.join("data.db");
        let wal = root.join("data.db-wal");
        fs::write(&data, b"old-db").unwrap();
        fs::write(&wal, b"synthetic-wal").unwrap();
        let plan = Plan {
            stage: stage.clone(),
            target: target.clone(),
            staged: stage.join("unused"),
            old_version: "1.0.0".into(),
            new_version: "1.0.1".into(),
            token: "test".into(),
            parent: 0,
            profile: vec![data.clone(), wal.clone()],
        };
        let before = snapshot(&plan).unwrap();
        assert_eq!(fs::read(stage.join("profile-backup/0")).unwrap(), b"old-db");
        fs::write(&data, b"user-change").unwrap();
        assert_ne!(fingerprint(&plan.profile).unwrap(), before);
        rollback(&plan, &previous).unwrap();
        assert_eq!(fs::read(target.join("version")).unwrap(), b"old");
        assert_eq!(fs::read(&data).unwrap(), b"user-change");
    }
}
