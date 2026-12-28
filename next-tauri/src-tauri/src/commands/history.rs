use tauri::Emitter;

use crate::{
    contracts::{error::AppResult, local_data::OperationHistory},
    repositories::{local_data::LocalDataRepository, settings::SettingsRepository},
};

pub const HISTORY_CHANGED_EVENT: &str = "mootool://operation-history-changed";

#[tauri::command]
pub fn record_operation_history(
    app: tauri::AppHandle,
    repository: tauri::State<'_, LocalDataRepository>,
    settings: tauri::State<'_, SettingsRepository>,
    entry: OperationHistory,
    history_limit: u16,
    workspace: Option<String>,
) -> AppResult<OperationHistory> {
    let repository = repository.for_workspace(workspace);
    if entry.tool_id.eq_ignore_ascii_case("crypto") {
        return Ok(entry);
    }
    let Some(saved) = settings
        .with_automatic_persistence(|| repository.record_operation(entry.clone(), history_limit))?
    else {
        return Ok(entry);
    };
    app.emit(HISTORY_CHANGED_EVENT, ())
        .map_err(|error| format!("history was saved but synchronization failed: {error}"))?;
    Ok(saved)
}

#[tauri::command]
pub fn list_operation_history(
    repository: tauri::State<'_, LocalDataRepository>,
    limit: u16,
    workspace: Option<String>,
) -> AppResult<Vec<OperationHistory>> {
    let repository = repository.for_workspace(workspace);
    Ok(repository.list_operations(limit)?)
}

#[tauri::command]
pub fn delete_operation_history(
    app: tauri::AppHandle,
    repository: tauri::State<'_, LocalDataRepository>,
    id: String,
    workspace: Option<String>,
) -> AppResult<bool> {
    let repository = repository.for_workspace(workspace);
    let deleted = repository.delete_operation(&id)?;
    if deleted {
        app.emit(HISTORY_CHANGED_EVENT, ())
            .map_err(|error| format!("history was deleted but synchronization failed: {error}"))?;
    }
    Ok(deleted)
}

#[tauri::command]
pub fn clear_operation_history(
    app: tauri::AppHandle,
    repository: tauri::State<'_, LocalDataRepository>,
    workspace: Option<String>,
    tool_id: Option<String>,
) -> AppResult<usize> {
    let repository = repository.for_workspace(workspace);
    let deleted = match tool_id.as_deref() {
        Some("crypto") => repository.clear_crypto_operations()?,
        Some(_) => return Err("Unsupported history purge scope".into()),
        None => repository.clear_operations()?,
    };
    if deleted > 0 {
        app.emit(HISTORY_CHANGED_EVENT, ())
            .map_err(|error| format!("history was cleared but synchronization failed: {error}"))?;
    }
    Ok(deleted)
}
