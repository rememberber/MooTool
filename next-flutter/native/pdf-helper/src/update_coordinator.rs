//! Durable decision spanning app and profile exchange journals. Unaccepted
//! trials may roll back only after the exact child stops and writer locks are
//! reacquired; accepted update remains healthy and inner finalization is
//! idempotent if a helper crashes between journal writes.
use super::{
    update_lock::ProfileLock,
    update_readiness::{self, Expected},
    update_transaction::{self, Identity, Kind, Transaction},
};
use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    process::{Child, Command},
    time::Duration,
};
const RECORD: &str = "coordinator.json";
#[derive(Debug, Copy, Clone, PartialEq, Eq, Serialize, Deserialize)]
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
    app_leaf: String,
    profile_root: PathBuf,
    profile_stage_leaf: String,
    version: String,
    token: String,
    child_pid: Option<u32>,
    accepted_at: Option<u64>,
}
pub struct Coordinator {
    app: Transaction,
    profile: Transaction,
    journal: Journal,
}
impl Coordinator {
    pub fn prepare(
        app: Transaction,
        profile: Transaction,
        lock: &ProfileLock,
        version: &str,
    ) -> Result<Self, String> {
        if app.kind() != Kind::App
            || profile.kind() != Kind::Profile
            || profile.live() != lock.root()
            || !lock.candidate_protected()
            || app.replaced()?
            || profile.replaced()?
        {
            return Err("Wrong combined update preparation".into());
        }
        if std::fs::symlink_metadata(app.stage().join(RECORD)).is_ok() {
            return Err("Coordinator already exists".into());
        }
        let proof = Expected::new(version, 1)?;
        let journal = Journal {
            schema: 1,
            phase: Phase::Prepared,
            app_stage: update_transaction::private_stage(app.stage())?,
            profile_stage: update_transaction::private_stage(profile.stage())?,
            app_leaf: app
                .live()
                .file_name()
                .and_then(|x| x.to_str())
                .ok_or("Invalid app filename")?
                .into(),
            profile_root: lock.root().to_owned(),
            profile_stage_leaf: profile
                .stage()
                .file_name()
                .and_then(|x| x.to_str())
                .ok_or("Invalid profile stage")?
                .into(),
            version: version.into(),
            token: proof.token,
            child_pid: None,
            accepted_at: None,
        };
        let t = Self {
            app,
            profile,
            journal,
        };
        t.write()?;
        Ok(t)
    }
    /// Read-only trial inspection; actual Flutter process holds both profile
    /// locks. Recovery itself requires a separately acquired ProfileLock.
    pub fn reopen(stage: &Path, profile_root: &Path, app: &Path) -> Result<Self, String> {
        let journal: Journal = update_transaction::read_record(stage, RECORD)?;
        let leaf = Path::new(&journal.profile_stage_leaf);
        if journal.schema != 1
            || journal.profile_root != profile_root
            || journal.app_leaf
                != app
                    .file_name()
                    .and_then(|x| x.to_str())
                    .ok_or("Missing app leaf")?
            || !update_readiness::valid_token(&journal.token)
            || leaf.components().count() != 1
            || !journal
                .profile_stage_leaf
                .starts_with(".mootool-flutter-profile-")
            || journal.child_pid.is_some_and(|p| p < 2)
            || update_transaction::private_stage(stage)? != journal.app_stage
        {
            return Err("Coordinator identity mismatch".into());
        }
        super::update_manifest::Version::parse(&journal.version)?;
        let profile_stage = profile_root
            .parent()
            .ok_or("Missing profile parent")?
            .join(leaf);
        if update_transaction::private_stage(&profile_stage)? != journal.profile_stage {
            return Err("Profile stage identity mismatch".into());
        }
        let a = Transaction::reopen(stage, app, Kind::App)?;
        let p = Transaction::reopen(&profile_stage, profile_root, Kind::Profile)?;
        let t = Self {
            app: a,
            profile: p,
            journal,
        };
        t.directions()?;
        Ok(t)
    }
    pub fn directions(&self) -> Result<(bool, bool), String> {
        if update_transaction::private_stage(self.app.stage())? != self.journal.app_stage
            || update_transaction::private_stage(self.profile.stage())?
                != self.journal.profile_stage
        {
            return Err("Coordinator stage changed; preserve copies".into());
        }
        Ok((self.app.replaced()?, self.profile.replaced()?))
    }
    fn write(&self) -> Result<(), String> {
        self.directions()?;
        update_transaction::atomic_record(self.app.stage(), RECORD, &self.journal)
    }
    fn mark(&mut self, p: Phase) -> Result<(), String> {
        self.journal.phase = p;
        self.write()
    }
    pub fn exchange_both(&mut self, lock: &mut ProfileLock) -> Result<(), String> {
        if self.journal.phase != Phase::Prepared
            || self.directions()? != (false, false)
            || lock.root() != self.profile.live()
            || !lock.candidate_protected()
        {
            return Err("Combined transaction not prepared".into());
        }
        self.mark(Phase::Swapping)?;
        let result = (|| {
            self.profile.replace()?;
            self.app.replace()?;
            if self.directions()? != (true, true) {
                return Err("Combined exchange mismatch".into());
            }
            self.mark(Phase::Trial)
        })();
        if let Err(e) = result {
            return match self.rollback_stopped(lock) {
                Ok(()) => Err(e),
                Err(r) => Err(format!("{e}; rollback blocked: {r}")),
            };
        }
        Ok(())
    }
    pub fn rollback_stopped(&mut self, lock: &mut ProfileLock) -> Result<(), String> {
        if matches!(self.journal.phase, Phase::Accepted | Phase::Complete)
            || lock.root() != self.profile.live()
        {
            return Err("Accepted or wrongly locked update; no rollback".into());
        }
        self.directions()?;
        if !lock.candidate_protected() {
            lock.protect_candidate(&self.profile.backup())?;
        }
        self.app.rollback_stopped()?;
        self.profile.rollback_stopped()?;
        if self.directions()? != (false, false) {
            return Err("Combined rollback identity mismatch".into());
        }
        self.mark(Phase::RolledBack)
    }
    fn finalize(&mut self) -> Result<(), String> {
        if !matches!(self.journal.phase, Phase::Accepted | Phase::Complete)
            || self.directions()? != (true, true)
        {
            return Err("Missing accepted decision".into());
        }
        self.app.commit_after_acceptance()?;
        self.profile.commit_after_acceptance()?;
        self.mark(Phase::Complete)
    }
    fn accept(&mut self) -> Result<(), String> {
        if self.journal.phase != Phase::Trial
            || self.directions()? != (true, true)
            || self.journal.child_pid.is_none()
        {
            return Err("Invalid trial decision".into());
        }
        self.journal.accepted_at = Some(
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_err(|_| "Invalid clock")?
                .as_secs(),
        );
        self.mark(Phase::Accepted)?;
        self.finalize()
    }
    pub fn recover_stopped(&mut self, lock: &mut ProfileLock) -> Result<(), String> {
        if matches!(self.journal.phase, Phase::Accepted | Phase::Complete) {
            self.finalize()
        } else {
            self.rollback_stopped(lock)
        }
    }
    pub fn stage(&self) -> &Path {
        self.app.stage()
    }
    pub fn token(&self) -> &str {
        &self.journal.token
    }
    pub fn version(&self) -> &str {
        &self.journal.version
    }
    pub fn app(&self) -> &Path {
        self.app.live()
    }
    pub fn rolled_back(&self) -> bool {
        self.journal.phase == Phase::RolledBack
            && self.directions().is_ok_and(|x| x == (false, false))
    }
    pub fn trial_status(
        &self,
        pid: u32,
        token: &str,
        version: &str,
    ) -> Result<Option<bool>, String> {
        if token != self.token() || version != self.version() || self.directions()? != (true, true)
        {
            return Err("Trial identity mismatch".into());
        }
        if self.journal.child_pid.is_none() && self.journal.phase == Phase::Trial {
            return Ok(None);
        }
        if self.journal.child_pid != Some(pid) {
            return Err("Wrong trial process".into());
        }
        match self.journal.phase {
            Phase::Trial => Ok(Some(false)),
            Phase::Accepted | Phase::Complete => Ok(Some(true)),
            _ => Err("Trial not active".into()),
        }
    }
    pub fn run_trial(
        &mut self,
        lock: ProfileLock,
        mut command: Command,
        timeout: Duration,
    ) -> Result<Child, String> {
        if self.journal.phase != Phase::Trial
            || self.directions()? != (true, true)
            || lock.root() != self.profile.live()
        {
            return Err("Trial not prepared".into());
        }
        let root = lock.root().to_owned();
        drop(lock);
        let mut child = match command.spawn() {
            Ok(c) => c,
            Err(_) => {
                let mut lock = ProfileLock::acquire(&root)?;
                self.rollback_stopped(&mut lock)?;
                return Err("Candidate launch failed; originals restored".into());
            }
        };
        let expected = Expected {
            token: self.token().into(),
            version: self.version().into(),
            pid: child.id(),
        };
        self.journal.child_pid = Some(child.id());
        let result = self
            .write()
            .and_then(|_| update_readiness::wait(&mut child, self.stage(), &expected, timeout));
        if let Err(e) = result {
            update_readiness::stop_failed(&mut child)?;
            let mut lock = ProfileLock::acquire(&root)?;
            self.rollback_stopped(&mut lock)?;
            return Err(format!("{e}; originals restored"));
        }
        self.accept()?;
        Ok(child)
    }
}
const RETENTION: u64 = 7 * 86400;
/// Parent's exact profile locks have already been verified by the native
/// maintenance entrypoint. An incomplete transaction blocks normal editing
/// rather than guessing a recovery while an app executable is running.
pub fn maintain_stage(stage: &Path, profile: &Path, app: &Path, now: u64) -> Result<(), String> {
    let jpath = stage.join(RECORD);
    match std::fs::symlink_metadata(&jpath) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err("Cannot inspect update journal".into()),
        Ok(_) => {}
    }
    let j: Journal = update_transaction::read_record(stage, RECORD)?;
    if j.schema != 1 || update_transaction::private_stage(stage)? != j.app_stage {
        return Err("Unknown coordinator identity".into());
    }
    if j.profile_root != profile
        || j.app_leaf != app.file_name().and_then(|x| x.to_str()).unwrap_or("")
    {
        return Ok(());
    }
    match j.phase {
        Phase::Prepared | Phase::Swapping | Phase::Trial => Err(format!(
            "Interrupted update retained at {}",
            stage.display()
        )),
        Phase::Accepted => {
            let mut t = Coordinator::reopen(stage, profile, app)?;
            t.finalize()
        }
        Phase::Complete => {
            if j.version == super::update_manifest::compiled_version()?
                && j.accepted_at
                    .is_some_and(|t| t > 0 && now.saturating_sub(t) >= RETENTION)
            {
                let _ = update_transaction::retire_confirmed_app(stage, app);
            }
            Ok(())
        }
        Phase::RolledBack => Ok(()),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::PermissionsExt, process::Stdio};
    fn fixture() -> (tempfile::TempDir, ProfileLock, Coordinator) {
        let dir = tempfile::tempdir().unwrap();
        let parent = fs::canonicalize(dir.path()).unwrap();
        let root = parent.join("workspace");
        fs::create_dir(&root).unwrap();
        fs::set_permissions(&root, fs::Permissions::from_mode(0o700)).unwrap();
        fs::write(
            root.join("product.json"),
            br#"{"productId":"next-flutter","schemaVersion":1,"createdAt":"fixture"}"#,
        )
        .unwrap();
        fs::write(root.join("workspace.json"), b"original").unwrap();
        let mut lock = ProfileLock::acquire(&root).unwrap();
        let profile = super::super::update_profile::prepare(
            &mut lock,
            &super::super::task::Cancel::default(),
        )
        .unwrap();
        let live = parent.join("Fixture.app");
        fs::create_dir(&live).unwrap();
        fs::write(live.join("identity"), b"old").unwrap();
        let staged = tempfile::Builder::new()
            .prefix(".mootool-flutter-candidate-")
            .permissions(fs::Permissions::from_mode(0o700))
            .tempdir_in(&parent)
            .unwrap();
        let app = staged.path().join("MooTool Next Flutter.app");
        fs::create_dir(&app).unwrap();
        fs::write(app.join("identity"), b"new").unwrap();
        let c = Coordinator::prepare(
            Transaction::adopt(staged, &live, Kind::App).unwrap(),
            profile,
            &lock,
            "0.6.0",
        )
        .unwrap();
        (dir, lock, c)
    }
    #[test]
    fn crash_between_swaps_and_accepted_partial_journal() {
        let (_dir, mut lock, mut c) = fixture();
        c.mark(Phase::Swapping).unwrap();
        c.profile.replace().unwrap();
        let stage = c.stage().to_owned();
        let root = lock.root().to_owned();
        let app = c.app().to_owned();
        drop(c);
        let mut c = Coordinator::reopen(&stage, &root, &app).unwrap();
        c.recover_stopped(&mut lock).unwrap();
        assert_eq!(c.directions().unwrap(), (false, false));
        let (_dir, mut lock, mut c) = fixture();
        c.exchange_both(&mut lock).unwrap();
        c.journal.child_pid = Some(123);
        c.mark(Phase::Accepted).unwrap();
        c.app.commit_after_acceptance().unwrap();
        let stage = c.stage().to_owned();
        let root = lock.root().to_owned();
        let app = c.app().to_owned();
        drop(c);
        let mut c = Coordinator::reopen(&stage, &root, &app).unwrap();
        assert!(c.rollback_stopped(&mut lock).is_err());
        c.recover_stopped(&mut lock).unwrap();
        assert_eq!(c.journal.phase, Phase::Complete);
    }
    #[test]
    fn maintenance_blocks_unaccepted_and_respects_retention() {
        let (_dir, mut lock, mut c) = fixture();
        c.exchange_both(&mut lock).unwrap();
        assert!(maintain_stage(c.stage(), lock.root(), c.app(), 100).is_err());
        c.journal.child_pid = Some(123);
        c.journal.version = super::super::update_manifest::compiled_version()
            .unwrap()
            .into();
        c.journal.accepted_at = Some(100);
        c.mark(Phase::Accepted).unwrap();
        c.finalize().unwrap();
        maintain_stage(c.stage(), lock.root(), c.app(), 100 + RETENTION - 1).unwrap();
        assert!(c.app.backup().exists());
        maintain_stage(c.stage(), lock.root(), c.app(), 100 + RETENTION + 1).unwrap();
        assert!(!c.app.backup().exists());
        assert!(c.profile.backup().join("workspace.json").exists());
    }
    #[test]
    #[ignore = "Internal isolated child trial fixture"]
    fn synthetic_candidate() {
        let stage = PathBuf::from(std::env::var_os("FLUTTER_TRIAL_STAGE").unwrap());
        let root = PathBuf::from(std::env::var_os("FLUTTER_TRIAL_ROOT").unwrap());
        let temp = fs::canonicalize(std::env::temp_dir()).unwrap();
        assert!(stage.starts_with(&temp) && root.starts_with(&temp));
        let _lock = ProfileLock::acquire(&root).unwrap();
        assert_eq!(fs::read(root.join("workspace.json")).unwrap(), b"original");
        fs::write(root.join("workspace.json"), b"candidate").unwrap();
        if std::env::var("FLUTTER_TRIAL_FAULT").unwrap() == "yes" {
            return;
        }
        update_readiness::signal_verified(
            &stage,
            &Expected {
                token: std::env::var("FLUTTER_TRIAL_TOKEN").unwrap(),
                version: "0.6.0".into(),
                pid: std::process::id(),
            },
        )
        .unwrap();
        std::thread::sleep(Duration::from_secs(5));
    }
    #[test]
    fn real_child_success_and_rollback() {
        for fault in [false, true] {
            let (_dir, mut lock, mut c) = fixture();
            let root = lock.root().to_owned();
            c.exchange_both(&mut lock).unwrap();
            let mut cmd = Command::new(std::env::current_exe().unwrap());
            cmd.args([
                "--ignored",
                "--exact",
                "update_coordinator::tests::synthetic_candidate",
            ])
            .env("FLUTTER_TRIAL_STAGE", c.stage())
            .env("FLUTTER_TRIAL_ROOT", &root)
            .env("FLUTTER_TRIAL_TOKEN", c.token())
            .env("FLUTTER_TRIAL_FAULT", if fault { "yes" } else { "no" })
            .stdout(Stdio::null())
            .stderr(Stdio::null());
            let result = c.run_trial(lock, cmd, Duration::from_secs(3));
            if fault {
                assert!(result.is_err());
                assert!(c.rolled_back());
                assert_eq!(fs::read(root.join("workspace.json")).unwrap(), b"original");
                assert_eq!(
                    fs::read(c.profile.backup().join("workspace.json")).unwrap(),
                    b"candidate"
                );
            } else {
                let mut child = result.unwrap();
                assert_eq!(c.journal.phase, Phase::Complete);
                assert_eq!(fs::read(root.join("workspace.json")).unwrap(), b"candidate");
                assert_eq!(
                    fs::read(c.profile.backup().join("workspace.json")).unwrap(),
                    b"original"
                );
                update_readiness::stop_failed(&mut child).unwrap();
            }
        }
    }
}
