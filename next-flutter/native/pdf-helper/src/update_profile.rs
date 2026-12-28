//! Update-specific raw local profile clone, not the redacted portable backup.
//! Requires exact stable + legacy writer locks. Existing imports, vault/git
//! files, user variables, images and recovery backups remain active after swap;
//! unsupported legacy credential stores, links or unknown top-level data cause
//! manual fallback without reading/copying those files.
use super::{
    files,
    task::Cancel,
    update_lock::ProfileLock,
    update_transaction::{self, Kind, Transaction},
};
use serde::Deserialize;
use std::{
    collections::BTreeSet,
    ffi::CString,
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::{
            ffi::OsStrExt,
            fs::{MetadataExt, OpenOptionsExt, PermissionsExt},
        },
    },
    path::Path,
};
use unicode_normalization::UnicodeNormalization;
const MAX_FILE: u64 = 128 * 1024 * 1024;
const MAX_TOTAL: u64 = 1024 * 1024 * 1024;
const MAX_ENTRIES: usize = 8192;
const MAX_DEPTH: usize = 32;
fn open_root(root: &Path) -> Result<File, String> {
    let c = CString::new(root.as_os_str().as_bytes()).map_err(|_| "Invalid profile root")?;
    let fd = unsafe {
        libc::open(
            c.as_ptr(),
            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        return Err("Cannot anchor profile".into());
    }
    Ok(unsafe { File::from_raw_fd(fd) })
}
fn open_from(anchor: &File, relative: &Path) -> Result<File, String> {
    let mut current = anchor
        .try_clone()
        .map_err(|_| "Cannot copy profile handle")?;
    let parts: Vec<_> = relative.components().collect();
    for (i, part) in parts.iter().enumerate() {
        let std::path::Component::Normal(name) = part else {
            return Err("Invalid profile relative path".into());
        };
        let c = CString::new(name.as_bytes()).map_err(|_| "Invalid profile filename")?;
        let flags = libc::O_RDONLY
            | libc::O_NOFOLLOW
            | libc::O_CLOEXEC
            | libc::O_NONBLOCK
            | if i + 1 < parts.len() {
                libc::O_DIRECTORY
            } else {
                0
            };
        let fd = unsafe { libc::openat(current.as_raw_fd(), c.as_ptr(), flags) };
        if fd < 0 {
            return Err("Profile entry changed or linked".into());
        }
        current = unsafe { File::from_raw_fd(fd) };
    }
    let m = current
        .metadata()
        .map_err(|_| "Cannot inspect profile file")?;
    if !m.is_file() || m.uid() != unsafe { libc::geteuid() } || m.nlink() != 1 {
        return Err("Unowned, special or linked profile file".into());
    }
    Ok(current)
}
fn preserve_times(file: &File, m: &fs::Metadata) -> Result<(), String> {
    let times = [
        libc::timespec {
            tv_sec: m.atime(),
            tv_nsec: m.atime_nsec(),
        },
        libc::timespec {
            tv_sec: m.mtime(),
            tv_nsec: m.mtime_nsec(),
        },
    ];
    if unsafe { libc::futimens(file.as_raw_fd(), times.as_ptr()) } != 0 {
        return Err("Cannot preserve profile timestamps".into());
    }
    Ok(())
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Marker {
    #[serde(rename = "productId")]
    product: String,
    #[serde(rename = "schemaVersion")]
    schema: u32,
    #[serde(rename = "createdAt")]
    _created: Option<String>,
}
fn check_marker(anchor: &File) -> Result<(), String> {
    let mut f = open_from(anchor, Path::new("product.json"))?;
    let id = files::identity(&f)?;
    if id.size > 64 * 1024 {
        return Err("Product marker exceeds bound".into());
    }
    let mut data = Vec::new();
    (&mut f)
        .take(64 * 1024 + 1)
        .read_to_end(&mut data)
        .map_err(|_| "Cannot read product marker")?;
    if data.len() as u64 != id.size || files::identity(&f)? != id {
        return Err("Product marker changed".into());
    }
    let marker: Marker =
        serde_json::from_slice(&data).map_err(|_| "Invalid Flutter product marker")?;
    if marker.product != "next-flutter" || marker.schema != 1 {
        return Err("Unsupported independent Flutter profile".into());
    }
    Ok(())
}
struct Copier<'a> {
    root: &'a Path,
    anchor: File,
    root_dev: u64,
    dest: &'a Path,
    c: &'a Cancel,
    total: u64,
    entries: usize,
}
impl Copier<'_> {
    fn walk(&mut self, relative: &Path, depth: usize) -> Result<(), String> {
        self.c.check()?;
        if depth > MAX_DEPTH {
            return Err("Profile depth exceeds bound".into());
        }
        let src = self.root.join(relative);
        let before = fs::symlink_metadata(&src).map_err(|_| "Cannot inspect profile folder")?;
        let dir = update_transaction::owned_dir(&src)?;
        if before.dev() != self.root_dev {
            return Err("Profile crosses filesystem; manual update required".into());
        }
        let mut seen = BTreeSet::new();
        for entry in fs::read_dir(&src).map_err(|_| "Cannot list profile")? {
            self.c.check()?;
            self.entries += 1;
            if self.entries > MAX_ENTRIES {
                return Err("Profile exceeds 8192 entries; manual update required".into());
            }
            let e = entry.map_err(|_| "Cannot inspect profile entry")?;
            let filename = e.file_name();
            let name = filename.to_str().ok_or("Unsupported profile filename")?;
            if name.is_empty()
                || name.len() > 255
                || name
                    .chars()
                    .any(|c| c.is_control() || c == '\\' || c == ':')
                || !seen.insert(name.nfc().flat_map(char::to_lowercase).collect::<String>())
            {
                return Err("Ambiguous or unsupported profile path".into());
            }
            // Never read or duplicate frozen legacy credential stores. They
            // remain untouched in the existing profile; advise manual update.
            if name == "secrets.json"
                || name == "secrets.json.prev"
                || name.starts_with("legacy-credentials-")
                || name.starts_with(".restore-stage-")
                || name.starts_with(".mootool-write-")
            {
                return Err(
                    "Legacy credentials or unfinished data transaction; manual update required"
                        .into(),
                );
            }
            let m = fs::symlink_metadata(e.path()).map_err(|_| "Cannot inspect profile entry")?;
            if m.file_type().is_symlink()
                || m.uid() != unsafe { libc::geteuid() }
                || m.dev() != self.root_dev
            {
                return Err(
                    "Linked/unowned or cross-volume profile entry; manual update required".into(),
                );
            }
            if depth == 0 && name == "cache" && m.is_dir() {
                // Transient generated cache stays in the archived old profile.
                update_transaction::owned_dir(&e.path())?;
                continue;
            }
            if depth == 0 && name == ".workspace-writer.lock" && m.is_file() && m.nlink() == 1 {
                continue;
            }
            if depth == 0 {
                let allowed = if m.is_dir() {
                    matches!(
                        name,
                        "database"
                            | "workspace"
                            | "vaults"
                            | "images"
                            | "imports"
                            | "migrations"
                            | "environment"
                            | "backups"
                    )
                } else if m.is_file() {
                    matches!(
                        name,
                        "product.json"
                            | "product.json.prev"
                            | "settings.json"
                            | "settings.json.prev"
                            | "workspace.json"
                            | "workspace.json.prev"
                            | ".trusted-update-highwater"
                            | ".trusted-update-highwater.prev"
                    )
                } else {
                    false
                };
                if !allowed {
                    return Err("Unknown profile entry; manual update required".into());
                }
            }
            let rel = relative.join(name);
            let out = self.dest.join(&rel);
            if m.is_dir() {
                fs::create_dir(&out).map_err(|_| "Cannot create private profile copy")?;
                fs::set_permissions(&out, fs::Permissions::from_mode(0o700))
                    .map_err(|_| "Cannot protect profile folder")?;
                self.walk(&rel, depth + 1)?;
            } else if m.is_file() && m.nlink() == 1 {
                self.copy(&rel, &out)?;
            } else {
                return Err("Special or linked profile file; manual update required".into());
            }
        }
        let after = fs::symlink_metadata(&src).map_err(|_| "Cannot verify profile folder")?;
        if update_transaction::owned_dir(&src)? != dir
            || before.mtime() != after.mtime()
            || before.mtime_nsec() != after.mtime_nsec()
        {
            return Err("Profile folder changed during preparation".into());
        }
        let dest = File::open(self.dest.join(relative))
            .map_err(|_| "Cannot open profile copy directory")?;
        preserve_times(&dest, &before)?;
        dest.sync_all()
            .map_err(|_| "Cannot flush profile directory".into())
    }
    fn copy(&mut self, relative: &Path, output: &Path) -> Result<(), String> {
        let mut input = open_from(&self.anchor, relative)?;
        let m = input.metadata().map_err(|_| "Cannot inspect opened file")?;
        let id = files::identity(&input)?;
        if m.dev() != self.root_dev {
            return Err("File crossed profile volume".into());
        }
        self.total = self
            .total
            .checked_add(id.size)
            .ok_or("Profile size overflow")?;
        if self.total > MAX_TOTAL || id.size > MAX_FILE {
            return Err("Profile exceeds update snapshot limit: 1 GiB total/128 MiB file".into());
        }
        let mode = if m.mode() & 0o111 != 0 { 0o700 } else { 0o600 };
        let mut dest = OpenOptions::new()
            .create_new(true)
            .write(true)
            .mode(mode)
            .custom_flags(libc::O_NOFOLLOW)
            .open(output)
            .map_err(|_| "Cannot create frozen profile file")?;
        let mut buf = [0u8; 65536];
        let mut size = 0u64;
        loop {
            self.c.check()?;
            let n = input
                .read(&mut buf)
                .map_err(|_| "Cannot read profile file")?;
            if n == 0 {
                break;
            }
            size += n as u64;
            if size > id.size {
                return Err("Profile file grew".into());
            }
            dest.write_all(&buf[..n])
                .map_err(|_| "Cannot copy profile file")?;
        }
        if size != id.size
            || files::identity(&input)? != id
            || files::identity(&open_from(&self.anchor, relative)?)? != id
        {
            return Err("Profile file changed during copy".into());
        }
        preserve_times(&dest, &m)?;
        dest.sync_all()
            .map_err(|_| "Cannot flush copied profile file".into())
    }
}
pub fn prepare(lock: &mut ProfileLock, c: &Cancel) -> Result<Transaction, String> {
    if !lock.holds_both() {
        return Err("Profile writer lock unavailable".into());
    }
    let root = lock.root().to_owned();
    update_transaction::private_stage(&root)?;
    let anchor = open_root(&root)?;
    check_marker(&anchor)?;
    let root_dev = anchor
        .metadata()
        .map_err(|_| "Cannot inspect profile root")?
        .dev();
    let parent = root.parent().ok_or("Missing profile parent")?;
    let stage = tempfile::Builder::new()
        .prefix(".mootool-flutter-profile-")
        .permissions(fs::Permissions::from_mode(0o700))
        .tempdir_in(parent)
        .map_err(|_| "Cannot create private profile stage")?;
    let dest = stage.path().join("profile");
    fs::create_dir(&dest).map_err(|_| "Cannot create private profile clone")?;
    fs::set_permissions(&dest, fs::Permissions::from_mode(0o700))
        .map_err(|_| "Cannot protect private profile clone")?;
    let mut copier = Copier {
        root: &root,
        anchor,
        root_dev,
        dest: &dest,
        c,
        total: 0,
        entries: 0,
    };
    copier.walk(Path::new(""), 0)?;
    c.check()?;
    // Preserve compatibility with older Flutter processes across the swap:
    // both old and staged lock files remain locked until handoff.
    lock.protect_candidate(&dest)?;
    Transaction::adopt(stage, &root, Kind::Profile)
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    fn fixture() -> (tempfile::TempDir, PathBuf, ProfileLock) {
        let t = tempfile::tempdir().unwrap();
        let parent = fs::canonicalize(t.path()).unwrap();
        let root = parent.join("workspace");
        fs::create_dir(&root).unwrap();
        fs::set_permissions(&root, fs::Permissions::from_mode(0o700)).unwrap();
        fs::write(
            root.join("product.json"),
            br#"{"productId":"next-flutter","schemaVersion":1,"createdAt":"fixture"}"#,
        )
        .unwrap();
        fs::write(root.join("settings.json"), b"{ \"theme\": \"dark\" }").unwrap();
        fs::write(root.join("workspace.json"), b"original synthetic").unwrap();
        fs::write(root.join("workspace.json.prev"), b"previous synthetic").unwrap();
        fs::write(root.join(".trusted-update-highwater"), b"0.6.0").unwrap();
        fs::write(root.join(".trusted-update-highwater.prev"), b"0.5.0").unwrap();
        for folder in [
            "vaults/json/.git/hooks",
            "vaults/quick-note",
            "images",
            "environment",
            "database",
            "imports",
            "migrations",
            "backups",
            "workspace",
            "cache/updates",
        ] {
            fs::create_dir_all(root.join(folder)).unwrap();
        }
        fs::write(
            root.join("vaults/json/.git/hooks/test"),
            b"synthetic git hook",
        )
        .unwrap();
        fs::set_permissions(
            root.join("vaults/json/.git/hooks/test"),
            fs::Permissions::from_mode(0o700),
        )
        .unwrap();
        fs::write(root.join("vaults/quick-note/one.md"), b"note").unwrap();
        fs::write(root.join("images/synthetic.png"), b"fixture image").unwrap();
        fs::write(root.join("environment/user.json"), b"synthetic env").unwrap();
        fs::write(root.join("backups/fixture"), b"retained backup").unwrap();
        fs::write(root.join("cache/updates/cached"), b"cache").unwrap();
        let lock = ProfileLock::acquire(&root).unwrap();
        (t, root, lock)
    }
    #[test]
    fn exact_clone_retains_profile_and_failed_writes() {
        let (_t, root, mut lock) = fixture();
        let m = fs::metadata(root.join("images/synthetic.png")).unwrap();
        let mut transaction = prepare(&mut lock, &Cancel::default()).unwrap();
        transaction.replace().unwrap();
        for (name, expected) in [
            ("workspace.json", b"original synthetic".as_slice()),
            ("workspace.json.prev", b"previous synthetic"),
            ("environment/user.json", b"synthetic env"),
            ("backups/fixture", b"retained backup"),
            ("vaults/quick-note/one.md", b"note"),
            (".trusted-update-highwater", b"0.6.0"),
        ] {
            assert_eq!(fs::read(root.join(name)).unwrap(), expected);
        }
        let new_m = fs::metadata(root.join("images/synthetic.png")).unwrap();
        assert_eq!(
            (m.mtime(), m.mtime_nsec()),
            (new_m.mtime(), new_m.mtime_nsec())
        );
        assert_eq!(
            fs::metadata(root.join("vaults/json/.git/hooks/test"))
                .unwrap()
                .mode()
                & 0o777,
            0o700
        );
        assert!(!root.join("cache").exists());
        fs::write(root.join("workspace.json"), b"candidate write").unwrap();
        transaction.rollback_stopped().unwrap();
        assert_eq!(
            fs::read(root.join("workspace.json")).unwrap(),
            b"original synthetic"
        );
        assert_eq!(
            fs::read(transaction.backup().join("workspace.json")).unwrap(),
            b"candidate write"
        );
        assert!(root.join("cache/updates/cached").exists());
    }
    #[test]
    fn unknown_secret_or_linked_files_refuse_without_mutating_source() {
        let (_t, root, mut lock) = fixture();
        let secret = root.join("secrets.json");
        fs::write(&secret, b"synthetic frozen legacy secret").unwrap();
        assert!(prepare(&mut lock, &Cancel::default()).is_err());
        assert_eq!(
            fs::read(&secret).unwrap(),
            b"synthetic frozen legacy secret"
        );
        fs::remove_file(&secret).unwrap();
        let link = root.join("vaults/quick-note/linked.md");
        std::os::unix::fs::symlink(root.join("settings.json"), &link).unwrap();
        assert!(prepare(&mut lock, &Cancel::default()).is_err());
        fs::remove_file(link).unwrap();
        let unknown = root.join("unknown");
        fs::write(&unknown, b"keep").unwrap();
        assert!(prepare(&mut lock, &Cancel::default()).is_err());
        assert_eq!(
            fs::read(root.join("workspace.json")).unwrap(),
            b"original synthetic"
        );
    }
}
