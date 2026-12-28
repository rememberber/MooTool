//! Readiness receipt bound to the exact spawned process, version and random
//! transaction nonce. Not exposed from the production GUI until helper and
//! first-frame integration are complete.
#![allow(dead_code)]
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::Path,
    process::Child,
    time::{Duration, Instant},
};

const RECEIPT: &str = "readiness.json";
const MAX_RECEIPT: usize = 4096;
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Expected {
    pub token: String,
    pub version: String,
    pub pid: u32,
}
impl Expected {
    pub fn new(version: &str, pid: u32) -> Result<Self, String> {
        super::update::Version::parse(version)?;
        if pid == 0 {
            return Err("Invalid candidate process".into());
        }
        let mut nonce = [0u8; 32];
        getrandom::fill(&mut nonce).map_err(|_| "Cannot create readiness token")?;
        Ok(Self {
            token: hex::encode(nonce),
            version: version.to_owned(),
            pid,
        })
    }
    fn valid(&self) -> bool {
        self.pid != 0
            && self.token.len() == 64
            && self
                .token
                .bytes()
                .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
            && super::update::Version::parse(&self.version).is_ok()
    }
}
fn validate_stage(stage: &Path) -> Result<(), String> {
    let info = fs::symlink_metadata(stage).map_err(|_| "Readiness stage unavailable")?;
    if !info.is_dir() || info.file_type().is_symlink() {
        return Err("Invalid readiness stage".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if info.uid() != unsafe { libc::geteuid() } || info.mode() & 0o077 != 0 {
            return Err("Readiness stage is not private".into());
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if info.file_attributes() & 0x400 != 0 {
            return Err("Readiness stage is redirected".into());
        }
    }
    Ok(())
}
/// Call only after opening the locked product profile and successfully
/// constructing/rendering the new app's first window. The caller must also
/// prove that its current executable belongs to the journal's new identity.
pub fn signal(stage: &Path, receipt: &Expected) -> Result<(), String> {
    validate_stage(stage)?;
    if !receipt.valid() || receipt.pid != std::process::id() {
        return Err("Invalid readiness receipt identity".into());
    }
    let data = serde_json::to_vec(receipt).map_err(|_| "Cannot encode readiness")?;
    let mut opt = OpenOptions::new();
    opt.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opt.mode(0o600).custom_flags(libc::O_NOFOLLOW);
    }
    let mut f = opt
        .open(stage.join(RECEIPT))
        .map_err(|_| "Readiness receipt already exists or cannot be created")?;
    f.write_all(&data)
        .and_then(|_| f.sync_all())
        .map_err(|_| "Cannot save readiness receipt")?;
    #[cfg(unix)]
    std::fs::File::open(stage)
        .and_then(|f| f.sync_all())
        .map_err(|_| "Cannot flush readiness stage")?;
    Ok(())
}
fn matches(stage: &Path, expected: &Expected) -> Result<bool, String> {
    validate_stage(stage)?;
    let path = stage.join(RECEIPT);
    match fs::symlink_metadata(&path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(_) => return Err("Cannot inspect readiness receipt".into()),
        Ok(m) if !m.is_file() || m.file_type().is_symlink() => {
            return Err("Invalid readiness receipt".into());
        }
        Ok(_) => (),
    }
    let raw = super::super::store::read_bounded(&path, MAX_RECEIPT)
        .map_err(|_| "Cannot read readiness receipt")?;
    let actual: Expected =
        serde_json::from_slice(&raw).map_err(|_| "Invalid readiness receipt encoding")?;
    Ok(actual.valid() && &actual == expected)
}
/// The helper owns the candidate child. A proof is only accepted while that
/// process is still alive. On failure, kill/reap it before touching any live
/// application. If reap fails, the caller must leave both copies untouched.
pub fn wait(
    child: &mut Child,
    stage: &Path,
    expected: &Expected,
    timeout: Duration,
) -> Result<(), String> {
    if child.id() != expected.pid || !expected.valid() {
        return Err("Readiness process identity mismatch".into());
    }
    let start = Instant::now();
    while start.elapsed() < timeout {
        if child
            .try_wait()
            .map_err(|_| "Cannot inspect candidate child")?
            .is_some()
        {
            return Err("New application exited before readiness".into());
        }
        if matches(stage, expected).unwrap_or(false) {
            // Require a small stabilization interval to reject a child that
            // writes readiness and immediately crashes.
            std::thread::sleep(Duration::from_millis(250));
            if child
                .try_wait()
                .map_err(|_| "Cannot inspect candidate child")?
                .is_none()
            {
                return Ok(());
            }
            return Err("New application exited just after readiness".into());
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    Err("New application did not report readiness before timeout".into())
}
pub fn stop_failed(child: &mut Child) -> Result<(), String> {
    if child
        .try_wait()
        .map_err(|_| "Cannot inspect failed child")?
        .is_some()
    {
        return Ok(());
    }
    child
        .kill()
        .map_err(|_| "Cannot stop failed application; preserve both copies")?;
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(5) {
        if child
            .try_wait()
            .map_err(|_| "Cannot reap failed application")?
            .is_some()
        {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    Err("Failed application remains running; preserve both copies".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn private_temp() -> tempfile::TempDir {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            tempfile::Builder::new()
                .permissions(fs::Permissions::from_mode(0o700))
                .tempdir()
                .unwrap()
        }
        #[cfg(not(unix))]
        tempfile::tempdir().unwrap()
    }
    #[test]
    fn exact_token_version_pid_and_no_clobber() {
        let t = private_temp();
        let proof = Expected::new("0.8.0", std::process::id()).unwrap();
        assert!(!matches(t.path(), &proof).unwrap());
        signal(t.path(), &proof).unwrap();
        assert!(matches(t.path(), &proof).unwrap());
        let mut wrong = proof.clone();
        wrong.version = "0.9.0".into();
        assert!(!matches(t.path(), &wrong).unwrap());
        wrong = proof.clone();
        wrong.pid += 1;
        assert!(!matches(t.path(), &wrong).unwrap());
        wrong = proof.clone();
        wrong.token = "0".repeat(64);
        assert!(!matches(t.path(), &wrong).unwrap());
        assert!(signal(t.path(), &proof).is_err());
    }
    // Dedicated synthetic subprocess entrypoint, excluded from normal suite.
    #[test]
    #[ignore = "Spawned only by isolated readiness acceptance"]
    fn synthetic_ready_child() {
        let stage = std::path::PathBuf::from(std::env::var_os("CPUI_TEST_READY_STAGE").unwrap());
        let token = std::env::var("CPUI_TEST_READY_TOKEN").unwrap();
        assert!(stage.starts_with(std::fs::canonicalize(std::env::temp_dir()).unwrap()));
        let expected = Expected {
            token,
            version: "0.8.0".into(),
            pid: std::process::id(),
        };
        signal(&stage, &expected).unwrap();
        std::thread::sleep(Duration::from_secs(3));
    }
    #[test]
    fn real_child_proves_readiness_then_parent_reaps() {
        use std::process::{Command, Stdio};
        let stage = private_temp();
        let path = std::fs::canonicalize(stage.path()).unwrap();
        let mut expected = Expected::new("0.8.0", 1).unwrap();
        let mut child = Command::new(std::env::current_exe().unwrap())
            .args([
                "--ignored",
                "--exact",
                "services::update_readiness::tests::synthetic_ready_child",
            ])
            .env("CPUI_TEST_READY_STAGE", &path)
            .env("CPUI_TEST_READY_TOKEN", &expected.token)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        expected.pid = child.id();
        let result = wait(&mut child, &path, &expected, Duration::from_secs(2));
        stop_failed(&mut child).unwrap();
        assert!(result.is_ok(), "{result:?}");
    }
    #[cfg(unix)]
    #[test]
    fn child_exit_timeout_and_reaping() {
        use std::process::{Command, Stdio};
        let stage = private_temp();
        let mut child = Command::new("/usr/bin/true")
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        let expected = Expected::new("0.8.0", child.id()).unwrap();
        assert!(
            wait(
                &mut child,
                stage.path(),
                &expected,
                Duration::from_millis(500)
            )
            .is_err()
        );
        stop_failed(&mut child).unwrap();
        let mut child = Command::new("/bin/sleep")
            .arg("10")
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        let expected = Expected::new("0.8.0", child.id()).unwrap();
        assert!(
            wait(
                &mut child,
                stage.path(),
                &expected,
                Duration::from_millis(100)
            )
            .is_err()
        );
        stop_failed(&mut child).unwrap();
        assert!(child.try_wait().unwrap().is_some());
    }
}
