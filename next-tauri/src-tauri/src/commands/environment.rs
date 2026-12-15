use std::{
    collections::{BTreeMap, BTreeSet},
    sync::{Arc, Mutex},
};

use serde::{Deserialize, Serialize};
use tauri::State;

#[cfg(not(windows))]
mod unix;
#[cfg(not(windows))]
use unix as platform;
#[cfg(windows)]
mod windows;
#[cfg(windows)]
use windows as platform;

type Entries = BTreeMap<String, String>;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Scope {
    User,
    System,
}

// Remember which keys the application changed across WebView restarts.
// Values always come from the latest files or registry, never from a cache.
#[derive(Default)]
pub struct EnvironmentSession(Arc<Mutex<BTreeSet<String>>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistentEnvironment {
    user: Entries,
    system: Entries,
    modified_keys: BTreeSet<String>,
}

#[tauri::command]
pub async fn read_persistent_environment(
    session: State<'_, EnvironmentSession>,
) -> Result<PersistentEnvironment, String> {
    let session = session.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let modified = session
            .lock()
            .map_err(|_| "Environment session unavailable")?;
        Ok(PersistentEnvironment {
            user: platform::read(Scope::User)?,
            system: platform::read(Scope::System)?,
            modified_keys: modified.clone(),
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn update_environment_variable(
    session: State<'_, EnvironmentSession>,
    scope: Scope,
    key: String,
    value: Option<String>,
) -> Result<(), String> {
    validate_change(&key, value.as_deref())?;
    let session = session.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut modified = session
            .lock()
            .map_err(|_| "Environment session unavailable")?;
        platform::update(scope, &key, value.as_deref())?;
        modified.insert(key);
        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
}

fn valid_key(key: &str) -> bool {
    let mut chars = key.chars();
    chars
        .next()
        .is_some_and(|c| c.is_ascii_alphabetic() || c == '_')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

fn validate_change(key: &str, value: Option<&str>) -> Result<(), String> {
    if !valid_key(key) {
        return Err("Invalid environment variable name".into());
    }
    if value.is_some_and(|text| {
        text.encode_utf16().count() > 65_535 || text.contains(['\0', '\r', '\n'])
    }) {
        return Err("Invalid environment variable value".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_single_assignments_before_writing() {
        assert!(validate_change("JAVA_HOME", Some("")).is_ok());
        assert!(validate_change("A1", None).is_ok());
        for name in ["", "1BAD", "BAD-NAME", "A=B", "A\nB"] {
            assert!(validate_change(name, None).is_err());
        }
        for value in ["a\0b", "a\nb", "a\rb", &"🦀".repeat(32768)] {
            assert!(validate_change("A", Some(value)).is_err());
        }
    }
}
