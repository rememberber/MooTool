//! Explicit local program review. Resource controls are not a security sandbox.
use super::{
    files,
    task::{Cancel, Progress},
};
use sha2::{Digest, Sha256};
use std::{
    io::Read,
    path::{Path, PathBuf},
};
pub fn supported() -> bool {
    cfg!(any(target_os = "macos", target_os = "linux"))
}
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Plan {
    selected: PathBuf,
    pub executable: PathBuf,
    pub arguments: Vec<String>,
    pub sha256: String,
    identity: files::Identity,
}
fn args(raw: &str) -> Result<Vec<String>, String> {
    if raw.len() > 16384 {
        return Err("Arguments exceed 16 KiB".into());
    }
    let v: Vec<String> =
        serde_json::from_str(raw).map_err(|_| "Use a JSON array of literal strings")?;
    if v.len() > 32 || v.iter().any(|s| s.len() > 4096 || s.contains('\0')) {
        return Err("At most 32 arguments, 4 KiB each, no NUL".into());
    }
    Ok(v)
}
impl Plan {
    pub fn matches(&self, path: &Path, raw: &str) -> bool {
        self.selected == path && args(raw).is_ok_and(|v| v == self.arguments)
    }
}
fn fingerprint(path: &Path, cancel: &Cancel) -> Result<(files::Identity, String), String> {
    let mut f = files::open_regular(path)?;
    let before = files::identity(&f)?;
    if before.size == 0 || before.size > 128 * 1024 * 1024 {
        return Err("Choose an executable up to 128 MiB".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = f
            .metadata()
            .map_err(|_| "Cannot read permissions")?
            .permissions()
            .mode();
        if mode & 0o111 == 0 || mode & 0o6000 != 0 {
            return Err("Executable must not have setuid/setgid bits".into());
        }
    }
    let mut digest = Sha256::new();
    let mut b = [0u8; 65536];
    let mut len = 0u64;
    loop {
        cancel.check()?;
        let n = f.read(&mut b).map_err(|_| "Executable read failed")?;
        if n == 0 {
            break;
        }
        len += n as u64;
        if len > before.size {
            return Err("Executable changed".into());
        }
        digest.update(&b[..n]);
    }
    if len != before.size || files::identity(&f)? != before {
        return Err("Executable changed".into());
    }
    Ok((before, hex::encode(digest.finalize())))
}
pub fn prepare(path: &Path, raw: &str, cancel: Cancel) -> Result<Plan, String> {
    if !supported() || !path.is_absolute() {
        return Err("Choose an executable on a supported platform".into());
    }
    let executable = std::fs::canonicalize(path).map_err(|_| "Cannot resolve executable")?;
    let arguments = args(raw)?;
    let (identity, sha256) = fingerprint(&executable, &cancel)?;
    Ok(Plan {
        selected: path.to_path_buf(),
        executable,
        arguments,
        sha256,
        identity,
    })
}
#[cfg(not(any(target_os = "macos", target_os = "linux")))]
pub fn execute(_: Plan, _: Cancel, _: Progress) -> Result<String, String> {
    Err("Runtime disabled on this platform".into())
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
mod unix {
    use super::*;
    use std::{
        io::{Seek, SeekFrom},
        os::unix::process::CommandExt,
        process::{Child, Command, Stdio},
        time::{Duration, Instant},
    };
    struct Running(Option<Child>);
    impl Running {
        fn finish(&mut self) -> Result<std::process::ExitStatus, String> {
            let child = self.0.as_mut().ok_or("Child unavailable")?;
            // The group belongs only to this unreaped child. Stop remaining
            // group members before reaping, avoiding a reused group identifier.
            unsafe {
                libc::kill(-(child.id() as libc::pid_t), libc::SIGKILL);
            }
            let status = child.wait().map_err(|_| "Cannot reap child")?;
            self.0 = None;
            Ok(status)
        }
    }
    impl Drop for Running {
        fn drop(&mut self) {
            if self.0.is_some() {
                let _ = self.finish();
            }
        }
    }
    fn has_exit(pid: u32) -> Result<bool, String> {
        let mut info = std::mem::MaybeUninit::<libc::siginfo_t>::zeroed();
        // Observe our own child without reaping it, preserving its group ID.
        let n = unsafe {
            libc::waitid(
                libc::P_PID,
                pid as libc::id_t,
                info.as_mut_ptr(),
                libc::WEXITED | libc::WNOHANG | libc::WNOWAIT,
            )
        };
        if n == 0 {
            return Ok(unsafe { info.assume_init().si_pid() } != 0);
        }
        if std::io::Error::last_os_error().kind() == std::io::ErrorKind::Interrupted {
            return Ok(false);
        }
        Err("Cannot observe child".into())
    }
    pub(crate) fn run(
        plan: Plan,
        cancel: Cancel,
        progress: Progress,
        timeout: Duration,
    ) -> Result<String, String> {
        cancel.check()?;
        let executable =
            std::fs::canonicalize(&plan.selected).map_err(|_| "Selected executable changed")?;
        if executable != plan.executable
            || fingerprint(&executable, &cancel)? != (plan.identity, plan.sha256)
        {
            return Err("Executable changed; prepare again".into());
        }
        let scratch = tempfile::tempdir().map_err(|_| "Cannot create private scratch")?;
        let mut output = tempfile::tempfile().map_err(|_| "Cannot create bounded output")?;
        let out = output.try_clone().map_err(|_| "Cannot duplicate output")?;
        let err = output.try_clone().map_err(|_| "Cannot duplicate output")?;
        let mut cmd = Command::new(executable);
        cmd.args(plan.arguments)
            .env_clear()
            .env("HOME", scratch.path())
            .env("TMPDIR", scratch.path())
            .env("PATH", "/usr/bin:/bin")
            .env("LANG", "C")
            .current_dir(scratch.path())
            .stdin(Stdio::null())
            .stdout(Stdio::from(out))
            .stderr(Stdio::from(err))
            .process_group(0);
        // Only async-signal-safe setrlimit calls in the pre-exec callback.
        unsafe {
            cmd.pre_exec(|| {
                for (resource, limit) in [
                    (libc::RLIMIT_CPU as libc::c_int, 25u64),
                    (libc::RLIMIT_FSIZE as libc::c_int, 2 * 1024 * 1024),
                    (libc::RLIMIT_CORE as libc::c_int, 0),
                ] {
                    let bound = libc::rlimit {
                        rlim_cur: limit as libc::rlim_t,
                        rlim_max: limit as libc::rlim_t,
                    };
                    if libc::setrlimit(resource as _, &bound) != 0 {
                        return Err(std::io::Error::last_os_error());
                    }
                }
                Ok(())
            });
        }
        cancel.check()?;
        let mut running = Running(Some(
            cmd.spawn()
                .map_err(|_| "Cannot launch reviewed executable")?,
        ));
        let start = Instant::now();
        let mut missing = 0;
        loop {
            cancel.check()?;
            if start.elapsed() >= timeout {
                return Err("Runtime timed out; group stopped".into());
            }
            if output
                .metadata()
                .map(|m| m.len() > 512 * 1024)
                .unwrap_or(true)
            {
                return Err("Output exceeds 512 KiB; group stopped".into());
            }
            let child = running.0.as_ref().ok_or("Child unavailable")?;
            if has_exit(child.id())? {
                break;
            }
            match crate::services::pdf_worker::resident_bytes(child) {
                Some(n) if n > 512 * 1024 * 1024 => {
                    return Err("Memory monitoring threshold exceeded".into());
                }
                Some(_) => missing = 0,
                None => {
                    missing += 1;
                    if missing > 20 {
                        return Err("Cannot monitor child memory".into());
                    }
                }
            }
            progress
                .set((start.elapsed().as_secs() * 100 / timeout.as_secs().max(1)).min(99) as usize);
            std::thread::sleep(Duration::from_millis(25));
        }
        let status = running.finish()?;
        cancel.check()?;
        output
            .seek(SeekFrom::Start(0))
            .map_err(|_| "Cannot rewind output")?;
        let mut bytes = Vec::new();
        output
            .take(512 * 1024 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "Cannot read output")?;
        if bytes.len() > 512 * 1024 {
            return Err("Output exceeds 512 KiB".into());
        }
        progress.set(100);
        Ok(format!(
            "Exit: {} · {} ms\n\n{}",
            status
                .code()
                .map(|v| v.to_string())
                .unwrap_or_else(|| "signal".into()),
            start.elapsed().as_millis(),
            String::from_utf8_lossy(&bytes)
        ))
    }
}
#[cfg(any(target_os = "macos", target_os = "linux"))]
pub fn execute(plan: Plan, cancel: Cancel, progress: Progress) -> Result<String, String> {
    unix::run(plan, cancel, progress, std::time::Duration::from_secs(30))
}
#[cfg(all(test, any(target_os = "macos", target_os = "linux")))]
mod tests {
    use super::*;
    #[test]
    fn explicit_review_literal_execution_and_cancellation() {
        let c = Cancel::default();
        let p = prepare(
            Path::new("/bin/echo"),
            r#"["literal; no shell","中文"]"#,
            c.clone(),
        )
        .unwrap();
        assert!(p.matches(Path::new("/bin/echo"), r#"["literal; no shell","中文"]"#));
        assert!(!p.matches(Path::new("/bin/echo"), "[]"));
        assert!(
            execute(p, c.clone(), Progress::default())
                .unwrap()
                .contains("literal; no shell 中文")
        );
        assert!(prepare(Path::new("/bin/echo"), "not JSON", c.clone()).is_err());
        let p = prepare(Path::new("/bin/sleep"), r#"["30"]"#, c.clone()).unwrap();
        assert!(
            unix::run(
                p,
                c.clone(),
                Progress::default(),
                std::time::Duration::from_millis(80)
            )
            .is_err()
        );
        let p = prepare(Path::new("/bin/echo"), "[]", c.clone()).unwrap();
        c.request();
        assert!(execute(p, c, Progress::default()).is_err());
    }
}

#[cfg(all(test, any(target_os = "macos", target_os = "linux")))]
mod safety_tests {
    use super::*;
    use std::{
        os::unix::fs::PermissionsExt,
        time::{Duration, Instant},
    };
    #[test]
    fn stale_executable_output_bounds_minimal_environment_and_live_cancel() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("synthetic-executable");
        std::fs::write(&path, b"synthetic marker A").unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700)).unwrap();
        let plan = prepare(&path, "[]", Cancel::default()).unwrap();
        std::fs::write(&path, b"synthetic marker B longer").unwrap();
        assert!(
            execute(plan, Cancel::default(), Progress::default())
                .unwrap_err()
                .contains("changed")
        );
        let plan = prepare(
            Path::new("/usr/bin/yes"),
            r#"["synthetic"]"#,
            Cancel::default(),
        )
        .unwrap();
        assert!(execute(plan, Cancel::default(), Progress::default()).is_err());
        let plan = prepare(Path::new("/usr/bin/env"), "[]", Cancel::default()).unwrap();
        let result = execute(plan, Cancel::default(), Progress::default()).unwrap();
        assert!(result.contains("PATH=/usr/bin:/bin"));
        assert!(
            !result.contains("HTTP_PROXY=")
                && !result.contains("HTTPS_PROXY=")
                && !result.contains("SSH_AUTH_SOCK=")
        );
        let signal = Cancel::default();
        let sender = signal.clone();
        let plan = prepare(Path::new("/bin/sleep"), r#"["30"]"#, signal.clone()).unwrap();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(100));
            sender.request();
        });
        let start = Instant::now();
        assert_eq!(
            execute(plan, signal, Progress::default()).unwrap_err(),
            "Cancelled"
        );
        assert!(start.elapsed() < Duration::from_secs(3));
    }
}
