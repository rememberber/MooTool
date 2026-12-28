use std::{
    collections::{HashMap, HashSet},
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
    sync::{Mutex, TryLockError},
};

use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, EventTarget, Manager, Webview};
use unicode_normalization::UnicodeNormalization;
use uuid::Uuid;

use crate::{contracts::tool_webview::ManagedToolId, state::ToolWebviewManager};

const STATUS_CHANGED: &str = "mootool://batch-rename-status-changed";
const JOURNAL_LIMIT: u64 = 2_000_000;
const PRESET_LIMIT: usize = 30;
const PRESET_FILE_LIMIT: u64 = 128 * 1024;
const REGEX_OUTPUT_LIMIT: usize = 4096;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenameFile {
    pub id: String,
    pub name: String,
    pub path: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenameRow {
    pub id: String,
    pub name: String,
    pub path: String,
    pub new_name: String,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub issue: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenamePreview {
    pub token: Option<String>,
    pub rows: Vec<RenameRow>,
    pub changed_count: usize,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenameStatus {
    pub undo_available: bool,
    pub recovery_required: bool,
    pub journal_path: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenameResult {
    pub changed_count: usize,
    pub files: Vec<RenameFile>,
    pub status: RenameStatus,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Options {
    find: String,
    replacement: String,
    prefix: String,
    suffix: String,
    case_sensitive: bool,
    preserve_extension: bool,
    regex: bool,
    replace_all: bool,
    numbering: bool,
    start: i64,
    width: usize,
    separator: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RenamePreset {
    pub name: String,
    pub options: Value,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
struct Identity {
    dev: String,
    ino: String,
    size: String,
    #[serde(rename = "mtimeNs")]
    mtime_ns: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Move {
    source: String,
    target: String,
    temporary: String,
    identity: Identity,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Journal {
    version: u8,
    phase: String,
    moves: Vec<Move>,
    #[serde(skip_serializing_if = "Option::is_none")]
    previous: Option<Box<Journal>>,
}

struct Plan {
    owner: u64,
    moves: Vec<Move>,
}

struct Selection {
    files: Vec<RenameFile>,
    identities: HashMap<String, Identity>,
}

pub struct BatchRenameService {
    journal_path: PathBuf,
    selections: HashMap<u64, Selection>,
    plans: HashMap<String, Plan>,
}

impl BatchRenameService {
    pub fn new(directory: PathBuf) -> Self {
        Self {
            journal_path: directory.join("batch-rename-journal.json"),
            selections: HashMap::new(),
            plans: HashMap::new(),
        }
    }

    fn release(&mut self, owner: u64) {
        self.selections.remove(&owner);
        self.plans.retain(|_, plan| plan.owner != owner);
    }

    fn select(&mut self, owner: u64, paths: &[String]) -> Result<Vec<RenameFile>, String> {
        if paths.len() > 500 {
            return fail("limit");
        }
        let mut selected = Vec::<RenameFile>::new();
        let mut identities = HashMap::new();
        for path in paths {
            let original = PathBuf::from(path);
            if !original.is_absolute() {
                return fail("file");
            }
            let parent = fs::canonicalize(original.parent().ok_or_else(|| coded("file"))?)
                .map_err(|_| coded("file"))?;
            let requested = original
                .file_name()
                .and_then(|name| name.to_str())
                .ok_or_else(|| coded("file"))?;
            let names = directory_names(&parent)?;
            let name = names
                .iter()
                .find(|name| name.as_str() == requested)
                .or_else(|| {
                    names
                        .iter()
                        .find(|name| rename_name_key(name) == rename_name_key(requested))
                })
                .ok_or_else(|| coded("file"))?;
            let canonical = parent.join(name);
            let identity = file_identity(&canonical)?.ok_or_else(|| coded("file"))?;
            let file = selected
                .iter()
                .find(|file| file.path == canonical.to_string_lossy())
                .cloned()
                .unwrap_or_else(|| RenameFile {
                    id: Uuid::new_v4().to_string(),
                    path: canonical.to_string_lossy().into_owned(),
                    name: name.clone(),
                });
            if !selected.iter().any(|item| item.id == file.id) {
                selected.push(file.clone());
            }
            identities.insert(file.id, identity);
        }
        if selected.len() > 500 {
            return fail("limit");
        }
        self.plans.retain(|_, plan| plan.owner != owner);
        let files = selected.clone();
        self.selections
            .insert(owner, Selection { files, identities });
        Ok(selected)
    }

    fn preview(&mut self, owner: u64, ids: &Value, input: &Value) -> Result<RenamePreview, String> {
        if self.status()?.recovery_required {
            return fail("recovery");
        }
        self.plans.retain(|_, plan| plan.owner != owner);
        let ids = ids.as_array().ok_or_else(|| coded("selection"))?;
        if ids.is_empty()
            || ids.len() > 500
            || ids.iter().collect::<HashSet<_>>().len() != ids.len()
        {
            return fail("selection");
        }
        let options = normalize_options(input)?;
        let regex = compile_regex(&options)?;
        let selection = self
            .selections
            .get(&owner)
            .ok_or_else(|| coded("selection"))?;
        let mut files = Vec::new();
        for id in ids {
            let Some(id) = id.as_str() else {
                return fail("selection");
            };
            let Some(file) = selection.files.iter().find(|file| file.id == id) else {
                return fail("selection");
            };
            files.push(file.clone());
        }
        let mut rows = Vec::new();
        let mut moves = Vec::new();
        let mut target_keys: HashMap<String, Vec<usize>> = HashMap::new();
        let mut identities: HashMap<String, Vec<usize>> = HashMap::new();
        for (index, file) in files.iter().enumerate() {
            let new_name = rename_candidate(&file.name, &options, regex.as_ref(), index)?;
            let mut row = RenameRow {
                id: file.id.clone(),
                name: file.name.clone(),
                path: file.path.clone(),
                new_name: new_name.clone(),
                status: if new_name == file.name {
                    "unchanged".into()
                } else {
                    "ready".into()
                },
                issue: None,
            };
            let current = file_identity(Path::new(&file.path))?;
            let granted = selection.identities.get(&file.id);
            if current
                .as_ref()
                .zip(granted)
                .is_none_or(|(current, granted)| current != granted)
            {
                row.status = "conflict".into();
                row.issue = Some("changed".into());
                rows.push(row);
                continue;
            }
            let identity = current.unwrap();
            let identity_key = format!("{}:{}", identity.dev, identity.ino);
            identities.entry(identity_key).or_default().push(rows.len());
            if row.status != "unchanged" {
                if !valid_rename_name(&new_name) {
                    row.status = "conflict".into();
                    row.issue = Some("invalidName".into());
                } else {
                    let key = Path::new(&file.path)
                        .parent()
                        .unwrap_or(Path::new(""))
                        .join(rename_name_key(&new_name));
                    target_keys
                        .entry(key.to_string_lossy().into_owned())
                        .or_default()
                        .push(rows.len());
                    moves.push(Move {
                        source: file.path.clone(),
                        target: Path::new(&file.path)
                            .parent()
                            .unwrap_or(Path::new(""))
                            .join(&new_name)
                            .to_string_lossy()
                            .into_owned(),
                        temporary: Path::new(&file.path)
                            .parent()
                            .unwrap_or(Path::new(""))
                            .join(format!(".mootool-rename-{}", Uuid::new_v4()))
                            .to_string_lossy()
                            .into_owned(),
                        identity,
                    });
                }
            }
            rows.push(row);
        }
        for indexes in target_keys.values() {
            if indexes.len() > 1 {
                for index in indexes {
                    rows[*index].status = "conflict".into();
                    rows[*index].issue = Some("duplicate".into());
                }
            }
        }
        for indexes in identities.values() {
            if indexes.len() > 1 {
                for index in indexes {
                    rows[*index].status = "conflict".into();
                    rows[*index].issue = Some("sameFile".into());
                }
            }
        }
        let source_keys: HashSet<String> = moves.iter().map(|move_| nfc(&move_.source)).collect();
        for row in rows.iter_mut().filter(|row| row.status == "ready") {
            let parent = Path::new(&row.path).parent().unwrap_or(Path::new(""));
            let occupied = directory_names(parent)?
                .into_iter()
                .filter(|name| rename_name_key(name) == rename_name_key(&row.new_name));
            if occupied
                .into_iter()
                .any(|name| !source_keys.contains(&nfc(&parent.join(name).to_string_lossy())))
            {
                row.status = "conflict".into();
                row.issue = Some("occupied".into());
            }
        }
        self.plans.retain(|_, plan| plan.owner != owner);
        let changed_count = rows.iter().filter(|row| row.status == "ready").count();
        let token = if rows.iter().any(|row| row.status == "conflict") || moves.is_empty() {
            None
        } else {
            Some(Uuid::new_v4().to_string())
        };
        if let Some(token) = &token {
            self.plans.insert(token.clone(), Plan { owner, moves });
        }
        Ok(RenamePreview {
            token,
            rows,
            changed_count,
        })
    }

    fn execute(&mut self, owner: u64, token: &Value) -> Result<RenameResult, String> {
        let token = token.as_str().ok_or_else(|| coded("preview"))?;
        let plan = self.plans.get(token).ok_or_else(|| coded("preview"))?;
        if plan.owner != owner {
            return fail("preview");
        }
        let moves = plan.moves.clone();
        self.plans.remove(token);
        self.preflight(&moves)?;
        let previous = self.read_journal()?;
        if previous
            .as_ref()
            .is_some_and(|journal| journal.phase == "pending")
        {
            return fail("recovery");
        }
        let journal = Journal {
            version: 1,
            phase: "pending".into(),
            moves: moves.clone(),
            previous: previous.map(Box::new),
        };
        self.apply_batch(&journal, || {
            self.save_journal(&Journal {
                version: 1,
                phase: "done".into(),
                moves: moves.clone(),
                previous: None,
            })
        })?;
        self.update_selections(&moves);
        Ok(RenameResult {
            changed_count: moves.len(),
            files: self.files(owner),
            status: self.status()?,
        })
    }

    fn undo(&mut self, owner: u64) -> Result<RenameResult, String> {
        let journal = self.read_journal()?.ok_or_else(|| coded("undo"))?;
        if journal.phase == "pending" {
            self.rollback(&journal)?;
            let reversed = journal
                .moves
                .iter()
                .map(|move_| Move {
                    source: move_.target.clone(),
                    target: move_.source.clone(),
                    temporary: move_.temporary.clone(),
                    identity: move_.identity.clone(),
                })
                .collect::<Vec<_>>();
            self.update_selections(&reversed);
            return Ok(RenameResult {
                changed_count: journal.moves.len(),
                files: self.files(owner),
                status: self.status()?,
            });
        }
        let moves = journal
            .moves
            .iter()
            .map(|move_| Move {
                source: move_.target.clone(),
                target: move_.source.clone(),
                temporary: Path::new(&move_.source)
                    .parent()
                    .unwrap_or(Path::new(""))
                    .join(format!(".mootool-rename-{}", Uuid::new_v4()))
                    .to_string_lossy()
                    .into_owned(),
                identity: move_.identity.clone(),
            })
            .collect::<Vec<_>>();
        self.preflight(&moves)?;
        let pending = Journal {
            version: 1,
            phase: "pending".into(),
            moves: moves.clone(),
            previous: Some(Box::new(journal)),
        };
        self.apply_batch(&pending, || self.remove_journal())?;
        self.update_selections(&moves);
        Ok(RenameResult {
            changed_count: moves.len(),
            files: self.files(owner),
            status: self.status()?,
        })
    }

    fn status(&self) -> Result<RenameStatus, String> {
        let journal = self.read_journal()?;
        Ok(RenameStatus {
            undo_available: journal.is_some(),
            recovery_required: journal
                .as_ref()
                .is_some_and(|journal| journal.phase == "pending"),
            journal_path: self.journal_path.to_string_lossy().into_owned(),
        })
    }

    fn files(&self, owner: u64) -> Vec<RenameFile> {
        self.selections
            .get(&owner)
            .map(|selection| selection.files.clone())
            .unwrap_or_default()
    }

    fn preflight(&self, moves: &[Move]) -> Result<(), String> {
        let sources: HashSet<String> = moves.iter().map(|move_| nfc(&move_.source)).collect();
        for move_ in moves {
            let current =
                file_identity(Path::new(&move_.source))?.ok_or_else(|| coded("changed"))?;
            if current != move_.identity {
                return fail("changed");
            }
            let parent = Path::new(&move_.target).parent().unwrap_or(Path::new(""));
            let target_name = Path::new(&move_.target)
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or_default();
            let occupied = directory_names(parent)?;
            if occupied
                .into_iter()
                .filter(|name| rename_name_key(name) == rename_name_key(target_name))
                .any(|name| !sources.contains(&nfc(&parent.join(name).to_string_lossy())))
            {
                return fail("occupied");
            }
        }
        Ok(())
    }

    // A batch is complete only after the undo record has been committed as well.
    fn apply_batch(
        &self,
        pending: &Journal,
        commit: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), String> {
        self.save_journal(pending)?;
        let result = self
            .run(&pending.moves)
            .map_err(|error| {
                if unsupported_io(&error) {
                    coded("unsupported")
                } else {
                    error.to_string()
                }
            })
            .and_then(|()| commit());
        if result.is_err() {
            self.rollback(pending).map_err(|_| coded("recovery"))?;
        }
        result
    }

    fn run(&self, moves: &[Move]) -> Result<(), std::io::Error> {
        for move_ in moves {
            relocate(&move_.source, &move_.temporary, &move_.identity)?;
        }
        for move_ in moves {
            relocate(&move_.temporary, &move_.target, &move_.identity)?;
        }
        Ok(())
    }

    fn rollback(&self, journal: &Journal) -> Result<(), String> {
        let mut restore = Vec::new();
        for move_ in &journal.moves {
            let source = exact_identity(Path::new(&move_.source))?;
            let temp = exact_identity(Path::new(&move_.temporary))?;
            let target = exact_identity(Path::new(&move_.target))?;
            let owned = [source.clone(), temp.clone(), target.clone()]
                .into_iter()
                .flatten()
                .filter(|file| file.1 == move_.identity)
                .collect::<Vec<_>>();
            if source.as_ref().is_some_and(|file| file.1 == move_.identity) {
                for file in &owned {
                    if file.0 != source.as_ref().unwrap().0 {
                        fs::remove_file(&file.0).map_err(|error| error.to_string())?;
                    }
                }
                continue;
            }
            if temp.as_ref().is_some_and(|file| file.1 != move_.identity) {
                return fail("recovery");
            }
            let Some(file) = owned.first() else {
                return fail("recovery");
            };
            if temp.is_none() {
                relocate(&file.0.to_string_lossy(), &move_.temporary, &move_.identity)
                    .map_err(|_| coded("recovery"))?;
            }
            for other in &owned {
                if other.0.as_path() != Path::new(&move_.temporary)
                    && (temp.is_some() || other.0 != file.0)
                {
                    fs::remove_file(&other.0).map_err(|_| coded("recovery"))?;
                }
            }
            restore.push(move_.clone());
        }
        for move_ in &restore {
            relocate(&move_.temporary, &move_.source, &move_.identity)
                .map_err(|_| coded("recovery"))?;
        }
        if let Some(previous) = &journal.previous {
            self.save_journal(previous).map_err(|_| coded("recovery"))?;
        } else {
            self.remove_journal().map_err(|_| coded("recovery"))?;
        }
        Ok(())
    }

    fn update_selections(&mut self, moves: &[Move]) {
        let mapping = moves
            .iter()
            .map(|move_| (move_.source.clone(), move_.target.clone()))
            .collect::<HashMap<_, _>>();
        for selection in self.selections.values_mut() {
            for file in &mut selection.files {
                if let Some(path) = mapping.get(&file.path) {
                    file.name = Path::new(path)
                        .file_name()
                        .and_then(|name| name.to_str())
                        .unwrap_or(&file.name)
                        .to_string();
                    file.path = path.clone();
                }
            }
        }
        self.plans.clear();
    }

    fn presets_path(&self) -> PathBuf {
        self.journal_path
            .with_file_name("batch-rename-presets.json")
    }

    fn presets(&self) -> Result<Vec<RenamePreset>, String> {
        let path = self.presets_path();
        let metadata = match fs::symlink_metadata(&path) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
            Err(_) => return fail("presetFile"),
        };
        if !metadata.is_file()
            || metadata.file_type().is_symlink()
            || metadata.len() > PRESET_FILE_LIMIT
        {
            return fail("presetFile");
        }
        let bytes = fs::read(path).map_err(|_| coded("presetFile"))?;
        if bytes.len() as u64 > PRESET_FILE_LIMIT {
            return fail("presetFile");
        }
        let stored: Vec<RenamePreset> =
            serde_json::from_slice(&bytes).map_err(|_| coded("presetFile"))?;
        if stored.len() > PRESET_LIMIT {
            return fail("presetFile");
        }
        let mut seen = HashSet::new();
        stored
            .into_iter()
            .map(|preset| {
                let preset = validated_preset(&preset.name, &preset.options)?;
                if !seen.insert(rename_name_key(&preset.name)) {
                    return fail("presetFile");
                }
                Ok(preset)
            })
            .collect()
    }

    fn write_presets(&self, presets: &[RenamePreset]) -> Result<(), String> {
        let path = self.presets_path();
        let parent = path.parent().ok_or_else(|| coded("presetFile"))?;
        fs::create_dir_all(parent).map_err(|_| coded("presetFile"))?;
        let bytes = serde_json::to_vec(presets).map_err(|_| coded("presetFile"))?;
        if bytes.len() as u64 > PRESET_FILE_LIMIT {
            return fail("presetLimit");
        }
        let mut temporary =
            tempfile::NamedTempFile::new_in(parent).map_err(|_| coded("presetFile"))?;
        std::io::Write::write_all(&mut temporary, &bytes).map_err(|_| coded("presetFile"))?;
        temporary
            .as_file()
            .sync_all()
            .map_err(|_| coded("presetFile"))?;
        temporary.persist(path).map_err(|_| coded("presetFile"))?;
        Ok(())
    }

    fn save_preset(
        &self,
        name: &str,
        options: &Value,
        overwrite: bool,
    ) -> Result<Vec<RenamePreset>, String> {
        let preset = validated_preset(name, options)?;
        let mut presets = self.presets()?;
        if let Some(index) = presets
            .iter()
            .position(|item| rename_name_key(&item.name) == rename_name_key(&preset.name))
        {
            if !overwrite {
                return fail("presetExists");
            }
            presets[index] = preset;
        } else {
            if presets.len() >= PRESET_LIMIT {
                return fail("presetLimit");
            }
            presets.push(preset);
        }
        self.write_presets(&presets)?;
        Ok(presets)
    }

    fn delete_preset(&self, name: &str) -> Result<Vec<RenamePreset>, String> {
        let mut presets = self.presets()?;
        presets.retain(|preset| preset.name != name);
        self.write_presets(&presets)?;
        Ok(presets)
    }

    fn save_journal(&self, journal: &Journal) -> Result<(), String> {
        let parent = self.journal_path.parent().ok_or_else(|| coded("journal"))?;
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        let bytes = serde_json::to_vec(journal).map_err(|_| coded("journal"))?;
        if bytes.len() as u64 > JOURNAL_LIMIT {
            return fail("journal");
        }
        let mut temporary =
            tempfile::NamedTempFile::new_in(parent).map_err(|error| error.to_string())?;
        std::io::Write::write_all(&mut temporary, &bytes).map_err(|error| error.to_string())?;
        temporary
            .as_file()
            .sync_all()
            .map_err(|error| error.to_string())?;
        temporary
            .persist(&self.journal_path)
            .map_err(|error| error.to_string())?;
        Ok(())
    }

    fn remove_journal(&self) -> Result<(), String> {
        match fs::remove_file(&self.journal_path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error.to_string()),
        }
    }

    fn read_journal(&self) -> Result<Option<Journal>, String> {
        let metadata = match fs::symlink_metadata(&self.journal_path) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error.to_string()),
        };
        if !metadata.is_file()
            || metadata.file_type().is_symlink()
            || metadata.len() > JOURNAL_LIMIT
        {
            return fail("journal");
        }
        let text = fs::read_to_string(&self.journal_path).map_err(|error| error.to_string())?;
        let value = serde_json::from_str::<Value>(&text).map_err(|_| coded("journal"))?;
        Ok(Some(validate_journal(&value, false)?))
    }
}

fn validate_journal(value: &Value, previous: bool) -> Result<Journal, String> {
    let object = value.as_object().ok_or_else(|| coded("journal"))?;
    let version = object
        .get("version")
        .and_then(Value::as_u64)
        .ok_or_else(|| coded("journal"))?;
    let phase = object.get("phase").and_then(Value::as_str).unwrap_or("");
    let moves = object
        .get("moves")
        .and_then(Value::as_array)
        .ok_or_else(|| coded("journal"))?;
    if version != 1
        || (phase != "pending" && phase != "done")
        || moves.is_empty()
        || moves.len() > 500
    {
        return fail("journal");
    }
    let mut parsed = Vec::new();
    for move_ in moves {
        let move_object = move_.as_object().ok_or_else(|| coded("journal"))?;
        let source = required_string(move_object.get("source"))?;
        let target = required_string(move_object.get("target"))?;
        let temporary = required_string(move_object.get("temporary"))?;
        if !Path::new(&source).is_absolute()
            || !Path::new(&target).is_absolute()
            || !Path::new(&temporary).is_absolute()
            || Path::new(&source).parent() != Path::new(&target).parent()
            || Path::new(&source).parent() != Path::new(&temporary).parent()
            || !valid_temporary_name(
                Path::new(&temporary)
                    .file_name()
                    .and_then(|name| name.to_str())
                    .unwrap_or(""),
            )
        {
            return fail("journal");
        }
        let identity = move_object
            .get("identity")
            .and_then(Value::as_object)
            .ok_or_else(|| coded("journal"))?;
        let parsed_identity = Identity {
            dev: digit_string(identity.get("dev"))?,
            ino: digit_string(identity.get("ino"))?,
            size: digit_string(identity.get("size"))?,
            mtime_ns: digit_string(identity.get("mtimeNs"))?,
        };
        parsed.push(Move {
            source,
            target,
            temporary,
            identity: parsed_identity,
        });
    }
    let nested = if let Some(previous_value) = object.get("previous") {
        if previous || previous_value.get("phase").and_then(Value::as_str) != Some("done") {
            return fail("journal");
        }
        Some(Box::new(validate_journal(previous_value, true)?))
    } else {
        None
    };
    Ok(Journal {
        version: 1,
        phase: phase.into(),
        moves: parsed,
        previous: nested,
    })
}

#[tauri::command]
pub async fn select_rename_files(
    caller: Webview,
    paths: Vec<String>,
) -> Result<Vec<RenameFile>, String> {
    with_service(caller, Access::Modify, move |service, owner| {
        service.select(owner, &paths)
    })
    .await
}

#[tauri::command]
pub async fn preview_batch_rename(
    caller: Webview,
    ids: Value,
    options: Value,
) -> Result<RenamePreview, String> {
    with_service(caller, Access::Modify, move |service, owner| {
        service.preview(owner, &ids, &options)
    })
    .await
}

#[tauri::command]
pub async fn execute_batch_rename(caller: Webview, token: Value) -> Result<RenameResult, String> {
    change_files(caller, move |service, owner| service.execute(owner, &token)).await
}

#[tauri::command]
pub async fn undo_batch_rename(caller: Webview) -> Result<RenameResult, String> {
    change_files(caller, BatchRenameService::undo).await
}

#[tauri::command]
pub async fn get_batch_rename_status(caller: Webview) -> Result<RenameStatus, String> {
    with_service(caller, Access::Status, |service, _| service.status()).await
}

#[tauri::command]
pub async fn get_batch_rename_presets(caller: Webview) -> Result<Vec<RenamePreset>, String> {
    with_service(caller, Access::Status, |service, _| service.presets()).await
}

#[tauri::command]
pub async fn save_batch_rename_preset(
    caller: Webview,
    name: String,
    options: Value,
    overwrite: bool,
) -> Result<Vec<RenamePreset>, String> {
    with_service(caller, Access::Modify, move |service, _| {
        service.save_preset(&name, &options, overwrite)
    })
    .await
}

#[tauri::command]
pub async fn delete_batch_rename_preset(
    caller: Webview,
    name: String,
) -> Result<Vec<RenamePreset>, String> {
    with_service(caller, Access::Modify, move |service, _| {
        service.delete_preset(&name)
    })
    .await
}

async fn change_files(
    caller: Webview,
    operation: impl FnOnce(&mut BatchRenameService, u64) -> Result<RenameResult, String>
    + Send
    + 'static,
) -> Result<RenameResult, String> {
    let app = caller.app_handle().clone();
    let result = with_service(caller, Access::Modify, operation).await?;
    let _ = app.emit_to(
        EventTarget::webview(ManagedToolId::BatchRename.webview_label()),
        STATUS_CHANGED,
        &result.status,
    );
    Ok(result)
}

enum Access {
    Status,
    Modify,
}

async fn with_service<T: Send + 'static>(
    caller: Webview,
    access: Access,
    body: impl FnOnce(&mut BatchRenameService, u64) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let tool = ManagedToolId::BatchRename;
    if caller.label() != tool.webview_label() {
        return fail("selection");
    }
    let app = caller.app_handle().clone();
    let owner = app
        .state::<ToolWebviewManager>()
        .instance(tool)
        .ok_or_else(|| coded("selection"))?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Mutex<BatchRenameService>>();
        // A reopened workspace must see the final journal even if the previous
        // instance was still finishing its batch. Never queue a second mutation.
        let mut service = match access {
            Access::Status => state.lock().unwrap_or_else(|poison| poison.into_inner()),
            Access::Modify => match state.try_lock() {
                Ok(guard) => guard,
                Err(TryLockError::WouldBlock) => return fail("busy"),
                Err(TryLockError::Poisoned(poison)) => poison.into_inner(),
            },
        };
        if app.state::<ToolWebviewManager>().instance(tool) != Some(owner) {
            return fail("selection");
        }
        body(&mut service, owner)
    })
    .await
    .map_err(|error| error.to_string())?
}

pub(super) fn release_workspace(app: &AppHandle) {
    let Some(owner) = app
        .state::<ToolWebviewManager>()
        .instance(ManagedToolId::BatchRename)
    else {
        return;
    };
    let app = app.clone();
    // Wait for a running batch on a worker, without blocking the window close.
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Mutex<BatchRenameService>>()
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
            .release(owner);
    });
}

fn relocate(source: &str, target: &str, expected: &Identity) -> Result<(), std::io::Error> {
    let current = file_identity(Path::new(source))
        .map_err(std::io::Error::other)?
        .ok_or_else(|| std::io::Error::new(ErrorKind::NotFound, "batchRename.error.changed"))?;
    if &current != expected {
        return Err(std::io::Error::other("batchRename.error.changed"));
    }
    fs::hard_link(source, target)?;
    let after = file_identity(Path::new(source))
        .map_err(std::io::Error::other)?
        .ok_or_else(|| std::io::Error::other("batchRename.error.changed"))?;
    if &after != expected {
        let _ = fs::remove_file(target);
        return Err(std::io::Error::other("batchRename.error.changed"));
    }
    fs::remove_file(source)
}

fn file_identity(path: &Path) -> Result<Option<Identity>, String> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    if !metadata.is_file() || metadata.file_type().is_symlink() {
        return Ok(None);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let mtime_ns = metadata
            .mtime()
            .saturating_mul(1_000_000_000)
            .saturating_add(metadata.mtime_nsec());
        Ok(Some(Identity {
            dev: metadata.dev().to_string(),
            ino: metadata.ino().to_string(),
            size: metadata.size().to_string(),
            mtime_ns: mtime_ns.to_string(),
        }))
    }
    #[cfg(windows)]
    {
        let (volume, index) = windows_file_id(path)?;
        let modified = metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|time| time.as_nanos())
            .unwrap_or(0);
        Ok(Some(Identity {
            dev: volume.to_string(),
            ino: index.to_string(),
            size: metadata.len().to_string(),
            mtime_ns: modified.to_string(),
        }))
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = (path, metadata);
        Err(coded("unsupported"))
    }
}

#[cfg(windows)]
fn windows_file_id(path: &Path) -> Result<(u32, u64), String> {
    use std::os::windows::fs::OpenOptionsExt;
    use std::os::windows::io::AsRawHandle;

    #[repr(C)]
    struct ByHandleFileInformation {
        file_attributes: u32,
        creation_low: u32,
        creation_high: u32,
        last_access_low: u32,
        last_access_high: u32,
        last_write_low: u32,
        last_write_high: u32,
        volume_serial_number: u32,
        file_size_high: u32,
        file_size_low: u32,
        number_of_links: u32,
        file_index_high: u32,
        file_index_low: u32,
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetFileInformationByHandle(
            file: *mut std::ffi::c_void,
            information: *mut ByHandleFileInformation,
        ) -> i32;
    }

    const FILE_SHARE_READ: u32 = 0x0000_0001;
    const FILE_SHARE_WRITE: u32 = 0x0000_0002;
    const FILE_SHARE_DELETE: u32 = 0x0000_0004;
    let file = fs::OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE)
        .open(path)
        .map_err(|error| error.to_string())?;
    let mut information = ByHandleFileInformation {
        file_attributes: 0,
        creation_low: 0,
        creation_high: 0,
        last_access_low: 0,
        last_access_high: 0,
        last_write_low: 0,
        last_write_high: 0,
        volume_serial_number: 0,
        file_size_high: 0,
        file_size_low: 0,
        number_of_links: 0,
        file_index_high: 0,
        file_index_low: 0,
    };
    let read = unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut information) };
    if read == 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    let index =
        (u64::from(information.file_index_high) << 32) | u64::from(information.file_index_low);
    if information.volume_serial_number == 0 && index == 0 {
        return Err(coded("changed"));
    }
    Ok((information.volume_serial_number, index))
}

fn exact_identity(path: &Path) -> Result<Option<(PathBuf, Identity)>, String> {
    let Some(parent) = path.parent() else {
        return Ok(None);
    };
    let Some(requested) = path.file_name().and_then(|name| name.to_str()) else {
        return Ok(None);
    };
    let names = match directory_names(parent) {
        Ok(names) => names,
        Err(_) => return Ok(None),
    };
    let equivalent = names
        .iter()
        .filter(|name| nfc(name) == nfc(requested))
        .cloned()
        .collect::<Vec<_>>();
    let Some(name) = names
        .iter()
        .find(|name| name.as_str() == requested)
        .or_else(|| {
            if equivalent.len() == 1 {
                equivalent.first()
            } else {
                None
            }
        })
    else {
        return Ok(None);
    };
    let actual = parent.join(name);
    Ok(file_identity(&actual)?.map(|identity| (actual, identity)))
}

fn directory_names(path: &Path) -> Result<Vec<String>, String> {
    let mut names = Vec::new();
    for entry in fs::read_dir(path).map_err(|error| error.to_string())? {
        names.push(
            entry
                .map_err(|error| error.to_string())?
                .file_name()
                .to_string_lossy()
                .into_owned(),
        );
    }
    Ok(names)
}

fn normalize_options(value: &Value) -> Result<Options, String> {
    let source = value.as_object().ok_or_else(|| coded("options"))?;
    for key in ["find", "replacement", "prefix", "suffix", "separator"] {
        let text = source
            .get(key)
            .and_then(Value::as_str)
            .ok_or_else(|| coded("options"))?;
        if text.encode_utf16().count() > 120 {
            return fail("options");
        }
    }
    for key in ["caseSensitive", "preserveExtension", "numbering"] {
        if !source.get(key).is_some_and(Value::is_boolean) {
            return fail("options");
        }
    }
    for key in ["regex", "replaceAll"] {
        if source.get(key).is_some_and(|item| !item.is_boolean()) {
            return fail("options");
        }
    }
    let start = source
        .get("start")
        .and_then(Value::as_i64)
        .ok_or_else(|| coded("options"))?;
    let width = source
        .get("width")
        .and_then(Value::as_i64)
        .ok_or_else(|| coded("options"))?;
    if !(0..=1_000_000).contains(&start) || !(1..=8).contains(&width) {
        return fail("options");
    }
    Ok(Options {
        find: source["find"].as_str().unwrap().into(),
        replacement: source["replacement"].as_str().unwrap().into(),
        prefix: source["prefix"].as_str().unwrap().into(),
        suffix: source["suffix"].as_str().unwrap().into(),
        case_sensitive: source["caseSensitive"].as_bool().unwrap(),
        preserve_extension: source["preserveExtension"].as_bool().unwrap(),
        regex: source
            .get("regex")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        replace_all: source
            .get("replaceAll")
            .and_then(Value::as_bool)
            .unwrap_or(true),
        numbering: source["numbering"].as_bool().unwrap(),
        start,
        width: width as usize,
        separator: source["separator"].as_str().unwrap().into(),
    })
}

fn validated_preset(name: &str, input: &Value) -> Result<RenamePreset, String> {
    let name = name.trim();
    if name.is_empty() || name.encode_utf16().count() > 64 || name.chars().any(char::is_control) {
        return fail("presetName");
    }
    let options = normalize_options(input)?;
    let _ = compile_regex(&options)?;
    Ok(RenamePreset {
        name: name.into(),
        options: serde_json::to_value(options).map_err(|_| coded("options"))?,
    })
}

// Rust regex avoids catastrophic backtracking. The compiler limits program
// size and nesting, and filename, selection and output bounds limit each batch.
fn compile_regex(options: &Options) -> Result<Option<Regex>, String> {
    if !options.regex || options.find.is_empty() {
        return Ok(None);
    }
    let regex = RegexBuilder::new(&options.find)
        .case_insensitive(!options.case_sensitive)
        .size_limit(256 * 1024)
        .dfa_size_limit(256 * 1024)
        .nest_limit(32)
        .build()
        .map_err(|_| coded("regexSyntax"))?;
    let _ = replacement_tokens(&options.replacement, regex.captures_len())?;
    Ok(Some(regex))
}

enum Replacement<'a> {
    Text(&'a str),
    Capture(usize),
}

fn replacement_tokens(
    replacement: &str,
    captures_len: usize,
) -> Result<Vec<Replacement<'_>>, String> {
    let mut tokens = Vec::new();
    let mut rest = replacement;
    while let Some(index) = rest.find('$') {
        if index > 0 {
            tokens.push(Replacement::Text(&rest[..index]));
        }
        rest = &rest[index + 1..];
        if let Some(tail) = rest.strip_prefix('$') {
            tokens.push(Replacement::Text("$"));
            rest = tail;
        } else if let Some(tail) = rest.strip_prefix('&') {
            tokens.push(Replacement::Capture(0));
            rest = tail;
        } else {
            let digits = rest.bytes().take_while(u8::is_ascii_digit).count();
            if digits == 0 || digits > 2 || rest.starts_with('0') {
                return fail("regexReplacement");
            }
            let index = rest[..digits]
                .parse::<usize>()
                .map_err(|_| coded("regexReplacement"))?;
            if index >= captures_len {
                return fail("regexReplacement");
            }
            tokens.push(Replacement::Capture(index));
            rest = &rest[digits..];
        }
    }
    if !rest.is_empty() {
        tokens.push(Replacement::Text(rest));
    }
    Ok(tokens)
}

fn replace_regex(stem: &str, regex: &Regex, options: &Options) -> Result<String, String> {
    if stem.len() > 1024 {
        return fail("regexOutput");
    }
    let tokens = replacement_tokens(&options.replacement, regex.captures_len())?;
    let mut output = String::new();
    let mut offset = 0;
    for captures in regex.captures_iter(stem) {
        let full = captures.get(0).expect("regex captures contain full match");
        output.push_str(&stem[offset..full.start()]);
        for token in &tokens {
            match token {
                Replacement::Text(text) => output.push_str(text),
                Replacement::Capture(index) => {
                    if let Some(value) = captures.get(*index) {
                        output.push_str(value.as_str());
                    }
                }
            }
            if output.len() > REGEX_OUTPUT_LIMIT {
                return fail("regexOutput");
            }
        }
        offset = full.end();
        if !options.replace_all {
            break;
        }
    }
    output.push_str(&stem[offset..]);
    if output.len() > REGEX_OUTPUT_LIMIT {
        return fail("regexOutput");
    }
    Ok(output)
}

fn rename_candidate(
    name: &str,
    options: &Options,
    regex: Option<&Regex>,
    index: usize,
) -> Result<String, String> {
    let dot = name.rfind('.').unwrap_or(name.len());
    let split = if options.preserve_extension && dot > 0 {
        dot
    } else {
        name.len()
    };
    let (stem, extension) = name.split_at(split);
    let stem = if options.find.is_empty() {
        stem.to_string()
    } else if let Some(regex) = regex {
        replace_regex(stem, regex, options)?
    } else {
        replace_literal_with_limit(
            stem,
            &options.find,
            &options.replacement,
            options.case_sensitive,
            options.replace_all,
        )
    };
    let number = if options.numbering {
        format!(
            "{}{:0width$}",
            options.separator,
            options.start + index as i64,
            width = options.width
        )
    } else {
        String::new()
    };
    Ok(format!(
        "{}{}{}{}{}",
        options.prefix, stem, options.suffix, number, extension
    ))
}

#[cfg(test)]
fn replace_literal(stem: &str, find: &str, replacement: &str, case_sensitive: bool) -> String {
    replace_literal_with_limit(stem, find, replacement, case_sensitive, true)
}

fn replace_literal_with_limit(
    stem: &str,
    find: &str,
    replacement: &str,
    case_sensitive: bool,
    replace_all: bool,
) -> String {
    let source: Vec<char> = stem.chars().collect();
    let needle: Vec<char> = find.chars().collect();
    let mut result = String::new();
    let mut index = 0;
    while index < source.len() {
        let matches = index + needle.len() <= source.len()
            && source[index..index + needle.len()]
                .iter()
                .zip(&needle)
                .all(|(left, right)| same_char(*left, *right, case_sensitive));
        if matches {
            result.push_str(replacement);
            index += needle.len();
            if !replace_all {
                result.extend(source[index..].iter());
                break;
            }
        } else {
            result.push(source[index]);
            index += 1;
        }
    }
    result
}

fn same_char(left: char, right: char, case_sensitive: bool) -> bool {
    left == right || (!case_sensitive && canonical_char(left) == canonical_char(right))
}

// Electron uses RegExp(..., "gi") without the Unicode flag. Canonicalize one
// UTF-16 code unit, ignoring expansions and non-ASCII to ASCII mappings.
fn canonical_char(value: char) -> char {
    if value.len_utf16() != 1 {
        return value;
    }
    let mut upper = value.to_uppercase();
    let Some(first) = upper.next() else {
        return value;
    };
    if upper.next().is_some() || first.len_utf16() != 1 || (first.is_ascii() && !value.is_ascii()) {
        value
    } else {
        first
    }
}

fn valid_rename_name(name: &str) -> bool {
    !name.is_empty()
        && name != "."
        && name != ".."
        && !name.chars().any(|character| {
            matches!(
                character,
                '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'
            ) || (character as u32) < 0x20
        })
        && !name.ends_with(['.', ' '])
        && !reserved_windows_name(name)
        && name.len() <= 255
}

fn reserved_windows_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or(name);
    let upper = stem.to_ascii_uppercase();
    matches!(upper.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ((upper.starts_with("COM") || upper.starts_with("LPT"))
            && upper.len() == 4
            && upper.as_bytes()[3].is_ascii_digit()
            && upper.as_bytes()[3] != b'0')
}

fn rename_name_key(name: &str) -> String {
    nfc(name).to_lowercase()
}

fn nfc(value: &str) -> String {
    value.nfc().collect()
}

fn valid_temporary_name(name: &str) -> bool {
    let Some(rest) = name.strip_prefix(".mootool-rename-") else {
        return false;
    };
    rest.len() == 36
        && rest
            .chars()
            .all(|character| character.is_ascii_hexdigit() || character == '-')
}

fn required_string(value: Option<&Value>) -> Result<String, String> {
    value
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .ok_or_else(|| coded("journal"))
}

fn digit_string(value: Option<&Value>) -> Result<String, String> {
    let text = value
        .and_then(Value::as_str)
        .ok_or_else(|| coded("journal"))?;
    if text.is_empty() || !text.chars().all(|character| character.is_ascii_digit()) {
        return fail("journal");
    }
    Ok(text.into())
}

fn unsupported_io(error: &std::io::Error) -> bool {
    error.kind() == ErrorKind::Unsupported
        || matches!(error.raw_os_error(), Some(1 | 18 | 45 | 95 | 102))
}

fn coded(code: &str) -> String {
    format!("batchRename.error.{code}")
}

fn fail<T>(code: &str) -> Result<T, String> {
    Err(coded(code))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn fixture() -> (tempfile::TempDir, BatchRenameService) {
        let directory = tempfile::tempdir().expect("temp directory");
        let service = BatchRenameService::new(directory.path().join("state"));
        (directory, service)
    }

    fn write_file(directory: &Path, name: &str, content: &str) -> String {
        let path = directory.join(name);
        let mut file = fs::File::create(&path).expect("file");
        file.write_all(content.as_bytes()).expect("content");
        fs::canonicalize(&path)
            .expect("canonical")
            .to_string_lossy()
            .into_owned()
    }

    #[test]
    fn literal_matching_uses_electron_non_unicode_regex_casing() {
        for (text, find, expected) in [
            ("Σςσ", "σ", "xxx"),
            ("Μµμ", "μ", "xxx"),
            ("KkK", "k", "xxK"),
            ("sSſ", "s", "xxſ"),
            ("İıIi", "i", "İıxx"),
            ("ßẞ", "ß", "xẞ"),
            ("𐐀𐐨", "𐐀", "x𐐨"),
        ] {
            assert_eq!(replace_literal(text, find, "x", false), expected);
        }
        assert_eq!(replace_literal("Σςσ", "σ", "$&", true), "Σς$&");
    }

    #[test]
    fn limits_rename_options_to_120_utf16_units() {
        let options = serde_json::json!({
            "find": "", "replacement": "", "prefix": "😀".repeat(61), "suffix": "",
            "caseSensitive": true, "preserveExtension": true, "numbering": false,
            "start": 1, "width": 3, "separator": "_"
        });
        assert!(normalize_options(&options).is_err());
        let mut accepted = options;
        accepted["prefix"] = Value::String("a".repeat(120));
        assert!(normalize_options(&accepted).is_ok());
    }

    #[test]
    fn treats_decomposed_and_composed_names_as_the_same_key() {
        let decomposed = "Cafe\u{0301}.txt";
        let composed = "Caf\u{00e9}.txt";
        assert_ne!(decomposed, composed);
        assert_eq!(rename_name_key(decomposed), rename_name_key(composed));
        assert_eq!(nfc(decomposed), nfc(composed));
    }

    #[test]
    fn selections_and_previews_belong_to_the_open_workspace() {
        let (directory, mut service) = fixture();
        let original = write_file(directory.path(), "a.txt", "original");
        let files = service.select(7, std::slice::from_ref(&original)).unwrap();
        let ids = serde_json::json!([files[0].id]);
        let rules = options("", "", "new_");
        assert_eq!(
            service.preview(8, &ids, &rules).unwrap_err(),
            coded("selection")
        );
        let token = Value::String(service.preview(7, &ids, &rules).unwrap().token.unwrap());
        assert_eq!(service.execute(8, &token).unwrap_err(), coded("preview"));
        service.release(7);
        assert_eq!(service.execute(7, &token).unwrap_err(), coded("preview"));
        assert_eq!(
            service.preview(7, &ids, &rules).unwrap_err(),
            coded("selection")
        );
        assert_eq!(fs::read_to_string(original).unwrap(), "original");
    }

    #[test]
    fn a_failed_journal_commit_restores_names_and_the_prior_undo() {
        let (directory, mut service) = fixture();
        let original = write_file(directory.path(), "a.txt", "original");
        let files = service.select(1, std::slice::from_ref(&original)).unwrap();
        let ids = serde_json::json!([files[0].id]);
        let token = service
            .preview(1, &ids, &options("", "", "one_"))
            .unwrap()
            .token
            .unwrap();
        service.execute(1, &Value::String(token)).unwrap();
        let token = service
            .preview(1, &ids, &options("", "", "two_"))
            .unwrap()
            .token
            .unwrap();
        let pending = Journal {
            version: 1,
            phase: "pending".into(),
            moves: service.plans.remove(&token).unwrap().moves,
            previous: service.read_journal().unwrap().map(Box::new),
        };
        let result = service.apply_batch(&pending, || {
            assert!(directory.path().join("two_one_a.txt").is_file());
            fail("journal")
        });
        assert_eq!(result.unwrap_err(), coded("journal"));
        assert!(!directory.path().join("two_one_a.txt").exists());
        assert_eq!(
            fs::read_to_string(directory.path().join("one_a.txt")).unwrap(),
            "original"
        );
        assert!(!service.status().unwrap().recovery_required);
        service.release(1);
        assert!(service.status().unwrap().undo_available);
        let undo = service.undo(2).unwrap();
        assert!(undo.files.is_empty());
        assert_eq!(fs::read_to_string(original).unwrap(), "original");
    }

    #[test]
    fn recovery_after_partial_staging_preserves_foreign_targets() {
        let (directory, mut service) = fixture();
        let a = write_file(directory.path(), "a.txt", "alpha");
        let b = write_file(directory.path(), "b.txt", "beta");
        let files = service.select(1, &[a.clone(), b.clone()]).unwrap();
        let ids = serde_json::json!([files[0].id, files[1].id]);
        let token = service
            .preview(1, &ids, &options("", "", "new_"))
            .unwrap()
            .token
            .unwrap();
        let pending = Journal {
            version: 1,
            phase: "pending".into(),
            moves: service.plans.remove(&token).unwrap().moves,
            previous: None,
        };
        service.save_journal(&pending).unwrap();
        let first = &pending.moves[0];
        relocate(&a, &first.temporary, &first.identity).unwrap();
        let foreign = write_file(directory.path(), "new_a.txt", "foreign");
        let mut restarted = BatchRenameService::new(directory.path().join("state"));
        assert!(restarted.status().unwrap().recovery_required);
        restarted.undo(2).unwrap();
        assert_eq!(fs::read_to_string(a).unwrap(), "alpha");
        assert_eq!(fs::read_to_string(b).unwrap(), "beta");
        assert_eq!(fs::read_to_string(foreign).unwrap(), "foreign");
        assert!(!Path::new(&first.temporary).exists());
        assert!(!restarted.status().unwrap().undo_available);
    }

    #[test]
    fn previews_without_writing_and_undoes_after_restart() {
        let (directory, mut service) = fixture();
        let first = write_file(directory.path(), "a.txt", "alpha");
        let second = write_file(directory.path(), "b.txt", "beta");
        #[cfg(unix)]
        let before = fs::metadata(&first).expect("metadata");
        let files = service
            .select(1, &[first.clone(), second.clone()])
            .expect("select");
        let preview = service.preview(1, &serde_json::json!(files.iter().map(|file| &file.id).collect::<Vec<_>>()), &serde_json::json!({
            "find": "", "replacement": "", "prefix": "new_", "suffix": "", "caseSensitive": true,
            "preserveExtension": true, "numbering": true, "start": 1, "width": 3, "separator": "_"
        })).expect("preview");
        assert_eq!(
            preview
                .rows
                .iter()
                .map(|row| row.new_name.as_str())
                .collect::<Vec<_>>(),
            ["new_a_001.txt", "new_b_002.txt"]
        );
        assert!(directory.path().join("a.txt").is_file());
        let result = service
            .execute(1, &Value::String(preview.token.expect("token")))
            .expect("execute");
        assert_eq!(result.changed_count, 2);
        assert_eq!(
            fs::read_to_string(directory.path().join("new_a_001.txt")).expect("renamed"),
            "alpha"
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            assert_eq!(
                fs::metadata(directory.path().join("new_a_001.txt"))
                    .expect("renamed metadata")
                    .ino(),
                before.ino()
            );
        }
        let mut restarted = BatchRenameService::new(directory.path().join("state"));
        assert!(restarted.status().expect("status").undo_available);
        restarted.undo(9).expect("undo");
        assert_eq!(fs::read_to_string(&first).expect("restored"), "alpha");
        assert_eq!(fs::read_to_string(&second).expect("restored"), "beta");
        assert!(!restarted.status().expect("status").undo_available);
    }

    #[test]
    fn blocks_duplicate_occupied_invalid_and_same_file_names() {
        let (directory, mut service) = fixture();
        let a = write_file(directory.path(), "a.txt", "a");
        let b = write_file(directory.path(), "b.txt", "b");
        let files = service.select(1, &[a.clone(), b]).expect("select");
        let duplicate = service
            .preview(
                1,
                &serde_json::json!([files[0].id, files[1].id]),
                &options("a", "b", ""),
            )
            .expect("preview");
        assert!(duplicate.token.is_none());
        assert_eq!(duplicate.rows[0].issue.as_deref(), Some("occupied"));
        let invalid = service
            .preview(
                1,
                &serde_json::json!([files[0].id]),
                &options("", "", "../"),
            )
            .expect("preview");
        assert_eq!(invalid.rows[0].issue.as_deref(), Some("invalidName"));
        assert_eq!(
            service
                .preview(1, &serde_json::json!([files[0].id]), &options("", "", ""))
                .expect("unchanged")
                .rows[0]
                .status,
            "unchanged"
        );
        fs::hard_link(&a, directory.path().join("alias.txt")).expect("link");
        let linked = service
            .select(
                1,
                &[
                    a,
                    directory
                        .path()
                        .join("alias.txt")
                        .to_string_lossy()
                        .into_owned(),
                ],
            )
            .expect("linked");
        let same = service
            .preview(
                1,
                &serde_json::json!(linked.iter().map(|file| &file.id).collect::<Vec<_>>()),
                &options("", "", "new_"),
            )
            .expect("same");
        assert!(
            same.rows
                .iter()
                .all(|row| row.issue.as_deref() == Some("sameFile"))
        );
    }

    #[test]
    fn refuses_undo_when_the_original_name_is_occupied() {
        let (directory, mut service) = fixture();
        let original = write_file(directory.path(), "a.txt", "original");
        let files = service
            .select(1, std::slice::from_ref(&original))
            .expect("select");
        let preview = service
            .preview(
                1,
                &serde_json::json!([files[0].id]),
                &options("", "", "new_"),
            )
            .expect("preview");
        service
            .execute(1, &Value::String(preview.token.expect("token")))
            .expect("execute");
        write_file(directory.path(), "a.txt", "foreign");
        assert!(service.undo(1).unwrap_err().contains("occupied"));
        assert_eq!(fs::read_to_string(&original).expect("foreign"), "foreign");
        assert_eq!(
            fs::read_to_string(directory.path().join("new_a.txt")).expect("renamed"),
            "original"
        );
        assert!(service.status().expect("status").undo_available);
    }

    #[test]
    fn bounded_regex_preview_and_undo_with_fresh_token() {
        let (directory, mut service) = fixture();
        let original = write_file(directory.path(), "photo-123.jpg", "content");
        let files = service
            .select(1, std::slice::from_ref(&original))
            .expect("select");
        let ids = serde_json::json!([files[0].id]);
        let mut rule = options(r"^photo-(\d+)$", "image-$1", "");
        rule["regex"] = Value::Bool(true);
        let first = service.preview(1, &ids, &rule).expect("regex preview");
        assert_eq!(first.rows[0].new_name, "image-123.jpg");
        let mut invalid = rule.clone();
        invalid["replacement"] = Value::String("$2".into());
        assert!(service.preview(1, &ids, &invalid).is_err());
        assert!(
            service
                .execute(1, &Value::String(first.token.expect("token")))
                .is_err()
        );
        let second = service.preview(1, &ids, &rule).expect("fresh preview");
        service
            .execute(1, &Value::String(second.token.expect("token")))
            .expect("execute");
        assert!(directory.path().join("image-123.jpg").is_file());
        service.undo(1).expect("undo");
        assert_eq!(fs::read_to_string(original).expect("restored"), "content");
        rule["find"] = Value::String(r"(a)\1".into());
        assert!(service.preview(1, &ids, &rule).is_err());
    }

    #[test]
    fn rename_presets_persist_rule_only_and_reject_implicit_overwrite() {
        let (directory, service) = fixture();
        let rule = options("old", "new", "");
        service.save_preset("Reusable", &rule, false).expect("save");
        assert!(service.save_preset("reusable", &rule, false).is_err());
        let reopened = BatchRenameService::new(directory.path().join("state"));
        let presets = reopened.presets().expect("presets");
        assert_eq!(presets.len(), 1);
        assert_eq!(presets[0].options["find"], "old");
        assert_eq!(presets[0].options["regex"], false);
        assert!(
            reopened
                .delete_preset("Reusable")
                .expect("delete")
                .is_empty()
        );
    }

    fn options(find: &str, replacement: &str, prefix: &str) -> Value {
        serde_json::json!({
            "find": find, "replacement": replacement, "prefix": prefix, "suffix": "", "caseSensitive": true,
            "preserveExtension": true, "numbering": false, "start": 1, "width": 3, "separator": "_"
        })
    }
}
