use std::{path::Path, sync::Arc};

use serde::{Deserialize, Serialize};

use super::vault::{
    GitControl, VaultGitManager, diff_vault_files, execute_git_operation, git_history,
    inspect_git_status, set_origin, validate_git_request,
};
use crate::contracts::error::AppResult;
use crate::contracts::vault::{
    VaultGitCommit, VaultGitDiffInput, VaultGitDiffResult, VaultGitOperation, VaultGitRequest,
    VaultGitResult, VaultGitStatus,
};

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickNoteGitActionInput {
    pub action: String,
    pub message: Option<String>,
    pub remote: Option<String>,
    pub path: Option<String>,
    pub strategy: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickNoteGitActionResult {
    pub success: bool,
    pub message: String,
}

#[tauri::command]
pub async fn quick_note_git_status(
    app: tauri::AppHandle,
    expected_workspace: String,
) -> AppResult<VaultGitStatus> {
    let vault = super::quick_note_files::open_vault_in_workspace(&app, &expected_workspace)?;
    Ok(inspect_git_status(vault.root()).await?)
}

#[tauri::command]
pub async fn quick_note_git_history(
    app: tauri::AppHandle,
    expected_workspace: String,
) -> AppResult<Vec<VaultGitCommit>> {
    let vault = super::quick_note_files::open_vault_in_workspace(&app, &expected_workspace)?;
    Ok(git_history(vault.root(), None).await?)
}

#[tauri::command]
pub async fn quick_note_git_diff(
    app: tauri::AppHandle,
    input: VaultGitDiffInput,
    expected_workspace: String,
) -> AppResult<VaultGitDiffResult> {
    let vault = super::quick_note_files::open_vault_in_workspace(&app, &expected_workspace)?;
    Ok(diff_vault_files(vault.root(), &input).await?)
}

#[tauri::command]
pub async fn quick_note_git_action(
    manager: tauri::State<'_, VaultGitManager>,
    app: tauri::AppHandle,
    settings: tauri::State<'_, crate::repositories::settings::SettingsRepository>,
    input: QuickNoteGitActionInput,
    expected_workspace: String,
) -> AppResult<QuickNoteGitActionResult> {
    let snapshot = settings.snapshot();
    super::quick_note_files::check_workspace(&snapshot, Some(&expected_workspace))?;
    let root = super::quick_note_files::vault_root(&app, &snapshot)?;
    let _write = manager.begin_write(&root)?;
    Ok(perform_action(
        &root,
        input,
        &snapshot.vault.git_username,
        GitControl::for_remote(&snapshot.vault.git_remote),
    )
    .await?)
}

async fn perform_action(
    root: &Path,
    input: QuickNoteGitActionInput,
    username: &str,
    control: Arc<GitControl>,
) -> Result<QuickNoteGitActionResult, String> {
    let operation = match input.action.as_str() {
        "automatic-checkpoint" => {
            return automatic_checkpoint(
                root,
                input
                    .message
                    .as_deref()
                    .unwrap_or("Automatic Vault checkpoint"),
                username,
                control,
            )
            .await;
        }
        "configure-remote" => {
            set_origin(root, input.remote.as_deref().ok_or("Missing Git remote")?).await?;
            return Ok(success("Done"));
        }
        "init" => VaultGitOperation::Init,
        "commit" => VaultGitOperation::Commit,
        "fetch" => VaultGitOperation::Fetch,
        "pull" => VaultGitOperation::Pull,
        "push" => VaultGitOperation::Push,
        "discard" => VaultGitOperation::Discard,
        "abort-merge" => VaultGitOperation::AbortMerge,
        "resolve-conflict" => VaultGitOperation::ResolveConflict,
        "continue-operation" => VaultGitOperation::ContinueOperation,
        _ => return Err("unsupported quick note git action".into()),
    };
    if operation == VaultGitOperation::Commit && input.message.is_none() {
        return Err("Commit message is required".into());
    }
    let request = VaultGitRequest {
        request_id: uuid::Uuid::new_v4().to_string(),
        root_directory: root.to_string_lossy().into_owned(),
        operation,
        message: input.message,
        path: input.path,
        strategy: input.strategy,
        editor_dirty: false,
    };
    validate_git_request(&request)?;
    let result = execute_git_operation(root, &request, control, username).await?;
    Ok(result.into())
}

impl From<VaultGitResult> for QuickNoteGitActionResult {
    fn from(result: VaultGitResult) -> Self {
        let (first, second) = if result.success {
            (result.stdout, result.stderr)
        } else {
            (result.stderr, result.stdout)
        };
        let message = [first.trim(), second.trim()]
            .into_iter()
            .find(|s| !s.is_empty())
            .unwrap_or(if result.success {
                "Done"
            } else {
                "Git command failed"
            });
        Self {
            success: result.success,
            message: message.to_owned(),
        }
    }
}

async fn automatic_checkpoint(
    root: &Path,
    message: &str,
    username: &str,
    control: Arc<GitControl>,
) -> Result<QuickNoteGitActionResult, String> {
    let mut status = inspect_git_status(root).await?;
    if !status.available {
        return Ok(success("Git is unavailable; checkpoint skipped"));
    }
    if !status.repository {
        let initialized =
            super::vault::initialize_repository(root, control.clone(), username).await?;
        if !initialized.success {
            return Ok(initialized.into());
        }
        status = inspect_git_status(root).await?;
    }
    if status.merging || status.conflicts > 0 {
        return Ok(success("Merge/rebase in progress; checkpoint skipped"));
    }
    let mut result = success("No changes to commit");
    if status.dirty {
        result = super::vault::commit_changes(root, message, username, control.clone())
            .await?
            .into();
        if !result.success {
            return Ok(result);
        }
    }
    if !status.remote.is_empty() && (status.dirty || status.ahead > 0) {
        return Ok(super::vault::push_repository(root, control, username)
            .await?
            .into());
    }
    Ok(result)
}

fn success(message: &str) -> QuickNoteGitActionResult {
    QuickNoteGitActionResult {
        success: true,
        message: message.into(),
    }
}

#[cfg(test)]
mod tests {
    use super::super::vault::run_git_unmanaged;
    use super::super::vault::{parse_branch, parse_counter, parse_porcelain_z};
    use super::*;
    use std::fs;

    #[test]
    fn parses_branch_changes_and_conflicts() {
        let (branch, changes) = parse_porcelain_z(
            "## main...origin/main [ahead 2, behind 1]\0 M Work/API ideas.md\0?? attachments/image.png\0UU Work/conflict.md\0R  new.md\0old.md\0",
        );
        assert_eq!(parse_branch(&branch), "main");
        assert_eq!(parse_counter(&branch, "ahead "), 2);
        assert_eq!(parse_counter(&branch, "behind "), 1);
        assert_eq!(changes.len(), 4);
        assert!(changes[2].conflict);
        assert_eq!(changes[3].original_path.as_deref(), Some("old.md"));
        assert_eq!(changes[3].path, "new.md");
        assert_eq!(
            parse_porcelain_z("## main\0?? odd\nname.md\0").1[0].path,
            "odd\nname.md"
        );
    }

    #[tokio::test]
    async fn automatic_checkpoint_initializes_then_commits_the_activity_message() {
        if !std::process::Command::new("git")
            .arg("--version")
            .output()
            .is_ok_and(|out| out.status.success())
        {
            return;
        }
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().to_path_buf();
        fs::write(root.join("note.md"), "hello\n").expect("note");
        let first = automatic_checkpoint(&root, "Create Quick Note", "", Arc::default())
            .await
            .expect("first checkpoint");
        assert!(first.success, "{}", first.message);
        let log = run_git_unmanaged(&root, &["log", "-1", "--format=%s"])
            .await
            .expect("log");
        assert_eq!(
            String::from_utf8_lossy(&log.stdout).trim(),
            "Initial MooTool Vault setup"
        );
        fs::write(root.join("note.md"), "updated\n").expect("updated note");
        let second = automatic_checkpoint(&root, "Update Quick Note", "", Arc::default())
            .await
            .expect("second checkpoint");
        assert!(second.success, "{}", second.message);
        let log = run_git_unmanaged(&root, &["log", "-1", "--format=%s"])
            .await
            .expect("second log");
        assert_eq!(
            String::from_utf8_lossy(&log.stdout).trim(),
            "Update Quick Note"
        );
        let head = run_git_unmanaged(&root, &["rev-parse", "HEAD"])
            .await
            .expect("head");
        fs::write(root.join(".git").join("MERGE_HEAD"), &head.stdout).expect("merge head");
        fs::write(root.join("note.md"), "during merge\n").expect("merge note");
        let skipped = automatic_checkpoint(&root, "Should not commit", "", Arc::default())
            .await
            .expect("merge checkpoint");
        assert!(skipped.success);
        assert_eq!(
            skipped.message,
            "Merge/rebase in progress; checkpoint skipped"
        );
    }

    #[test]
    fn parses_commit_name_status() {
        let changes =
            super::super::vault::parse_name_status("M\0Work/API ideas.md\0R100\0old.md\0new.md\0");
        assert_eq!(changes[0].path, "Work/API ideas.md");
        assert_eq!(changes[1].original_path.as_deref(), Some("old.md"));
        assert_eq!(changes[1].path, "new.md");
    }
}
