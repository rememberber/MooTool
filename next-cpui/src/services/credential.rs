use super::http::origin_key;
use zeroize::Zeroizing;

const SERVICE: &str = "com.rememberber.mootool.next.cpui.http";

#[derive(Clone)]
pub struct CredentialRef {
    origin: String,
    account: String,
}
impl CredentialRef {
    pub fn new(origin: &str, alias: &str) -> Result<Self, String> {
        let normalized = origin_key(origin)?;
        if !normalized.starts_with("https://")
            || alias.is_empty()
            || alias.len() > 64
            || !alias
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            return Err(
                "Credential requires a literal HTTPS origin and an alias (letters/numbers/-/_)"
                    .into(),
            );
        }
        Ok(Self {
            account: format!("{normalized}|{alias}"),
            origin: normalized,
        })
    }
    pub fn origin(&self) -> &str {
        &self.origin
    }
}
pub fn available() -> bool {
    cfg!(any(
        target_os = "macos",
        target_os = "windows",
        target_os = "linux"
    ))
}

// Explicit user actions only. Never access a credential while rendering the UI,
// and never serialize or silently fall back to plaintext.
#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
fn entry(r: &CredentialRef) -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, &r.account)
        .map_err(|_| "OS credential store is unavailable".into())
}
pub fn save(r: &CredentialRef, token: Zeroizing<String>) -> Result<(), String> {
    if token.is_empty() || token.len() > 4096 || token.chars().any(char::is_control) {
        return Err("Invalid credential".into());
    }
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    {
        entry(r)?
            .set_password(&token)
            .map_err(|_| "OS credential store refused save".into())
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        let _ = (&r.account, token, SERVICE);
        Err("Persistent secure credential storage is not available on this platform yet".into())
    }
}
pub fn load(r: &CredentialRef) -> Result<Zeroizing<String>, String> {
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    {
        entry(r)?
            .get_password()
            .map(Zeroizing::new)
            .map_err(|_| "Credential is missing or access was refused".into())
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        let _ = &r.account;
        Err("Persistent secure credential storage is not available on this platform yet".into())
    }
}
pub fn delete(r: &CredentialRef) -> Result<(), String> {
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    {
        entry(r)?
            .delete_credential()
            .map_err(|_| "Credential is missing or access was refused".into())
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        let _ = &r.account;
        Err("Persistent secure credential storage is not available on this platform yet".into())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn origin_and_name_are_exact() {
        let a = CredentialRef::new("https://EXAMPLE.invalid:443/a", "dev").unwrap();
        let b = CredentialRef::new("https://example.invalid:8443", "dev").unwrap();
        assert_eq!(a.origin(), "https://example.invalid");
        assert_ne!(a.account, b.account);
        assert!(CredentialRef::new("http://example.invalid", "dev").is_err());
        assert!(CredentialRef::new("https://example.invalid", "../secret").is_err());
    }
}
