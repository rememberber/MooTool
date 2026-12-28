use keyring::{Entry, Error as KeyringError};
use serde::Serialize;

use crate::contracts::error::AppResult;

const CREDENTIAL_SERVICE: &str = "com.rememberber.mootool.next.tauri";
const PROXY_PASSWORD_ACCOUNT: &str = "network.proxy.password";
const GIT_TOKEN_ACCOUNT: &str = "vault.git.token";
const DEEPL_API_KEY_ACCOUNT: &str = "translation.deepl.apiKey";
const MAX_PASSWORD_BYTES: usize = 4_096;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyCredentialStatus {
    stored: bool,
    secure_store: String,
}

#[tauri::command]
pub async fn get_proxy_credential_status() -> AppResult<ProxyCredentialStatus> {
    Ok(tauri::async_runtime::spawn_blocking(|| {
        let stored = match proxy_entry()?.get_password() {
            Ok(_) => true,
            Err(KeyringError::NoEntry) => false,
            Err(error) => return Err(format!("failed to read OS credential store: {error}")),
        };
        Ok(ProxyCredentialStatus {
            stored,
            secure_store: secure_store_name().into(),
        })
    })
    .await
    .map_err(|error| format!("proxy credential task failed: {error}"))??)
}

#[tauri::command]
pub async fn set_proxy_password(password: String) -> AppResult<ProxyCredentialStatus> {
    validate_password(&password)?;
    Ok(tauri::async_runtime::spawn_blocking(move || {
        let entry = proxy_entry()?;
        if password.is_empty() {
            match entry.delete_credential() {
                Ok(()) | Err(KeyringError::NoEntry) => {}
                Err(error) => return Err(format!("failed to clear OS credential: {error}")),
            }
        } else {
            entry.set_password(&password).map_err(|error| {
                format!("failed to save password in OS credential store: {error}")
            })?;
        }
        Ok(ProxyCredentialStatus {
            stored: !password.is_empty(),
            secure_store: secure_store_name().into(),
        })
    })
    .await
    .map_err(|error| format!("proxy credential task failed: {error}"))??)
}

#[tauri::command]
pub async fn get_git_credential_status() -> AppResult<ProxyCredentialStatus> {
    Ok(
        tauri::async_runtime::spawn_blocking(|| credential_status(GIT_TOKEN_ACCOUNT))
            .await
            .map_err(|error| format!("git credential task failed: {error}"))??,
    )
}

#[tauri::command]
pub async fn set_git_token(token: String) -> AppResult<ProxyCredentialStatus> {
    validate_password(&token)?;
    Ok(
        tauri::async_runtime::spawn_blocking(move || store_secret(GIT_TOKEN_ACCOUNT, &token))
            .await
            .map_err(|error| format!("git credential task failed: {error}"))??,
    )
}

#[tauri::command]
pub async fn get_deepl_credential_status() -> AppResult<ProxyCredentialStatus> {
    Ok(
        tauri::async_runtime::spawn_blocking(|| credential_status(DEEPL_API_KEY_ACCOUNT))
            .await
            .map_err(|error| format!("DeepL credential task failed: {error}"))??,
    )
}

#[tauri::command]
pub async fn set_deepl_api_key(api_key: String) -> AppResult<ProxyCredentialStatus> {
    validate_password(&api_key)?;
    Ok(
        tauri::async_runtime::spawn_blocking(move || store_secret(DEEPL_API_KEY_ACCOUNT, &api_key))
            .await
            .map_err(|error| format!("DeepL credential task failed: {error}"))??,
    )
}

pub fn load_git_token() -> Result<Option<String>, String> {
    load_secret(GIT_TOKEN_ACCOUNT, "git token")
}

pub fn load_deepl_api_key() -> Result<Option<String>, String> {
    load_secret(DEEPL_API_KEY_ACCOUNT, "DeepL API key")
}

fn load_secret(account: &str, label: &str) -> Result<Option<String>, String> {
    match credential_entry(account)?.get_password() {
        Ok(secret) => Ok(Some(secret)),
        Err(KeyringError::NoEntry) => Ok(None),
        Err(error) => Err(format!(
            "failed to read {label} from OS credential store: {error}"
        )),
    }
}

pub async fn load_proxy_password() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(|| match proxy_entry()?.get_password() {
        Ok(password) => Ok(Some(password)),
        Err(KeyringError::NoEntry) => Ok(None),
        Err(error) => Err(format!(
            "failed to read proxy password from OS credential store: {error}"
        )),
    })
    .await
    .map_err(|error| format!("proxy credential task failed: {error}"))?
}

fn proxy_entry() -> Result<Entry, String> {
    credential_entry(PROXY_PASSWORD_ACCOUNT)
}

fn credential_status(account: &str) -> Result<ProxyCredentialStatus, String> {
    let stored = match credential_entry(account)?.get_password() {
        Ok(_) => true,
        Err(KeyringError::NoEntry) => false,
        Err(error) => return Err(format!("failed to read OS credential store: {error}")),
    };
    Ok(ProxyCredentialStatus {
        stored,
        secure_store: secure_store_name().into(),
    })
}

fn store_secret(account: &str, secret: &str) -> Result<ProxyCredentialStatus, String> {
    let entry = credential_entry(account)?;
    if secret.is_empty() {
        match entry.delete_credential() {
            Ok(()) | Err(KeyringError::NoEntry) => {}
            Err(error) => return Err(format!("failed to clear OS credential: {error}")),
        }
    } else {
        entry
            .set_password(secret)
            .map_err(|error| format!("failed to save secret in OS credential store: {error}"))?;
    }
    Ok(ProxyCredentialStatus {
        stored: !secret.is_empty(),
        secure_store: secure_store_name().into(),
    })
}

pub(super) fn credential_entry(account: &str) -> Result<Entry, String> {
    Entry::new(CREDENTIAL_SERVICE, account)
        .map_err(|error| format!("OS credential store is unavailable: {error}"))
}

fn validate_password(password: &str) -> Result<(), String> {
    if password.len() > MAX_PASSWORD_BYTES {
        return Err("proxy password cannot exceed 4096 bytes".into());
    }
    Ok(())
}

fn secure_store_name() -> &'static str {
    #[cfg(target_os = "macos")]
    return "macOS Keychain";
    #[cfg(target_os = "windows")]
    return "Windows Credential Manager";
    #[cfg(target_os = "linux")]
    return "Secret Service";
    #[allow(unreachable_code)]
    "OS credential store"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bounds_proxy_password_size_without_inspecting_contents() {
        assert_eq!(CREDENTIAL_SERVICE, "com.rememberber.mootool.next.tauri");
        assert!(validate_password("p@ss\nword").is_ok());
        assert!(validate_password(&"a".repeat(MAX_PASSWORD_BYTES)).is_ok());
        assert!(validate_password(&"a".repeat(MAX_PASSWORD_BYTES + 1)).is_err());
    }

    #[test]
    #[ignore = "requires an unlocked interactive OS credential store"]
    fn native_keyring_round_trip() {
        let account = format!("native-acceptance.{}", std::process::id());
        let entry = credential_entry(&account).expect("create isolated credential entry");
        entry
            .set_password("mootool-native-acceptance")
            .expect("write isolated credential");
        let loaded = entry.get_password();
        let removed = entry.delete_credential();
        assert_eq!(
            loaded.expect("read isolated credential"),
            "mootool-native-acceptance"
        );
        removed.expect("remove isolated credential");
    }
}
