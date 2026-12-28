use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::Arc,
};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Language {
    #[default]
    Chinese,
    English,
    Japanese,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    System,
    Light,
    #[default]
    Dark,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub schema_version: u32,
    pub language: Language,
    pub mode: Mode,
    pub accent: usize,
    pub font_size: u32,
    pub compact: bool,
    pub note_font_mono: bool,
    pub autosave_note: bool,
    pub remember_tool: bool,
    pub last_tool: String,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            schema_version: 1,
            language: Language::Chinese,
            mode: Mode::Dark,
            accent: 0,
            font_size: 14,
            compact: false,
            note_font_mono: false,
            autosave_note: true,
            remember_tool: false,
            last_tool: "home".into(),
        }
    }
}
impl Settings {
    pub fn normalize(&mut self) {
        self.accent = self.accent.min(4);
        self.font_size = self.font_size.clamp(12, 20);
        if self.last_tool.len() > 32 {
            self.last_tool = "home".into();
        }
    }
}

#[derive(Clone)]
pub struct Store {
    pub root: PathBuf,
    // The sibling lock stays held even while a restore directory is exchanged.
    _lock: Arc<File>,
}
impl Store {
    pub fn standard() -> io::Result<Self> {
        let root = if let Some(p) = std::env::var_os("MOOTOOL_CPUI_DATA_DIR") {
            PathBuf::from(p)
        } else {
            directories::ProjectDirs::from("com", "rememberber", "MooToolNextCPUI")
                .ok_or_else(|| io::Error::other("No application data folder"))?
                .data_local_dir()
                .to_path_buf()
        };
        Self::open(root)
    }
    pub fn open(root: PathBuf) -> io::Result<Self> {
        let parent = root
            .parent()
            .ok_or_else(|| io::Error::other("Data directory has no parent"))?;
        fs::create_dir_all(parent)?;
        let parent = fs::canonicalize(parent)?;
        let name = root
            .file_name()
            .ok_or_else(|| io::Error::other("Invalid data directory"))?;
        let root = parent.join(name);
        match fs::symlink_metadata(&root) {
            Ok(info) if !info.is_dir() || info.file_type().is_symlink() => {
                return Err(io::Error::other(
                    "Data directory is not a regular directory",
                ));
            }
            Ok(_) => (),
            Err(e) if e.kind() == io::ErrorKind::NotFound => fs::create_dir(&root)?,
            Err(e) => return Err(e),
        };
        let lock_name = format!(".{}.mootool-lock", name.to_string_lossy());
        let lock_path = parent.join(lock_name);
        if let Ok(info) = fs::symlink_metadata(&lock_path)
            && (!info.is_file() || info.file_type().is_symlink())
        {
            return Err(io::Error::other("Invalid lock file"));
        }
        let mut options = OpenOptions::new();
        options.create(true).truncate(false).read(true).write(true);
        no_follow(&mut options);
        let lock = options.open(lock_path)?;
        if !lock.metadata()?.is_file() {
            return Err(io::Error::other("Invalid lock file."));
        }
        lock.try_lock().map_err(|e| {
            io::Error::other(format!(
                "Data directory is already in use or cannot be locked: {e}"
            ))
        })?;
        Ok(Self {
            root,
            _lock: Arc::new(lock),
        })
    }
    pub fn load_settings(&self) -> io::Result<Settings> {
        match read_bounded(&self.root.join("settings.json"), 64 * 1024) {
            Ok(bytes) => {
                let mut s: Settings = serde_json::from_slice(&bytes).map_err(io::Error::other)?;
                if s.schema_version != 1 {
                    return Err(io::Error::other(
                        "Unsupported settings schema; existing file protected.",
                    ));
                }
                s.normalize();
                Ok(s)
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Settings::default()),
            Err(e) => Err(e),
        }
    }
    pub fn save_settings(&self, settings: &Settings) -> io::Result<()> {
        if settings.schema_version != 1 {
            return Err(io::Error::other("Unsupported settings schema"));
        }
        let data = serde_json::to_vec_pretty(settings).map_err(io::Error::other)?;
        atomic(&self.root.join("settings.json"), &data)
    }
    pub fn note(&self) -> io::Result<String> {
        match read_text_bounded(&self.root.join("quick-note.md"), crate::core::MAX_TEXT) {
            Ok(text) => Ok(text),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(String::new()),
            Err(e) => Err(e),
        }
    }
    pub fn save_note(&self, text: &str) -> io::Result<()> {
        crate::core::bounded(text).map_err(io::Error::other)?;
        atomic(&self.root.join("quick-note.md"), text.as_bytes())
    }

    pub fn note_names(&self) -> io::Result<Vec<String>> {
        let dir = self.root.join("notes");
        match fs::symlink_metadata(&dir) {
            Ok(info) if !info.is_dir() || info.file_type().is_symlink() => {
                return Err(io::Error::other("Invalid notes directory"));
            }
            Ok(_) => (),
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(e),
        }
        let mut names = Vec::new();
        for (index, entry) in fs::read_dir(&dir)?.enumerate() {
            if index >= 2000 {
                return Err(io::Error::other("Too many directory entries"));
            }
            let entry = entry?;
            if !entry.file_type()?.is_file()
                || entry.path().extension().and_then(|s| s.to_str()) != Some("md")
            {
                continue;
            }
            let name = entry
                .path()
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_owned();
            if validate_note_name(&name).is_ok() {
                names.push(name);
                if names.len() > 200 {
                    return Err(io::Error::other("Too many notes (limit 200)"));
                }
            }
        }
        names.sort_by_cached_key(|s| s.to_lowercase());
        Ok(names)
    }
    fn named_path(&self, name: &str) -> io::Result<PathBuf> {
        validate_note_name(name)?;
        let dir = self.root.join("notes");
        if let Ok(info) = fs::symlink_metadata(&dir)
            && (!info.is_dir() || info.file_type().is_symlink())
        {
            return Err(io::Error::other("Invalid notes directory"));
        }
        Ok(dir.join(format!("{name}.md")))
    }
    pub fn create_named_note(&self, name: &str) -> io::Result<()> {
        let p = self.named_path(name)?;
        let names = self.note_names()?;
        if names.len() >= 200 {
            return Err(io::Error::other("Too many notes (limit 200)"));
        }
        if names
            .iter()
            .any(|n| n.to_lowercase() == name.to_lowercase())
        {
            return Err(io::Error::new(
                io::ErrorKind::AlreadyExists,
                "A note with this name already exists",
            ));
        }
        let dir = p
            .parent()
            .ok_or_else(|| io::Error::other("Missing notes directory"))?;
        fs::create_dir_all(dir)?;
        let temp = tempfile::NamedTempFile::new_in(dir)?;
        temp.as_file().sync_all()?;
        temp.persist_noclobber(p).map_err(|e| e.error)?;
        Ok(())
    }
    pub fn read_named_note(&self, name: &str) -> io::Result<String> {
        let p = self.named_path(name)?;
        read_text_bounded(&p, crate::core::MAX_TEXT)
    }
    pub fn save_named_note(&self, name: &str, text: &str) -> io::Result<()> {
        crate::core::bounded(text).map_err(io::Error::other)?;
        let p = self.named_path(name)?;
        let info = fs::symlink_metadata(&p)?;
        if !info.is_file() || info.file_type().is_symlink() {
            return Err(io::Error::other("Invalid note path"));
        }
        atomic(&p, text.as_bytes())
    }
}

pub(super) fn validate_note_name(name: &str) -> io::Result<()> {
    let upper = name.to_ascii_uppercase();
    let reserved = [
        "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
        "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    ];
    if name.is_empty()
        || name.len() > 120
        || name != name.trim()
        || reserved.contains(&upper.as_str())
        || !name
            .chars()
            .all(|c| c.is_alphanumeric() || c == ' ' || c == '-' || c == '_')
    {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Use letters, numbers, spaces, hyphens or underscores, no paths.",
        ));
    }
    Ok(())
}

/// All owned data files must be regular and bounded; never follow a symlink.
fn no_follow(options: &mut OpenOptions) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.custom_flags(0x00200000);
    }
}

pub(super) fn read_bounded(path: &Path, limit: usize) -> io::Result<Vec<u8>> {
    let info = fs::symlink_metadata(path)?;
    if !info.is_file() || info.file_type().is_symlink() || info.len() > limit as u64 {
        return Err(io::Error::other("Invalid, linked, or oversized file"));
    }
    let mut data = Vec::new();
    let mut options = OpenOptions::new();
    options.read(true);
    no_follow(&mut options);
    let handle = options.open(path)?;
    if !handle.metadata()?.is_file() || handle.metadata()?.len() > limit as u64 {
        return Err(io::Error::other("Invalid or oversized file handle"));
    }
    handle.take(limit as u64 + 1).read_to_end(&mut data)?;
    if data.len() > limit {
        return Err(io::Error::other("File exceeds allowed size"));
    }
    Ok(data)
}
fn read_text_bounded(path: &Path, limit: usize) -> io::Result<String> {
    String::from_utf8(read_bounded(path, limit)?).map_err(io::Error::other)
}

pub(super) fn atomic(path: &Path, data: &[u8]) -> io::Result<()> {
    if let Ok(info) = fs::symlink_metadata(path)
        && (!info.is_file() || info.file_type().is_symlink())
    {
        return Err(io::Error::other("Cannot replace a non-regular file"));
    }
    let dir = path
        .parent()
        .ok_or_else(|| io::Error::other("Missing data folder"))?;
    fs::create_dir_all(dir)?;
    let mut temp = tempfile::NamedTempFile::new_in(dir)?;
    temp.write_all(data)?;
    temp.as_file().sync_all()?;
    temp.persist(path).map_err(|e| e.error)?;
    // Sync the containing directory on systems that support directory fsync.
    #[cfg(unix)]
    File::open(dir)?.sync_all()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exclusive_lock_released_after_drop() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("vault");
        let first = Store::open(root.clone()).unwrap();
        assert!(Store::open(root.clone()).is_err());
        drop(first);
        assert!(Store::open(root).is_ok());
    }
    #[cfg(unix)]
    #[test]
    fn links_and_oversized_settings_are_rejected_without_modifying_target() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().unwrap();
        let s = Store::open(dir.path().join("vault")).unwrap();
        let other = dir.path().join("external.txt");
        fs::write(&other, "untouched").unwrap();
        symlink(&other, s.root.join("quick-note.md")).unwrap();
        assert!(s.note().is_err());
        assert!(s.save_note("bad").is_err());
        assert_eq!(fs::read_to_string(other).unwrap(), "untouched");
        fs::write(s.root.join("settings.json"), vec![b'a'; 65537]).unwrap();
        assert!(s.load_settings().is_err());
    }
    #[test]
    fn settings_and_notes_independent() {
        let dir = tempfile::tempdir().unwrap();
        let s = Store::open(dir.path().join("vault")).unwrap();
        let mut prefs = s.load_settings().unwrap();
        assert_eq!(prefs.mode, Mode::Dark);
        assert!(s.note().unwrap().is_empty());
        prefs.language = Language::Japanese;
        s.save_settings(&prefs).unwrap();
        s.save_note("実験 🐄").unwrap();
        assert_eq!(s.load_settings().unwrap(), prefs);
        assert_eq!(s.note().unwrap(), "実験 🐄");
        s.save_note("new").unwrap();
        assert_eq!(s.note().unwrap(), "new");
    }
    #[test]
    fn named_notes_no_overwrite_and_no_traversal() {
        let dir = tempfile::tempdir().unwrap();
        let s = Store::open(dir.path().join("vault")).unwrap();
        s.save_note("original").unwrap();
        s.create_named_note("项目 A").unwrap();
        s.save_named_note("项目 A", "second note").unwrap();
        assert_eq!(s.note_names().unwrap(), vec!["项目 A"]);
        assert_eq!(s.read_named_note("项目 A").unwrap(), "second note");
        assert!(s.create_named_note("项目 a").is_err());
        assert!(s.create_named_note("../escape").is_err());
        assert!(s.create_named_note("CON").is_err());
        assert_eq!(s.note().unwrap(), "original");
        assert_eq!(s.read_named_note("项目 A").unwrap(), "second note");
    }
    #[test]
    fn settings_schema_backwards_and_future_unknown() {
        let dir = tempfile::tempdir().unwrap();
        let s = Store::open(dir.path().join("vault")).unwrap();
        fs::write(s.root.join("settings.json"), r#"{"language":"english"}"#).unwrap();
        assert_eq!(s.load_settings().unwrap().schema_version, 1);
        fs::write(s.root.join("settings.json"), r#"{"schema_version":99}"#).unwrap();
        assert!(s.load_settings().is_err());
        assert_eq!(
            fs::read_to_string(s.root.join("settings.json")).unwrap(),
            r#"{"schema_version":99}"#
        );
    }
    #[test]
    fn corrupt_settings_are_not_overwritten_on_read() {
        let dir = tempfile::tempdir().unwrap();
        let s = Store::open(dir.path().join("vault")).unwrap();
        fs::write(s.root.join("settings.json"), "bad").unwrap();
        assert!(s.load_settings().is_err());
        assert_eq!(
            fs::read_to_string(s.root.join("settings.json")).unwrap(),
            "bad"
        );
    }
}
