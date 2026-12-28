//! Generic macOS app/profile atomic exchange with durable identity journal.
//! No UI or CLI can start an exchange directly; coordinator must own the
//! old process exit, signature verification and stable profile lock.
use serde::{Deserialize, Serialize};
use std::{
    ffi::CString,
    fs::{self, File},
    io::{Read, Write},
    os::unix::{ffi::OsStrExt, fs::MetadataExt},
    path::{Path, PathBuf},
};
const JOURNAL: &str = "exchange.json";
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Identity {
    dev: u64,
    ino: u64,
}
pub fn owned_dir(path: &Path) -> Result<Identity, String> {
    let m = fs::symlink_metadata(path).map_err(|_| "Directory identity unavailable")?;
    if !m.is_dir()
        || m.file_type().is_symlink()
        || m.uid() != unsafe { libc::geteuid() }
        || fs::canonicalize(path).map_err(|_| "Cannot resolve directory")? != path
    {
        return Err("Unsafe or noncanonical owned directory".into());
    }
    Ok(Identity {
        dev: m.dev(),
        ino: m.ino(),
    })
}
pub fn private_stage(path: &Path) -> Result<Identity, String> {
    let id = owned_dir(path)?;
    if fs::symlink_metadata(path)
        .map_err(|_| "Cannot inspect stage")?
        .mode()
        & 0o077
        != 0
    {
        return Err("Stage is not private".into());
    }
    Ok(id)
}
pub fn sync_dir(path: &Path) -> Result<(), String> {
    File::open(path)
        .and_then(|f| f.sync_all())
        .map_err(|_| "Cannot flush transaction directory".into())
}
pub fn atomic_record<T: Serialize>(stage: &Path, name: &str, value: &T) -> Result<(), String> {
    private_stage(stage)?;
    if Path::new(name).components().count() != 1 {
        return Err("Invalid journal leaf".into());
    }
    let path = stage.join(name);
    match fs::symlink_metadata(&path) {
        Ok(m)
            if !m.is_file()
                || m.file_type().is_symlink()
                || m.uid() != unsafe { libc::geteuid() }
                || m.nlink() != 1 =>
        {
            return Err("Unsafe existing journal".into());
        }
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
            return Err("Cannot inspect journal".into());
        }
        _ => {}
    }
    let bytes = serde_json::to_vec(value).map_err(|_| "Cannot encode journal")?;
    if bytes.len() > 8192 {
        return Err("Journal exceeds bounds".into());
    }
    let mut file = tempfile::NamedTempFile::new_in(stage).map_err(|_| "Cannot stage journal")?;
    file.write_all(&bytes)
        .and_then(|_| file.as_file().sync_all())
        .map_err(|_| "Cannot flush journal")?;
    file.persist(&path).map_err(|_| "Cannot publish journal")?;
    sync_dir(stage)?;
    sync_dir(stage.parent().ok_or("Missing stage parent")?)
}
pub fn read_record<T: for<'de> Deserialize<'de>>(stage: &Path, name: &str) -> Result<T, String> {
    private_stage(stage)?;
    if Path::new(name).components().count() != 1 {
        return Err("Invalid journal leaf".into());
    }
    let path = stage.join(name);
    let mut f = super::files::open_regular(&path)?;
    let m = f.metadata().map_err(|_| "Cannot inspect journal")?;
    let id = super::files::identity(&f)?;
    if id.size > 8192
        || m.uid() != unsafe { libc::geteuid() }
        || m.nlink() != 1
        || m.mode() & 0o077 != 0
    {
        return Err("Unsafe or oversized journal".into());
    }
    let mut raw = Vec::new();
    (&mut f)
        .take(8193)
        .read_to_end(&mut raw)
        .map_err(|_| "Cannot read journal")?;
    if raw.len() as u64 != id.size
        || super::files::identity(&f)? != id
        || super::files::fingerprint(&path)? != id
    {
        return Err("Journal changed".into());
    }
    serde_json::from_slice(&raw).map_err(|_| "Invalid transaction journal".into())
}
pub fn exchange(a: &Path, b: &Path) -> Result<(), String> {
    let a = CString::new(a.as_os_str().as_bytes()).map_err(|_| "Invalid live directory")?;
    let b = CString::new(b.as_os_str().as_bytes()).map_err(|_| "Invalid staged directory")?;
    if unsafe {
        libc::renameatx_np(
            libc::AT_FDCWD,
            a.as_ptr(),
            libc::AT_FDCWD,
            b.as_ptr(),
            libc::RENAME_SWAP,
        )
    } != 0
    {
        return Err("Atomic exchange unsupported or denied; use manual installation".into());
    }
    Ok(())
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    App,
    Profile,
}
impl Kind {
    fn prefix(self) -> &'static str {
        match self {
            Self::App => ".mootool-flutter-candidate-",
            Self::Profile => ".mootool-flutter-profile-",
        }
    }
    fn staged(self) -> &'static str {
        match self {
            Self::App => "MooTool Next Flutter.app",
            Self::Profile => "profile",
        }
    }
    fn valid_leaf(self, leaf: &str) -> bool {
        !leaf.is_empty()
            && leaf.len() <= 160
            && Path::new(leaf).components().count() == 1
            && match self {
                Self::App => leaf.ends_with(".app"),
                Self::Profile => !leaf.starts_with('.'),
            }
    }
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Phase {
    Prepared,
    Exchanged,
    Healthy,
    RolledBack,
}
#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Journal {
    schema: u32,
    kind: Kind,
    live_leaf: String,
    stage_id: Identity,
    old: Identity,
    new: Identity,
    phase: Phase,
}
pub struct Transaction {
    stage: PathBuf,
    live: PathBuf,
    journal: Journal,
}
impl Transaction {
    pub fn adopt(stage: tempfile::TempDir, live: &Path, kind: Kind) -> Result<Self, String> {
        let stage_path = stage.path().to_owned();
        let stage_id = private_stage(&stage_path)?;
        let parent = stage_path.parent().ok_or("Missing stage parent")?;
        owned_dir(parent)?;
        let leaf = live
            .file_name()
            .and_then(|x| x.to_str())
            .ok_or("Invalid live leaf")?;
        if live.parent() != Some(parent)
            || !kind.valid_leaf(leaf)
            || !stage_path
                .file_name()
                .and_then(|x| x.to_str())
                .is_some_and(|x| x.starts_with(kind.prefix()))
        {
            return Err("Stage and live directory must be owned canonical siblings".into());
        }
        let old = owned_dir(live)?;
        let new = owned_dir(&stage_path.join(kind.staged()))?;
        if old == new || old.dev != new.dev || old.dev != stage_id.dev {
            return Err("Distinct same-volume directories required".into());
        }
        if fs::symlink_metadata(stage_path.join(JOURNAL)).is_ok() {
            return Err("Transaction already exists".into());
        }
        let t = Self {
            stage: stage_path,
            live: live.to_owned(),
            journal: Journal {
                schema: 1,
                kind,
                live_leaf: leaf.into(),
                stage_id,
                old,
                new,
                phase: Phase::Prepared,
            },
        };
        t.write()?;
        let _ = stage.keep();
        Ok(t)
    }
    pub fn reopen(stage: &Path, live: &Path, kind: Kind) -> Result<Self, String> {
        let stage_id = private_stage(stage)?;
        let journal: Journal = read_record(stage, JOURNAL)?;
        let leaf = live
            .file_name()
            .and_then(|x| x.to_str())
            .ok_or("Invalid live leaf")?;
        if journal.schema != 1
            || journal.kind != kind
            || journal.live_leaf != leaf
            || journal.stage_id != stage_id
            || !kind.valid_leaf(leaf)
            || live.parent() != stage.parent()
            || !stage
                .file_name()
                .and_then(|x| x.to_str())
                .is_some_and(|x| x.starts_with(kind.prefix()))
            || journal.old == journal.new
            || journal.old.dev != journal.new.dev
            || journal.old.dev != stage_id.dev
        {
            return Err("Transaction journal identity mismatch".into());
        }
        let t = Self {
            stage: stage.to_owned(),
            live: live.to_owned(),
            journal,
        };
        t.replaced()?;
        Ok(t)
    }
    fn write(&self) -> Result<(), String> {
        self.replaced()?;
        atomic_record(&self.stage, JOURNAL, &self.journal)
    }
    fn mark(&mut self, phase: Phase) -> Result<(), String> {
        self.journal.phase = phase;
        self.write()
    }
    pub fn replaced(&self) -> Result<bool, String> {
        if private_stage(&self.stage)? != self.journal.stage_id {
            return Err("Stage identity changed; preserve copies".into());
        }
        let a = owned_dir(&self.live)?;
        let b = owned_dir(&self.stage.join(self.journal.kind.staged()))?;
        if a == self.journal.old && b == self.journal.new {
            Ok(false)
        } else if a == self.journal.new && b == self.journal.old {
            Ok(true)
        } else {
            Err("Exchange identity changed; preserve both copies".into())
        }
    }
    pub fn replace(&mut self) -> Result<(), String> {
        if self.journal.phase != Phase::Prepared || self.replaced()? {
            return Err("Directory not prepared".into());
        }
        exchange(&self.live, &self.stage.join(self.journal.kind.staged()))?;
        if !self.replaced()? {
            return Err("Exchange identity mismatch".into());
        }
        self.mark(Phase::Exchanged)
    }
    pub fn rollback_stopped(&mut self) -> Result<(), String> {
        if self.journal.phase == Phase::Healthy {
            return Err("Accepted exchange cannot roll back".into());
        }
        if self.replaced()? {
            exchange(&self.live, &self.stage.join(self.journal.kind.staged()))?;
        }
        if self.replaced()? {
            return Err("Rollback mismatch".into());
        }
        self.mark(Phase::RolledBack)
    }
    pub fn commit_after_acceptance(&mut self) -> Result<(), String> {
        if !self.replaced()? {
            return Err("Exchange not completed".into());
        }
        if self.journal.phase == Phase::Healthy {
            return Ok(());
        }
        if self.journal.phase != Phase::Exchanged {
            return Err("Exchange not completed".into());
        }
        self.mark(Phase::Healthy)
    }
    pub fn stage(&self) -> &Path {
        &self.stage
    }
    pub fn live(&self) -> &Path {
        &self.live
    }
    pub fn backup(&self) -> PathBuf {
        self.stage.join(self.journal.kind.staged())
    }
    pub fn kind(&self) -> Kind {
        self.journal.kind
    }
}
#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Retirement {
    schema: u32,
    old: Identity,
    new: Identity,
    stage: Identity,
}
fn approved_old_link(relative: &Path, target: &Path) -> bool {
    let Some(name) = relative.to_str() else {
        return false;
    };
    for fw in ["App", "FlutterMacOS"] {
        let base = format!("Contents/Frameworks/{fw}.framework");
        if name == format!("{base}/Versions/Current") && target == Path::new("A") {
            return true;
        }
        if name == format!("{base}/Resources") && target == Path::new("Versions/Current/Resources")
        {
            return true;
        }
        if name == format!("{base}/{fw}") && target == Path::new(&format!("Versions/Current/{fw}"))
        {
            return true;
        }
    }
    false
}
fn bounded_tree(
    root: &Path,
    path: &Path,
    depth: usize,
    entries: &mut usize,
    bytes: &mut u64,
) -> Result<(), String> {
    if depth > 20 {
        return Err("Retired app depth exceeds cleanup limit".into());
    }
    let m = fs::symlink_metadata(path).map_err(|_| "Cannot inspect retired app entry")?;
    *entries += 1;
    if *entries > 4096 || m.uid() != unsafe { libc::geteuid() } {
        return Err("Retired app exceeds owned entry bound".into());
    }
    if m.file_type().is_symlink() {
        let rel = path
            .strip_prefix(root)
            .map_err(|_| "Unexpected retired link")?;
        if !approved_old_link(
            rel,
            &fs::read_link(path).map_err(|_| "Cannot inspect retired link")?,
        ) {
            return Err("Unknown retired framework link; preserve copy".into());
        }
    } else if m.is_dir() {
        for item in fs::read_dir(path).map_err(|_| "Cannot list retired app")? {
            bounded_tree(
                root,
                &item.map_err(|_| "Cannot inspect old entry")?.path(),
                depth + 1,
                entries,
                bytes,
            )?;
        }
    } else if m.is_file() && m.nlink() == 1 {
        *bytes = bytes.checked_add(m.len()).ok_or("Cleanup size overflow")?;
        if *bytes > 512 * 1024 * 1024 {
            return Err("Retired app exceeds cleanup limit".into());
        }
    } else {
        return Err("Unknown retired app entry".into());
    }
    Ok(())
}
/// Only called after outer Complete + retention. Previous profile recovery
/// directory is never silently removed.
pub fn retire_confirmed_app(stage: &Path, live: &Path) -> Result<bool, String> {
    let stage_id = private_stage(stage)?;
    let j: Journal = read_record(stage, JOURNAL)?;
    if j.schema != 1
        || j.kind != Kind::App
        || j.phase != Phase::Healthy
        || j.stage_id != stage_id
        || live.parent() != stage.parent()
        || live.file_name().and_then(|x| x.to_str()) != Some(&j.live_leaf)
        || owned_dir(live)? != j.new
        || j.old == j.new
        || j.old.dev != stage_id.dev
    {
        return Err("Retired app identity mismatch".into());
    }
    let marker = "old-app-retirement.json";
    let expected = Retirement {
        schema: 1,
        old: j.old,
        new: j.new,
        stage: stage_id,
    };
    let prior = match fs::symlink_metadata(stage.join(marker)) {
        Ok(_) => {
            let r: Retirement = read_record(stage, marker)?;
            if r != expected {
                return Err("Retirement marker mismatch".into());
            }
            true
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => false,
        Err(_) => return Err("Cannot inspect retirement marker".into()),
    };
    let backup = stage.join(Kind::App.staged());
    match fs::symlink_metadata(&backup) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound && prior => return Ok(false),
        Err(_) => return Err("Retired app missing".into()),
        Ok(_) => {}
    }
    if owned_dir(&backup)? != j.old {
        return Err("Old bundle changed".into());
    }
    bounded_tree(&backup, &backup, 0, &mut 0, &mut 0)?;
    if !prior {
        atomic_record(stage, marker, &expected)?;
    }
    if owned_dir(&backup)? != j.old || owned_dir(live)? != j.new {
        return Err("Retirement identity changed".into());
    }
    fs::remove_dir_all(&backup).map_err(|_| "Cannot remove confirmed previous app")?;
    sync_dir(stage)?;
    Ok(true)
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    fn fixture(kind: Kind) -> (tempfile::TempDir, Transaction) {
        let t = tempfile::tempdir().unwrap();
        let parent = fs::canonicalize(t.path()).unwrap();
        let live = parent.join(if kind == Kind::App {
            "Example.app"
        } else {
            "workspace"
        });
        fs::create_dir(&live).unwrap();
        fs::write(live.join("identity"), b"old").unwrap();
        let stage = tempfile::Builder::new()
            .prefix(kind.prefix())
            .permissions(fs::Permissions::from_mode(0o700))
            .tempdir_in(&parent)
            .unwrap();
        let staged = stage.path().join(kind.staged());
        fs::create_dir(&staged).unwrap();
        fs::write(staged.join("identity"), b"new").unwrap();
        (t, Transaction::adopt(stage, &live, kind).unwrap())
    }
    #[test]
    fn real_same_volume_exchange_and_crash_direction() {
        for kind in [Kind::App, Kind::Profile] {
            let (_root, t) = fixture(kind);
            exchange(t.live(), &t.backup()).unwrap();
            let stage = t.stage().to_owned();
            let live = t.live().to_owned();
            drop(t);
            let mut t = Transaction::reopen(&stage, &live, kind).unwrap();
            assert!(t.replaced().unwrap());
            t.rollback_stopped().unwrap();
            assert_eq!(fs::read(t.live().join("identity")).unwrap(), b"old");
            assert_eq!(fs::read(t.backup().join("identity")).unwrap(), b"new");
        }
    }
    #[test]
    fn confirmed_app_cleanup_preserves_profile_recovery_and_unknown_links() {
        let (_root, mut t) = fixture(Kind::App);
        t.replace().unwrap();
        t.commit_after_acceptance().unwrap();
        let unknown = t.backup().join("unknown-link");
        std::os::unix::fs::symlink("/tmp", &unknown).unwrap();
        assert!(retire_confirmed_app(t.stage(), t.live()).is_err());
        assert!(unknown.symlink_metadata().is_ok());
        fs::remove_file(unknown).unwrap();
        fs::write(t.stage().join("retained-note"), b"retain").unwrap();
        assert!(retire_confirmed_app(t.stage(), t.live()).unwrap());
        assert!(!t.backup().exists());
        assert_eq!(fs::read(t.live().join("identity")).unwrap(), b"new");
        assert_eq!(
            fs::read(t.stage().join("retained-note")).unwrap(),
            b"retain"
        );
        assert!(!retire_confirmed_app(t.stage(), t.live()).unwrap());
    }
    #[test]
    fn healthy_and_unknown_identity_do_not_rollback() {
        let (_root, mut t) = fixture(Kind::App);
        t.replace().unwrap();
        t.commit_after_acceptance().unwrap();
        t.commit_after_acceptance().unwrap();
        assert!(t.rollback_stopped().is_err());
        assert_eq!(fs::read(t.backup().join("identity")).unwrap(), b"old");
        let (_root, mut t) = fixture(Kind::Profile);
        t.replace().unwrap();
        fs::rename(t.live(), t.live().with_extension("moved")).unwrap();
        fs::create_dir(t.live()).unwrap();
        assert!(t.rollback_stopped().is_err());
    }
}
