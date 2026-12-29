//! Independent native update runtime. All real update commands fail closed
//! before input/profile access until an independent Flutter root is provisioned.
use super::{
    files,
    task::Cancel,
    update_coordinator::Coordinator,
    update_handoff::{self, Plan},
    update_lock::ProfileLock,
    update_manifest as manifest, update_package, update_profile,
    update_readiness::{self, Expected},
    update_transaction::{self, Kind, Transaction},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    os::{
        fd::FromRawFd,
        unix::{
            ffi::OsStrExt,
            fs::{MetadataExt, OpenOptionsExt, PermissionsExt},
        },
    },
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::Duration,
};
pub const PREPARE_ARG: &str = "--update-prepare-v1";
pub const HANDOFF_ARG: &str = "--update-handoff-v1";
pub const TRIAL_ARG: &str = "--update-trial-probe-v1";
pub const MAINTENANCE_ARG: &str = "--update-maintenance-v1";
const ROOT_LEAF: &str = "com.rememberber.mootool.next.flutter";
const MAIN: &str = "MooTool Next Flutter";
const EMBEDDED: &str = "mootool-flutter-pdf-helper";
const COPIED: &str = "flutter-installer-helper";
const MARKER: &str = "handoff.json";
const MAX_HELPER: u64 = 64 * 1024 * 1024;
fn require_trust(configured: bool) -> Result<(), String> {
    if configured {
        Ok(())
    } else {
        Err("Independent Flutter update trust root is not configured".into())
    }
}
fn trusted() -> Result<(), String> {
    require_trust(manifest::configured())
}
fn home() -> Result<PathBuf, String> {
    let p = PathBuf::from(std::env::var_os("HOME").ok_or("Missing user home")?);
    let result = fs::canonicalize(p).map_err(|_| "Cannot resolve home")?;
    update_transaction::owned_dir(&result)?;
    Ok(result)
}
fn profile() -> Result<PathBuf, String> {
    let path = home()?.join("Library/Application Support").join(ROOT_LEAF);
    update_transaction::private_stage(&path)?;
    Ok(path)
}
fn exact_exe(pid: u32) -> Result<PathBuf, String> {
    if pid < 2 || pid > i32::MAX as u32 {
        return Err("Invalid parent process".into());
    }
    let mut b = [0u8; 4096];
    let n = unsafe { libc::proc_pidpath(pid as i32, b.as_mut_ptr().cast(), b.len() as u32) };
    if n <= 0 || n as usize >= b.len() {
        return Err("Cannot identify Flutter parent process".into());
    }
    let raw = b[..n as usize]
        .split(|x| *x == 0)
        .next()
        .ok_or("Invalid parent path")?;
    fs::canonicalize(Path::new(std::ffi::OsStr::from_bytes(raw)))
        .map_err(|_| "Cannot resolve Flutter parent executable".into())
}
fn safe_dir(path: &Path) -> Result<(), String> {
    update_transaction::owned_dir(path)?;
    if fs::symlink_metadata(path)
        .map_err(|_| "Cannot inspect installation")?
        .mode()
        & 0o022
        != 0
    {
        return Err("Unsafe writable installation; manual install required".into());
    }
    Ok(())
}
struct Installed {
    app: PathBuf,
    main: PathBuf,
    helper: PathBuf,
    parent: PathBuf,
}
fn identify(app: &Path, version: &str) -> Result<Installed, String> {
    if !app.starts_with(home()?) || app.extension().and_then(|x| x.to_str()) != Some("app") {
        return Err("Only a user-home installation supports automatic replacement".into());
    }
    let parent = app.parent().ok_or("Missing application parent")?;
    let contents = app.join("Contents");
    let mac = contents.join("MacOS");
    for p in [parent, app, &contents, &mac] {
        safe_dir(p)?;
    }
    let main = mac.join(MAIN);
    let helper = mac.join(EMBEDDED);
    for p in [&main, &helper] {
        let m = fs::symlink_metadata(p).map_err(|_| "Missing old executable")?;
        if !m.is_file()
            || m.file_type().is_symlink()
            || m.nlink() != 1
            || m.uid() != unsafe { libc::geteuid() }
            || m.mode() & 0o022 != 0
        {
            return Err("Unsafe existing executable".into());
        }
    }
    update_package::verify_app(app, version)?;
    Ok(Installed {
        app: app.to_owned(),
        main,
        helper,
        parent: parent.to_owned(),
    })
}
fn embedded_current() -> Result<Installed, String> {
    let exe = std::env::current_exe().map_err(|_| "Cannot locate running helper")?;
    let app = exe
        .parent()
        .and_then(Path::parent)
        .and_then(Path::parent)
        .ok_or("Missing enclosing app")?;
    let installed = identify(app, manifest::compiled_version()?)?;
    if installed.helper != exe || exact_exe(unsafe { libc::getppid() } as u32)? != installed.main {
        return Err("Native helper not launched by its exact app".into());
    }
    Ok(installed)
}
fn hash_helper(path: &Path, c: &Cancel, copy: Option<&Path>) -> Result<String, String> {
    let mut source = files::open_regular(path)?;
    let md = source
        .metadata()
        .map_err(|_| "Cannot inspect old executable")?;
    let id = files::identity(&source)?;
    if id.size == 0
        || id.size > MAX_HELPER
        || md.nlink() != 1
        || md.uid() != unsafe { libc::geteuid() }
    {
        return Err("Invalid old helper identity".into());
    }
    let mut output = if let Some(dest) = copy {
        Some(
            OpenOptions::new()
                .create_new(true)
                .write(true)
                .mode(0o500)
                .custom_flags(libc::O_NOFOLLOW)
                .open(dest)
                .map_err(|_| "Cannot copy verified old helper")?,
        )
    } else {
        None
    };
    let mut sha = Sha256::new();
    let mut buf = [0u8; 65536];
    let mut count = 0u64;
    loop {
        c.check()?;
        let n = source
            .read(&mut buf)
            .map_err(|_| "Cannot read old helper")?;
        if n == 0 {
            break;
        }
        count += n as u64;
        if count > id.size {
            return Err("Old helper grew".into());
        }
        sha.update(&buf[..n]);
        if let Some(f) = &mut output {
            f.write_all(&buf[..n])
                .map_err(|_| "Cannot write old helper")?;
        }
    }
    if count != id.size || files::identity(&source)? != id || files::fingerprint(path)? != id {
        return Err("Old helper changed".into());
    }
    if let Some(f) = output {
        f.sync_all().map_err(|_| "Cannot flush copied helper")?;
    }
    Ok(hex::encode(sha.finalize()))
}
fn input<T: for<'de> Deserialize<'de>>(limit: usize) -> Result<T, String> {
    let mut bytes = vec![];
    std::io::stdin()
        .lock()
        .take((limit + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| "Cannot read native request")?;
    if bytes.is_empty() || bytes.len() > limit {
        return Err("Invalid native request bounds".into());
    }
    serde_json::from_slice(&bytes).map_err(|_| "Invalid native request schema".into())
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PrepareRequest {
    envelope: String,
    cache_leaf: String,
}
#[derive(Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct HandoffMarker {
    parent_pid: u32,
    nonce: String,
    old_version: String,
    new_version: String,
    profile: PathBuf,
    installed_leaf: String,
    helper_sha: String,
    cache_leaf: String,
    envelope_sha: String,
}
#[derive(Serialize)]
struct PrepareReply {
    helper: PathBuf,
    parent_pid: u32,
    nonce: String,
    old_version: String,
    new_version: String,
    profile: PathBuf,
    installed_leaf: String,
    helper_sha: String,
    cache_leaf: String,
}
pub fn prepare_main() -> Result<(), String> {
    trusted()?;
    let installed = embedded_current()?;
    let profile = profile()?;
    let request: PrepareRequest = input(128 * 1024)?;
    let v = manifest::verify_compiled(request.envelope.as_bytes(), &profile)?;
    if v.kind() != "app_zip" {
        return Err("Manual signed installer required".into());
    }
    manifest::asset_path(&profile, &request.cache_leaf, &v)?;
    let stage = tempfile::Builder::new()
        .prefix(".mootool-flutter-helper-")
        .permissions(fs::Permissions::from_mode(0o700))
        .tempdir_in(&installed.parent)
        .map_err(|_| "Cannot stage old helper")?;
    let helper = stage.path().join(COPIED);
    let c = Cancel::default();
    let sha = hash_helper(&installed.helper, &c, Some(&helper))?;
    if hash_helper(&helper, &c, None)? != sha {
        return Err("Copied old helper mismatch".into());
    }
    update_package::verify_app(&installed.app, manifest::compiled_version()?)?;
    let proof = Expected::new(v.version(), 1)?;
    let marker = HandoffMarker {
        parent_pid: unsafe { libc::getppid() } as u32,
        nonce: proof.token,
        old_version: manifest::compiled_version()?.into(),
        new_version: v.version().into(),
        profile: profile.clone(),
        installed_leaf: installed
            .app
            .file_name()
            .and_then(|x| x.to_str())
            .ok_or("Invalid app name")?
            .into(),
        helper_sha: sha,
        cache_leaf: request.cache_leaf.clone(),
        envelope_sha: hex::encode(Sha256::digest(request.envelope.as_bytes())),
    };
    update_transaction::atomic_record(stage.path(), MARKER, &marker)?;
    let reply = PrepareReply {
        helper,
        parent_pid: marker.parent_pid,
        nonce: marker.nonce,
        old_version: marker.old_version,
        new_version: marker.new_version,
        profile,
        installed_leaf: marker.installed_leaf,
        helper_sha: marker.helper_sha,
        cache_leaf: marker.cache_leaf,
    };
    let _ = stage.keep();
    std::io::stdout()
        .write_all(&serde_json::to_vec(&reply).map_err(|_| "Cannot encode handoff response")?)
        .map_err(|_| "Cannot report prepared helper")?;
    Ok(())
}
fn own_copied() -> Result<(PathBuf, PathBuf), String> {
    let exe = std::env::current_exe().map_err(|_| "Cannot locate copied helper")?;
    let stage = exe.parent().ok_or("Missing helper stage")?;
    if exe.file_name().and_then(|x| x.to_str()) != Some(COPIED)
        || !stage
            .file_name()
            .and_then(|x| x.to_str())
            .is_some_and(|x| x.starts_with(".mootool-flutter-helper-"))
        || !stage.starts_with(home()?)
    {
        return Err("Invalid copied helper".into());
    }
    update_transaction::private_stage(stage)?;
    let m = fs::symlink_metadata(&exe).map_err(|_| "Missing copied helper")?;
    if m.mode() & 0o777 != 0o500
        || m.nlink() != 1
        || m.uid() != unsafe { libc::geteuid() }
        || fs::canonicalize(&exe).map_err(|_| "Cannot resolve copied helper")? != exe
    {
        return Err("Unsafe copied helper".into());
    }
    Ok((exe.clone(), stage.to_owned()))
}
fn validate_plan(
    plan: &Plan,
    marker: &HandoffMarker,
    helper: &Path,
    stage: &Path,
) -> Result<(), String> {
    let expected = HandoffMarker {
        parent_pid: plan.parent_pid,
        nonce: plan.nonce.clone(),
        old_version: plan.old_version.clone(),
        new_version: plan.new_version.clone(),
        profile: PathBuf::from(&plan.profile),
        installed_leaf: plan.installed_leaf.clone(),
        helper_sha: plan.helper_sha.clone(),
        cache_leaf: plan.cache_leaf.clone(),
        envelope_sha: hex::encode(Sha256::digest(plan.envelope.as_bytes())),
    };
    if &expected != marker
        || marker.profile != profile()?
        || marker.old_version != manifest::compiled_version()?
    {
        return Err("Private handoff marker mismatch".into());
    }
    manifest::verify_before_ack(plan.envelope.as_bytes(), &plan.new_version)?;
    let app = stage
        .parent()
        .ok_or("Missing app parent")?
        .join(&plan.installed_leaf);
    let installed = identify(&app, &plan.old_version)?;
    if exact_exe(plan.parent_pid)? != installed.main {
        return Err("Exact Flutter parent application mismatch".into());
    }
    let c = Cancel::default();
    if hash_helper(helper, &c, None)? != plan.helper_sha
        || hash_helper(&installed.helper, &c, None)? != plan.helper_sha
    {
        return Err("Old helper SHA mismatch".into());
    }
    Ok(())
}
fn pipe(fd: i32) -> Result<File, String> {
    let copy = unsafe { libc::dup(fd) };
    if copy < 0 {
        return Err("Missing private pipe".into());
    }
    if unsafe { libc::fcntl(copy, libc::F_SETFD, libc::FD_CLOEXEC) } < 0 {
        unsafe { libc::close(copy) };
        return Err("Cannot protect private pipe".into());
    }
    Ok(unsafe { File::from_raw_fd(copy) })
}
fn launch(main: &Path) -> Result<Command, String> {
    let mut cmd = Command::new(main);
    cmd.env_clear()
        .env("HOME", home()?)
        .env("PATH", "/usr/bin:/bin")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    Ok(cmd)
}
pub fn handoff_main() -> Result<(), String> {
    trusted()?;
    let (helper, stage) = own_copied()?;
    let marker: HandoffMarker = update_transaction::read_record(&stage, MARKER)?;
    let plan = update_handoff::accept(
        &mut pipe(libc::STDIN_FILENO)?,
        &mut pipe(libc::STDOUT_FILENO)?,
        Duration::from_secs(30),
        |p| validate_plan(p, &marker, &helper, &stage),
    )?;
    // Exact old parent is gone. Take stable and legacy profile lock before
    // cloning raw data or exchanging either resource.
    let root = profile()?;
    let mut lock = ProfileLock::acquire(&root)?;
    let app = stage
        .parent()
        .ok_or("Missing installation parent")?
        .join(&plan.installed_leaf);
    let installed = identify(&app, &plan.old_version)?;
    let cancel = Cancel::default();
    if hash_helper(&installed.helper, &cancel, None)? != plan.helper_sha {
        return Err("Old helper identity changed".into());
    }
    let setup = (|| {
        let candidate = manifest::prepare_signed_zip(
            plan.envelope.as_bytes(),
            &root,
            &plan.cache_leaf,
            &installed.parent,
            &cancel,
        )?;
        let p = update_profile::prepare(&mut lock, &cancel)?;
        let a = Transaction::adopt(candidate.stage, &installed.app, Kind::App)?;
        Coordinator::prepare(a, p, &lock, &plan.new_version)
    })();
    let mut coordinator = match setup {
        Ok(t) => t,
        Err(e) => {
            drop(lock);
            if identify(&installed.app, &plan.old_version).is_ok() {
                let _ = launch(&installed.main)?.spawn();
            }
            return Err(e);
        }
    };
    let mut command = launch(&installed.main)?;
    if let Err(e) = coordinator.exchange_both(&mut lock) {
        if coordinator.rolled_back() {
            drop(lock);
            let _ = launch(&installed.main)?.spawn();
        }
        return Err(e);
    }
    command
        .env("MOOTOOL_FLUTTER_UPDATE_STAGE", coordinator.stage())
        .env("MOOTOOL_FLUTTER_UPDATE_NONCE", coordinator.token());
    match coordinator.run_trial(lock, command, Duration::from_secs(25)) {
        Ok(_healthy_child) => {
            let retired = RetiredHelper {
                schema: 1,
                old_version: plan.old_version,
                new_version: plan.new_version,
                leaf: plan.installed_leaf,
                sha: plan.helper_sha,
                accepted_at: std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map_err(|_| "Invalid clock")?
                    .as_secs(),
            };
            let _ = update_transaction::atomic_record(&stage, "retired-helper.json", &retired);
            Ok(())
        }
        Err(e) => {
            if coordinator.rolled_back() {
                let _ = launch(&installed.main)?.spawn();
            }
            Err(e)
        }
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TrialRequest {
    stage: PathBuf,
    token: String,
    painted: bool,
}
#[derive(Serialize)]
struct TrialReply {
    state: &'static str,
}
pub fn trial_probe_main() -> Result<(), String> {
    trusted()?;
    let installed = embedded_current()?;
    let request: TrialRequest = input(8192)?;
    let root = profile()?;
    let coordinator = Coordinator::reopen(&request.stage, &root, &installed.app)?;
    let pid = unsafe { libc::getppid() } as u32;
    let version = manifest::compiled_version()?;
    let state = coordinator.trial_status(pid, &request.token, version)?;
    let reply = match state {
        Some(true) => {
            super::update_lock::verify_parent_locks(&root, pid)?;
            "accepted"
        }
        Some(false) if request.painted => {
            super::update_lock::verify_parent_locks(&root, pid)?;
            let proof = Expected {
                token: request.token,
                version: version.into(),
                pid,
            };
            // A repeated poll is idempotent, but never overwrite an existing
            // receipt. Only exact verified parent/pid may acknowledge.
            match fs::symlink_metadata(request.stage.join("readiness.json")) {
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                    update_readiness::signal_verified(&request.stage, &proof)?
                }
                Ok(_) => {
                    let old: Expected =
                        update_transaction::read_record(&request.stage, "readiness.json")?;
                    if old != proof {
                        return Err("Readiness proof mismatch".into());
                    }
                }
                Err(_) => return Err("Cannot inspect readiness".into()),
            }
            "waiting"
        }
        _ => "waiting",
    };
    std::io::stdout()
        .write_all(
            &serde_json::to_vec(&TrialReply { state: reply })
                .map_err(|_| "Cannot encode trial state")?,
        )
        .map_err(|_| "Cannot report trial state")?;
    Ok(())
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct RetiredHelper {
    schema: u32,
    old_version: String,
    new_version: String,
    leaf: String,
    sha: String,
    accepted_at: u64,
}
fn clean_helper(stage: &Path, app: &Path, now: u64) -> Result<(), String> {
    let marker = stage.join("retired-helper.json");
    match fs::symlink_metadata(&marker) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err("Cannot inspect retired helper".into()),
        Ok(_) => {}
    }
    let r: RetiredHelper = update_transaction::read_record(stage, "retired-helper.json")?;
    let old = manifest::Version::parse(&r.old_version)?;
    let new = manifest::Version::parse(&r.new_version)?;
    if r.schema != 1
        || old >= new
        || new > manifest::Version::parse(manifest::compiled_version()?)?
        || r.accepted_at == 0
        || now.saturating_sub(r.accepted_at) < 7 * 86400
        || app.file_name().and_then(|x| x.to_str()) != Some(r.leaf.as_str())
        || stage.parent() != app.parent()
    {
        return Ok(());
    }
    for item in fs::read_dir(stage)
        .map_err(|_| "Cannot list retired helper")?
        .take(4)
    {
        let e = item.map_err(|_| "Cannot inspect retired helper")?;
        if !matches!(
            e.file_name().to_str(),
            Some("retired-helper.json" | MARKER | COPIED)
        ) {
            return Err("Unknown helper temp file".into());
        }
        let m = e.metadata().map_err(|_| "Cannot inspect retired file")?;
        let l =
            fs::symlink_metadata(e.path()).map_err(|_| "Cannot inspect retired file identity")?;
        if !m.is_file()
            || l.file_type().is_symlink()
            || m.nlink() != 1
            || m.uid() != unsafe { libc::geteuid() }
        {
            return Err("Unsafe retired helper file".into());
        }
    }
    let helper = stage.join(COPIED);
    if fs::symlink_metadata(&helper).is_ok() {
        if hash_helper(&helper, &Cancel::default(), None)? != r.sha {
            return Err("Retired helper changed".into());
        }
        fs::remove_file(&helper).map_err(|_| "Cannot remove verified retired helper")?;
    }
    let handoff = stage.join(MARKER);
    if fs::symlink_metadata(&handoff).is_ok() {
        fs::remove_file(handoff).map_err(|_| "Cannot remove retired plan")?;
    }
    fs::remove_file(marker).map_err(|_| "Cannot remove retired helper marker")?;
    fs::remove_dir(stage).map_err(|_| "Helper stage not empty".into())
}
#[derive(Serialize)]
struct MaintenanceReply {
    state: &'static str,
    detail: Option<String>,
}
pub fn maintenance_main() -> Result<(), String> {
    trusted()?;
    let installed = match embedded_current() {
        Ok(i) => i,
        Err(_) => {
            // System/protected/manual installs do not participate.
            std::io::stdout()
                .write_all(br#"{"state":"unsupported","detail":null}"#)
                .map_err(|_| "Cannot report maintenance")?;
            return Ok(());
        }
    };
    let root = profile()?;
    let pid = unsafe { libc::getppid() } as u32;
    super::update_lock::verify_parent_locks(&root, pid)?;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|_| "Invalid clock")?
        .as_secs();
    let mut reply = MaintenanceReply {
        state: "ready",
        detail: None,
    };
    let mut count = 0;
    for item in
        fs::read_dir(&installed.parent).map_err(|_| "Cannot inspect installed app parent")?
    {
        let e = item.map_err(|_| "Cannot inspect update stage")?;
        let name = e.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        if !name.starts_with(".mootool-flutter-candidate-")
            && !name.starts_with(".mootool-flutter-helper-")
        {
            continue;
        }
        count += 1;
        if count > 128 {
            reply.state = "recovery_required";
            reply.detail = Some("Too many retained stages; manual recovery review required".into());
            break;
        }
        let stage = e.path();
        if update_transaction::private_stage(&stage).is_err() {
            continue;
        }
        if name.starts_with(".mootool-flutter-candidate-") {
            if let Err(error) =
                super::update_coordinator::maintain_stage(&stage, &root, &installed.app, now)
            {
                reply.state = "recovery_required";
                reply.detail = Some(error);
                break;
            }
        } else {
            let _ = clean_helper(&stage, &installed.app, now);
        }
    }
    std::io::stdout()
        .write_all(&serde_json::to_vec(&reply).map_err(|_| "Cannot encode maintenance result")?)
        .map_err(|_| "Cannot report maintenance result")?;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn trust_gate_fails_closed_without_inspecting_actual_profile() {
        assert!(require_trust(false).is_err());
        assert!(require_trust(true).is_ok());
        assert_eq!(trusted().is_ok(), manifest::configured());
        // Only empty-root commands may be invoked here: when configured
        // they would enter real installation/profile discovery.
        if !manifest::configured() {
            assert!(prepare_main().is_err());
            assert!(handoff_main().is_err());
            assert!(trial_probe_main().is_err());
            assert!(maintenance_main().is_err());
        }
    }
}
