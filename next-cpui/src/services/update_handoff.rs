//! Private old-process handoff. The helper cannot exchange any file merely
//! because its pipe closes: it first requires an explicit commit token and
//! must then observe the exact spawning process disappear. Unwired.
#![allow(dead_code)]
use serde::{Deserialize, Serialize};
use std::{
    io::{Read, Write},
    os::fd::AsRawFd,
    process::{Child, ChildStdin, Command, Stdio},
    time::{Duration, Instant},
};
const MAX_PLAN: usize = 256 * 1024;
const MAGIC: &[u8; 8] = b"CPUIUP01";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Plan {
    pub parent_pid: u32,
    pub nonce: String,
    pub old_version: String,
    pub new_version: String,
    pub profile: String,
    pub installed_leaf: String,
    pub helper_sha: String,
    // Original signed envelope bytes; helper must independently reverify
    // signature, lifetime, asset identity, size, hash and local high-water.
    pub envelope: Vec<u8>,
}
impl Plan {
    pub fn new(
        old_version: &str,
        new_version: &str,
        profile: String,
        installed_leaf: String,
        helper_sha: String,
        envelope: Vec<u8>,
    ) -> Result<Self, String> {
        let mut nonce = [0u8; 32];
        getrandom::fill(&mut nonce).map_err(|_| "Cannot create handoff nonce")?;
        let p = Self {
            parent_pid: std::process::id(),
            nonce: hex::encode(nonce),
            old_version: old_version.into(),
            new_version: new_version.into(),
            profile,
            installed_leaf,
            helper_sha,
            envelope,
        };
        p.validate()?;
        Ok(p)
    }
    fn validate(&self) -> Result<(), String> {
        use super::update::Version;
        if self.parent_pid < 2
            || self.parent_pid > i32::MAX as u32
            || self.nonce.len() != 64
            || !self
                .nonce
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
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
            || self.envelope.is_empty()
            || self.envelope.len() > 32 * 1024
        {
            return Err("Invalid installer handoff".into());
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
pub struct ParentHandoff {
    child: Child,
    stdin: Option<ChildStdin>,
    nonce: String,
    committed: bool,
}
impl ParentHandoff {
    // Caller builds the fixed, verified OLD helper command. This function
    // is not exported as a user-facing installer invocation.
    pub fn start(mut command: Command, plan: &Plan, timeout: Duration) -> Result<Self, String> {
        plan.validate()?;
        if plan.parent_pid != std::process::id() {
            return Err("Wrong handoff parent".into());
        }
        let payload = serde_json::to_vec(plan).map_err(|_| "Cannot encode installer plan")?;
        if payload.len() > MAX_PLAN {
            return Err("Installer plan exceeds bound".into());
        }
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "Cannot start old-version helper")?;
        let result = (|| {
            let mut input = child.stdin.take().ok_or("Missing helper pipe")?;
            let mut output = child
                .stdout
                .take()
                .ok_or("Missing helper acknowledgement")?;
            let end = Instant::now() + timeout;
            write_before(&mut input, MAGIC, end)?;
            write_before(&mut input, &(payload.len() as u32).to_be_bytes(), end)?;
            write_before(&mut input, &payload, end)?;
            let mut ack = [0u8; 64];
            read_before(&mut output, &mut ack, end)?;
            if ack != plan.nonce.as_bytes() {
                return Err("Installer acknowledgement identity mismatch".into());
            }
            Ok(input)
        })();
        match result {
            Ok(input) => Ok(Self {
                child,
                stdin: Some(input),
                nonce: plan.nonce.clone(),
                committed: false,
            }),
            Err(e) => {
                let _ = super::update_readiness::stop_failed(&mut child);
                Err(e)
            }
        }
    }
    // Invoke only after the app has durably saved all documents, checked
    // active jobs, obtained explicit consent and is exiting normally.
    pub fn commit(mut self) -> Result<(), String> {
        let mut input = self
            .stdin
            .take()
            .ok_or("Installer handoff already closed")?;
        write_before(
            &mut input,
            self.nonce.as_bytes(),
            Instant::now() + Duration::from_secs(2),
        )?;
        self.committed = true;
        // EOF alone does not authorize replacement. Helper verifies the exact
        // old process is gone, and must then acquire the profile lock.
        drop(input);
        Ok(())
    }
}
impl Drop for ParentHandoff {
    fn drop(&mut self) {
        self.stdin.take();
        if !self.committed {
            let _ = super::update_readiness::stop_failed(&mut self.child);
        }
    }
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
    use std::os::unix::net::UnixStream;
    #[test]
    fn pipe_requires_confirmation_and_dead_parent() {
        for confirm in [false, true] {
            let (mut parent, mut helper) = UnixStream::pair().unwrap();
            let mut helper_out = helper.try_clone().unwrap();
            let mut p = Plan::new(
                "0.7.0",
                "0.8.0",
                "/tmp/isolated-test".into(),
                "Isolated.app".into(),
                "0".repeat(64),
                b"fixture".to_vec(),
            )
            .unwrap();
            // Here the test thread shares the helper process, so its actual
            // process parent is necessarily alive. No commit may be accepted.
            p.parent_pid = unsafe { libc::getppid() } as u32;
            let token = p.nonce.clone();
            let thread = std::thread::spawn(move || {
                accept(
                    &mut helper,
                    &mut helper_out,
                    Duration::from_millis(600),
                    |_| Ok(()),
                )
            });
            let bytes = serde_json::to_vec(&p).unwrap();
            parent.write_all(MAGIC).unwrap();
            parent
                .write_all(&(bytes.len() as u32).to_be_bytes())
                .unwrap();
            parent.write_all(&bytes).unwrap();
            let mut ack = [0u8; 64];
            read_before(
                &mut parent,
                &mut ack,
                Instant::now() + Duration::from_secs(1),
            )
            .unwrap();
            assert_eq!(ack, token.as_bytes());
            if confirm {
                parent.write_all(token.as_bytes()).unwrap();
            }
            parent.shutdown(std::net::Shutdown::Write).unwrap();
            let error = thread.join().unwrap().unwrap_err();
            if confirm {
                assert!(error.contains("still running"), "{error}");
            } else {
                assert!(error.contains("interrupted"), "{error}");
            }
        }
    }
    #[test]
    fn oversized_frame_rejected_without_allocation() {
        let (mut parent, mut helper) = UnixStream::pair().unwrap();
        let mut out = helper.try_clone().unwrap();
        parent.write_all(MAGIC).unwrap();
        parent.write_all(&u32::MAX.to_be_bytes()).unwrap();
        assert!(
            accept(&mut helper, &mut out, Duration::from_secs(1), |_| panic!(
                "must not validate"
            ))
            .is_err()
        );
    }
    fn fixture() -> std::path::PathBuf {
        let p = std::path::PathBuf::from(std::env::var_os("CPUI_HANDOFF_FIXTURE").unwrap());
        assert!(p.starts_with(std::fs::canonicalize("/tmp").unwrap()));
        p
    }
    #[test]
    #[ignore = "Internal real parent-exit fixture helper"]
    fn exit_fixture_helper() {
        let p = fixture();
        let mut stream = UnixStream::connect(p.join("pipe")).unwrap();
        let mut output = stream.try_clone().unwrap();
        let result = accept(&mut stream, &mut output, Duration::from_secs(5), |plan| {
            if plan.envelope != b"synthetic" {
                return Err("Wrong test plan".into());
            }
            Ok(())
        });
        std::fs::write(
            p.join("result"),
            if result.is_ok() {
                b"accepted"
            } else {
                b"rejected"
            },
        )
        .unwrap();
    }
    #[test]
    #[ignore = "Internal real parent-exit fixture parent"]
    fn exit_fixture_parent() {
        use std::os::unix::net::UnixListener;
        let p = fixture();
        let listener = UnixListener::bind(p.join("pipe")).unwrap();
        let child = Command::new(std::env::current_exe().unwrap())
            .args([
                "--ignored",
                "--exact",
                "services::update_handoff::tests::exit_fixture_helper",
            ])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let (mut stream, _) = listener.accept().unwrap();
        let plan = Plan::new(
            "0.7.0",
            "0.8.0",
            p.to_str().unwrap().into(),
            "Synthetic.app".into(),
            "0".repeat(64),
            b"synthetic".to_vec(),
        )
        .unwrap();
        let raw = serde_json::to_vec(&plan).unwrap();
        stream.write_all(MAGIC).unwrap();
        stream.write_all(&(raw.len() as u32).to_be_bytes()).unwrap();
        stream.write_all(&raw).unwrap();
        let mut ack = [0u8; 64];
        read_before(
            &mut stream,
            &mut ack,
            Instant::now() + Duration::from_secs(2),
        )
        .unwrap();
        assert_eq!(ack, plan.nonce.as_bytes());
        if std::env::var("CPUI_HANDOFF_COMMIT").unwrap() == "yes" {
            stream.write_all(plan.nonce.as_bytes()).unwrap();
        }
        stream.shutdown(std::net::Shutdown::Write).unwrap();
        // The enclosing real parent process exits and is reaped by the test.
        // Child is deliberately not killed: its result proves it survived and
        // checked the actual parent PID vanished, rather than mere pipe EOF.
        drop(child);
    }
    #[test]
    fn real_parent_exits_and_only_explicit_commit_is_accepted() {
        for commit in [false, true] {
            let t = tempfile::Builder::new()
                .prefix("cpui-handoff-")
                .tempdir_in("/tmp")
                .unwrap();
            let path = std::fs::canonicalize(t.path()).unwrap();
            let mut wrapper = Command::new(std::env::current_exe().unwrap())
                .args([
                    "--ignored",
                    "--exact",
                    "services::update_handoff::tests::exit_fixture_parent",
                ])
                .env("CPUI_HANDOFF_FIXTURE", &path)
                .env("CPUI_HANDOFF_COMMIT", if commit { "yes" } else { "no" })
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .unwrap();
            let deadline = Instant::now() + Duration::from_secs(5);
            loop {
                if let Some(status) = wrapper.try_wait().unwrap() {
                    assert!(status.success());
                    break;
                }
                if Instant::now() > deadline {
                    let _ = super::super::update_readiness::stop_failed(&mut wrapper);
                    panic!("Fixture parent stalled");
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            while !path.join("result").exists() && Instant::now() < deadline {
                std::thread::sleep(Duration::from_millis(25));
            }
            let result = std::fs::read(path.join("result")).unwrap();
            assert_eq!(result, if commit { b"accepted" } else { b"rejected" });
        }
    }
    #[test]
    fn invalid_plans_rejected() {
        assert!(
            Plan::new(
                "0.8.0",
                "0.7.0",
                "/tmp/test".into(),
                "Isolated.app".into(),
                "0".repeat(64),
                vec![1]
            )
            .is_err()
        );
        assert!(
            Plan::new(
                "0.7.0",
                "0.8.0",
                "relative".into(),
                "Isolated.app".into(),
                "0".repeat(64),
                vec![1]
            )
            .is_err()
        );
        let mut p = Plan::new(
            "0.7.0",
            "0.8.0",
            "/tmp/test".into(),
            "Isolated.app".into(),
            "0".repeat(64),
            vec![1],
        )
        .unwrap();
        p.nonce = "bad".into();
        assert!(p.validate().is_err());
    }
}
