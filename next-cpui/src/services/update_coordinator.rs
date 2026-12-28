//! Durable two-resource update coordinator. The accepted decision is written
//! before either inner transaction is marked healthy; without that decision a
//! stopped candidate can only be rolled back. No production UI entry yet.
#![allow(dead_code)]
use super::{
    update_profile::ProfileTransaction,
    update_readiness::{self, Expected},
    update_transaction::unix::{Direction, Transaction},
};
use crate::store::{Store, atomic, read_bounded};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    os::unix::fs::MetadataExt,
    path::{Path, PathBuf},
    process::{Child, Command},
    time::Duration,
};
const OUTER: &str = "coordinator.json";
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
struct Identity {
    dev: u64,
    ino: u64,
}
fn private_stage(path: &Path) -> Result<Identity, String> {
    let m = fs::symlink_metadata(path).map_err(|_| "Update stage unavailable")?;
    if !m.is_dir()
        || m.file_type().is_symlink()
        || m.uid() != unsafe { libc::geteuid() }
        || m.mode() & 0o077 != 0
        || fs::canonicalize(path).map_err(|_| "Cannot resolve update stage")? != path
    {
        return Err("Invalid private update stage".into());
    }
    Ok(Identity {
        dev: m.dev(),
        ino: m.ino(),
    })
}
fn valid_nonce(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|x| x.is_ascii_digit() || (b'a'..=b'f').contains(&x))
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Phase {
    Prepared,
    Swapping,
    Trial,
    Accepted,
    Complete,
    RolledBack,
}
#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Journal {
    schema: u32,
    phase: Phase,
    app_stage: Identity,
    profile_stage: Identity,
    profile_root: PathBuf,
    profile_leaf: String,
    installed_leaf: String,
    version: String,
    token: String,
    child_pid: Option<u32>,
    updated_at: i64,
}
pub struct Coordinator {
    app: Transaction,
    profile: ProfileTransaction,
    journal: Journal,
}
impl Coordinator {
    pub fn prepare(
        app: Transaction,
        profile: ProfileTransaction,
        store: &Store,
        version: &str,
    ) -> Result<Self, String> {
        super::update::Version::parse(version)?;
        if app.direction()? != Direction::Original || profile.direction()? {
            return Err("Coordinator requires both resources in original state".into());
        }
        let proof = Expected::new(version, 1)?;
        let leaf = profile
            .stage()
            .file_name()
            .and_then(|x| x.to_str())
            .ok_or("Invalid profile stage")?
            .to_owned();
        let installed_leaf = app
            .installed()
            .file_name()
            .and_then(|x| x.to_str())
            .ok_or("Invalid installed app")?
            .to_owned();
        if profile.stage().parent() != store.root.parent()
            || !leaf.starts_with(".mootool-cpui-profile-")
        {
            return Err("Invalid profile stage association".into());
        }
        let journal = Journal {
            schema: 1,
            phase: Phase::Prepared,
            app_stage: private_stage(app.stage())?,
            profile_stage: private_stage(profile.stage())?,
            profile_root: store.root.clone(),
            profile_leaf: leaf,
            installed_leaf,
            version: version.into(),
            token: proof.token,
            child_pid: None,
            updated_at: chrono::Utc::now().timestamp(),
        };
        let t = Self {
            app,
            profile,
            journal,
        };
        // Never overwrite a preexisting outer intent when establishing a transaction.
        if fs::symlink_metadata(t.app.stage().join(OUTER)).is_ok() {
            return Err("Coordinator already exists".into());
        }
        t.write()?;
        Ok(t)
    }
    pub fn reopen(app_stage: &Path, store: &Store) -> Result<Self, String> {
        let id = private_stage(app_stage)?;
        let raw =
            read_bounded(&app_stage.join(OUTER), 8192).map_err(|_| "Cannot read coordinator")?;
        let journal: Journal = serde_json::from_slice(&raw).map_err(|_| "Invalid coordinator")?;
        super::update::Version::parse(&journal.version)?;
        let leaf = Path::new(&journal.profile_leaf);
        if journal.schema != 1
            || journal.app_stage != id
            || journal.profile_root != store.root
            || !valid_nonce(&journal.token)
            || leaf.components().count() != 1
            || !journal.profile_leaf.starts_with(".mootool-cpui-profile-")
            || journal.profile_leaf.len() > 120
            || journal.child_pid.is_some_and(|pid| pid < 2)
        {
            return Err("Coordinator identity mismatch".into());
        }
        let stage = store
            .root
            .parent()
            .ok_or("Missing profile parent")?
            .join(leaf);
        if private_stage(&stage)? != journal.profile_stage {
            return Err("Profile stage identity changed".into());
        }
        let app = Transaction::reopen(app_stage)?;
        if app.installed().file_name().and_then(|x| x.to_str())
            != Some(journal.installed_leaf.as_str())
        {
            return Err("Installed bundle identity changed".into());
        }
        let profile = ProfileTransaction::reopen(&stage, store)?;
        let t = Self {
            app,
            profile,
            journal,
        };
        t.directions()?;
        Ok(t)
    }
    fn directions(&self) -> Result<(bool, bool), String> {
        if private_stage(self.app.stage())? != self.journal.app_stage
            || private_stage(self.profile.stage())? != self.journal.profile_stage
        {
            return Err("Coordinator stage changed; preserve all copies".into());
        }
        Ok((
            self.app.direction()? == Direction::Replaced,
            self.profile.direction()?,
        ))
    }
    fn write(&self) -> Result<(), String> {
        self.directions()?;
        atomic(
            &self.app.stage().join(OUTER),
            &serde_json::to_vec(&self.journal).map_err(|_| "Cannot encode coordinator")?,
        )
        .map_err(|_| "Cannot persist coordinator intent")?;
        File::open(self.app.stage())
            .and_then(|f| f.sync_all())
            .map_err(|_| "Cannot flush coordinator")?;
        Ok(())
    }
    fn mark(&mut self, phase: Phase) -> Result<(), String> {
        self.journal.phase = phase;
        self.journal.updated_at = chrono::Utc::now().timestamp();
        self.write()
    }
    pub fn exchange_both(&mut self, store: &Store) -> Result<(), String> {
        if self.journal.phase != Phase::Prepared
            || store.root != self.journal.profile_root
            || self.directions()? != (false, false)
        {
            return Err("Coordinator not prepared".into());
        }
        self.mark(Phase::Swapping)?;
        let result = (|| {
            self.profile.replace(store)?;
            self.app.replace()?;
            if self.directions()? != (true, true) {
                return Err("Combined exchange mismatch".into());
            }
            self.mark(Phase::Trial)
        })();
        if let Err(cause) = result {
            return match self.rollback_stopped(store) {
                Ok(()) => Err(cause),
                Err(recovery) => Err(format!(
                    "{cause}; recovery blocked: {recovery}; preserve all copies"
                )),
            };
        }
        Ok(())
    }
    fn finalize_accepted(&mut self) -> Result<(), String> {
        if !matches!(self.journal.phase, Phase::Accepted | Phase::Complete)
            || self.directions()? != (true, true)
        {
            return Err("Missing durable accepted decision or changed identity".into());
        }
        self.app.commit_after_readiness()?;
        self.profile.commit_after_readiness()?;
        self.mark(Phase::Complete)
    }
    fn accept_healthy(&mut self) -> Result<(), String> {
        if self.journal.phase != Phase::Trial
            || self.directions()? != (true, true)
            || self.journal.child_pid.is_none()
        {
            return Err("Invalid trial phase".into());
        }
        // No path may roll back once this accepted decision is durable. If
        // one inner write fails, startup recovery can finish idempotently.
        self.mark(Phase::Accepted)?;
        self.finalize_accepted()
    }
    pub fn rollback_stopped(&mut self, store: &Store) -> Result<(), String> {
        if matches!(self.journal.phase, Phase::Accepted | Phase::Complete) {
            return Err("Accepted update cannot roll back automatically".into());
        }
        if store.root != self.journal.profile_root {
            return Err("Wrong exclusive profile lock".into());
        }
        // Check both exact identities before touching either; never guess.
        self.directions()?;
        self.app.rollback()?;
        self.profile.rollback(store)?;
        if self.directions()? != (false, false) {
            return Err("Combined rollback mismatch".into());
        }
        self.mark(Phase::RolledBack)
    }
    /// Caller must ensure candidate is no longer running and acquire the
    /// profile lock before recovery of an unaccepted trial.
    pub fn recover_stopped(&mut self, store: &Store) -> Result<(), String> {
        if matches!(self.journal.phase, Phase::Accepted | Phase::Complete) {
            self.finalize_accepted()
        } else {
            self.rollback_stopped(store)
        }
    }
    pub fn stage(&self) -> &Path {
        self.app.stage()
    }
    pub fn installed(&self) -> &Path {
        self.app.installed()
    }
    pub fn version(&self) -> &str {
        &self.journal.version
    }
    pub fn token(&self) -> &str {
        &self.journal.token
    }
    pub fn profile_root(&self) -> &Path {
        &self.journal.profile_root
    }
    pub fn is_rolled_back(&self) -> bool {
        self.journal.phase == Phase::RolledBack
            && self.directions().is_ok_and(|d| d == (false, false))
    }
    /// Trial instance holds the exact profile lock and must match current
    /// bundle, product version, nonce and recorded process identity.
    pub fn trial_status(
        &self,
        token: &str,
        pid: u32,
        version: &str,
        exe: &Path,
    ) -> Result<Option<bool>, String> {
        if self.journal.token != token
            || self.journal.version != version
            || exe
                != self
                    .installed()
                    .join("Contents/MacOS")
                    .join(super::update_install::EXEC)
            || self.directions()? != (true, true)
        {
            return Err("Trial application identity mismatch".into());
        }
        if self.journal.child_pid.is_none() && self.journal.phase == Phase::Trial {
            return Ok(None);
        }
        if self.journal.child_pid != Some(pid) {
            return Err("Trial process identity mismatch".into());
        }
        match self.journal.phase {
            Phase::Trial => Ok(Some(false)),
            Phase::Accepted | Phase::Complete => Ok(Some(true)),
            _ => Err("Trial no longer active".into()),
        }
    }
    /// Owns the exact candidate child; after both swaps release the helper's
    /// exclusive Store lock so the candidate can acquire it. Command is
    /// constructed only by the verified helper. On error, kill/reap before
    /// obtaining the lock and rolling back. Return live accepted child.
    pub fn run_trial(
        &mut self,
        store: Store,
        mut command: Command,
        timeout: Duration,
    ) -> Result<Child, String> {
        if self.journal.phase != Phase::Trial
            || self.directions()? != (true, true)
            || store.root != self.journal.profile_root
        {
            return Err("Coordinator trial not prepared".into());
        }
        let root = store.root.clone();
        drop(store);
        let mut child = match command.spawn() {
            Ok(child) => child,
            Err(_) => {
                let locked = Store::open(root)
                    .map_err(|_| "Could not reacquire profile lock after launch failure")?;
                self.rollback_stopped(&locked)?;
                return Err("Updated application could not start; rolled back".into());
            }
        };
        let expected = Expected {
            token: self.journal.token.clone(),
            version: self.journal.version.clone(),
            pid: child.id(),
        };
        self.journal.child_pid = Some(child.id());
        let result = self
            .write()
            .and_then(|_| update_readiness::wait(&mut child, self.app.stage(), &expected, timeout));
        if let Err(error) = result {
            update_readiness::stop_failed(&mut child)?;
            let locked = Store::open(root)
                .map_err(|_| "Could not reacquire profile lock; preserve both copies")?;
            self.rollback_stopped(&locked)?;
            return Err(format!(
                "{error}; original application and profile restored"
            ));
        }
        // After the durable accepted marker we never attempt a rollback on
        // journal finalization error. Keep both copies for idempotent recovery.
        self.accept_healthy()?;
        Ok(child)
    }
}
const RETAIN_SECONDS: i64 = 7 * 86400;
/// Bounded startup maintenance for an exact app/profile pair. Without a
/// durable accepted decision, never guess a recovery direction while the
/// normal executable itself is running. Stop normal writes and retain both.
pub fn maintain_stage(
    stage: &Path,
    installed: &Path,
    store: &Store,
    now: i64,
) -> Result<(), String> {
    let id = private_stage(stage)?;
    let journal_path = stage.join(OUTER);
    match fs::symlink_metadata(&journal_path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err("Cannot inspect interrupted update".into()),
        Ok(_) => {}
    }
    let raw = read_bounded(&journal_path, 8192).map_err(|_| "Cannot inspect update coordinator")?;
    let j: Journal = serde_json::from_slice(&raw).map_err(|_| "Invalid update coordinator")?;
    if j.schema != 1 || id != j.app_stage {
        return Err("Unknown update coordinator identity; preserve copies".into());
    }
    if j.installed_leaf != installed.file_name().and_then(|x| x.to_str()).unwrap_or("")
        || j.profile_root != store.root
    {
        return Ok(());
    }
    match j.phase {
        Phase::Prepared | Phase::Swapping | Phase::Trial => {
            return Err(format!(
                "An interrupted update is retained at {}. Original and candidate files are protected. Close this window; recover with manual verified assistance before opening this profile.",
                stage.display()
            ));
        }
        Phase::Accepted => {
            let mut coordinator = Coordinator::reopen(stage, store)?;
            coordinator.finalize_accepted()?;
        }
        Phase::Complete => {
            if j.version == env!("CARGO_PKG_VERSION")
                && j.updated_at > 0
                && now.saturating_sub(j.updated_at) >= RETAIN_SECONDS
            {
                // Cleanup errors are nonfatal, and leave profile recovery
                // untouched. Only an exact healthy old .app can be removed.
                let _ = super::update_transaction::unix::retire_confirmed_app(stage, installed);
            }
        }
        Phase::RolledBack => {}
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::task::Cancel;
    use std::os::unix::fs::PermissionsExt;
    use std::process::Stdio;
    fn fixture() -> (tempfile::TempDir, Store, Coordinator) {
        let dir = tempfile::tempdir().unwrap();
        let parent = fs::canonicalize(dir.path()).unwrap();
        let store = Store::open(parent.join("profile")).unwrap();
        store.save_note("original").unwrap();
        let installed = parent.join("Isolated.app");
        fs::create_dir(&installed).unwrap();
        fs::write(installed.join("identity"), b"old").unwrap();
        let stage = tempfile::Builder::new()
            .prefix(".mootool-cpui-candidate-")
            .permissions(fs::Permissions::from_mode(0o700))
            .tempdir_in(&parent)
            .unwrap();
        let candidate = stage.path().join("MooTool Next CPUI.app");
        fs::create_dir(&candidate).unwrap();
        fs::write(candidate.join("identity"), b"new").unwrap();
        let app = Transaction::adopt(stage, &installed).unwrap();
        let profile = ProfileTransaction::prepare(&store, &Cancel::default()).unwrap();
        let c = Coordinator::prepare(app, profile, &store, "0.8.0").unwrap();
        (dir, store, c)
    }
    #[test]
    fn crash_between_swaps_is_recovered() {
        let (_dir, store, mut c) = fixture();
        c.mark(Phase::Swapping).unwrap();
        c.profile.replace(&store).unwrap();
        store.save_note("interrupted candidate").unwrap();
        let stage = c.stage().to_owned();
        drop(c);
        let mut c = Coordinator::reopen(&stage, &store).unwrap();
        assert_eq!(c.directions().unwrap(), (false, true));
        c.recover_stopped(&store).unwrap();
        assert_eq!(store.note().unwrap(), "original");
        assert_eq!(
            fs::read(c.profile.stage().join("profile/quick-note.md")).unwrap(),
            b"interrupted candidate"
        );
        assert_eq!(c.directions().unwrap(), (false, false));
    }
    #[test]
    fn durable_acceptance_recovers_partial_inner_commit() {
        let (_dir, store, mut c) = fixture();
        c.exchange_both(&store).unwrap();
        c.journal.child_pid = Some(123);
        c.mark(Phase::Accepted).unwrap();
        c.app.commit_after_readiness().unwrap();
        let stage = c.stage().to_owned();
        drop(c);
        let mut c = Coordinator::reopen(&stage, &store).unwrap();
        assert!(c.rollback_stopped(&store).is_err());
        c.recover_stopped(&store).unwrap();
        assert_eq!(c.journal.phase, Phase::Complete);
        assert_eq!(c.directions().unwrap(), (true, true));
        assert_eq!(
            fs::read(c.profile.stage().join("profile/quick-note.md")).unwrap(),
            b"original"
        );
    }
    #[test]
    fn startup_blocks_unaccepted_and_cleans_only_after_retention() {
        let (_dir, store, mut c) = fixture();
        c.exchange_both(&store).unwrap();
        assert!(
            maintain_stage(
                c.stage(),
                c.installed(),
                &store,
                chrono::Utc::now().timestamp()
            )
            .is_err()
        );
        c.journal.child_pid = Some(123);
        c.journal.version = env!("CARGO_PKG_VERSION").into();
        c.mark(Phase::Accepted).unwrap();
        c.finalize_accepted().unwrap();
        let time = c.journal.updated_at;
        maintain_stage(c.stage(), c.installed(), &store, time + RETAIN_SECONDS - 1).unwrap();
        assert!(c.stage().join("MooTool Next CPUI.app").exists());
        maintain_stage(c.stage(), c.installed(), &store, time + RETAIN_SECONDS + 1).unwrap();
        assert!(!c.stage().join("MooTool Next CPUI.app").exists());
        assert!(c.profile.stage().join("profile/quick-note.md").exists());
    }
    #[test]
    fn replaced_unknown_identity_preserves_other_side() {
        let (_dir, store, mut c) = fixture();
        c.exchange_both(&store).unwrap();
        fs::rename(c.installed(), c.installed().with_extension("moved")).unwrap();
        fs::create_dir(c.installed()).unwrap();
        assert!(c.rollback_stopped(&store).is_err());
        assert!(c.profile.direction().unwrap());
    }
    #[test]
    #[ignore = "Internal synthetic child used by real-process rollback acceptance"]
    fn synthetic_candidate() {
        let stage = PathBuf::from(std::env::var_os("CPUI_COORD_STAGE").unwrap());
        let root = PathBuf::from(std::env::var_os("CPUI_COORD_PROFILE").unwrap());
        let tmp = fs::canonicalize(std::env::temp_dir()).unwrap();
        assert!(stage.starts_with(&tmp) && root.starts_with(&tmp));
        let store = Store::open(root).unwrap();
        assert_eq!(store.note().unwrap(), "original");
        store.save_note("candidate write").unwrap();
        if std::env::var("CPUI_COORD_FAULT").unwrap() == "yes" {
            return;
        }
        let expected = Expected {
            token: std::env::var("CPUI_COORD_NONCE").unwrap(),
            version: "0.8.0".into(),
            pid: std::process::id(),
        };
        update_readiness::signal(&stage, &expected).unwrap();
        std::thread::sleep(Duration::from_secs(5));
    }
    #[test]
    fn real_child_success_and_failure_keep_old_and_new_data() {
        for fault in [false, true] {
            let (_dir, store, mut c) = fixture();
            let root = store.root.clone();
            c.exchange_both(&store).unwrap();
            let mut command = Command::new(std::env::current_exe().unwrap());
            command
                .args([
                    "--ignored",
                    "--exact",
                    "services::update_coordinator::tests::synthetic_candidate",
                ])
                .env("CPUI_COORD_STAGE", c.stage())
                .env("CPUI_COORD_PROFILE", &root)
                .env("CPUI_COORD_NONCE", c.token())
                .env("CPUI_COORD_FAULT", if fault { "yes" } else { "no" })
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            let trial = c.run_trial(store, command, Duration::from_secs(3));
            if fault {
                assert!(trial.is_err());
                assert_eq!(c.directions().unwrap(), (false, false));
                assert_eq!(fs::read(root.join("quick-note.md")).unwrap(), b"original");
                assert_eq!(
                    fs::read(c.profile.stage().join("profile/quick-note.md")).unwrap(),
                    b"candidate write"
                );
            } else {
                let mut child = trial.unwrap();
                assert_eq!(c.journal.phase, Phase::Complete);
                assert_eq!(
                    fs::read(root.join("quick-note.md")).unwrap(),
                    b"candidate write"
                );
                assert_eq!(
                    fs::read(c.profile.stage().join("profile/quick-note.md")).unwrap(),
                    b"original"
                );
                update_readiness::stop_failed(&mut child).unwrap();
            }
        }
    }
}
