//! Same-volume atomic exchange journal. This module must remain unreachable
//! from the UI until the external helper, process readiness and profile
//! recovery gates are implemented. Tests exercise only disposable fixtures.
#![allow(dead_code)]
#[cfg(unix)]
pub(super) mod unix {
    use serde::{Deserialize, Serialize};
    use std::{
        ffi::CString,
        fs::{self, File},
        os::unix::{ffi::OsStrExt, fs::MetadataExt},
        path::{Path, PathBuf},
    };
    const JOURNAL: &str = "installation.json";
    const STAGED: &str = "MooTool Next CPUI.app";
    const PREFIX: &str = ".mootool-cpui-candidate-";

    #[derive(Clone, Copy, Debug, Serialize, Deserialize, Eq, PartialEq)]
    struct Identity {
        dev: u64,
        ino: u64,
    }
    fn identity(path: &Path) -> Result<Identity, String> {
        let m = fs::symlink_metadata(path).map_err(|_| "Application identity unavailable")?;
        if !m.is_dir() || m.file_type().is_symlink() || m.uid() != unsafe { libc::geteuid() } {
            return Err("Application path is not an owned regular directory".into());
        }
        Ok(Identity {
            dev: m.dev(),
            ino: m.ino(),
        })
    }
    fn sync_dir(path: &Path) -> Result<(), String> {
        File::open(path)
            .and_then(|f| f.sync_all())
            .map_err(|_| "Cannot flush transaction directory".into())
    }
    fn canonical_dir(path: &Path) -> Result<PathBuf, String> {
        identity(path)?;
        let canonical =
            fs::canonicalize(path).map_err(|_| "Cannot resolve transaction directory")?;
        if canonical != path {
            return Err("Transaction path is not canonical".into());
        }
        Ok(canonical)
    }
    pub(in crate::services) fn exchange(a: &Path, b: &Path) -> Result<(), String> {
        let a = CString::new(a.as_os_str().as_bytes()).map_err(|_| "Invalid installation path")?;
        let b = CString::new(b.as_os_str().as_bytes()).map_err(|_| "Invalid staging path")?;
        #[cfg(target_os = "macos")]
        let result = unsafe {
            libc::renameatx_np(
                libc::AT_FDCWD,
                a.as_ptr(),
                libc::AT_FDCWD,
                b.as_ptr(),
                libc::RENAME_SWAP,
            )
        };
        #[cfg(target_os = "linux")]
        let result = unsafe {
            libc::syscall(
                libc::SYS_renameat2,
                libc::AT_FDCWD,
                a.as_ptr(),
                libc::AT_FDCWD,
                b.as_ptr(),
                libc::RENAME_EXCHANGE,
            )
        };
        #[cfg(not(any(target_os = "macos", target_os = "linux")))]
        let result = -1;
        if result != 0 {
            return Err("Atomic exchange not available on this installation filesystem; use manual installation".into());
        }
        Ok(())
    }

    #[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
    #[serde(rename_all = "snake_case")]
    enum Phase {
        Prepared,
        Exchanged,
        Healthy,
        RolledBack,
    }
    #[derive(Clone, Debug, Serialize, Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Journal {
        schema: u32,
        installed_leaf: String,
        before: Identity,
        after: Identity,
        phase: Phase,
        updated_at: i64,
    }
    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    pub enum Direction {
        Original,
        Replaced,
    }
    pub struct Transaction {
        stage: PathBuf,
        installed: PathBuf,
        journal: Journal,
    }
    impl Transaction {
        pub fn adopt(stage: tempfile::TempDir, installed: &Path) -> Result<Self, String> {
            let stage_path = canonical_dir(stage.path())?;
            if fs::symlink_metadata(&stage_path)
                .map_err(|_| "Cannot inspect stage")?
                .mode()
                & 0o077
                != 0
            {
                return Err("Transaction stage is not private".into());
            }
            let parent = canonical_dir(stage_path.parent().ok_or("Missing transaction parent")?)?;
            let leaf = installed
                .file_name()
                .and_then(|x| x.to_str())
                .ok_or("Invalid installed application filename")?;
            if installed.parent() != Some(&parent)
                || !leaf.ends_with(".app")
                || leaf.len() > 160
                || !stage_path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.starts_with(PREFIX))
            {
                return Err(
                    "Install and stage must be siblings on a supported local volume".into(),
                );
            }
            let stage_id = identity(&stage_path)?;
            let before = identity(installed)?;
            let after = identity(&stage_path.join(STAGED))?;
            if before.dev != after.dev || stage_id.dev != before.dev || before == after {
                return Err("Install and candidate must be distinct on same volume".into());
            }
            let journal = Journal {
                schema: 1,
                installed_leaf: leaf.to_owned(),
                before,
                after,
                phase: Phase::Prepared,
                updated_at: chrono::Utc::now().timestamp(),
            };
            let t = Self {
                stage: stage_path,
                installed: installed.to_owned(),
                journal,
            };
            // Intent must be durable before any exchange. Keep staging after
            // successful intent; no destructor may erase a rollback copy.
            t.write()?;
            let kept = stage.keep();
            if kept != t.stage {
                return Err("Unexpected transaction staging identity".into());
            }
            Ok(t)
        }
        pub fn reopen(stage: &Path) -> Result<Self, String> {
            let stage = canonical_dir(stage)?;
            if fs::symlink_metadata(&stage)
                .map_err(|_| "Cannot inspect stage")?
                .mode()
                & 0o077
                != 0
            {
                return Err("Transaction stage is not private".into());
            }
            if !stage
                .file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with(PREFIX))
            {
                return Err("Invalid transaction stage".into());
            }
            let parent = canonical_dir(stage.parent().ok_or("Missing transaction parent")?)?;
            let metadata = super::super::files::fingerprint(&stage.join(JOURNAL))?;
            if metadata.size > 8192 {
                return Err("Transaction journal exceeds bounds".into());
            }
            let raw = super::super::super::store::read_bounded(&stage.join(JOURNAL), 8192)
                .map_err(|_| "Cannot read journal")?;
            let journal: Journal =
                serde_json::from_slice(&raw).map_err(|_| "Invalid transaction journal")?;
            let leaf = Path::new(&journal.installed_leaf);
            if journal.schema != 1
                || leaf.components().count() != 1
                || !journal.installed_leaf.ends_with(".app")
                || journal.installed_leaf.len() > 160
                || journal.before == journal.after
                || journal.before.dev != journal.after.dev
            {
                return Err("Invalid transaction identity".into());
            }
            let installed = parent.join(leaf);
            let t = Self {
                stage,
                installed,
                journal,
            };
            t.direction()?;
            Ok(t)
        }
        fn write(&self) -> Result<(), String> {
            let data = serde_json::to_vec(&self.journal).map_err(|_| "Cannot encode journal")?;
            super::super::super::store::atomic(&self.stage.join(JOURNAL), &data)
                .map_err(|_| "Cannot persist transaction intent")?;
            sync_dir(&self.stage)?;
            sync_dir(self.stage.parent().ok_or("Missing transaction parent")?)
        }
        pub fn direction(&self) -> Result<Direction, String> {
            let a = identity(&self.installed)?;
            let b = identity(&self.stage.join(STAGED))?;
            if a == self.journal.before && b == self.journal.after {
                Ok(Direction::Original)
            } else if a == self.journal.after && b == self.journal.before {
                Ok(Direction::Replaced)
            } else {
                Err("Application or rollback identity changed; leave both untouched".into())
            }
        }
        fn mark(&mut self, phase: Phase) -> Result<(), String> {
            self.journal.phase = phase;
            self.journal.updated_at = chrono::Utc::now().timestamp();
            self.write()
        }
        pub fn replace(&mut self) -> Result<(), String> {
            if self.journal.phase != Phase::Prepared || self.direction()? != Direction::Original {
                return Err("Transaction is not prepared".into());
            }
            exchange(&self.installed, &self.stage.join(STAGED))?;
            // A crash or fsync failure here is recoverable by directory inode
            // identities, not by guessing whether the last journal write ran.
            if self.direction()? != Direction::Replaced {
                return Err("Exchange identity mismatch".into());
            }
            self.mark(Phase::Exchanged)
        }
        pub fn rollback(&mut self) -> Result<(), String> {
            if self.journal.phase == Phase::Healthy {
                return Err("Healthy installation is not eligible for automatic rollback".into());
            }
            if self.direction()? == Direction::Replaced {
                exchange(&self.installed, &self.stage.join(STAGED))?;
            }
            if self.direction()? != Direction::Original {
                return Err("Rollback identity mismatch".into());
            }
            self.mark(Phase::RolledBack)
        }
        /// Only the future helper may call this after its child proves
        /// readiness. Do not delete the previous app here.
        pub fn commit_after_readiness(&mut self) -> Result<(), String> {
            if self.direction()? != Direction::Replaced {
                return Err("Cannot commit unreplaced transaction".into());
            }
            // The outer durable accepted decision can be recovered after one
            // inner phase has already been committed.
            if self.journal.phase == Phase::Healthy {
                return Ok(());
            }
            if self.journal.phase != Phase::Exchanged {
                return Err("Cannot commit unexchanged transaction".into());
            }
            self.mark(Phase::Healthy)
        }
        pub fn stage(&self) -> &Path {
            &self.stage
        }
        pub fn installed(&self) -> &Path {
            &self.installed
        }
    }
    #[cfg(target_os = "macos")]
    #[derive(Serialize, Deserialize, PartialEq, Eq)]
    #[serde(deny_unknown_fields)]
    struct Retirement {
        schema: u32,
        before: Identity,
        after: Identity,
        stage: Identity,
    }
    #[cfg(target_os = "macos")]
    fn bounded_owned_tree(
        path: &Path,
        depth: usize,
        entries: &mut usize,
        bytes: &mut u64,
    ) -> Result<(), String> {
        if depth > 16 {
            return Err("Old app tree exceeds cleanup depth".into());
        }
        let m = fs::symlink_metadata(path).map_err(|_| "Old app entry unavailable")?;
        *entries += 1;
        if *entries > 4096 || m.uid() != unsafe { libc::geteuid() } || m.file_type().is_symlink() {
            return Err("Old app tree is not a bounded owned tree".into());
        }
        if m.is_dir() {
            for e in fs::read_dir(path).map_err(|_| "Cannot list old app tree")? {
                bounded_owned_tree(
                    &e.map_err(|_| "Cannot inspect old app entry")?.path(),
                    depth + 1,
                    entries,
                    bytes,
                )?;
            }
        } else if m.is_file() && m.nlink() == 1 {
            *bytes = bytes.checked_add(m.len()).ok_or("Cleanup byte overflow")?;
            if *bytes > 512 * 1024 * 1024 {
                return Err("Old app exceeds cleanup limit".into());
            }
        } else {
            return Err("Old app contains linked or special entries".into());
        }
        Ok(())
    }
    /// Caller must verify outer Complete and retention. Only the archived old
    /// .app is disposable; the previous profile and journals are retained.
    #[cfg(target_os = "macos")]
    pub fn retire_confirmed_app(stage: &Path, installed: &Path) -> Result<bool, String> {
        let stage = canonical_dir(stage)?;
        let stage_id = identity(&stage)?;
        if stage.parent() != installed.parent()
            || fs::symlink_metadata(&stage)
                .map_err(|_| "Cannot inspect stage")?
                .mode()
                & 0o077
                != 0
            || !stage
                .file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with(PREFIX))
        {
            return Err("Unsafe retired app stage".into());
        }
        let raw = super::super::super::store::read_bounded(&stage.join(JOURNAL), 8192)
            .map_err(|_| "Cannot read retirement journal")?;
        let j: Journal = serde_json::from_slice(&raw).map_err(|_| "Invalid retirement journal")?;
        if j.schema != 1
            || j.phase != Phase::Healthy
            || installed.file_name().and_then(|n| n.to_str()) != Some(j.installed_leaf.as_str())
            || identity(installed)? != j.after
            || j.before == j.after
            || stage_id.dev != j.before.dev
        {
            return Err("Old app not confirmed for this installation".into());
        }
        let marker = stage.join("old-app-retirement.json");
        let expected = Retirement {
            schema: 1,
            before: j.before,
            after: j.after,
            stage: stage_id,
        };
        let prior = match fs::symlink_metadata(&marker) {
            Ok(_) => {
                let raw = super::super::super::store::read_bounded(&marker, 8192)
                    .map_err(|_| "Invalid old app retirement marker")?;
                let value: Retirement =
                    serde_json::from_slice(&raw).map_err(|_| "Invalid retirement marker")?;
                if value != expected {
                    return Err("Retirement marker changed".into());
                }
                true
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => false,
            Err(_) => return Err("Cannot inspect retirement marker".into()),
        };
        let old = stage.join(STAGED);
        match fs::symlink_metadata(&old) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound && prior => return Ok(false),
            Err(_) => return Err("Old app unavailable; no cleanup".into()),
            Ok(_) => {}
        }
        if identity(&old)? != j.before {
            return Err("Old app identity changed".into());
        }
        bounded_owned_tree(&old, 0, &mut 0, &mut 0)?;
        if !prior {
            super::super::super::store::atomic(
                &marker,
                &serde_json::to_vec(&expected).map_err(|_| "Cannot encode retirement marker")?,
            )
            .map_err(|_| "Cannot persist retirement intent")?;
            sync_dir(&stage)?;
        }
        if identity(&old)? != j.before || identity(installed)? != j.after {
            return Err("App identity changed before cleanup".into());
        }
        fs::remove_dir_all(&old).map_err(|_| "Cannot remove confirmed previous app")?;
        sync_dir(&stage)?;
        Ok(true)
    }
    #[cfg(test)]
    mod tests {
        use super::*;
        fn make() -> (tempfile::TempDir, Transaction) {
            let root = tempfile::tempdir().unwrap();
            let parent = fs::canonicalize(root.path()).unwrap();
            let old = parent.join("Isolated.app");
            fs::create_dir(&old).unwrap();
            fs::write(old.join("identity"), b"old").unwrap();
            use std::os::unix::fs::PermissionsExt;
            let stage = tempfile::Builder::new()
                .prefix(PREFIX)
                .permissions(fs::Permissions::from_mode(0o700))
                .tempdir_in(parent)
                .unwrap();
            fs::create_dir(stage.path().join(STAGED)).unwrap();
            fs::write(stage.path().join(STAGED).join("identity"), b"new").unwrap();
            let t = Transaction::adopt(stage, &old).unwrap();
            (root, t)
        }
        #[test]
        fn exchange_rollback_and_crash_before_phase_write() {
            let (_root, t) = make();
            // Simulate a process death between atomic exchange and phase write.
            exchange(t.installed(), &t.stage().join(STAGED)).unwrap();
            let stage = t.stage().to_owned();
            drop(t);
            let mut restored = Transaction::reopen(&stage).unwrap();
            assert_eq!(restored.direction().unwrap(), Direction::Replaced);
            assert_eq!(
                fs::read(restored.installed().join("identity")).unwrap(),
                b"new"
            );
            restored.rollback().unwrap();
            assert_eq!(
                fs::read(restored.installed().join("identity")).unwrap(),
                b"old"
            );
            assert_eq!(
                fs::read(restored.stage().join(STAGED).join("identity")).unwrap(),
                b"new"
            );
            assert_eq!(restored.direction().unwrap(), Direction::Original);
        }
        #[test]
        fn commit_preserves_old_and_refuses_rollback() {
            let (_root, mut t) = make();
            t.replace().unwrap();
            t.commit_after_readiness().unwrap();
            let stage = t.stage().to_owned();
            drop(t);
            let mut t = Transaction::reopen(&stage).unwrap();
            assert_eq!(fs::read(t.installed().join("identity")).unwrap(), b"new");
            assert_eq!(
                fs::read(t.stage().join(STAGED).join("identity")).unwrap(),
                b"old"
            );
            assert!(t.rollback().is_err());
        }
        #[cfg(target_os = "macos")]
        #[test]
        fn confirmed_old_app_cleanup_is_scoped_and_idempotent() {
            let (_root, mut t) = make();
            t.replace().unwrap();
            t.commit_after_readiness().unwrap();
            fs::write(t.stage().join("unrelated-recovery"), b"preserve").unwrap();
            assert!(retire_confirmed_app(t.stage(), t.installed()).unwrap());
            assert!(!t.stage().join(STAGED).exists());
            assert_eq!(fs::read(t.installed().join("identity")).unwrap(), b"new");
            assert_eq!(
                fs::read(t.stage().join("unrelated-recovery")).unwrap(),
                b"preserve"
            );
            assert!(!retire_confirmed_app(t.stage(), t.installed()).unwrap());
        }
        #[test]
        fn identity_change_is_fail_closed() {
            let (_root, mut t) = make();
            t.replace().unwrap();
            fs::rename(t.installed(), t.installed().with_extension("moved")).unwrap();
            fs::create_dir(t.installed()).unwrap();
            assert!(t.rollback().is_err());
            assert!(Transaction::reopen(t.stage()).is_err());
        }
    }
}
