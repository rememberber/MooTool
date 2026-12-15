use super::{Entries, Scope};
use std::io::{ErrorKind, Result as IoResult};
use winreg::{
    RegKey,
    enums::{
        HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_SET_VALUE, REG_EXPAND_SZ, REG_SZ,
    },
    types::{FromRegValue, ToRegValue},
};

fn open(scope: Scope, writable: bool) -> IoResult<RegKey> {
    let (root, path) = match scope {
        Scope::User => (HKEY_CURRENT_USER, "Environment"),
        Scope::System => (
            HKEY_LOCAL_MACHINE,
            r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment",
        ),
    };
    let access = if writable {
        KEY_READ | KEY_SET_VALUE
    } else {
        KEY_READ
    };
    let root = RegKey::predef(root);
    if writable && matches!(scope, Scope::User) {
        root.create_subkey_with_flags(path, access)
            .map(|(key, _)| key)
    } else {
        root.open_subkey_with_flags(path, access)
    }
}

pub(super) fn read(scope: Scope) -> Result<Entries, String> {
    let registry = match open(scope, false) {
        Ok(registry) => registry,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Entries::new()),
        Err(error) => return Err(error.to_string()),
    };
    let mut entries = Entries::new();
    for entry in registry.enum_values() {
        let (name, value) = entry.map_err(|error| error.to_string())?;
        if !name.is_empty() && matches!(value.vtype, REG_SZ | REG_EXPAND_SZ) {
            entries.insert(
                name,
                String::from_reg_value(&value).map_err(|error| error.to_string())?,
            );
        }
    }
    Ok(entries)
}

pub(super) fn update(scope: Scope, key: &str, value: Option<&str>) -> Result<(), String> {
    let registry = open(scope, true).map_err(|error| error.to_string())?;
    let kind = match registry.get_raw_value(key) {
        Ok(previous) if matches!(previous.vtype, REG_SZ | REG_EXPAND_SZ) => previous.vtype,
        Ok(_) => return Err("Environment entry is not a string".into()),
        Err(error) if error.kind() == ErrorKind::NotFound && value.is_none() => return Ok(()),
        Err(error) if error.kind() == ErrorKind::NotFound => REG_SZ,
        Err(error) => return Err(error.to_string()),
    };
    if let Some(value) = value {
        let mut data = value.to_reg_value();
        data.vtype = kind;
        registry
            .set_raw_value(key, &data)
            .map_err(|error| error.to_string())
    } else {
        registry
            .delete_value(key)
            .map_err(|error| error.to_string())
    }
}
