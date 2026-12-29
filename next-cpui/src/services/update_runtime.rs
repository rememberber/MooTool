//! Private helper runtime. Independently configured trust is required for
//! every entry. The UI restart button remains unwired pending acceptance.
#![allow(dead_code)]
use super::{
    task::Cancel,
    update::{self, Prepared},
    update_coordinator::Coordinator,
    update_handoff::{self, ParentHandoff, Plan},
    update_install::{self, Installed},
    update_package,
    update_profile::ProfileTransaction,
    update_readiness::{self, Expected},
    update_transaction::unix::Transaction,
};
use crate::store::Store;
use std::{
    fs::{self, File},
    os::{
        fd::FromRawFd,
        unix::{
            ffi::OsStrExt,
            fs::{MetadataExt, PermissionsExt},
        },
    },
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};
pub const HELPER_ARG: &str = "--cpui-update-helper-v1";
pub const TRIAL_ARG: &str = "--cpui-update-trial-v1";
fn require_trust(configured: bool) -> Result<(), String> {
    if configured {
        Ok(())
    } else {
        Err("Independent CPUI update trust root is not configured".into())
    }
}
fn trusted() -> Result<(), String> {
    require_trust(update::configured())
}
fn home() -> Result<PathBuf, String> {
    let base = directories::BaseDirs::new().ok_or("Missing user home")?;
    fs::canonicalize(base.home_dir()).map_err(|_| "Cannot resolve user home".into())
}
fn standard_profile() -> Result<PathBuf, String> {
    let project = directories::ProjectDirs::from("com", "rememberber", "MooToolNextCPUI")
        .ok_or("Missing profile directory")?;
    fs::canonicalize(project.data_local_dir())
        .map_err(|_| "Default profile is not available".into())
}
fn profile_is_standard(store: &Store) -> Result<(), String> {
    if store.root != standard_profile()? || std::env::var_os("MOOTOOL_CPUI_DATA_DIR").is_some() {
        return Err("Custom profile requires manual installation".into());
    }
    Ok(())
}
fn command(exe: &Path) -> Result<Command, String> {
    let mut cmd = Command::new(exe);
    cmd.env_clear()
        .env("HOME", home()?)
        .env("PATH", "/usr/bin:/bin")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    Ok(cmd)
}
pub struct PendingInstall {
    handoff: ParentHandoff,
    stage: tempfile::TempDir,
}
impl PendingInstall {
    // Call only with explicit consent, all editors saved, and no jobs.
    pub fn commit(self) -> Result<(), String> {
        let Self { handoff, stage } = self;
        let _ = stage.keep();
        handoff.commit()
    }
}
pub fn prepare_pending(
    store: &Store,
    prepared: &Prepared,
    c: &Cancel,
) -> Result<PendingInstall, String> {
    trusted()?;
    profile_is_standard(store)?;
    let installed = Installed::current()?;
    c.check()?;
    let verified = update::prepared_from_handoff(store, prepared.verified.signed_envelope(), c)?;
    if verified.verified.version() != prepared.verified.version() {
        return Err("Prepared release changed".into());
    }
    let stage = tempfile::Builder::new()
        .prefix(".mootool-cpui-candidate-")
        .permissions(fs::Permissions::from_mode(0o700))
        .tempdir_in(&installed.parent)
        .map_err(|_| "Cannot create private old helper stage")?;
    let (helper, sha) = installed.copy_helper(stage.path(), c)?;
    let plan = Plan::new(
        env!("CARGO_PKG_VERSION"),
        verified.verified.version(),
        store.root.to_str().ok_or("Invalid profile path")?.into(),
        installed
            .app
            .file_name()
            .and_then(|x| x.to_str())
            .ok_or("Invalid app filename")?
            .into(),
        sha,
        verified.verified.signed_envelope().to_vec(),
    )?;
    let mut cmd = command(&helper)?;
    cmd.arg(HELPER_ARG);
    c.check()?;
    let handoff = ParentHandoff::start(cmd, &plan, Duration::from_secs(20))?;
    c.check()?;
    Ok(PendingInstall { handoff, stage })
}
fn exact_parent_exe(pid: u32) -> Result<PathBuf, String> {
    let mut b = [0u8; 4096];
    let n = unsafe { libc::proc_pidpath(pid as i32, b.as_mut_ptr().cast(), b.len() as u32) };
    if n <= 0 || n as usize >= b.len() {
        return Err("Cannot identify exact helper parent executable".into());
    }
    let reported = &b[..n as usize];
    let leaf = reported
        .split(|x| *x == 0)
        .next()
        .ok_or("Invalid parent path")?;
    let path = std::ffi::OsStr::from_bytes(leaf);
    fs::canonicalize(Path::new(path)).map_err(|_| "Cannot resolve helper parent executable".into())
}
fn own_helper() -> Result<(PathBuf, PathBuf), String> {
    let exe = std::env::current_exe().map_err(|_| "Cannot identify helper executable")?;
    let stage = exe.parent().ok_or("Missing helper stage")?;
    if exe.file_name().and_then(|x| x.to_str()) != Some(update_install::HELPER)
        || fs::canonicalize(&exe).map_err(|_| "Cannot resolve helper executable")? != exe
        || !stage
            .file_name()
            .and_then(|x| x.to_str())
            .is_some_and(|x| x.starts_with(".mootool-cpui-candidate-"))
    {
        return Err("Invalid old helper path".into());
    }
    update_install::owned_dir(stage)?;
    if fs::symlink_metadata(stage)
        .map_err(|_| "Cannot inspect helper stage")?
        .mode()
        & 0o077
        != 0
        || !stage.starts_with(home()?)
    {
        return Err("Helper stage must be private and user-owned".into());
    }
    Ok((exe.clone(), stage.to_owned()))
}
fn validate_parent(plan: &Plan, helper: &Path, stage: &Path) -> Result<(), String> {
    if plan.old_version != env!("CARGO_PKG_VERSION")
        || Path::new(&plan.profile) != standard_profile()?
    {
        return Err("Helper plan profile or old version mismatch".into());
    }
    update::check_handoff_envelope(&plan.envelope, &plan.new_version)?;
    let installed_path = stage
        .parent()
        .ok_or("Missing helper parent")?
        .join(&plan.installed_leaf)
        .join("Contents/MacOS")
        .join(update_install::EXEC);
    let installed = Installed::identify(&installed_path, &plan.old_version)?;
    if !installed.app.starts_with(home()?)
        || exact_parent_exe(plan.parent_pid)? != installed.executable
    {
        return Err("Helper parent bundle identity mismatch".into());
    }
    let c = Cancel::default();
    update_install::verify_helper(helper, &plan.helper_sha, &c)?;
    if update_install::old_exec_sha(&installed.executable, &c)? != plan.helper_sha {
        return Err("Helper bytes differ from old executable".into());
    }
    Ok(())
}
fn pipe(fd: i32) -> Result<File, String> {
    let copy = unsafe { libc::dup(fd) };
    if copy < 0 {
        return Err("Missing private helper pipe".into());
    }
    if unsafe { libc::fcntl(copy, libc::F_SETFD, libc::FD_CLOEXEC) } < 0 {
        unsafe { libc::close(copy) };
        return Err("Cannot secure helper pipe".into());
    }
    Ok(unsafe { File::from_raw_fd(copy) })
}
pub fn helper_main() -> Result<(), String> {
    trusted()?;
    let (helper, helper_stage) = own_helper()?;
    let plan = update_handoff::accept(
        &mut pipe(libc::STDIN_FILENO)?,
        &mut pipe(libc::STDOUT_FILENO)?,
        Duration::from_secs(30),
        |plan| validate_parent(plan, &helper, &helper_stage),
    )?;
    let store = Store::open(standard_profile()?).map_err(|_| "Old profile is still locked")?;
    profile_is_standard(&store)?;
    let c = Cancel::default();
    let parent = helper_stage.parent().ok_or("Missing application parent")?;
    let installed = Installed::identify(
        &parent
            .join(&plan.installed_leaf)
            .join("Contents/MacOS")
            .join(update_install::EXEC),
        &plan.old_version,
    )?;
    if update_install::old_exec_sha(&installed.executable, &c)? != plan.helper_sha {
        return Err("Old app changed after handoff".into());
    }
    // Once the old exact app and profile are verified and locked, errors
    // before any swap can safely restart that old copy once.
    let setup = (|| {
        let prepared = update::prepared_from_handoff(&store, &plan.envelope, &c)?;
        if prepared.verified.version() != plan.new_version {
            return Err("Release changed after parent exit".into());
        }
        let candidate = update_package::prepare(&prepared, &store, parent, &c)?;
        let profile = ProfileTransaction::prepare(&store, &c)?;
        let app = Transaction::adopt(candidate.stage, &installed.app)?;
        Coordinator::prepare(app, profile, &store, &plan.new_version)
    })();
    let mut coordinator = match setup {
        Ok(t) => t,
        Err(e) => {
            drop(store);
            if Installed::identify(&installed.executable, &plan.old_version).is_ok()
                && update_install::old_exec_sha(&installed.executable, &c)
                    .is_ok_and(|sha| sha == plan.helper_sha)
            {
                let _ = command(&installed.executable)?.spawn();
            }
            return Err(e);
        }
    };
    let mut new = command(&installed.executable)?;
    if let Err(e) = coordinator.exchange_both(&store) {
        if coordinator.is_rolled_back() {
            drop(store);
            let _ = command(&installed.executable)?.spawn();
        }
        return Err(e);
    }
    new.arg(TRIAL_ARG)
        .arg(coordinator.stage())
        .arg(coordinator.token());
    match coordinator.run_trial(store, new, Duration::from_secs(18)) {
        Ok(_healthy_child) => {
            let marker = RetiredHelper {
                schema: 1,
                old_version: plan.old_version,
                new_version: plan.new_version,
                leaf: plan.installed_leaf,
                helper_sha: plan.helper_sha,
                accepted_at: chrono::Utc::now().timestamp(),
            };
            // Retain the old helper on any ambiguous marker write. It is
            // eligible only after a verified successful transaction.
            let _ = crate::store::atomic(
                &helper_stage.join("retired-helper.json"),
                &serde_json::to_vec(&marker).map_err(|_| "Cannot encode helper retirement")?,
            );
            Ok(())
        }
        Err(e) => {
            if coordinator.is_rolled_back() {
                let _ = command(&installed.executable)?.spawn();
            }
            Err(e)
        }
    }
}
#[derive(serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct RetiredHelper {
    schema: u32,
    old_version: String,
    new_version: String,
    leaf: String,
    helper_sha: String,
    accepted_at: i64,
}
fn cleanup_retired_helper(stage: &Path, installed: &Path, now: i64) -> Result<(), String> {
    let marker = stage.join("retired-helper.json");
    let raw = match fs::symlink_metadata(&marker) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err("Cannot inspect retired helper".into()),
        Ok(_) => {
            crate::store::read_bounded(&marker, 8192).map_err(|_| "Cannot read retired helper")?
        }
    };
    let j: RetiredHelper =
        serde_json::from_slice(&raw).map_err(|_| "Invalid retired helper marker")?;
    let old = update::Version::parse(&j.old_version)?;
    let new = update::Version::parse(&j.new_version)?;
    if j.schema != 1
        || old >= new
        || new > update::Version::parse(env!("CARGO_PKG_VERSION"))?
        || j.leaf != installed.file_name().and_then(|n| n.to_str()).unwrap_or("")
        || j.accepted_at <= 0
        || now.saturating_sub(j.accepted_at) < 7 * 86400
        || stage.parent() != installed.parent()
    {
        return Ok(());
    }
    // Only the exact old-helper copy and its own accepted marker may be
    // removed. Unknown entries, other app/profile data, and unaccepted stages
    // are never recursively deleted.
    for entry in fs::read_dir(stage)
        .map_err(|_| "Cannot inspect helper stage")?
        .take(3)
    {
        let e = entry.map_err(|_| "Cannot inspect helper file")?;
        if !matches!(
            e.file_name().to_str(),
            Some("retired-helper.json" | update_install::HELPER)
        ) {
            return Err("Unknown helper stage entry".into());
        }
    }
    let helper = stage.join(update_install::HELPER);
    if fs::symlink_metadata(&helper).is_ok() {
        update_install::verify_helper(&helper, &j.helper_sha, &Cancel::default())?;
        fs::remove_file(&helper).map_err(|_| "Cannot remove retired helper")?;
    }
    fs::remove_file(&marker).map_err(|_| "Cannot remove retired helper record")?;
    fs::remove_dir(stage).map_err(|_| "Helper stage not empty".into())
}
/// Startup-only bounded maintenance. Empty root and unsupported install
/// locations never inspect candidate folders or attempt automatic deletion.
pub fn startup_maintenance(store: &Store) -> Result<(), String> {
    if !update::configured() || profile_is_standard(store).is_err() {
        return Ok(());
    }
    let Ok(installed) = Installed::current() else {
        return Ok(());
    };
    let now = chrono::Utc::now().timestamp();
    let mut scanned = 0;
    for item in fs::read_dir(&installed.parent).map_err(|_| "Cannot inspect installation folder")? {
        let entry = item.map_err(|_| "Cannot inspect installation entry")?;
        if !entry
            .file_name()
            .to_str()
            .is_some_and(|n| n.starts_with(".mootool-cpui-candidate-"))
        {
            continue;
        }
        scanned += 1;
        if scanned > 128 {
            return Err(
                "Too many retained update stages; manual recovery inspection required".into(),
            );
        }
        let stage = entry.path();
        let m = fs::symlink_metadata(&stage).map_err(|_| "Cannot inspect retained update stage")?;
        if !m.is_dir()
            || m.file_type().is_symlink()
            || m.uid() != unsafe { libc::geteuid() }
            || m.mode() & 0o077 != 0
        {
            continue;
        }
        super::update_coordinator::maintain_stage(&stage, &installed.app, store, now)?;
        let _ = cleanup_retired_helper(&stage, &installed.app, now);
    }
    Ok(())
}
pub fn trial_allowed() -> Result<(), String> {
    trusted()
}
pub struct Trial {
    stage: PathBuf,
    token: String,
    exe: PathBuf,
    started: Instant,
    signaled: bool,
}
pub enum TrialState {
    Waiting,
    Accepted,
}
impl Trial {
    pub fn begin(stage: PathBuf, token: String, store: &Store) -> Result<Self, String> {
        trusted()?;
        profile_is_standard(store)?;
        let installed = Installed::current()?;
        let t = Self {
            stage,
            token,
            exe: installed.executable,
            started: Instant::now(),
            signaled: false,
        };
        t.status(store)?;
        Ok(t)
    }
    fn status(&self, store: &Store) -> Result<Option<bool>, String> {
        Coordinator::reopen(&self.stage, store)?.trial_status(
            &self.token,
            std::process::id(),
            env!("CARGO_PKG_VERSION"),
            &self.exe,
        )
    }
    // painted must refer to the prior completed frame of the actual window.
    pub fn poll(&mut self, store: &Store, painted: bool) -> Result<TrialState, String> {
        if self.started.elapsed() > Duration::from_secs(25) {
            return Err("Update trial acceptance timed out".into());
        }
        match self.status(store)? {
            Some(true) if self.signaled => Ok(TrialState::Accepted),
            Some(true) => Err("Unexpected accepted marker before readiness".into()),
            Some(false) if painted && !self.signaled => {
                let proof = Expected {
                    token: self.token.clone(),
                    version: env!("CARGO_PKG_VERSION").into(),
                    pid: std::process::id(),
                };
                update_readiness::signal(&self.stage, &proof)?;
                self.signaled = true;
                Ok(TrialState::Waiting)
            }
            _ => Ok(TrialState::Waiting),
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn empty_production_root_disables_every_runtime_entry() {
        assert!(require_trust(false).is_err());
        assert!(require_trust(true).is_ok());
        assert_eq!(trusted().is_ok(), update::configured());
        // A configured helper expects an actual authenticated parent and
        // bounded pipe handshake; never call it in a default unit test.
        if !update::configured() {
            assert!(helper_main().is_err());
        }
    }
}
