use std::{
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};

use super::{AppSettings, SettingsRepository, write_atomically};

#[derive(Debug, Serialize, Deserialize, Default, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct AiDataAccess {
    notes: Option<PathBuf>,
    json: Option<PathBuf>,
}

#[derive(Serialize, Deserialize)]
struct AccessFile {
    version: u8,
    #[serde(flatten)]
    access: AiDataAccess,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum VaultKind {
    Notes,
    Json,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AccessChange {
    kind: VaultKind,
    enabled: bool,
}

impl SettingsRepository {
    pub(crate) fn ai_directory(&self) -> PathBuf {
        self.file_path.with_file_name("ai-integration")
    }

    // Synchronize grants and root changes under the same lock, including backup restores.
    pub fn ai_access(
        &self,
        change: Option<AccessChange>,
        resolve: impl FnOnce(&AppSettings, VaultKind) -> Result<PathBuf, String>,
    ) -> Result<AiDataAccess, String> {
        let settings = self
            .current
            .lock()
            .map_err(|_| "settings repository state poisoned")?;
        let file = self.ai_directory().join("access.json");
        let mut access = read_grants(&file)?;
        if let Some(change) = change {
            let slot = match change.kind {
                VaultKind::Notes => &mut access.notes,
                VaultKind::Json => &mut access.json,
            };
            *slot = if change.enabled {
                let root = resolve(&settings, change.kind)?;
                if !root.is_absolute() || !root.is_dir() {
                    return Err("AI_VAULT_UNAVAILABLE".into());
                }
                Some(root.canonicalize().map_err(|_| "AI_VAULT_UNAVAILABLE")?)
            } else {
                None
            };
            write_grants(&file, &access)?;
        }
        Ok(access)
    }

    pub(super) fn revoke_moved_vaults(
        &self,
        before: &AppSettings,
        next: &AppSettings,
    ) -> Result<(), String> {
        let data_changed = before.data.directory.trim() != next.data.directory.trim();
        let notes = before.vault.quick_note_path.trim() != next.vault.quick_note_path.trim()
            || (data_changed && next.vault.quick_note_path.trim().is_empty());
        let json = before.vault.json_vault_root() != next.vault.json_vault_root()
            || (data_changed && next.vault.json_vault_root().is_none());
        if !notes && !json {
            return Ok(());
        }
        let file = self.ai_directory().join("access.json");
        let mut access = read_grants(&file)?;
        let revoke_notes = notes && access.notes.take().is_some();
        let revoke_json = json && access.json.take().is_some();
        if revoke_notes || revoke_json {
            write_grants(&file, &access)?;
        }
        Ok(())
    }
}

pub(super) fn clear_grants(settings: &Path) -> Result<(), String> {
    match fs::remove_file(
        settings
            .with_file_name("ai-integration")
            .join("access.json"),
    ) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!("Cannot revoke AI vault access: {error}")),
    }
}

fn read_grants(path: &Path) -> Result<AiDataAccess, String> {
    match path.symlink_metadata() {
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(AiDataAccess::default()),
        Ok(info) if info.is_file() && info.len() <= 16_000 => (),
        _ => return Err("Invalid MooTool AI access settings".into()),
    }
    let file: AccessFile = serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?)
        .map_err(|_| "Invalid MooTool AI access settings")?;
    if file.version != 1 {
        return Err("Unsupported AI access file version".into());
    }
    Ok(file.access)
}

fn write_grants(path: &Path, access: &AiDataAccess) -> Result<(), String> {
    write_atomically(
        path,
        &serde_json::json!({
            "version": 1, "notes": access.notes, "json": access.json,
        }),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn explicit_grants_do_not_follow_changed_vaults_or_survive_reset() {
        let temp = tempfile::tempdir().unwrap();
        let repo = SettingsRepository::open(temp.path().join("settings.json")).unwrap();
        let read = || repo.ai_access(None, |_, _| unreachable!()).unwrap();
        assert_eq!(read(), AiDataAccess::default());
        for kind in [VaultKind::Notes, VaultKind::Json] {
            repo.ai_access(
                Some(AccessChange {
                    kind,
                    enabled: true,
                }),
                |_, _| Ok(temp.path().into()),
            )
            .unwrap();
        }
        let mut settings = repo.snapshot();
        settings.vault.quick_note_path = temp.path().to_string_lossy().into_owned();
        repo.replace(settings).unwrap();
        assert_eq!(
            read(),
            AiDataAccess {
                notes: None,
                json: Some(temp.path().canonicalize().unwrap())
            }
        );
        repo.reset().unwrap();
        assert_eq!(read(), AiDataAccess::default());
    }

    #[test]
    fn bundled_cli_checks_grants_again_after_revocation_and_settings_recovery() {
        use std::io::Write;
        use std::process::{Command, Stdio};

        let temp = tempfile::tempdir().unwrap();
        let file = temp.path().join("mootool-tauri.json");
        let root = temp.path().join("notes");
        fs::create_dir(&root).unwrap();
        fs::write(
            root.join("test.md"),
            "---\ntitle: Fixture\nprivate: hidden-field\n---\nVisible content",
        )
        .unwrap();
        let repo = SettingsRepository::open(file.clone()).unwrap();
        let read = || {
            let mut child = Command::new("node")
                .arg(Path::new(env!("CARGO_MANIFEST_DIR")).join("native/mootool-mcp.cjs"))
                .arg("--access-file")
                .arg(repo.ai_directory().join("access.json"))
                .args(["--call", "mootool_notes_read"])
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .spawn()
                .unwrap();
            child
                .stdin
                .take()
                .unwrap()
                .write_all(br#"{"path":"test.md"}"#)
                .unwrap();
            let result = child.wait_with_output().unwrap();
            let response: serde_json::Value = serde_json::from_slice(&result.stdout).unwrap();
            assert_eq!(result.status.success(), response.get("isError").is_none());
            response["content"][0]["text"].as_str().unwrap().to_string()
        };
        let grant = |enabled| {
            repo.ai_access(
                Some(AccessChange {
                    kind: VaultKind::Notes,
                    enabled,
                }),
                |_, _| Ok(root.clone()),
            )
            .unwrap()
        };
        assert!(read().contains("disabled"));
        grant(true);
        let text = read();
        assert!(text.contains("Visible content") && !text.contains("hidden-field"));
        grant(false);
        assert!(read().contains("disabled"));
        grant(true);
        fs::write(&file, "invalid settings").unwrap();
        SettingsRepository::open(file).unwrap();
        assert!(read().contains("disabled"));
    }
}
