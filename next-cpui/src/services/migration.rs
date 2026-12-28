//! Explicit, read-only legacy document preview. Only known disk-vault
//! subfolders of the user's chosen root are examined, never settings/DB/keys.
use super::{
    files,
    task::{Cancel, Progress},
};
use crate::{
    core,
    store::{Settings, atomic, validate_note_path},
};
use std::{
    collections::BTreeSet,
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
};
use unicode_normalization::UnicodeNormalization;

const TOTAL: usize = 16 * 1024 * 1024;
const MAX_ENTRIES: usize = 2_000;
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum Edition {
    Classic,
    #[default]
    Electron,
    Tauri,
}
impl Edition {
    pub fn label(self) -> &'static str {
        match self {
            Self::Classic => "Classic",
            Self::Electron => "Electron",
            Self::Tauri => "Tauri",
        }
    }
    fn json_dir(self) -> &'static str {
        if self == Self::Classic {
            "json-beauty"
        } else {
            "json-vault"
        }
    }
}
#[derive(Clone, Debug)]
pub struct Document {
    pub source: String,
    pub name: String,
    pub text: String,
    pub json: bool,
}
#[derive(Clone, Debug)]
pub struct Preview {
    pub edition: Edition,
    pub documents: Vec<Document>,
    pub skipped: usize,
    pub mapped: usize,
    pub bytes: usize,
    pub invalid_json: usize,
}
impl Preview {
    pub fn counts(&self) -> (usize, usize) {
        let json = self.documents.iter().filter(|d| d.json).count();
        (self.documents.len() - json, json)
    }
}
fn portable_key(path: &str) -> String {
    path.nfc().flat_map(char::to_lowercase).collect()
}
fn regular_dir(path: &Path) -> Result<(), String> {
    let m = fs::symlink_metadata(path).map_err(|_| "Selected directory unavailable")?;
    if !m.is_dir() || m.file_type().is_symlink() {
        return Err("Linked or non-directory source is unsupported".into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if m.file_attributes() & 0x400 != 0 {
            return Err("Directory reparse point is unsupported".into());
        }
    }
    Ok(())
}
#[cfg(unix)]
pub(super) fn open_root(root: &Path) -> Result<File, String> {
    use std::{
        ffi::CString,
        os::{fd::FromRawFd, unix::ffi::OsStrExt},
    };
    let c = CString::new(root.as_os_str().as_bytes()).map_err(|_| "Invalid root")?;
    let fd = unsafe {
        libc::open(
            c.as_ptr(),
            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        return Err("Cannot open selected root".into());
    }
    Ok(unsafe { File::from_raw_fd(fd) })
}
#[cfg(unix)]
pub(super) fn open_from(
    _root: &Path,
    relative: &Path,
    anchor: Option<&File>,
) -> Result<File, String> {
    use std::{
        ffi::CString,
        os::{
            fd::{AsRawFd, FromRawFd},
            unix::ffi::OsStrExt,
        },
    };
    let mut current = anchor
        .ok_or("Missing source directory handle")?
        .try_clone()
        .map_err(|_| "Cannot duplicate source directory handle")?;
    let parts: Vec<_> = relative.components().collect();
    for (i, part) in parts.iter().enumerate() {
        let std::path::Component::Normal(name) = part else {
            return Err("Invalid relative file path".into());
        };
        let c = CString::new(name.as_bytes()).map_err(|_| "Invalid relative filename")?;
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
            return Err("Selected file or directory changed or is linked".into());
        }
        current = unsafe { File::from_raw_fd(fd) };
    }
    if !current
        .metadata()
        .map_err(|_| "Cannot verify opened file")?
        .is_file()
    {
        return Err("Nonregular source file".into());
    }
    Ok(current)
}
#[cfg(not(unix))]
fn open_from(root: &Path, relative: &Path, _anchor: Option<&File>) -> Result<File, String> {
    let mut path = root.to_path_buf();
    let parts: Vec<_> = relative.components().collect();
    for (i, part) in parts.iter().enumerate() {
        let std::path::Component::Normal(name) = part else {
            return Err("Invalid relative file path".into());
        };
        path.push(name);
        if i + 1 < parts.len() {
            regular_dir(&path)?
        }
    }
    if fs::canonicalize(path.parent().ok_or("Missing parent")?)
        .map_err(|_| "Cannot check parent")?
        != path.parent().ok_or("Missing parent")?
    {
        return Err("Linked source parent".into());
    }
    files::open_regular(&path)
}
fn read_frozen(
    root: &Path,
    relative: &Path,
    c: &Cancel,
    anchor: Option<&File>,
) -> Result<String, String> {
    let mut handle = open_from(root, relative, anchor)?;
    let before = files::identity(&handle)?;
    if before.size > core::MAX_TEXT as u64 {
        return Err("A selected document exceeds the 1 MiB editor limit".into());
    }
    let mut data = Vec::with_capacity(before.size as usize);
    let mut buffer = [0u8; 64 * 1024];
    loop {
        c.check()?;
        let n = handle
            .read(&mut buffer)
            .map_err(|_| "Cannot read selected document")?;
        if n == 0 {
            break;
        }
        if data.len() + n > core::MAX_TEXT {
            return Err("Document grew above the limit".into());
        }
        data.extend_from_slice(&buffer[..n]);
    }
    if files::identity(&handle)? != before
        || data.len() as u64 != before.size
        || files::identity(&open_from(root, relative, anchor)?)? != before
    {
        return Err("Document changed during preview; retry".into());
    }
    String::from_utf8(data)
        .map_err(|_| "A selected document is not valid UTF-8; original remains untouched".into())
}
struct Collector<'a> {
    root: &'a Path,
    c: &'a Cancel,
    anchor: Option<File>,
    visited: usize,
    skipped: usize,
    bytes: usize,
    documents: Vec<Document>,
}
impl Collector<'_> {
    fn visit(&mut self, dir: &Path, base: &Path, json: bool, depth: usize) -> Result<(), String> {
        self.c.check()?;
        if depth > 16 {
            return Err("Legacy directory depth exceeds 16".into());
        }
        regular_dir(&self.root.join(dir))?;
        let mut entries = Vec::new();
        for entry in fs::read_dir(self.root.join(dir)).map_err(|_| "Cannot list selected vault")? {
            self.c.check()?;
            self.visited += 1;
            if self.visited > MAX_ENTRIES {
                return Err("Legacy directory exceeds 2000 entries".into());
            }
            entries.push(entry.map_err(|_| "Cannot inspect selected vault entry")?);
        }
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            self.c.check()?;
            let file_name = e.file_name();
            let Some(name) = file_name.to_str() else {
                self.skipped += 1;
                continue;
            };
            let rel = dir.join(&file_name);
            let kind = e.file_type().map_err(|_| "Cannot inspect legacy entry")?;
            if kind.is_symlink()
                || name.starts_with('.')
                || name.eq_ignore_ascii_case("attachments")
                || name.eq_ignore_ascii_case("images")
            {
                self.skipped += 1;
                continue;
            }
            if kind.is_dir() {
                self.visit(&rel, base, json, depth + 1)?;
                continue;
            }
            if !kind.is_file() {
                self.skipped += 1;
                continue;
            }
            let ext = rel
                .extension()
                .and_then(|v| v.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if (json && ext != "json")
                || (!json
                    && !matches!(
                        ext.as_str(),
                        "md" | "markdown"
                            | "txt"
                            | "text"
                            | "log"
                            | "json"
                            | "java"
                            | "js"
                            | "ts"
                            | "py"
                            | "xml"
                            | "yaml"
                            | "yml"
                            | "sql"
                    ))
            {
                self.skipped += 1;
                continue;
            }
            if self.documents.len() >= 200 {
                return Err("Migration is limited to 200 saved documents".into());
            }
            let text = read_frozen(self.root, &rel, self.c, self.anchor.as_ref())?;
            self.bytes = self
                .bytes
                .checked_add(text.len())
                .ok_or("Migration size overflow")?;
            if self.bytes > TOTAL {
                return Err("Migration exceeds 16 MiB total".into());
            }
            let portable = |path: &Path| -> Result<String, String> {
                path.components()
                    .map(|v| {
                        v.as_os_str()
                            .to_str()
                            .map(str::to_owned)
                            .ok_or("Non-UTF-8 source path".into())
                    })
                    .collect::<Result<Vec<_>, String>>()
                    .map(|v| v.join("/"))
            };
            let source = portable(&rel)?;
            let logical = rel
                .strip_prefix(base)
                .map_err(|_| "Source path escaped vault")?
                .with_extension("");
            let name = portable(&logical)?;
            self.documents.push(Document {
                source,
                name,
                text,
                json,
            });
        }
        Ok(())
    }
}
pub fn preview(
    root: PathBuf,
    edition: Edition,
    current: PathBuf,
    c: Cancel,
    p: Progress,
) -> Result<Preview, String> {
    c.check()?;
    regular_dir(&root)?;
    let root = fs::canonicalize(root).map_err(|_| "Cannot resolve selected root")?;
    let current = fs::canonicalize(current).map_err(|_| "Cannot resolve current data")?;
    if root.starts_with(&current) || current.starts_with(&root) {
        return Err("Source and active CPUI data must be separate directories".into());
    }
    let other = if edition == Edition::Classic {
        "json-vault"
    } else {
        "json-beauty"
    };
    match fs::symlink_metadata(root.join(other)) {
        Ok(_) => {
            return Err(
                "Ambiguous or wrong legacy layout: choose the correct edition and root".into(),
            );
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
        Err(_) => return Err("Cannot verify alternate legacy layout".into()),
    }
    let mut collector = Collector {
        root: &root,
        c: &c,
        #[cfg(unix)]
        anchor: Some(open_root(&root)?),
        #[cfg(not(unix))]
        anchor: None,
        visited: 0,
        skipped: 0,
        bytes: 0,
        documents: Vec::new(),
    };
    for (name, json) in [("quick-notes", false), (edition.json_dir(), true)] {
        let path = Path::new(name);
        match fs::symlink_metadata(root.join(path)) {
            Ok(_) => collector.visit(path, path, json, 0)?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
            Err(_) => return Err("Cannot inspect source vault".into()),
        }
        p.set(if json { 90 } else { 45 })
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let initial = collector
            .anchor
            .as_ref()
            .ok_or("Missing source handle")?
            .metadata()
            .map_err(|_| "Cannot identify source")?;
        let final_root = open_root(&root)?
            .metadata()
            .map_err(|_| "Cannot identify source")?;
        if initial.dev() != final_root.dev() || initial.ino() != final_root.ino() {
            return Err("Selected source directory changed".into());
        }
    }
    if collector.documents.is_empty() {
        return Err("No supported saved documents in the selected vaults".into());
    }
    // Preserve portable names where possible; deterministic collision-safe
    // remapping is visible in the review before any new data directory exists.
    let mut names = BTreeSet::new();
    let mut mapped = 0;
    let mut serial = 1;
    for d in &mut collector.documents {
        let key = |name: &str| (d.json, portable_key(name));
        if validate_note_path(&d.name).is_err() || !names.insert(key(&d.name)) {
            loop {
                let name = format!("Imported document {serial}");
                serial += 1;
                if names.insert(key(&name)) {
                    d.name = name;
                    break;
                }
            }
            mapped += 1;
        }
    }
    let invalid_json = collector
        .documents
        .iter()
        .filter(|d| d.json && serde_json::from_str::<serde_json::Value>(&d.text).is_err())
        .count();
    c.check()?;
    p.set(100);
    Ok(Preview {
        edition,
        documents: collector.documents,
        skipped: collector.skipped,
        mapped,
        bytes: collector.bytes,
        invalid_json,
    })
}
pub fn create_copy(
    current: PathBuf,
    preview: Preview,
    c: Cancel,
    p: Progress,
) -> Result<PathBuf, String> {
    c.check()?;
    let mut total = 0usize;
    let mut names = BTreeSet::new();
    if preview.documents.is_empty() || preview.documents.len() > 200 {
        return Err("Invalid migration plan".into());
    }
    for d in &preview.documents {
        validate_note_path(&d.name).map_err(|e| e.to_string())?;
        core::bounded(&d.text)?;
        total = total
            .checked_add(d.text.len())
            .ok_or("Migration size overflow")?;
        if total > TOTAL || !names.insert((d.json, portable_key(&d.name))) {
            return Err("Invalid or duplicate migration plan".into());
        }
    }
    let parent = current.parent().ok_or("Invalid CPUI data directory")?;
    let dest = tempfile::Builder::new()
        .prefix("MooToolCPUI-imported-")
        .tempdir_in(parent)
        .map_err(|_| "Cannot create isolated import")?;
    let settings = serde_json::to_vec_pretty(&Settings::default()).map_err(|e| e.to_string())?;
    atomic(&dest.path().join("settings.json"), &settings).map_err(|e| e.to_string())?;
    let count = preview.documents.len();
    for (i, d) in preview.documents.into_iter().enumerate() {
        c.check()?;
        validate_note_path(&d.name).map_err(|e| e.to_string())?;
        let path = dest
            .path()
            .join(if d.json { "json-vault" } else { "notes" })
            .join(format!("{}.{}", d.name, if d.json { "json" } else { "md" }));
        if fs::symlink_metadata(&path).is_ok() {
            return Err("Duplicate import destination".into());
        }
        atomic(&path, d.text.as_bytes()).map_err(|e| e.to_string())?;
        p.set(10 + i * 80 / count.max(1));
    }
    c.check()?;
    p.set(100);
    Ok(dest.keep())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{services::backup, store::Store};
    fn fixture(root: &Path, edition: Edition) {
        fs::create_dir_all(root.join("quick-notes/Project")).unwrap();
        fs::create_dir_all(root.join("quick-notes/attachments")).unwrap();
        fs::create_dir_all(root.join(edition.json_dir())).unwrap();
        fs::write(root.join("quick-notes/Project/日本語.md"), "original 🐄\n").unwrap();
        fs::write(
            root.join("quick-notes/Project/日本語.txt"),
            "duplicate title distinct text",
        )
        .unwrap();
        fs::write(
            root.join("quick-notes/attachments/photo.png"),
            b"not a document",
        )
        .unwrap();
        fs::write(
            root.join(edition.json_dir()).join("Draft.json"),
            "{ invalid }",
        )
        .unwrap();
        fs::write(root.join("MooTool.db"), b"db must never be read").unwrap();
    }
    #[test]
    fn all_editions_copy_frozen_documents_and_roundtrip_saved_json() {
        for edition in [Edition::Classic, Edition::Electron, Edition::Tauri] {
            let temp = tempfile::tempdir().unwrap();
            let root = temp.path().join("Legacy");
            let current = temp.path().join("Current");
            fixture(&root, edition);
            let active = Store::open(current.clone()).unwrap();
            active.save_note("active unchanged").unwrap();
            let plan = preview(
                root.clone(),
                edition,
                current.clone(),
                Cancel::default(),
                Progress::default(),
            )
            .unwrap();
            assert_eq!(plan.counts(), (2, 1));
            assert_eq!(plan.mapped, 1);
            assert_eq!(plan.invalid_json, 1);
            assert!(plan.skipped >= 1);
            let renamed = plan
                .documents
                .iter()
                .find(|d| d.name.starts_with("Imported"))
                .unwrap()
                .name
                .clone();
            // Confirmation uses only frozen reviewed bytes, never reopens the legacy root.
            fs::write(
                root.join("quick-notes/Project/日本語.md"),
                "user subsequently edited",
            )
            .unwrap();
            let out = create_copy(
                current.clone(),
                plan,
                Cancel::default(),
                Progress::default(),
            )
            .unwrap();
            let store = Store::open(out).unwrap();
            assert_eq!(
                store.read_named_note("Project/日本語").unwrap(),
                "original 🐄\n"
            );
            assert_eq!(
                store.read_named_note(&renamed).unwrap(),
                "duplicate title distinct text"
            );
            assert_eq!(store.read_json_document("Draft").unwrap(), "{ invalid }");
            assert!(!store.root.join("MooTool.db").exists());
            assert!(!store.root.join("notes/attachments").exists());
            assert_eq!(
                fs::read_to_string(root.join("quick-notes/Project/日本語.md")).unwrap(),
                "user subsequently edited"
            );
            assert_eq!(active.note().unwrap(), "active unchanged");
            assert!(store.save_json_document("Draft", "overwrite").is_err());
            store
                .save_json_document("Project/New", "{\"a\":1}")
                .unwrap();
            let file = temp.path().join("backup.json");
            backup::export(
                store.clone(),
                file.clone(),
                Cancel::default(),
                Progress::default(),
            )
            .unwrap();
            let content: serde_json::Value =
                serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
            assert_eq!(content["schema"], 3);
            let snapshot = backup::inspect(file, Cancel::default(), Progress::default()).unwrap();
            assert_eq!(snapshot.json_count(), 2);
            let restored = backup::restore_copy(
                store.root.clone(),
                snapshot,
                Cancel::default(),
                Progress::default(),
            )
            .unwrap();
            let restored = Store::open(restored).unwrap();
            assert_eq!(restored.read_json_document("Draft").unwrap(), "{ invalid }");
            assert_eq!(
                restored.read_json_document("Project/New").unwrap(),
                "{\"a\":1}"
            );
            assert_eq!(
                restored.read_named_note("Project/日本語").unwrap(),
                "original 🐄\n"
            );
        }
    }
    #[test]
    fn reject_ambiguous_oversized_invalid_and_cancel_without_copy() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("legacy");
        let current = temp.path().join("current");
        fs::create_dir(&current).unwrap();
        fixture(&root, Edition::Classic);
        fs::create_dir(root.join("json-vault")).unwrap();
        let inspect = || {
            preview(
                root.clone(),
                Edition::Classic,
                current.clone(),
                Cancel::default(),
                Progress::default(),
            )
        };
        assert!(inspect().is_err());
        fs::remove_dir(root.join("json-vault")).unwrap();
        let file = root.join("quick-notes/oversize.md");
        fs::write(&file, vec![b'a'; core::MAX_TEXT + 1]).unwrap();
        assert!(inspect().is_err());
        fs::write(&file, [0xff]).unwrap();
        assert!(inspect().is_err());
        fs::remove_file(&file).unwrap();
        let cancel = Cancel::default();
        cancel.request();
        assert!(
            preview(
                root.clone(),
                Edition::Classic,
                current.clone(),
                cancel.clone(),
                Progress::default()
            )
            .is_err()
        );
        let plan = inspect().unwrap();
        assert!(create_copy(current, plan, cancel, Progress::default()).is_err());
        assert!(!fs::read_dir(temp.path()).unwrap().any(|entry| {
            entry
                .unwrap()
                .file_name()
                .to_string_lossy()
                .starts_with("MooToolCPUI-imported-")
        }));
    }
    #[cfg(unix)]
    #[test]
    fn linked_vault_and_leaf_are_not_read() {
        use std::os::unix::fs::symlink;
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("legacy");
        let current = temp.path().join("active");
        fs::create_dir(&current).unwrap();
        fixture(&root, Edition::Electron);
        let secret = temp.path().join("synthetic-external.txt");
        fs::write(&secret, "EXTERNAL").unwrap();
        symlink(secret, root.join("quick-notes/link.md")).unwrap();
        let plan = preview(
            root.clone(),
            Edition::Electron,
            current.clone(),
            Cancel::default(),
            Progress::default(),
        )
        .unwrap();
        assert!(plan.documents.iter().all(|d| !d.text.contains("EXTERNAL")));
        fs::rename(root.join("json-vault"), root.join("moved")).unwrap();
        symlink(root.join("moved"), root.join("json-vault")).unwrap();
        assert!(
            preview(
                root,
                Edition::Electron,
                current,
                Cancel::default(),
                Progress::default()
            )
            .is_err()
        );
    }
}
