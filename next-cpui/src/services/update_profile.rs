//! Independent same-volume profile clone and rollback. The source profile
//! must be exclusively locked. No profile replacement is reachable from UI
//! until the external installer coordinates both journals and child lifetime.
#![allow(dead_code)]
use super::{files, migration, task::Cancel, update_transaction::unix::exchange};
use crate::store::{Store, atomic};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeSet,
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt},
    path::{Path, PathBuf},
};

const PREFIX: &str = ".mootool-cpui-profile-";
const COPY: &str = "profile";
const JOURNAL: &str = "profile-transaction.json";
const MAX_BYTES: u64 = 32 * 1024 * 1024;
const MAX_ENTRIES: usize = 2000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
struct Identity {
    dev: u64,
    ino: u64,
}
fn dir_identity(path: &Path) -> Result<Identity, String> {
    let m = fs::symlink_metadata(path).map_err(|_| "Profile directory unavailable")?;
    if !m.is_dir()
        || m.file_type().is_symlink()
        || m.uid() != unsafe { libc::geteuid() }
        || fs::canonicalize(path).map_err(|_| "Cannot resolve profile path")? != path
    {
        return Err("Profile directory is not canonical, owned or regular".into());
    }
    Ok(Identity {
        dev: m.dev(),
        ino: m.ino(),
    })
}
fn sync(path: &Path) -> Result<(), String> {
    File::open(path)
        .and_then(|f| f.sync_all())
        .map_err(|_| "Cannot flush profile directory".into())
}

struct CopyProfile<'a> {
    store: &'a Store,
    root: File,
    dest: &'a Path,
    cancel: &'a Cancel,
    bytes: u64,
    entries: usize,
}
impl CopyProfile<'_> {
    fn visit(&mut self, relative: &Path, depth: usize) -> Result<(), String> {
        self.cancel.check()?;
        if depth > 5 {
            return Err("Profile directory depth exceeds supported schema".into());
        }
        let src = self.store.root.join(relative);
        let dir = dir_identity(&src)?;
        let mut seen = BTreeSet::new();
        for entry in fs::read_dir(&src).map_err(|_| "Cannot list profile")? {
            self.cancel.check()?;
            let e = entry.map_err(|_| "Cannot inspect profile entry")?;
            self.entries += 1;
            if self.entries > MAX_ENTRIES {
                return Err("Too many profile entries".into());
            }
            let leaf = e.file_name();
            let name = leaf.to_str().ok_or("Unsupported profile filename")?;
            if !seen.insert(name.to_lowercase()) {
                return Err("Ambiguous profile names".into());
            }
            let m = fs::symlink_metadata(e.path()).map_err(|_| "Cannot inspect profile file")?;
            if m.file_type().is_symlink() || m.uid() != unsafe { libc::geteuid() } {
                return Err("Linked or unowned profile entry; use manual update".into());
            }
            let rel = relative.join(name);
            let out = self.dest.join(&rel);
            // Cache is not data. Keep it untouched inside the original profile;
            // the cloned candidate may create a fresh cache. Do not read it.
            if depth == 0 && name == "updates" && m.is_dir() {
                dir_identity(&e.path())?;
                continue;
            }
            if m.is_dir() {
                if depth == 0 {
                    if !matches!(name, "notes" | "json-vault") {
                        return Err("Unknown profile directory; use manual update".into());
                    }
                } else {
                    crate::store::validate_note_name(name)
                        .map_err(|_| "Unknown vault directory")?;
                }
                fs::create_dir(&out).map_err(|_| "Cannot create private profile copy")?;
                fs::set_permissions(&out, fs::Permissions::from_mode(0o700))
                    .map_err(|_| "Cannot protect profile copy")?;
                self.visit(&rel, depth + 1)?;
            } else if m.is_file() {
                if m.nlink() != 1 {
                    return Err("Linked profile file; use manual update".into());
                }
                let limit = if depth == 0 {
                    match name {
                        "settings.json" => 64 * 1024,
                        "quick-note.md" => crate::core::MAX_TEXT as u64,
                        "update-highwater.json" => 1024,
                        _ => return Err("Unknown profile file; use manual update".into()),
                    }
                } else {
                    let folder = relative
                        .components()
                        .next()
                        .and_then(|c| c.as_os_str().to_str());
                    let ext = match folder {
                        Some("notes") => ".md",
                        Some("json-vault") => ".json",
                        _ => return Err("Unknown vault file".into()),
                    };
                    let title = name
                        .strip_suffix(ext)
                        .ok_or("Unknown vault file; use manual update")?;
                    crate::store::validate_note_name(title)
                        .map_err(|_| "Invalid vault filename")?;
                    crate::core::MAX_TEXT as u64
                };
                self.copy_file(&rel, &out, limit)?;
            } else {
                return Err("Special profile entry; use manual update".into());
            }
        }
        if dir_identity(&src)? != dir {
            return Err("Profile directory changed during preparation".into());
        }
        sync(&self.dest.join(relative))
    }
    fn copy_file(&mut self, relative: &Path, dest: &Path, limit: u64) -> Result<(), String> {
        let mut f = migration::open_from(&self.store.root, relative, Some(&self.root))?;
        let md = f.metadata().map_err(|_| "Cannot inspect profile file")?;
        if md.uid() != unsafe { libc::geteuid() } || md.nlink() != 1 {
            return Err("Unsafe opened profile file".into());
        }
        let id = files::identity(&f)?;
        self.bytes = self
            .bytes
            .checked_add(id.size)
            .ok_or("Profile size overflow")?;
        if id.size > limit || self.bytes > MAX_BYTES {
            return Err("Profile exceeds automatic-update backup limit; use manual update".into());
        }
        let mut data = Vec::with_capacity(id.size as usize);
        (&mut f)
            .take(limit + 1)
            .read_to_end(&mut data)
            .map_err(|_| "Cannot copy profile file")?;
        self.cancel.check()?;
        if data.len() as u64 != id.size
            || files::identity(&f)? != id
            || files::identity(&migration::open_from(
                &self.store.root,
                relative,
                Some(&self.root),
            )?)? != id
        {
            return Err("Profile file changed; retry".into());
        }
        let mut o = OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW)
            .open(dest)
            .map_err(|_| "Cannot create private profile file")?;
        o.write_all(&data)
            .and_then(|_| o.sync_all())
            .map_err(|_| "Cannot flush copied profile file")?;
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Phase {
    Prepared,
    Exchanged,
    Healthy,
    RolledBack,
}
#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Journal {
    schema: u32,
    root_leaf: String,
    original: Identity,
    clone: Identity,
    phase: Phase,
}
pub struct ProfileTransaction {
    stage: PathBuf,
    root: PathBuf,
    journal: Journal,
}

impl ProfileTransaction {
    pub fn prepare(store: &Store, cancel: &Cancel) -> Result<Self, String> {
        let original = dir_identity(&store.root)?;
        let parent = store.root.parent().ok_or("Missing profile parent")?;
        // Require a writable owned canonical parent and a compatible, readable
        // current schema before cloning any contents.
        dir_identity(parent)?;
        store
            .load_settings()
            .map_err(|_| "Profile settings unreadable")?;
        store.note().map_err(|_| "Profile note unreadable")?;
        store.note_names().map_err(|_| "Profile notes unreadable")?;
        store
            .json_names()
            .map_err(|_| "Profile JSON vault unreadable")?;
        let stage = tempfile::Builder::new()
            .prefix(PREFIX)
            .permissions(fs::Permissions::from_mode(0o700))
            .tempdir_in(parent)
            .map_err(|_| "Cannot stage profile")?;
        let dest = stage.path().join(COPY);
        fs::create_dir(&dest).map_err(|_| "Cannot create profile clone")?;
        fs::set_permissions(&dest, fs::Permissions::from_mode(0o700))
            .map_err(|_| "Cannot protect profile clone")?;
        let mut copier = CopyProfile {
            store,
            root: migration::open_root(&store.root)?,
            dest: &dest,
            cancel,
            bytes: 0,
            entries: 0,
        };
        copier.visit(Path::new(""), 0)?;
        cancel.check()?;
        let clone = dir_identity(&dest)?;
        if dir_identity(&store.root)? != original || clone.dev != original.dev || clone == original
        {
            return Err("Profile identities changed or volume differs".into());
        }
        let t = Self {
            stage: stage.path().to_owned(),
            root: store.root.clone(),
            journal: Journal {
                schema: 1,
                root_leaf: store
                    .root
                    .file_name()
                    .and_then(|s| s.to_str())
                    .ok_or("Invalid profile leaf")?
                    .into(),
                original,
                clone,
                phase: Phase::Prepared,
            },
        };
        t.write()?;
        let _ = stage.keep();
        Ok(t)
    }
    pub fn reopen(stage: &Path, store: &Store) -> Result<Self, String> {
        let root = store.root.clone();
        dir_identity(stage)?;
        if stage.parent() != root.parent()
            || !stage
                .file_name()
                .and_then(|x| x.to_str())
                .is_some_and(|x| x.starts_with(PREFIX))
            || fs::symlink_metadata(stage)
                .map_err(|_| "Cannot inspect profile stage")?
                .mode()
                & 0o077
                != 0
        {
            return Err("Invalid profile recovery stage".into());
        }
        let raw = crate::store::read_bounded(&stage.join(JOURNAL), 8192)
            .map_err(|_| "Cannot read profile journal")?;
        let journal: Journal =
            serde_json::from_slice(&raw).map_err(|_| "Invalid profile journal")?;
        if journal.schema != 1
            || root.file_name().and_then(|x| x.to_str()) != Some(journal.root_leaf.as_str())
            || journal.original == journal.clone
            || journal.original.dev != journal.clone.dev
        {
            return Err("Profile journal identity mismatch".into());
        }
        let t = Self {
            stage: stage.to_owned(),
            root,
            journal,
        };
        t.replaced(store)?;
        Ok(t)
    }
    fn write(&self) -> Result<(), String> {
        atomic(
            &self.stage.join(JOURNAL),
            &serde_json::to_vec(&self.journal).map_err(|_| "Cannot encode profile journal")?,
        )
        .map_err(|_| "Cannot write profile journal")?;
        sync(&self.stage)?;
        sync(self.stage.parent().ok_or("Missing profile parent")?)
    }
    fn replaced(&self, store: &Store) -> Result<bool, String> {
        if store.root != self.root {
            return Err("Wrong profile lock".into());
        }
        self.direction()
    }
    pub(super) fn direction(&self) -> Result<bool, String> {
        let a = dir_identity(&self.root)?;
        let b = dir_identity(&self.stage.join(COPY))?;
        if a == self.journal.original && b == self.journal.clone {
            Ok(false)
        } else if a == self.journal.clone && b == self.journal.original {
            Ok(true)
        } else {
            Err("Profile identities changed; preserve both copies".into())
        }
    }
    fn mark(&mut self, phase: Phase) -> Result<(), String> {
        self.journal.phase = phase;
        self.write()
    }
    pub fn replace(&mut self, store: &Store) -> Result<(), String> {
        if self.journal.phase != Phase::Prepared || self.replaced(store)? {
            return Err("Profile not prepared".into());
        }
        exchange(&self.root, &self.stage.join(COPY))?;
        if !self.replaced(store)? {
            return Err("Profile exchange identity mismatch".into());
        }
        self.mark(Phase::Exchanged)
    }
    // Call only once the candidate has stopped and Store's exclusive lock
    // is acquired again. Retain the failed profile, including new writes.
    pub fn rollback(&mut self, store: &Store) -> Result<(), String> {
        if self.journal.phase == Phase::Healthy {
            return Err("Healthy profile cannot automatically roll back".into());
        }
        if self.replaced(store)? {
            exchange(&self.root, &self.stage.join(COPY))?;
        }
        if self.replaced(store)? {
            return Err("Profile rollback mismatch".into());
        }
        self.mark(Phase::RolledBack)
    }
    // The healthy child owns the profile lock, so committing must not
    // try to take that lock from it. This only writes the private journal
    // after exact verified readiness; it never changes any live data.
    pub fn commit_after_readiness(&mut self) -> Result<(), String> {
        if !self.direction()? {
            return Err("Profile not exchanged".into());
        }
        if self.journal.phase == Phase::Healthy {
            return Ok(());
        }
        if self.journal.phase != Phase::Exchanged {
            return Err("Profile not exchanged".into());
        }
        self.mark(Phase::Healthy)
    }
    pub fn stage(&self) -> &Path {
        &self.stage
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> (tempfile::TempDir, Store) {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().join("vault")).unwrap();
        // Unknown settings fields and exact original byte formatting survive.
        fs::write(
            store.root.join("settings.json"),
            b"{ \"language\": \"english\", \"future\": 17 }\n",
        )
        .unwrap();
        store.save_note("original\n").unwrap();
        store.create_named_note("project/One").unwrap();
        store
            .save_named_note("project/One", "original note")
            .unwrap();
        store
            .save_json_document("Draft", "invalid json intentionally")
            .unwrap();
        fs::write(
            store.root.join("update-highwater.json"),
            b"{\"product\":\"next-cpui\",\"version\":\"0.8.0\"}",
        )
        .unwrap();
        fs::create_dir(store.root.join("updates")).unwrap();
        fs::write(
            store.root.join("updates/cache"),
            b"cache not read or removed",
        )
        .unwrap();
        (dir, store)
    }
    #[test]
    fn clone_and_rollback_preserves_exact_source_and_failed_writes() {
        let (_dir, store) = fixture();
        let before = fs::read(store.root.join("settings.json")).unwrap();
        let mut t = ProfileTransaction::prepare(&store, &Cancel::default()).unwrap();
        assert_eq!(store.note().unwrap(), "original\n");
        assert!(store.root.join("updates/cache").exists());
        t.replace(&store).unwrap();
        assert_eq!(fs::read(store.root.join("settings.json")).unwrap(), before);
        assert_eq!(
            store.read_named_note("project/One").unwrap(),
            "original note"
        );
        assert_eq!(
            store.read_json_document("Draft").unwrap(),
            "invalid json intentionally"
        );
        assert!(store.root.join("update-highwater.json").exists());
        assert!(!store.root.join("updates").exists());
        store.save_note("candidate write").unwrap();
        let path = t.stage().to_owned();
        drop(t);
        let mut t = ProfileTransaction::reopen(&path, &store).unwrap();
        t.rollback(&store).unwrap();
        assert_eq!(store.note().unwrap(), "original\n");
        assert_eq!(fs::read(store.root.join("settings.json")).unwrap(), before);
        assert!(store.root.join("updates/cache").exists());
        assert_eq!(
            fs::read(t.stage().join("profile/quick-note.md")).unwrap(),
            b"candidate write"
        );
    }
    #[test]
    fn crash_direction_and_healthy_preserve_original() {
        let (_dir, store) = fixture();
        let t = ProfileTransaction::prepare(&store, &Cancel::default()).unwrap();
        exchange(&store.root, &t.stage.join(COPY)).unwrap();
        let stage = t.stage().to_owned();
        drop(t);
        let mut t = ProfileTransaction::reopen(&stage, &store).unwrap();
        t.rollback(&store).unwrap();
        let mut next = ProfileTransaction::prepare(&store, &Cancel::default()).unwrap();
        next.replace(&store).unwrap();
        next.commit_after_readiness().unwrap();
        assert!(next.rollback(&store).is_err());
        assert!(next.stage().join("profile/updates/cache").exists());
    }
    #[test]
    fn linked_unknown_and_cancel_fail_without_touching_active_profile() {
        let (_dir, store) = fixture();
        let path = store.root.join("unknown");
        fs::write(&path, b"keep").unwrap();
        assert!(ProfileTransaction::prepare(&store, &Cancel::default()).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"keep");
        fs::remove_file(&path).unwrap();
        std::os::unix::fs::symlink(store.root.join("settings.json"), &path).unwrap();
        assert!(ProfileTransaction::prepare(&store, &Cancel::default()).is_err());
        fs::remove_file(&path).unwrap();
        let c = Cancel::default();
        c.request();
        assert!(ProfileTransaction::prepare(&store, &c).is_err());
        assert_eq!(store.note().unwrap(), "original\n");
    }
}
