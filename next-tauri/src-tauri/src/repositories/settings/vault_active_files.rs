use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum VaultKind {
    Json,
    QuickNote,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Workspace {
    vault_active_files: BTreeMap<String, String>,
}

// Keep the Electron workspace model separate from preferences. A settings
// reset or an older settings snapshot must not replace another window's selection.
pub(crate) struct ActiveFiles {
    path: PathBuf,
    state: Mutex<Workspace>,
}

fn key(kind: VaultKind, root: &Path) -> String {
    serde_json::to_string(&(kind, root.to_string_lossy())).expect("serializable Vault key")
}

impl ActiveFiles {
    pub(super) fn open(settings: &Path) -> Self {
        let path = settings.with_file_name("vault-workspace.json");
        let data = match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|_| {
                tracing::warn!("ignoring invalid Vault workspace state");
                Workspace::default()
            }),
            Err(error) => {
                if error.kind() != std::io::ErrorKind::NotFound {
                    tracing::warn!("could not read Vault workspace state");
                }
                Workspace::default()
            }
        };
        Self {
            path,
            state: Mutex::new(data),
        }
    }

    pub(crate) fn get(&self, kind: VaultKind, root: &Path) -> Option<String> {
        self.state
            .lock()
            .ok()?
            .vault_active_files
            .get(&key(kind, root))
            .cloned()
    }

    pub(crate) fn remember(&self, kind: VaultKind, root: &Path, path: &str) {
        self.update(kind, root, |_| Some(path.to_owned()));
    }

    // A migration must never displace a file the user selected in this
    // workspace, including one opened between preview and commit.
    pub(crate) fn remember_if_empty(&self, kind: VaultKind, root: &Path, path: &str) {
        self.update(kind, root, |previous| {
            previous.is_none().then(|| path.to_owned())
        });
    }

    pub(crate) fn relocate(&self, kind: VaultKind, root: &Path, before: &str, after: &str) {
        self.update(kind, root, |previous| {
            let suffix = previous?.strip_prefix(before)?;
            (suffix.is_empty() || suffix.starts_with('/')).then(|| format!("{after}{suffix}"))
        });
    }

    fn update(
        &self,
        kind: VaultKind,
        root: &Path,
        change: impl FnOnce(Option<&str>) -> Option<String>,
    ) {
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        let key = key(kind, root);
        let previous = state.vault_active_files.get(&key);
        let Some(next) = change(previous.map(String::as_str)) else {
            return;
        };
        if previous == Some(&next) {
            return;
        }
        state.vault_active_files.insert(key, next);
        // The file operation has already succeeded. Never report a failed move
        // or retry an import just because the selection couldn't be persisted.
        if super::write_atomically(&self.path, &*state).is_err() {
            tracing::warn!("could not save Vault workspace state");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_separate_vaults_across_restart_and_tracks_file_and_folder_moves() {
        let dir = tempfile::tempdir().unwrap();
        let config = dir.path().join("settings.json");
        let root = dir.path().join("shared");
        let other = dir.path().join("other");
        let active = ActiveFiles::open(&config);
        active.remember(VaultKind::QuickNote, &root, "ab/note.md");
        active.remember(VaultKind::Json, &root, "a/data.json");
        active.remember(VaultKind::Json, &other, "a/data.json");
        active.relocate(VaultKind::QuickNote, &root, "a", "renamed");
        active.relocate(VaultKind::Json, &root, "a", "nested/moved");
        active.relocate(
            VaultKind::Json,
            &root,
            "nested/moved/data.json",
            "final.json",
        );
        let disk: serde_json::Value =
            serde_json::from_slice(&fs::read(&active.path).unwrap()).unwrap();
        let note_key = serde_json::json!(["quickNote", root]).to_string();
        assert_eq!(disk["vaultActiveFiles"][note_key], "ab/note.md");
        let reopened = ActiveFiles::open(&config);
        assert_eq!(
            reopened.get(VaultKind::QuickNote, &root).as_deref(),
            Some("ab/note.md")
        );
        assert_eq!(
            reopened.get(VaultKind::Json, &root).as_deref(),
            Some("final.json")
        );
        assert_eq!(
            reopened.get(VaultKind::Json, &other).as_deref(),
            Some("a/data.json")
        );
    }
}
