//! Explicit Hosts review transaction. System paths are fixed; tests use
//! synthetic private directories. Never elevate privileges or overwrite an
//! unverified target. Protected/metadata-rich installs receive a manual bundle.
use crate::core::{compare_lines, developer};
use std::{
    fs::{self, File, Metadata, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
};

const LIMIT: usize = 128 * 1024;

pub struct Plan {
    path: PathBuf,
    before: String,
    proposed: String,
    identity: Metadata,
    pub review: String,
}
pub struct Outcome {
    pub directory: PathBuf,
    pub applied: bool,
    pub detail: String,
}

fn system_path() -> Result<PathBuf, String> {
    #[cfg(windows)]
    {
        Ok(std::env::var_os("SystemRoot")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .ok_or("SystemRoot unavailable")?
            .join("System32/drivers/etc/hosts"))
    }
    #[cfg(not(windows))]
    {
        Ok(PathBuf::from("/etc/hosts"))
    }
}
fn checked_path(path: &Path) -> Result<PathBuf, String> {
    let parent = path.parent().ok_or("Missing Hosts parent")?;
    let parent = fs::canonicalize(parent).map_err(|_| "Hosts parent unavailable")?;
    Ok(parent.join(path.file_name().ok_or("Missing Hosts filename")?))
}
fn read_file(mut file: File) -> Result<(String, Metadata), String> {
    let meta = file.metadata().map_err(|_| "Hosts metadata unavailable")?;
    if !meta.is_file() || meta.len() > LIMIT as u64 {
        return Err("Hosts must be a bounded regular file".into());
    }
    let mut bytes = Vec::new();
    (&mut file)
        .take(LIMIT as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Cannot read Hosts")?;
    if bytes.len() > LIMIT {
        return Err("Hosts exceeds 128 KiB".into());
    }
    let after = file.metadata().map_err(|_| "Cannot verify Hosts")?;
    if !same(&meta, &after) {
        return Err("Hosts changed during read".into());
    }
    Ok((
        String::from_utf8(bytes).map_err(|_| "Hosts is not UTF-8")?,
        meta,
    ))
}
fn same(a: &Metadata, b: &Metadata) -> bool {
    if a.len() != b.len() || a.modified().ok() != b.modified().ok() || !b.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        a.dev() == b.dev()
            && a.ino() == b.ino()
            && a.uid() == b.uid()
            && a.gid() == b.gid()
            && a.mode() == b.mode()
            && a.nlink() == b.nlink()
    }
    #[cfg(not(unix))]
    {
        a.created().ok() == b.created().ok()
            && a.permissions().readonly() == b.permissions().readonly()
    }
}
fn open(path: &Path) -> Result<File, String> {
    let m = fs::symlink_metadata(path).map_err(|_| "Hosts unavailable")?;
    if !m.is_file() || m.file_type().is_symlink() {
        return Err("Hosts is not a regular non-symlink file".into());
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.custom_flags(0x00200000); // FILE_FLAG_OPEN_REPARSE_POINT
    }
    options.open(path).map_err(|_| "Cannot open Hosts".into())
}
pub fn read_system() -> Result<String, String> {
    read_file(open(&checked_path(&system_path()?)?)?).map(|x| x.0)
}
pub fn prepare(proposed: &str) -> Result<Plan, String> {
    prepare_at(&system_path()?, proposed)
}
fn prepare_at(path: &Path, proposed: &str) -> Result<Plan, String> {
    if proposed.len() > LIMIT || proposed.contains('\0') {
        return Err("Draft exceeds limit or contains NUL".into());
    }
    let validation = developer::host_preview(proposed)?;
    if validation.starts_with("Mappings: 0\n") {
        return Err("Refusing an empty Hosts map".into());
    }
    let path = checked_path(path)?;
    let (before, identity) = read_file(open(&path)?)?;
    if before == proposed {
        return Err("No changes to review".into());
    }
    let review = format!("{}\n\n{}", compare_lines(&before, proposed)?, validation);
    Ok(Plan {
        path,
        before,
        proposed: proposed.to_owned(),
        identity,
        review,
    })
}
impl Plan {
    pub fn matches(&self, draft: &str) -> bool {
        self.proposed == draft
    }
    /// Called only after the UI confirms the exact frozen draft. A private copy
    /// of both the original and proposed file survives a protected-file refusal.
    pub fn confirm(self, data_dir: &Path) -> Result<Outcome, String> {
        let (current, identity) = read_file(open(&self.path)?)?;
        if current != self.before || !same(&self.identity, &identity) {
            return Err("Hosts changed; prepare a fresh review".into());
        }
        let root = fs::symlink_metadata(data_dir).map_err(|_| "Data folder unavailable")?;
        if !root.is_dir() || root.file_type().is_symlink() {
            return Err("Data folder is not a regular directory".into());
        }
        let bundle = tempfile::Builder::new()
            .prefix("hosts-review-")
            .tempdir_in(data_dir)
            .map_err(|_| "Cannot create private backup folder")?;
        for (name, bytes) in [
            ("hosts.original", self.before.as_bytes()),
            ("hosts.proposed", self.proposed.as_bytes()),
        ] {
            let mut opts = OpenOptions::new();
            opts.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                opts.mode(0o600);
            }
            let mut out = opts
                .open(bundle.path().join(name))
                .map_err(|_| "Cannot write backup")?;
            out.write_all(bytes)
                .and_then(|_| out.sync_all())
                .map_err(|_| "Cannot finish backup")?;
        }
        let directory = bundle.keep();
        let result = apply_native(&self);
        Ok(Outcome {
            directory,
            applied: result.is_ok(),
            detail: result
                .err()
                .unwrap_or_else(|| "Hosts applied atomically; original backup retained.".into()),
        })
    }
}
#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn apply_native(_: &Plan) -> Result<(), String> {
    Err("Automatic replacement unavailable on this platform; use the private proposed file with your normal administrator workflow.".into())
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
mod native {
    use super::*;
    use std::{
        ffi::CString,
        os::{
            fd::{AsRawFd, FromRawFd},
            unix::{ffi::OsStrExt, fs::MetadataExt},
        },
    };

    fn name(path: &Path) -> Result<CString, String> {
        CString::new(path.as_os_str().as_bytes()).map_err(|_| "Invalid file path".into())
    }
    fn handle(
        parent: &File,
        name: &CString,
        flags: i32,
        mode: libc::c_uint,
    ) -> Result<File, String> {
        // All target basenames are fixed or UUIDs, anchored to this opened directory.
        let fd = unsafe {
            libc::openat(
                parent.as_raw_fd(),
                name.as_ptr(),
                flags | libc::O_NOFOLLOW | libc::O_CLOEXEC | libc::O_NONBLOCK,
                mode,
            )
        };
        if fd < 0 {
            Err("Cannot safely open Hosts entry".into())
        } else {
            Ok(unsafe { File::from_raw_fd(fd) })
        }
    }
    fn remove(parent: &File, filename: &CString) -> Result<(), String> {
        if unsafe { libc::unlinkat(parent.as_raw_fd(), filename.as_ptr(), 0) } != 0 {
            Err("Could not remove verified temporary entry".into())
        } else {
            Ok(())
        }
    }
    fn swap(parent: &File, a: &CString, b: &CString) -> Result<(), String> {
        let fd = parent.as_raw_fd();
        #[cfg(target_os = "macos")]
        let rc = unsafe { libc::renameatx_np(fd, a.as_ptr(), fd, b.as_ptr(), libc::RENAME_SWAP) };
        #[cfg(target_os = "linux")]
        let rc = unsafe { libc::renameat2(fd, a.as_ptr(), fd, b.as_ptr(), libc::RENAME_EXCHANGE) };
        if rc == 0 {
            Ok(())
        } else {
            Err(
                "Filesystem does not permit atomic exchange; use the proposed file manually."
                    .into(),
            )
        }
    }
    fn plain_metadata(file: &File) -> bool {
        let fd = file.as_raw_fd();
        #[cfg(target_os = "linux")]
        let extended = unsafe { libc::flistxattr(fd, std::ptr::null_mut(), 0) };
        #[cfg(target_os = "macos")]
        let extended = unsafe { libc::flistxattr(fd, std::ptr::null_mut(), 0, 0) };
        if extended != 0 {
            return false;
        }
        #[cfg(target_os = "macos")]
        {
            use std::os::macos::fs::MetadataExt as MacMetadataExt;
            if file.metadata().map(|m| m.st_flags()).unwrap_or(u32::MAX) != 0 {
                return false;
            }
            // Refuse extended ACLs, including an uncertain ACL state.
            unsafe extern "C" {
                fn acl_get_fd_np(fd: libc::c_int, acl_type: libc::c_int) -> *mut std::ffi::c_void;
                fn acl_get_entry(
                    acl: *mut std::ffi::c_void,
                    entry_id: libc::c_int,
                    entry: *mut *mut std::ffi::c_void,
                ) -> libc::c_int;
                fn acl_free(acl: *mut std::ffi::c_void) -> libc::c_int;
            }
            let acl = unsafe { acl_get_fd_np(fd, 0x100) };
            if acl.is_null() {
                return std::io::Error::last_os_error().raw_os_error() == Some(libc::ENOENT);
            }
            let mut entry = std::ptr::null_mut();
            let result = unsafe { acl_get_entry(acl, 0, &mut entry) };
            let error = std::io::Error::last_os_error().raw_os_error();
            unsafe {
                acl_free(acl);
            }
            result == -1 && error == Some(libc::ENOENT)
        }
        #[cfg(target_os = "linux")]
        {
            true
        }
    }

    pub(super) fn apply(plan: &Plan) -> Result<(), String> {
        let dir = plan.path.parent().ok_or("Missing parent")?;
        let filename = name(Path::new(plan.path.file_name().ok_or("Missing filename")?))?;
        let mut options = OpenOptions::new();
        use std::os::unix::fs::OpenOptionsExt;
        options
            .read(true)
            .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC);
        let parent = options
            .open(dir)
            .map_err(|_| "Protected Hosts parent; use manual workflow")?;
        let pm = parent.metadata().map_err(|_| "Cannot verify parent")?;
        let uid = unsafe { libc::geteuid() };
        // No privileged process, shared-writable directory, arbitrary ACL or xattr
        // replacement. Typical system-owned Hosts requires manual administrator action.
        if uid == 0 || pm.uid() != uid || pm.mode() & 0o022 != 0 || !plain_metadata(&parent) {
            return Err("Protected or metadata-rich Hosts directory; no elevation attempted. Use the private proposed file manually.".into());
        }
        let existing = handle(&parent, &filename, libc::O_RDONLY, 0)?;
        let current = existing.metadata().map_err(|_| "Cannot verify target")?;
        if !same(&current, &plan.identity)
            || current.uid() != uid
            || current.nlink() != 1
            || current.mode() & 0o7022 != 0
            || !plain_metadata(&existing)
        {
            return Err("Hosts changed or has protected metadata; no automatic replacement".into());
        }
        if read_file(existing.try_clone().map_err(|_| "Cannot check target")?)?.0 != plan.before {
            return Err("Hosts changed; prepare a fresh review".into());
        }
        let temporary = CString::new(format!(".mootool-hosts-{}", uuid::Uuid::new_v4())).unwrap();
        let mut staged = handle(
            &parent,
            &temporary,
            libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL,
            0o600,
        )?;
        let setup = (|| -> Result<Metadata, String> {
            staged
                .write_all(plan.proposed.as_bytes())
                .and_then(|_| staged.sync_all())
                .map_err(|_| "Cannot write staged Hosts")?;
            let fd = staged.as_raw_fd();
            #[cfg(target_os = "macos")]
            let mode = (current.mode() & 0o777) as libc::mode_t;
            #[cfg(target_os = "linux")]
            let mode = current.mode() & 0o777;
            if unsafe { libc::fchown(fd, uid, current.gid()) } != 0
                || unsafe { libc::fchmod(fd, mode) } != 0
            {
                return Err("Cannot preserve ownership and mode".into());
            }
            staged.sync_all().map_err(|_| "Cannot sync staged Hosts")?;
            if !plain_metadata(&staged) {
                return Err("Staged metadata not safe".into());
            }
            staged
                .metadata()
                .map_err(|_| "Cannot verify staged Hosts".into())
        })();
        let staged_identity = match setup {
            Ok(m) => m,
            Err(e) => {
                let _ = remove(&parent, &temporary);
                return Err(e);
            }
        };
        drop(staged);
        let fresh = handle(&parent, &filename, libc::O_RDONLY, 0).and_then(read_file);
        if !fresh.is_ok_and(|(text, m)| text == plan.before && same(&plan.identity, &m)) {
            let _ = remove(&parent, &temporary);
            return Err("Hosts changed just before application; prepare fresh review".into());
        }
        if let Err(e) = swap(&parent, &temporary, &filename) {
            let _ = remove(&parent, &temporary);
            return Err(e);
        }
        // Exchange keeps the displaced inode intact. Never delete unverified
        // content. If another writer raced us, restore only if our inode still
        // occupies the destination, then leave both known files recoverable.
        let displaced = handle(&parent, &temporary, libc::O_RDONLY, 0).and_then(read_file);
        let installed = handle(&parent, &filename, libc::O_RDONLY, 0).and_then(read_file);
        let ours = installed
            .is_ok_and(|(text, meta)| text == plan.proposed && same(&meta, &staged_identity));
        if !displaced.is_ok_and(|(text, meta)| text == plan.before && same(&meta, &plan.identity))
            || !ours
        {
            if ours && swap(&parent, &temporary, &filename).is_ok() {
                return Err(format!(
                    "Concurrent change restored; staged file retained in {} as {}",
                    dir.display(),
                    temporary.to_string_lossy()
                ));
            }
            return Err(format!(
                "Concurrent change detected; inspect both files in {} (retained {}) before any further edit",
                dir.display(),
                temporary.to_string_lossy()
            ));
        }
        // Keep the verified old inode in the private backup bundle as bytes;
        // remove only the displaced entry that we independently rechecked.
        remove(&parent, &temporary)?;
        parent.sync_all().map_err(|_| "Hosts changed but directory sync could not be confirmed; inspect the private backup".to_owned())?;
        Ok(())
    }
}
#[cfg(any(target_os = "macos", target_os = "linux"))]
fn apply_native(plan: &Plan) -> Result<(), String> {
    native::apply(plan)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn explicit_review_and_backup() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("hosts");
        let before = "127.0.0.1 localhost\n";
        let proposed = "127.0.0.1 localhost\n192.0.2.1 example.invalid\n";
        fs::write(&target, before).unwrap();
        let plan = prepare_at(&target, proposed).unwrap();
        assert!(plan.matches(proposed));
        assert!(plan.review.contains("192.0.2.1"));
        assert_eq!(fs::read_to_string(&target).unwrap(), before);
        let out = plan.confirm(dir.path()).unwrap();
        assert_eq!(
            fs::read_to_string(out.directory.join("hosts.original")).unwrap(),
            before
        );
        assert_eq!(
            fs::read_to_string(out.directory.join("hosts.proposed")).unwrap(),
            proposed
        );
        assert_eq!(
            fs::read_to_string(&target).unwrap(),
            if out.applied { proposed } else { before }
        );
        #[cfg(target_os = "macos")]
        assert!(
            out.applied,
            "synthetic private path must support exchange: {}",
            out.detail
        );
    }
    #[test]
    fn stale_and_empty_refused_without_writes() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("hosts");
        fs::write(&target, "127.0.0.1 localhost\n").unwrap();
        assert!(prepare_at(&target, "# empty\n").is_err());
        let plan = prepare_at(&target, "192.0.2.10 example.invalid\n").unwrap();
        fs::write(&target, "127.0.0.1 changed\n").unwrap();
        assert!(plan.confirm(dir.path()).is_err());
        assert_eq!(fs::read_to_string(&target).unwrap(), "127.0.0.1 changed\n");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }
    #[cfg(unix)]
    #[test]
    fn symlink_refused_and_protected_parent_falls_back() {
        use std::os::unix::fs::{PermissionsExt, symlink};
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("hosts");
        fs::write(&target, "127.0.0.1 localhost\n").unwrap();
        let link = dir.path().join("link");
        symlink(&target, &link).unwrap();
        assert!(prepare_at(&link, "192.0.2.1 example.invalid\n").is_err());
        let plan = prepare_at(&target, "192.0.2.1 example.invalid\n").unwrap();
        // A group-writable parent must not be auto-modified.
        fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o770)).unwrap();
        let result = plan.confirm(dir.path()).unwrap();
        assert!(!result.applied);
        assert_eq!(
            fs::read_to_string(&target).unwrap(),
            "127.0.0.1 localhost\n"
        );
        fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o700)).unwrap();
    }
}
