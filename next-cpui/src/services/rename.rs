//! Preview-first, one-directory batch rename with a durable recovery journal.
//! No overwrite, no implicit directory traversal, no silent recovery.
use super::{
    files::{self, Identity},
    task::{Cancel, Progress},
};
use serde::{Deserialize, Serialize};
#[cfg(unix)]
use std::fs::{File, OpenOptions};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::{self, Read},
    path::{Path, PathBuf},
};
use unicode_normalization::UnicodeNormalization;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Move {
    pub source: String,
    pub target: String,
    pub staging: String,
    pub identity: Identity,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Plan {
    schema: u8,
    pub folder: PathBuf,
    pub rows: Vec<Move>,
}
pub struct Applied {
    pub plan: Plan,
    pub journal: PathBuf,
}
fn key(name: &str) -> String {
    name.nfc().collect::<String>().to_lowercase()
}
fn filename(name: &str) -> bool {
    if name.is_empty()
        || name.len() > 255
        || name == "."
        || name == ".."
        || name.starts_with(".mootool-cpui-rename-")
        || name.ends_with([' ', '.'])
        || name
            .chars()
            .any(|c| c.is_control() || "/\\:*?\"<>|".contains(c))
    {
        return false;
    }
    let stem = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_uppercase();
    if matches!(
        stem.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) {
        return false;
    }
    !(stem.len() == 4
        && (stem.starts_with("COM") || stem.starts_with("LPT"))
        && matches!(stem.as_bytes()[3], b'1'..=b'9'))
}
fn stage_name(name: &str) -> bool {
    name.strip_prefix(".mootool-cpui-rename-")
        .is_some_and(|s| uuid::Uuid::parse_str(s).is_ok())
}
fn leaf(path: &Path) -> Result<String, String> {
    path.file_name()
        .and_then(|n| n.to_str())
        .map(str::to_owned)
        .ok_or("Filename must be valid UTF-8".into())
}
impl Plan {
    pub fn prepare(paths: &[PathBuf], targets: &[String]) -> Result<Self, String> {
        if paths.is_empty() || paths.len() > 200 || paths.len() != targets.len() {
            return Err("Select 1–200 matching filenames".into());
        }
        let mut folder = None;
        let mut sources = BTreeSet::new();
        let mut target_keys = BTreeSet::new();
        let mut file_keys = BTreeSet::new();
        let mut rows = Vec::new();
        for (path, target) in paths.iter().zip(targets) {
            let path = files::selected_path(path)?;
            let parent = path.parent().ok_or("Missing parent")?.to_path_buf();
            if folder.as_ref().is_some_and(|p| p != &parent) {
                return Err("Select files from a single directory".into());
            }
            folder = Some(parent);
            let source = leaf(&path)?;
            if !filename(&source) || !filename(target) {
                return Err("Unsafe or unsupported filename".into());
            }
            let identity = files::fingerprint(&path)?;
            if !file_keys.insert((identity.device, identity.inode))
                || !sources.insert(key(&source))
                || !target_keys.insert(key(target))
            {
                return Err("Duplicate file identity, source or destination".into());
            }
            rows.push(Move {
                source,
                target: target.clone(),
                staging: format!(".mootool-cpui-rename-{}", uuid::Uuid::new_v4()),
                identity,
            });
        }
        let folder = folder.unwrap();
        let mut names = BTreeSet::new();
        for (i, entry) in fs::read_dir(&folder)
            .map_err(|_| "Cannot inspect selected folder")?
            .enumerate()
        {
            if i >= 20000 {
                return Err("Directory contains too many entries".into());
            }
            let entry = entry.map_err(|_| "Directory changed while inspecting")?;
            if let Some(name) = entry.file_name().to_str() {
                names.insert(key(name));
            }
        }
        for row in &rows {
            if names.contains(&key(&row.target)) && !sources.contains(&key(&row.target)) {
                return Err(format!("Destination already exists: {}", row.target));
            }
        }
        rows.retain(|row| row.source != row.target);
        if rows.is_empty() {
            return Err("No rename changes".into());
        }
        // Unchanged selected files cannot be overwritten by another mapping.
        let active: BTreeSet<_> = rows.iter().map(|r| key(&r.source)).collect();
        for r in &rows {
            if names.contains(&key(&r.target)) && !active.contains(&key(&r.target)) {
                return Err("A destination is an unchanged file".into());
            }
        }
        Ok(Self {
            schema: 1,
            folder,
            rows,
        })
    }
    pub fn review(&self) -> String {
        self.rows
            .iter()
            .map(|m| format!("{}  →  {}", m.source, m.target))
            .collect::<Vec<_>>()
            .join("\n")
    }
    fn validate(&self) -> Result<(), String> {
        if self.schema != 1
            || !self.folder.is_absolute()
            || self.rows.is_empty()
            || self.rows.len() > 200
        {
            return Err("Invalid rename journal".into());
        }
        let folder = fs::canonicalize(&self.folder).map_err(|_| "Folder unavailable")?;
        if folder != self.folder {
            return Err("Selected directory identity changed".into());
        }
        let mut sources = BTreeSet::new();
        let mut targets = BTreeSet::new();
        let mut stages = BTreeSet::new();
        let mut identities = BTreeSet::new();
        for row in &self.rows {
            if !filename(&row.source)
                || !filename(&row.target)
                || !stage_name(&row.staging)
                || row.source == row.target
                || !sources.insert(key(&row.source))
                || !targets.insert(key(&row.target))
                || !stages.insert(key(&row.staging))
                || !identities.insert((row.identity.device, row.identity.inode))
            {
                return Err("Malformed rename journal".into());
            }
        }
        Ok(())
    }
    pub fn execute(
        self,
        data_dir: &Path,
        cancel: Cancel,
        progress: Progress,
    ) -> Result<Applied, String> {
        self.validate()?;
        cancel.check()?;
        let dir = Directory::open(&self.folder)?;
        for r in &self.rows {
            dir.require(&r.source, &r.identity)?;
        }
        let journal = data_dir.join(format!("rename-recovery-{}.json", uuid::Uuid::new_v4()));
        let encoded = serde_json::to_vec(&self).map_err(|_| "Cannot encode recovery journal")?;
        files::export_new(&journal, &encoded)?;
        let work = (|| {
            for (i, r) in self.rows.iter().enumerate() {
                cancel.check()?;
                dir.move_checked(&r.source, &r.staging, &r.identity)?;
                progress.set((i + 1) * 50 / self.rows.len());
            }
            for (i, r) in self.rows.iter().enumerate() {
                cancel.check()?;
                dir.move_checked(&r.staging, &r.target, &r.identity)?;
                progress.set(50 + (i + 1) * 50 / self.rows.len());
            }
            dir.sync()?;
            Ok::<(), String>(())
        })();
        if let Err(error) = work {
            let recovery = self.restore(&dir);
            return match recovery {
                Ok(()) => match remove_confirmed_journal(&journal, &encoded) {
                    Ok(()) => Err(format!("{error}; original filenames restored.")),
                    Err(cleanup) => Err(format!(
                        "{error}; original filenames restored; journal retained: {cleanup}"
                    )),
                },
                Err(e) => Err(format!(
                    "{error}; recovery required: {e}. Keep the journal at {}",
                    journal.display()
                )),
            };
        }
        progress.set(100);
        Ok(Applied {
            plan: self,
            journal,
        })
    }
    // Infer persisted phase from exact identities. Stage all still-owned
    // entries first, then return original names. Unknown files are never moved.
    fn restore(&self, dir: &Directory) -> Result<(), String> {
        let mut locations = BTreeMap::new();
        for r in &self.rows {
            let candidates = [&r.source, &r.staging, &r.target];
            let mut matched = Vec::new();
            for name in candidates {
                if matched.iter().any(|s: &String| key(s) == key(name)) {
                    continue;
                }
                if dir.matches(name, &r.identity)? {
                    matched.push(name.clone());
                }
            }
            if matched.len() != 1 {
                return Err(format!(
                    "Cannot locate a unique unchanged source: {}",
                    r.source
                ));
            }
            locations.insert(r.source.clone(), matched.pop().unwrap());
        }
        // Never start rollback if a newly occupied source name is not a
        // known item. Preserve every file and journal for manual review.
        for r in &self.rows {
            if dir.present(&r.source)?
                && !self
                    .rows
                    .iter()
                    .any(|owner| dir.matches(&r.source, &owner.identity).unwrap_or(false))
            {
                return Err(format!(
                    "Original name now occupied by another file: {}",
                    r.source
                ));
            }
        }
        for r in &self.rows {
            let location = &locations[&r.source];
            if location != &r.staging {
                dir.move_checked(location, &r.staging, &r.identity)?;
            }
        }
        for r in &self.rows {
            dir.move_checked(&r.staging, &r.source, &r.identity)?;
        }
        dir.sync()
    }
    pub fn recover(journal: &Path) -> Result<Applied, String> {
        let file = files::open_regular(journal)?;
        let mut bytes = Vec::new();
        file.take(1024 * 1024 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "Cannot read rename journal")?;
        if bytes.len() > 1024 * 1024 {
            return Err("Journal exceeds limit".into());
        }
        let leaf = journal.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if !leaf
            .strip_prefix("rename-recovery-")
            .and_then(|s| s.strip_suffix(".json"))
            .is_some_and(|s| uuid::Uuid::parse_str(s).is_ok())
        {
            return Err("Not a CPUI rename journal".into());
        }
        let plan: Plan = serde_json::from_slice(&bytes).map_err(|_| "Invalid recovery journal")?;
        plan.validate()?;
        Ok(Applied {
            plan,
            journal: journal.to_path_buf(),
        })
    }
}
impl Applied {
    pub fn undo(&self) -> Result<(), String> {
        self.plan.validate()?;
        let dir = Directory::open(&self.plan.folder)?;
        self.plan.restore(&dir)?;
        let encoded =
            serde_json::to_vec(&self.plan).map_err(|_| "Cannot encode recovery journal")?;
        remove_confirmed_journal(&self.journal, &encoded)
            .map_err(|error| format!("Original filenames restored; {error}"))
    }
}
// Verify the exact original bytes and regular file identity before deleting
// the journal that resides in the product's private data directory.
fn remove_confirmed_journal(path: &Path, expected: &[u8]) -> Result<(), String> {
    let file = files::open_regular(path)?;
    let identity = files::identity(&file)?;
    let mut bytes = Vec::new();
    file.take(1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Cannot verify recovery journal")?;
    if bytes != expected || files::fingerprint(path)? != identity {
        return Err("Journal changed; retained for review".into());
    }
    fs::remove_file(path).map_err(|_| "Recovery journal could not be removed".into())
}

struct Directory {
    path: PathBuf,
    #[cfg(unix)]
    handle: File,
}
impl Directory {
    fn open(path: &Path) -> Result<Self, String> {
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            let handle = OpenOptions::new()
                .read(true)
                .custom_flags(libc::O_NOFOLLOW | libc::O_DIRECTORY | libc::O_CLOEXEC)
                .open(path)
                .map_err(|_| "Cannot anchor selected directory")?;
            Ok(Self {
                path: path.to_owned(),
                handle,
            })
        }
        #[cfg(not(unix))]
        {
            if !path.is_dir() {
                return Err("Directory unavailable".into());
            }
            Ok(Self {
                path: path.to_owned(),
            })
        }
    }
    fn present(&self, name: &str) -> Result<bool, String> {
        self.same_directory()?;
        match fs::symlink_metadata(self.path.join(name)) {
            Ok(_) => Ok(true),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
            Err(_) => Err("Cannot inspect directory entry".into()),
        }
    }
    fn same_directory(&self) -> Result<(), String> {
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let a = self
                .handle
                .metadata()
                .map_err(|_| "Cannot check directory")?;
            let b = fs::symlink_metadata(&self.path).map_err(|_| "Directory changed")?;
            if a.dev() != b.dev() || a.ino() != b.ino() || !b.is_dir() {
                return Err("Directory changed during batch".into());
            }
        }
        if fs::canonicalize(&self.path).map_err(|_| "Directory unavailable")? != self.path {
            return Err("Directory changed".into());
        }
        Ok(())
    }
    fn matches(&self, name: &str, identity: &Identity) -> Result<bool, String> {
        self.same_directory()?;
        if !self.present(name)? {
            return Ok(false);
        }
        Ok(files::fingerprint(&self.path.join(name)).is_ok_and(|x| x == *identity))
    }
    fn require(&self, name: &str, identity: &Identity) -> Result<(), String> {
        if self.matches(name, identity)? {
            Ok(())
        } else {
            Err(format!("Source changed: {name}"))
        }
    }
    fn move_checked(&self, from: &str, to: &str, identity: &Identity) -> Result<(), String> {
        self.require(from, identity)?;
        if self.present(to)? {
            return Err(format!("Destination occupied: {to}"));
        }
        self.rename(from, to)
            .map_err(|e| format!("Cannot safely rename {from}: {e}"))?;
        if let Err(error) = self.require(to, identity) {
            // Keep unexpected bytes: if the original is still vacant, undo the
            // exchange without overwrite. Otherwise preserve the displaced name.
            if !self.present(from)? {
                let _ = self.rename(to, from);
            }
            return Err(error);
        }
        Ok(())
    }
    fn sync(&self) -> Result<(), String> {
        #[cfg(unix)]
        {
            self.handle
                .sync_all()
                .map_err(|_| "Directory sync failed".into())
        }
        #[cfg(not(unix))]
        {
            Ok(())
        }
    }
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    fn rename(&self, from: &str, to: &str) -> io::Result<()> {
        use std::{ffi::CString, os::fd::AsRawFd};
        let from = CString::new(from).map_err(io::Error::other)?;
        let to = CString::new(to).map_err(io::Error::other)?;
        let fd = self.handle.as_raw_fd();
        #[cfg(target_os = "macos")]
        let result =
            unsafe { libc::renameatx_np(fd, from.as_ptr(), fd, to.as_ptr(), libc::RENAME_EXCL) };
        #[cfg(target_os = "linux")]
        let result =
            unsafe { libc::renameat2(fd, from.as_ptr(), fd, to.as_ptr(), libc::RENAME_NOREPLACE) };
        if result == 0 {
            Ok(())
        } else {
            Err(io::Error::last_os_error())
        }
    }
    #[cfg(windows)]
    fn rename(&self, from: &str, to: &str) -> io::Result<()> {
        use std::os::windows::ffi::OsStrExt;
        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn MoveFileW(existing: *const u16, new: *const u16) -> i32;
        }
        let from: Vec<u16> = self
            .path
            .join(from)
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect();
        let to: Vec<u16> = self
            .path
            .join(to)
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect();
        if unsafe { MoveFileW(from.as_ptr(), to.as_ptr()) } != 0 {
            Ok(())
        } else {
            Err(io::Error::last_os_error())
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
    fn rename(&self, _: &str, _: &str) -> io::Result<()> {
        Err(io::Error::other(
            "No atomic no-overwrite rename on this platform",
        ))
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn swap_undo_and_recovery() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.txt");
        let b = dir.path().join("b.txt");
        fs::write(&a, b"A").unwrap();
        fs::write(&b, b"B").unwrap();
        let p = Plan::prepare(&[a.clone(), b.clone()], &["b.txt".into(), "a.txt".into()]).unwrap();
        assert!(p.review().contains("a.txt  →  b.txt"));
        let applied = p
            .execute(dir.path(), Cancel::default(), Progress::default())
            .unwrap();
        assert_eq!(fs::read(&a).unwrap(), b"B");
        assert_eq!(fs::read(&b).unwrap(), b"A");
        let recovered = Plan::recover(&applied.journal).unwrap();
        recovered.undo().unwrap();
        assert_eq!(fs::read(&a).unwrap(), b"A");
        assert_eq!(fs::read(&b).unwrap(), b"B");
        assert!(!applied.journal.exists());
    }
    #[test]
    fn changed_journal_and_external_occupant_retained() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.txt");
        let b = dir.path().join("b.txt");
        fs::write(&a, b"A").unwrap();
        let p = Plan::prepare(std::slice::from_ref(&a), &["b.txt".into()]).unwrap();
        let applied = p
            .execute(dir.path(), Cancel::default(), Progress::default())
            .unwrap();
        fs::write(&a, b"unknown occupant").unwrap();
        assert!(applied.undo().is_err());
        assert_eq!(fs::read(&a).unwrap(), b"unknown occupant");
        assert_eq!(fs::read(&b).unwrap(), b"A");
        assert!(applied.journal.exists());
        fs::remove_file(&a).unwrap();
        fs::write(&applied.journal, b"replacement bytes").unwrap();
        assert!(applied.undo().is_err());
        assert_eq!(fs::read(&a).unwrap(), b"A");
        assert_eq!(fs::read(&applied.journal).unwrap(), b"replacement bytes");
    }
    #[test]
    fn stale_cancel_collision_and_unsafe_names() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.txt");
        let other = dir.path().join("other.txt");
        fs::write(&a, b"A").unwrap();
        fs::write(&other, b"other").unwrap();
        for bad in ["../escape", "other.txt", "CON.txt", "bad:stream"] {
            assert!(Plan::prepare(std::slice::from_ref(&a), &[bad.into()]).is_err());
        }
        let p = Plan::prepare(std::slice::from_ref(&a), &["new.txt".into()]).unwrap();
        let cancel = Cancel::default();
        cancel.request();
        assert!(
            p.clone()
                .execute(dir.path(), cancel, Progress::default())
                .is_err()
        );
        assert!(a.exists());
        fs::write(&a, b"new bytes").unwrap();
        assert!(
            p.execute(dir.path(), Cancel::default(), Progress::default())
                .is_err()
        );
        assert!(!dir.path().join("new.txt").exists());
    }
}
