//! Flutter uses POSIX fcntl byte-range locks, not flock. Keep the sibling
//! lock across directory exchanges and additionally hold the legacy root
//! lock until the candidate receives its own writer lease.
use std::{
    fs::{self, File, OpenOptions},
    os::{
        fd::AsRawFd,
        unix::fs::{MetadataExt, OpenOptionsExt},
    },
    path::{Path, PathBuf},
};
const LEGACY: &str = ".workspace-writer.lock";
fn owned_directory(path: &Path) -> Result<(), String> {
    let m = fs::symlink_metadata(path).map_err(|_| "Missing profile directory")?;
    if !m.is_dir()
        || m.file_type().is_symlink()
        || m.uid() != unsafe { libc::geteuid() }
        || fs::canonicalize(path).map_err(|_| "Cannot resolve profile")? != path
    {
        return Err("Unsafe profile directory".into());
    }
    Ok(())
}
fn lock_file(path: &Path) -> Result<File, String> {
    let file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(path)
        .map_err(|_| "Cannot open workspace lock")?;
    let m = file
        .metadata()
        .map_err(|_| "Cannot inspect workspace lock")?;
    let link = fs::symlink_metadata(path).map_err(|_| "Missing workspace lock")?;
    if !m.is_file()
        || !link.is_file()
        || m.nlink() != 1
        || m.uid() != unsafe { libc::geteuid() }
        || m.dev() != link.dev()
        || m.ino() != link.ino()
    {
        return Err("Unsafe workspace lock identity".into());
    }
    let mut lock: libc::flock = unsafe { std::mem::zeroed() };
    lock.l_type = libc::F_WRLCK as _;
    lock.l_whence = libc::SEEK_SET as _;
    lock.l_start = 0;
    lock.l_len = 1;
    if unsafe { libc::fcntl(file.as_raw_fd(), libc::F_SETLK, &lock) } != 0 {
        return Err("Flutter workspace is already in use".into());
    }
    Ok(file)
}
/// Maintenance runs in the embedded native helper while the normal Flutter
/// parent holds both locks. Verify the actual fcntl owner without taking or
/// releasing the parent's lock, before touching any retirement journal.
pub fn verify_parent_locks(root: &Path, pid: u32) -> Result<(), String> {
    owned_directory(root)?;
    let parent = root.parent().ok_or("Missing profile parent")?;
    let leaf = root
        .file_name()
        .and_then(|x| x.to_str())
        .ok_or("Invalid profile name")?;
    for path in [
        parent.join(format!(".{leaf}.mootool-flutter-lock")),
        root.join(LEGACY),
    ] {
        let f = OpenOptions::new()
            .read(true)
            .write(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
            .open(&path)
            .map_err(|_| "Missing exact profile lock")?;
        let m = f.metadata().map_err(|_| "Cannot inspect profile lock")?;
        let link = fs::symlink_metadata(&path).map_err(|_| "Cannot inspect lock path")?;
        if !m.is_file()
            || !link.is_file()
            || m.nlink() != 1
            || m.uid() != unsafe { libc::geteuid() }
            || m.ino() != link.ino()
            || m.dev() != link.dev()
        {
            return Err("Unsafe profile lock identity".into());
        }
        let mut lock: libc::flock = unsafe { std::mem::zeroed() };
        lock.l_type = libc::F_WRLCK as _;
        lock.l_whence = libc::SEEK_SET as _;
        lock.l_start = 0;
        lock.l_len = 1;
        if unsafe { libc::fcntl(f.as_raw_fd(), libc::F_GETLK, &mut lock) } != 0
            || lock.l_type != libc::F_WRLCK as libc::c_short
            || lock.l_pid != pid as i32
        {
            return Err("Flutter parent does not hold the exact profile locks".into());
        }
    }
    Ok(())
}
pub struct ProfileLock {
    root: PathBuf,
    // Drop legacy/candidate before sibling.
    candidate: Option<File>,
    legacy: File,
    sibling: File,
}
impl ProfileLock {
    pub fn acquire(root: &Path) -> Result<Self, String> {
        owned_directory(root)?;
        let parent = root.parent().ok_or("Missing profile parent")?;
        owned_directory(parent)?;
        let leaf = root
            .file_name()
            .and_then(|x| x.to_str())
            .ok_or("Invalid profile name")?;
        let sibling = lock_file(&parent.join(format!(".{leaf}.mootool-flutter-lock")))?;
        let legacy = lock_file(&root.join(LEGACY))?;
        Ok(Self {
            root: root.to_owned(),
            candidate: None,
            legacy,
            sibling,
        })
    }
    pub fn root(&self) -> &Path {
        &self.root
    }
    pub fn protect_candidate(&mut self, path: &Path) -> Result<(), String> {
        if self.candidate.is_some() {
            return Err("Candidate already locked".into());
        }
        owned_directory(path)?;
        self.candidate = Some(lock_file(&path.join(LEGACY))?);
        Ok(())
    }
    pub fn candidate_protected(&self) -> bool {
        self.candidate
            .as_ref()
            .is_some_and(|f| f.metadata().is_ok())
    }
    pub fn holds_both(&self) -> bool {
        self.legacy.metadata().is_ok() && self.sibling.metadata().is_ok()
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        process::{Command, Stdio},
        time::{Duration, Instant},
    };
    #[test]
    fn rejects_linked_compatibility_lock() {
        let t = tempfile::tempdir().unwrap();
        let parent = fs::canonicalize(t.path()).unwrap();
        let root = parent.join("vault");
        fs::create_dir(&root).unwrap();
        let outside = parent.join("outside");
        fs::write(&outside, b"safe").unwrap();
        std::os::unix::fs::symlink(&outside, root.join(LEGACY)).unwrap();
        assert!(ProfileLock::acquire(&root).is_err());
        assert_eq!(fs::read(outside).unwrap(), b"safe");
    }
    #[test]
    #[ignore = "Requires isolated Dart SDK interop fixture"]
    fn actual_dart_process_range_lock_interop() {
        let dart = std::env::var_os("FLUTTER_TEST_DART").unwrap();
        let packages = std::env::var_os("FLUTTER_TEST_PACKAGES").unwrap();
        let script = std::env::var_os("FLUTTER_TEST_LOCK_SCRIPT").unwrap();
        let t = tempfile::tempdir().unwrap();
        let parent = fs::canonicalize(t.path()).unwrap();
        let root = parent.join("workspace");
        fs::create_dir(&root).unwrap();
        let ready = parent.join("ready");
        let release = parent.join("release");
        let cmd = |mode: &str| {
            let mut command = Command::new(&dart);
            command
                .arg(format!("--packages={}", Path::new(&packages).display()))
                .arg(&script)
                .arg(&root)
                .arg(mode)
                .arg(&ready)
                .arg(&release)
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            command
        };
        let mut child = cmd("hold").spawn().unwrap();
        let deadline = Instant::now() + Duration::from_secs(8);
        while !ready.exists() && Instant::now() < deadline {
            if child.try_wait().unwrap().is_some() {
                panic!("Dart holder exited early")
            };
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(ready.exists());
        assert!(ProfileLock::acquire(&root).is_err());
        assert!(verify_parent_locks(&root, child.id()).is_ok());
        assert!(verify_parent_locks(&root, child.id().saturating_add(1)).is_err());
        fs::write(&release, b"release").unwrap();
        assert!(child.wait().unwrap().success());
        let lock = ProfileLock::acquire(&root).unwrap();
        assert!(lock.holds_both());
        let status = cmd("try").status().unwrap();
        assert_eq!(status.code(), Some(7));
        drop(lock);
        assert!(cmd("try").status().unwrap().success());
    }
}
