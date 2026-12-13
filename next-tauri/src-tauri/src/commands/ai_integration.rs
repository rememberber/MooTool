use std::{path::Path, process::Stdio, time::Duration};

use serde_json::Value;
use tauri::Manager;
use tokio::{io::AsyncWriteExt, process::Command, sync::Mutex};

use crate::{
    contracts::{code_runtime::CodeRuntimeId, error::AppResult},
    repositories::settings::{
        SettingsRepository,
        ai_access::{AccessChange, AiDataAccess, VaultKind},
    },
};

// Each helper invocation owns a complete transaction. Serialize preview and commit
// so a concurrent refresh can't observe a partially updated client configuration.
static INSTALLER: Mutex<()> = Mutex::const_new(());

fn ensure_main(webview: &tauri::Webview) -> AppResult<()> {
    if webview.label() != "main" {
        return Err("AI integration is restricted to the main window".into());
    }
    Ok(())
}

#[tauri::command]
pub fn ai_data_access(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    repository: tauri::State<'_, SettingsRepository>,
    change: Option<AccessChange>,
) -> AppResult<AiDataAccess> {
    ensure_main(&webview)?;
    Ok(repository.ai_access(change, |settings, kind| match kind {
        VaultKind::Notes => super::quick_note_files::vault_root(&app, settings),
        VaultKind::Json => Ok(settings
            .vault
            .resolved_json_vault(&super::settings::data_directory(&app, settings)?)),
    })?)
}

#[tauri::command]
pub async fn ai_integration(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    repository: tauri::State<'_, SettingsRepository>,
    request: Value,
) -> AppResult<Value> {
    ensure_main(&webview)?;
    let _guard = INSTALLER.lock().await;
    let environment = super::code_runtime::runtime_environment(false).await;
    let node = environment
        .resolve(&repository.snapshot().runtime, CodeRuntimeId::Node)
        .ok_or("AI_NODE_UNAVAILABLE")?;
    let helper = app
        .path()
        .resource_dir()
        .map_err(|error| error.to_string())?
        .join("native/mootool-installer.cjs");
    let result = run_installer(
        environment.command(&node),
        &helper,
        &repository.ai_directory(),
        &request,
    )
    .await?;
    Ok(result)
}

async fn run_installer(
    mut command: Command,
    helper: &Path,
    directory: &Path,
    request: &Value,
) -> Result<Value, String> {
    let input = serde_json::to_vec(request).map_err(|error| error.to_string())?;
    if input.len() > 1024 {
        return Err("Invalid AI integration request".into());
    }
    let mut child = command
        .arg(helper)
        .arg(directory)
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| "AI_NODE_UNAVAILABLE")?;
    child
        .stdin
        .take()
        .ok_or("Missing installer input")?
        .write_all(&input)
        .await
        .map_err(|error| error.to_string())?;
    let output = tokio::time::timeout(Duration::from_secs(60), child.wait_with_output())
        .await
        .map_err(|_| "AI integration timed out")?
        .map_err(|error| error.to_string())?;
    if !output.status.success() {
        let error = String::from_utf8_lossy(&output.stderr);
        return Err(error
            .lines()
            .find(|line| !line.is_empty() && line.len() < 512)
            .unwrap_or("Could not run MooTool AI integration")
            .to_string());
    }
    serde_json::from_slice(&output.stdout).map_err(|_| "Invalid installer response".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[tokio::test]
    async fn bundled_installer_verifies_local_tools_and_preserves_user_config() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path().canonicalize().unwrap();
        let state = home.join("state");
        let helper = Path::new(env!("CARGO_MANIFEST_DIR")).join("native/mootool-installer.cjs");
        let command = || {
            let mut node = Command::new("node");
            node.env("HOME", &home)
                .env("USERPROFILE", &home)
                .env("CODEX_HOME", &home)
                .env("CLAUDE_CONFIG_DIR", &home);
            node
        };
        let run = |request: Value| {
            let (helper, state, command) = (&helper, &state, command());
            async move { run_installer(command, helper, state, &request).await }
        };
        let test = run(json!({"action":"test"})).await.unwrap();
        assert_eq!(test["tools"].as_array().unwrap().len(), 11);
        let inspect = || run(json!({"action":"inspect","client":"codex","mode":"both"}));
        let install =
            |id: &Value| run(json!({"action":"install","client":"codex","mode":"both","id":id}));
        let preview = inspect().await.unwrap();
        let config = home.join("config.toml");
        assert!(!config.exists());
        std::fs::write(&config, "model = 'keep-me'\n").unwrap();
        assert!(
            install(&preview["preview"]["id"])
                .await
                .unwrap_err()
                .contains("changed since preview")
        );
        let fresh = inspect().await.unwrap();
        assert!(!fresh.to_string().contains("keep-me"));
        let installed = install(&fresh["preview"]["id"]).await.unwrap();
        assert_eq!(installed["backups"].as_array().unwrap().len(), 1);
        assert_eq!(inspect().await.unwrap()["status"]["mcp"], "installed");
        run(json!({"action":"uninstall","client":"codex","mode":"both"}))
            .await
            .unwrap();
        assert_eq!(
            std::fs::read_to_string(config).unwrap().trim(),
            "model = 'keep-me'"
        );
    }
}
