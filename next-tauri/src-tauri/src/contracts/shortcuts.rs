const SPECIAL_KEYS: [&str; 15] = [
    "Space",
    "Return",
    "Tab",
    "Backspace",
    "Delete",
    "Insert",
    "Home",
    "End",
    "PageUp",
    "PageDown",
    "Up",
    "Down",
    "Left",
    "Right",
    "Escape",
];
const MODIFIER_ORDER: [&str; 5] = ["Command", "Control", "Alt", "Shift", "Super"];

pub(crate) fn normalize_shortcut(value: &str, platform: &str) -> Option<String> {
    let (mut modifiers, key) = parse_shortcut(value).ok()?;
    for modifier in &mut modifiers {
        *modifier = match *modifier {
            "CommandOrControl" if platform == "darwin" => "Command",
            "CommandOrControl" => "Control",
            "Super" if platform == "darwin" => "Command",
            other => other,
        };
    }
    if !modifiers.iter().any(|modifier| *modifier != "Shift")
        || (platform != "darwin" && modifiers.contains(&"Command"))
    {
        return None;
    }
    modifiers.sort_by_key(|modifier| {
        MODIFIER_ORDER
            .iter()
            .position(|candidate| candidate == modifier)
            .unwrap_or(usize::MAX)
    });
    if modifiers.windows(2).any(|pair| pair[0] == pair[1]) {
        return None;
    }
    Some(format!("{}+{key}", modifiers.join("+")))
}

// The native menu handles these combinations before the webview. Input
// must have been normalized for the current host.
pub(crate) fn is_fixed_menu_shortcut(accelerator: &str, platform: &str) -> bool {
    let (primary, hide) = if platform == "darwin" {
        ("Command+", "H")
    } else {
        ("Control+", "Shift+H")
    };
    accelerator.strip_prefix(primary).is_some_and(|key| {
        matches!(
            key,
            "0" | "=" | "-" | "Q" | "Shift+M" | "A" | "C" | "V" | "X" | "Z" | "Shift+Z"
        ) || key == hide
    })
}

fn canonical_modifier(part: &str) -> Option<&'static str> {
    match part.to_ascii_lowercase().as_str() {
        "commandorcontrol" | "cmdorctrl" => Some("CommandOrControl"),
        "command" | "cmd" => Some("Command"),
        "control" | "ctrl" => Some("Control"),
        "alt" | "option" => Some("Alt"),
        "shift" => Some("Shift"),
        "super" | "win" | "meta" => Some("Super"),
        _ => None,
    }
}

fn canonical_key(raw: &str) -> Option<String> {
    let raw = match raw.to_ascii_lowercase().as_str() {
        "enter" => "Return",
        "arrowup" => "Up",
        "arrowdown" => "Down",
        "arrowleft" => "Left",
        "arrowright" => "Right",
        _ => raw,
    };
    let mut characters = raw.chars();
    let character = characters.next()?;
    if characters.next().is_none() && character.is_ascii_alphanumeric() {
        return Some(character.to_ascii_uppercase().to_string());
    }
    if let Some(number) = raw
        .strip_prefix('F')
        .or_else(|| raw.strip_prefix('f'))
        .filter(|number| {
            !number.is_empty()
                && !number.starts_with('0')
                && number.chars().all(|character| character.is_ascii_digit())
        })
    {
        let value = number.parse::<u8>().ok()?;
        if (1..=24).contains(&value) {
            return Some(format!("F{value}"));
        }
    }
    if let Some(key) = SPECIAL_KEYS
        .iter()
        .find(|key| key.eq_ignore_ascii_case(raw))
    {
        return Some((*key).to_string());
    }
    if matches!(
        raw,
        "," | "." | "/" | ";" | "[" | "]" | "\\" | "'" | "`" | "=" | "-"
    ) {
        return Some(raw.to_string());
    }
    None
}

pub(crate) fn host_platform() -> &'static str {
    if cfg!(target_os = "macos") {
        "darwin"
    } else {
        "other"
    }
}

// Keep Electron names in preferences and status messages. The native menu
// and global-hotkey parsers both spell the Return key as Enter.
pub(crate) fn native_accelerator(value: &str) -> String {
    let normalized = normalize_shortcut(value, host_platform()).unwrap_or_else(|| value.to_owned());
    match normalized.strip_suffix("+Return") {
        Some(modifiers) => format!("{modifiers}+Enter"),
        None => normalized,
    }
}

// Resolve OS-specific modifiers only at use time. A settings file may have
// been created on a different platform.
pub(crate) fn validate_shortcut(label: &str, value: &str) -> Result<(), String> {
    parse_shortcut(value)
        .map(|_| ())
        .map_err(|reason| format!("{label} shortcut {reason}"))
}

fn parse_shortcut(value: &str) -> Result<(Vec<&'static str>, String), &'static str> {
    let mut parts = value.split('+').map(str::trim).collect::<Vec<_>>();
    if value.len() > 160
        || value.chars().any(char::is_control)
        || !(2..=5).contains(&parts.len())
        || parts.iter().any(|part| part.is_empty())
    {
        return Err("is invalid");
    }
    let key = canonical_key(parts.pop().ok_or("is invalid")?).ok_or("key is invalid")?;
    let mut modifiers = Vec::with_capacity(parts.len());
    for part in parts {
        let modifier = canonical_modifier(part).ok_or("has invalid modifiers")?;
        if modifiers.contains(&modifier) {
            return Err("has invalid modifiers");
        }
        modifiers.push(modifier);
    }
    Ok((modifiers, key))
}
