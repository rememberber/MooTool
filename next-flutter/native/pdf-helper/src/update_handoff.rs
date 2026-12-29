//! Flutter-specific private old-process handoff; a second nonce and exact
//! parent disappearance are required, never merely EOF.
use serde::{Deserialize, Serialize};
use std::{
    io::{Read, Write},
    os::fd::AsRawFd,
    time::{Duration, Instant},
};
const MAX_PLAN: usize = 128 * 1024;
const MAGIC: &[u8; 8] = b"MFLUP001";
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Plan {
    pub parent_pid: u32,
    pub nonce: String,
    pub old_version: String,
    pub new_version: String,
    pub profile: String,
    pub installed_leaf: String,
    pub helper_sha: String,
    pub cache_leaf: String,
    pub envelope: String,
}
impl Plan {
    fn validate(&self) -> Result<(), String> {
        use super::update_manifest::Version;
        if self.parent_pid < 2
            || self.parent_pid > i32::MAX as u32
            || !super::update_readiness::valid_token(&self.nonce)
            || Version::parse(&self.new_version)? <= Version::parse(&self.old_version)?
            || self.profile.len() > 4096
            || !std::path::Path::new(&self.profile).is_absolute()
            || self.installed_leaf.len() > 160
            || !self.installed_leaf.ends_with(".app")
            || std::path::Path::new(&self.installed_leaf)
                .components()
                .count()
                != 1
            || self.helper_sha.len() != 64
            || !self
                .helper_sha
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            || !self.cache_leaf.starts_with("verified-")
            || self.cache_leaf.len() > 128
            || !self
                .cache_leaf
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            || self.envelope.is_empty()
            || self.envelope.len() > 64 * 1024
        {
            return Err("Invalid Flutter installer handoff".into());
        }
        Ok(())
    }
}
fn read_before<R: Read + AsRawFd>(
    r: &mut R,
    mut out: &mut [u8],
    end: Instant,
) -> Result<(), String> {
    while !out.is_empty() {
        let left = end.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err("Installer handoff timed out".into());
        }
        let mut fd = libc::pollfd {
            fd: r.as_raw_fd(),
            events: libc::POLLIN | libc::POLLHUP,
            revents: 0,
        };
        let result = unsafe {
            libc::poll(
                &mut fd,
                1,
                left.as_millis().clamp(1, i32::MAX as u128) as i32,
            )
        };
        if result == 0 {
            return Err("Installer handoff timed out".into());
        }
        if result < 0 {
            if std::io::Error::last_os_error().kind() == std::io::ErrorKind::Interrupted {
                continue;
            }
            return Err("Installer handoff poll failed".into());
        }
        if fd.revents & (libc::POLLERR | libc::POLLNVAL) != 0 {
            return Err("Installer handoff channel failed".into());
        }
        let n = r.read(out).map_err(|_| "Installer handoff read failed")?;
        if n == 0 {
            return Err("Installer handoff interrupted before confirmation".into());
        }
        out = &mut out[n..];
    }
    Ok(())
}
fn write_before<W: Write + AsRawFd>(
    w: &mut W,
    mut data: &[u8],
    end: Instant,
) -> Result<(), String> {
    while !data.is_empty() {
        let left = end.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err("Installer handoff write timed out".into());
        }
        let mut fd = libc::pollfd {
            fd: w.as_raw_fd(),
            events: libc::POLLOUT,
            revents: 0,
        };
        let result = unsafe {
            libc::poll(
                &mut fd,
                1,
                left.as_millis().clamp(1, i32::MAX as u128) as i32,
            )
        };
        if result < 0 && std::io::Error::last_os_error().kind() == std::io::ErrorKind::Interrupted {
            continue;
        }
        if result <= 0 || fd.revents & (libc::POLLERR | libc::POLLNVAL | libc::POLLHUP) != 0 {
            return Err("Installer handoff output unavailable".into());
        }
        // POSIX guarantees writes up to PIPE_BUF (at least 512 bytes);
        // no blocking on a stalled reader after POLLOUT for this private pipe.
        let n = w
            .write(&data[..data.len().min(512)])
            .map_err(|_| "Installer handoff write failed")?;
        if n == 0 {
            return Err("Installer handoff write failed".into());
        }
        data = &data[n..];
    }
    w.flush()
        .map_err(|_| "Cannot flush installer handoff".into())
}
fn eof_before<R: Read + AsRawFd>(r: &mut R, end: Instant) -> Result<(), String> {
    let left = end.saturating_duration_since(Instant::now());
    if left.is_zero() {
        return Err("Installer handoff timed out".into());
    }
    let mut fd = libc::pollfd {
        fd: r.as_raw_fd(),
        events: libc::POLLIN | libc::POLLHUP,
        revents: 0,
    };
    let n = unsafe {
        libc::poll(
            &mut fd,
            1,
            left.as_millis().clamp(1, i32::MAX as u128) as i32,
        )
    };
    if n <= 0 || fd.revents & (libc::POLLERR | libc::POLLNVAL) != 0 {
        return Err("Installer handoff did not close".into());
    }
    let mut byte = [0u8; 1];
    if r.read(&mut byte)
        .map_err(|_| "Installer handoff read failed")?
        != 0
    {
        return Err("Unexpected installer handoff bytes".into());
    }
    Ok(())
}
pub fn accept<R: Read + AsRawFd, W: Write + AsRawFd>(
    input: &mut R,
    output: &mut W,
    timeout: Duration,
    validate: impl FnOnce(&Plan) -> Result<(), String>,
) -> Result<Plan, String> {
    let end = Instant::now() + timeout;
    let mut magic = [0u8; 8];
    let mut len = [0u8; 4];
    read_before(input, &mut magic, end)?;
    read_before(input, &mut len, end)?;
    let len = u32::from_be_bytes(len) as usize;
    if &magic != MAGIC || len == 0 || len > MAX_PLAN {
        return Err("Invalid or oversized installer handoff".into());
    }
    let mut raw = vec![0; len];
    read_before(input, &mut raw, end)?;
    let plan: Plan = serde_json::from_slice(&raw).map_err(|_| "Invalid installer plan")?;
    plan.validate()?;
    // Before acknowledging, check the actual immediate old-process parent.
    if unsafe { libc::getppid() } as u32 != plan.parent_pid {
        return Err("Installer parent is not the spawning process".into());
    }
    validate(&plan)?;
    write_before(output, plan.nonce.as_bytes(), end)?;
    let mut decision = [0u8; 64];
    read_before(input, &mut decision, end)?;
    if decision != plan.nonce.as_bytes() {
        return Err("Installer not explicitly confirmed".into());
    }
    eof_before(input, end)?;
    while Instant::now() < end {
        let result = unsafe { libc::kill(plan.parent_pid as i32, 0) };
        if result != 0 && std::io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH) {
            return Ok(plan);
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    Err("Old application is still running; no replacement".into())
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        os::unix::net::{UnixListener, UnixStream},
        path::PathBuf,
        process::{Command, Stdio},
    };
    fn fixture() -> PathBuf {
        let p = PathBuf::from(std::env::var_os("FLUTTER_HANDOFF_FIXTURE").unwrap());
        assert!(p.starts_with(std::fs::canonicalize("/tmp").unwrap()));
        p
    }
    fn plan(path: &str) -> Plan {
        Plan {
            parent_pid: std::process::id(),
            nonce: "42".repeat(32),
            old_version: "0.5.0".into(),
            new_version: "0.6.0".into(),
            profile: path.into(),
            installed_leaf: "MooTool Next Flutter.app".into(),
            helper_sha: "01".repeat(32),
            cache_leaf: "verified-fixture".into(),
            envelope: "synthetic manifest".into(),
        }
    }
    #[test]
    fn malformed_and_uncommitted_pipe_refused() {
        let mut p = plan("/tmp/fixture");
        p.new_version = "0.4.0".into();
        assert!(p.validate().is_err());
        let (mut parent, mut helper) = UnixStream::pair().unwrap();
        let mut output = helper.try_clone().unwrap();
        parent.write_all(MAGIC).unwrap();
        parent.write_all(&u32::MAX.to_be_bytes()).unwrap();
        assert!(
            accept(
                &mut helper,
                &mut output,
                Duration::from_secs(1),
                |_| panic!("Must refuse invalid frame")
            )
            .is_err()
        );
    }
    #[test]
    #[ignore = "Internal actual parent exit fixture"]
    fn real_helper_fixture() {
        let path = fixture();
        let mut pipe = UnixStream::connect(path.join("pipe")).unwrap();
        let mut output = pipe.try_clone().unwrap();
        let result = accept(&mut pipe, &mut output, Duration::from_secs(5), |p| {
            if p.envelope == "synthetic manifest" {
                Ok(())
            } else {
                Err("Wrong fixture".into())
            }
        });
        std::fs::write(
            path.join("result"),
            if result.is_ok() {
                b"accepted"
            } else {
                b"rejected"
            },
        )
        .unwrap();
    }
    #[test]
    #[ignore = "Internal actual parent exit fixture"]
    fn real_parent_fixture() {
        let path = fixture();
        let listener = UnixListener::bind(path.join("pipe")).unwrap();
        let child = Command::new(std::env::current_exe().unwrap())
            .args([
                "--ignored",
                "--exact",
                "update_handoff::tests::real_helper_fixture",
            ])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let (mut pipe, _) = listener.accept().unwrap();
        let p = plan(path.to_str().unwrap());
        let data = serde_json::to_vec(&p).unwrap();
        pipe.write_all(MAGIC).unwrap();
        pipe.write_all(&(data.len() as u32).to_be_bytes()).unwrap();
        pipe.write_all(&data).unwrap();
        let mut ack = [0u8; 64];
        read_before(&mut pipe, &mut ack, Instant::now() + Duration::from_secs(2)).unwrap();
        assert_eq!(ack, p.nonce.as_bytes());
        if std::env::var("FLUTTER_HANDOFF_COMMIT").unwrap() == "yes" {
            pipe.write_all(p.nonce.as_bytes()).unwrap();
        }
        pipe.shutdown(std::net::Shutdown::Write).unwrap();
        drop(child);
    }
    #[test]
    fn real_parent_disappears_and_explicit_commit_required() {
        for commit in [false, true] {
            let temp = tempfile::Builder::new()
                .prefix("flutter-handoff-")
                .tempdir_in("/tmp")
                .unwrap();
            let path = std::fs::canonicalize(temp.path()).unwrap();
            let mut parent = Command::new(std::env::current_exe().unwrap())
                .args([
                    "--ignored",
                    "--exact",
                    "update_handoff::tests::real_parent_fixture",
                ])
                .env("FLUTTER_HANDOFF_FIXTURE", &path)
                .env("FLUTTER_HANDOFF_COMMIT", if commit { "yes" } else { "no" })
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .unwrap();
            let end = Instant::now() + Duration::from_secs(5);
            loop {
                if let Some(status) = parent.try_wait().unwrap() {
                    assert!(status.success());
                    break;
                }
                if Instant::now() > end {
                    let _ = super::super::update_readiness::stop_failed(&mut parent);
                    panic!("Fixture parent stalled");
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            while !path.join("result").exists() && Instant::now() < end {
                std::thread::sleep(Duration::from_millis(25));
            }
            assert_eq!(
                std::fs::read(path.join("result")).unwrap(),
                if commit { b"accepted" } else { b"rejected" }
            );
        }
    }
}
