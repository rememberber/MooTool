//! Private readiness receipt for exact launched Flutter main process.
use ring::rand::{SecureRandom, SystemRandom};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, OpenOptions},
    io::Write,
    os::unix::fs::OpenOptionsExt,
    path::Path,
    process::Child,
    time::{Duration, Instant},
};
const RECEIPT: &str = "readiness.json";
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Expected {
    pub token: String,
    pub version: String,
    pub pid: u32,
}
pub fn valid_token(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
impl Expected {
    pub fn new(version: &str, pid: u32) -> Result<Self, String> {
        super::update_manifest::Version::parse(version)?;
        let mut nonce = [0u8; 32];
        SystemRandom::new()
            .fill(&mut nonce)
            .map_err(|_| "Cannot create nonce")?;
        if pid == 0 {
            return Err("Invalid PID".into());
        }
        Ok(Self {
            token: hex::encode(nonce),
            version: version.into(),
            pid,
        })
    }
    fn valid(&self) -> bool {
        self.pid > 0
            && valid_token(&self.token)
            && super::update_manifest::Version::parse(&self.version).is_ok()
    }
}
/// Native probe caller must first prove actual immediate Flutter parent
/// PID/path, correct exact trial journal and completed native window frame.
pub(super) fn signal_verified(stage: &Path, proof: &Expected) -> Result<(), String> {
    super::update_transaction::private_stage(stage)?;
    if !proof.valid() {
        return Err("Invalid readiness proof".into());
    }
    let mut f = OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW)
        .open(stage.join(RECEIPT))
        .map_err(|_| "Readiness already exists or unavailable")?;
    f.write_all(&serde_json::to_vec(proof).map_err(|_| "Cannot encode readiness")?)
        .and_then(|_| f.sync_all())
        .map_err(|_| "Cannot flush readiness")?;
    super::update_transaction::sync_dir(stage)
}
fn matches(stage: &Path, proof: &Expected) -> Result<bool, String> {
    match fs::symlink_metadata(stage.join(RECEIPT)) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(_) => Err("Cannot inspect readiness".into()),
        Ok(_) => {
            let actual: Expected = super::update_transaction::read_record(stage, RECEIPT)?;
            Ok(actual.valid() && &actual == proof)
        }
    }
}
pub fn wait(
    child: &mut Child,
    stage: &Path,
    proof: &Expected,
    timeout: Duration,
) -> Result<(), String> {
    if child.id() != proof.pid || !proof.valid() {
        return Err("Readiness process identity mismatch".into());
    }
    let end = Instant::now() + timeout;
    while Instant::now() < end {
        if child
            .try_wait()
            .map_err(|_| "Cannot inspect candidate")?
            .is_some()
        {
            return Err("Candidate exited before readiness".into());
        }
        if matches(stage, proof).unwrap_or(false) {
            std::thread::sleep(Duration::from_millis(250));
            if child
                .try_wait()
                .map_err(|_| "Cannot inspect candidate")?
                .is_none()
            {
                return Ok(());
            }
            return Err("Candidate exited immediately after readiness".into());
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    Err("Candidate readiness timed out".into())
}
pub fn stop_failed(child: &mut Child) -> Result<(), String> {
    if child
        .try_wait()
        .map_err(|_| "Cannot inspect failed candidate")?
        .is_some()
    {
        return Ok(());
    }
    child
        .kill()
        .map_err(|_| "Cannot stop failed candidate; preserve copies")?;
    let end = Instant::now() + Duration::from_secs(5);
    while Instant::now() < end {
        if child
            .try_wait()
            .map_err(|_| "Cannot reap failed candidate")?
            .is_some()
        {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    Err("Candidate still running; preserve both copies".into())
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    #[test]
    fn exact_proof_and_no_clobber() {
        let t = tempfile::Builder::new()
            .permissions(fs::Permissions::from_mode(0o700))
            .tempdir()
            .unwrap();
        let stage = fs::canonicalize(t.path()).unwrap();
        let proof = Expected::new("0.6.0", 123).unwrap();
        assert!(!matches(&stage, &proof).unwrap());
        signal_verified(&stage, &proof).unwrap();
        assert!(matches(&stage, &proof).unwrap());
        let mut wrong = proof.clone();
        wrong.pid = 124;
        assert!(!matches(&stage, &wrong).unwrap());
        assert!(signal_verified(&stage, &proof).is_err());
    }
}
