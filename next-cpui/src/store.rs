use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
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

pub struct Store {
    pub root: PathBuf,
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
        Ok(Self { root })
    }
    pub fn load_settings(&self) -> io::Result<Settings> {
        match fs::read(self.root.join("settings.json")) {
            Ok(bytes) => {
                let mut s: Settings = serde_json::from_slice(&bytes).map_err(io::Error::other)?;
                s.normalize();
                Ok(s)
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Settings::default()),
            Err(e) => Err(e),
        }
    }
    pub fn save_settings(&self, settings: &Settings) -> io::Result<()> {
        let data = serde_json::to_vec_pretty(settings).map_err(io::Error::other)?;
        atomic(&self.root.join("settings.json"), &data)
    }
    pub fn note(&self) -> io::Result<String> {
        match fs::read_to_string(self.root.join("quick-note.md")) {
            Ok(text) if text.len() <= crate::core::MAX_TEXT => Ok(text),
            Ok(_) => Err(io::Error::other("Note exceeds size limit")),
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
        for entry in fs::read_dir(&dir)? {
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
        let stat = fs::symlink_metadata(&p)?;
        if !stat.is_file()
            || stat.file_type().is_symlink()
            || stat.len() > crate::core::MAX_TEXT as u64
        {
            return Err(io::Error::other("Invalid or oversized note"));
        }
        let text = fs::read_to_string(p)?;
        crate::core::bounded(&text).map_err(io::Error::other)?;
        Ok(text)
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

fn validate_note_name(name: &str) -> io::Result<()> {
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

fn atomic(path: &Path, data: &[u8]) -> io::Result<()> {
    let dir = path
        .parent()
        .ok_or_else(|| io::Error::other("Missing data folder"))?;
    fs::create_dir_all(dir)?;
    let mut temp = tempfile::NamedTempFile::new_in(dir)?;
    temp.write_all(data)?;
    temp.as_file().sync_all()?;
    temp.persist(path).map_err(|e| e.error)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn settings_and_notes_independent() {
        let dir = tempfile::tempdir().unwrap();
        let s = Store {
            root: dir.path().to_path_buf(),
        };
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
        let s = Store {
            root: dir.path().to_path_buf(),
        };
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
    fn corrupt_settings_are_not_overwritten_on_read() {
        let dir = tempfile::tempdir().unwrap();
        let s = Store {
            root: dir.path().to_path_buf(),
        };
        fs::write(dir.path().join("settings.json"), "bad").unwrap();
        assert!(s.load_settings().is_err());
        assert_eq!(
            fs::read_to_string(dir.path().join("settings.json")).unwrap(),
            "bad"
        );
    }
}
