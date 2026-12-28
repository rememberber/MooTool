use super::task::{Cancel, Progress};
use crate::{
    core,
    store::{Settings, Store, atomic, read_bounded, validate_note_path},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::BTreeSet, io::Write, path::PathBuf};
const LIMIT: usize = 32 * 1024 * 1024;
const PRODUCT: &str = "next-cpui";
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Note {
    name: String,
    text: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Snapshot {
    pub settings: Settings,
    pub default_note: String,
    notes: Vec<Note>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    json: Vec<Note>,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    product: String,
    schema: u32,
    sha256: String,
    data: Snapshot,
}
fn digest(data: &Snapshot) -> Result<String, String> {
    let bytes = serde_json::to_vec(data).map_err(|e| e.to_string())?;
    if bytes.len() > LIMIT {
        return Err("Backup exceeds 32 MiB.".into());
    }
    Ok(format!("{:x}", Sha256::digest(bytes)))
}
fn validate(snapshot: &Snapshot) -> Result<(), String> {
    core::bounded(&snapshot.default_note)?;
    if snapshot.notes.len() > 200 || snapshot.json.len() > 200 {
        return Err("Too many backup notes.".into());
    }
    let mut size = snapshot.default_note.len();
    for list in [&snapshot.notes, &snapshot.json] {
        let mut names = BTreeSet::new();
        for n in list {
            validate_note_path(&n.name).map_err(|e| e.to_string())?;
            if !names.insert(n.name.to_lowercase()) {
                return Err("Duplicate note name in backup.".into());
            }
            core::bounded(&n.text)?;
            size = size
                .checked_add(n.text.len())
                .ok_or("Backup size overflow.")?;
            if size > LIMIT {
                return Err("Backup exceeds 32 MiB.".into());
            }
        }
    }
    let mut prefs = snapshot.settings.clone();
    prefs.normalize();
    if prefs.schema_version != 1 || prefs != snapshot.settings {
        return Err("Invalid settings in backup.".into());
    }
    Ok(())
}
impl Snapshot {
    pub fn count(&self) -> usize {
        self.notes.len() + 1
    }
    pub fn json_count(&self) -> usize {
        self.json.len()
    }
    pub fn text_bytes(&self) -> usize {
        self.default_note.len()
            + self
                .notes
                .iter()
                .chain(&self.json)
                .map(|n| n.text.len())
                .sum::<usize>()
    }
}
pub fn export(store: Store, path: PathBuf, c: Cancel, p: Progress) -> Result<PathBuf, String> {
    c.check()?;
    let settings = store.load_settings().map_err(|e| e.to_string())?;
    let default_note = store.note().map_err(|e| e.to_string())?;
    let names = store.note_names().map_err(|e| e.to_string())?;
    let total = names.len().max(1);
    let mut notes = Vec::new();
    let mut size = default_note.len();
    for (i, name) in names.into_iter().enumerate() {
        c.check()?;
        let text = store.read_named_note(&name).map_err(|e| e.to_string())?;
        size += text.len();
        if size > LIMIT {
            return Err("Backup exceeds 32 MiB.".into());
        }
        notes.push(Note { name, text });
        p.set(10 + i * 70 / total);
    }
    let mut json = Vec::new();
    for name in store.json_names().map_err(|e| e.to_string())? {
        c.check()?;
        let text = store.read_json_document(&name).map_err(|e| e.to_string())?;
        size += text.len();
        if size > LIMIT {
            return Err("Backup exceeds 32 MiB.".into());
        }
        json.push(Note { name, text });
    }
    let data = Snapshot {
        settings,
        default_note,
        notes,
        json,
    };
    validate(&data)?;
    let envelope = Envelope {
        product: PRODUCT.into(),
        schema: if !data.json.is_empty() {
            3
        } else if data.notes.iter().any(|n| n.name.contains('/')) {
            2
        } else {
            1
        },
        sha256: digest(&data)?,
        data,
    };
    let bytes = serde_json::to_vec_pretty(&envelope).map_err(|e| e.to_string())?;
    if bytes.len() > LIMIT {
        return Err("Serialized backup exceeds 32 MiB.".into());
    }
    let dir = path.parent().ok_or("No backup destination.")?;
    let mut stage = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    stage.write_all(&bytes).map_err(|e| e.to_string())?;
    stage.as_file().sync_all().map_err(|e| e.to_string())?;
    c.check()?;
    // Do not replace any existing destination even if the native dialog offered it.
    stage
        .persist_noclobber(&path)
        .map_err(|e| e.error.to_string())?;
    p.set(100);
    Ok(path)
}
pub fn inspect(path: PathBuf, c: Cancel, p: Progress) -> Result<Snapshot, String> {
    c.check()?;
    let bytes = read_bounded(&path, LIMIT).map_err(|e| e.to_string())?;
    p.set(40);
    c.check()?;
    let env: Envelope = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    if env.product != PRODUCT
        || !matches!(env.schema, 1..=3)
        || (env.schema < 3 && !env.data.json.is_empty())
        || (env.schema == 1 && env.data.notes.iter().any(|n| n.name.contains('/')))
    {
        return Err("Unsupported backup product or schema.".into());
    }
    validate(&env.data)?;
    if env.sha256 != digest(&env.data)? {
        return Err("Backup checksum mismatch.".into());
    }
    c.check()?;
    p.set(100);
    Ok(env.data)
}
/// Restore only to a fresh sibling directory. The active data is never replaced.
pub fn restore_copy(
    current_root: PathBuf,
    snapshot: Snapshot,
    c: Cancel,
    p: Progress,
) -> Result<PathBuf, String> {
    c.check()?;
    validate(&snapshot)?;
    let parent = current_root.parent().ok_or("Invalid current directory.")?;
    let dest = tempfile::Builder::new()
        .prefix("MooToolCPUI-restored-")
        .tempdir_in(parent)
        .map_err(|e| e.to_string())?;
    let base = dest.path();
    let data = serde_json::to_vec_pretty(&snapshot.settings).map_err(|e| e.to_string())?;
    atomic(&base.join("settings.json"), &data).map_err(|e| e.to_string())?;
    atomic(
        &base.join("quick-note.md"),
        snapshot.default_note.as_bytes(),
    )
    .map_err(|e| e.to_string())?;
    let total = snapshot.notes.len().max(1);
    for (i, note) in snapshot.notes.iter().enumerate() {
        c.check()?;
        atomic(
            &base.join("notes").join(format!("{}.md", note.name)),
            note.text.as_bytes(),
        )
        .map_err(|e| e.to_string())?;
        p.set(10 + i * 80 / total);
    }
    for note in &snapshot.json {
        c.check()?;
        atomic(
            &base.join("json-vault").join(format!("{}.json", note.name)),
            note.text.as_bytes(),
        )
        .map_err(|e| e.to_string())?;
    }
    c.check()?;
    // Keep only an entirely built copy. Partial data is removed by TempDir's destructor.
    let path = dest.keep();
    p.set(100);
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    #[test]
    fn roundtrip_to_separate_folder_no_overwrite() {
        let temp = tempfile::tempdir().unwrap();
        let store = Store::open(temp.path().join("vault")).unwrap();
        store.save_note("original").unwrap();
        store.create_named_note("测试 A").unwrap();
        store.save_named_note("测试 A", "中文 🐄").unwrap();
        let file = temp.path().join("backup.json");
        export(
            store.clone(),
            file.clone(),
            Cancel::default(),
            Progress::default(),
        )
        .unwrap();
        assert!(
            export(
                store.clone(),
                file.clone(),
                Cancel::default(),
                Progress::default()
            )
            .is_err()
        );
        let snapshot = inspect(file, Cancel::default(), Progress::default()).unwrap();
        assert_eq!(snapshot.count(), 2);
        let restored = restore_copy(
            store.root.clone(),
            snapshot,
            Cancel::default(),
            Progress::default(),
        )
        .unwrap();
        let other = Store::open(restored).unwrap();
        assert_eq!(other.note().unwrap(), "original");
        assert_eq!(other.read_named_note("测试 A").unwrap(), "中文 🐄");
        other.save_note("only the restored copy").unwrap();
        assert_eq!(store.note().unwrap(), "original");
    }
    #[test]
    fn nested_notes_use_schema_two_and_restore_exactly() {
        let temp = tempfile::tempdir().unwrap();
        let store = Store::open(temp.path().join("vault")).unwrap();
        store.create_named_note("Project/中文").unwrap();
        store.save_named_note("Project/中文", "nested").unwrap();
        let file = temp.path().join("nested.json");
        export(
            store.clone(),
            file.clone(),
            Cancel::default(),
            Progress::default(),
        )
        .unwrap();
        let envelope: serde_json::Value =
            serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        assert_eq!(envelope["schema"], 2);
        let snapshot = inspect(file, Cancel::default(), Progress::default()).unwrap();
        let restored = restore_copy(
            store.root.clone(),
            snapshot,
            Cancel::default(),
            Progress::default(),
        )
        .unwrap();
        assert_eq!(
            Store::open(restored)
                .unwrap()
                .read_named_note("Project/中文")
                .unwrap(),
            "nested"
        );
    }
    #[test]
    fn rejects_tampered_and_traversal_and_cancel() {
        let temp = tempfile::tempdir().unwrap();
        let store = Store::open(temp.path().join("vault")).unwrap();
        let f = temp.path().join("backup.json");
        export(
            store.clone(),
            f.clone(),
            Cancel::default(),
            Progress::default(),
        )
        .unwrap();
        let mut v: serde_json::Value = serde_json::from_slice(&fs::read(&f).unwrap()).unwrap();
        v["data"]["default_note"] = serde_json::Value::String("tampered".into());
        fs::write(&f, serde_json::to_vec(&v).unwrap()).unwrap();
        assert!(inspect(f, Cancel::default(), Progress::default()).is_err());
        let bad = Snapshot {
            settings: Settings::default(),
            default_note: String::new(),
            json: vec![],
            notes: vec![Note {
                name: "../escape".into(),
                text: "x".into(),
            }],
        };
        assert!(
            restore_copy(
                store.root.clone(),
                bad,
                Cancel::default(),
                Progress::default()
            )
            .is_err()
        );
        let c = Cancel::default();
        c.request();
        assert!(
            export(
                store,
                temp.path().join("cancel.json"),
                c,
                Progress::default()
            )
            .is_err()
        );
        assert!(!temp.path().join("cancel.json").exists());
    }
}
