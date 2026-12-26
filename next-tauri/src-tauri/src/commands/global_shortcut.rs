use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Wry};
use tauri_plugin_global_shortcut::{GlobalShortcut, GlobalShortcutExt, Shortcut, ShortcutState};

use crate::contracts::settings::AppSettings;
use crate::contracts::shortcuts::{
    host_platform, is_fixed_menu_shortcut, native_accelerator, normalize_shortcut,
};

pub const GLOBAL_SHORTCUT_STATUS_EVENT: &str = "mootool://global-shortcut-status";

static ACTIVE_ACCELERATOR: Mutex<Option<String>> = Mutex::new(None);
static STATUS: Mutex<GlobalShortcutStatus> = Mutex::new(GlobalShortcutStatus {
    state: GlobalShortcutState::Disabled,
    accelerator: String::new(),
});

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum GlobalShortcutState {
    Disabled,
    Registered,
    Invalid,
    Conflict,
    Unavailable,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct GlobalShortcutStatus {
    pub state: GlobalShortcutState,
    pub accelerator: String,
}

const RESERVED_KEYS: [&str; 6] = ["K", ",", "F", "S", "Return", "Shift+F"];

fn capture_accelerator(platform: &str) -> &'static str {
    if platform == "darwin" {
        "Command+Alt+4"
    } else {
        "Control+Alt+4"
    }
}

pub fn register_screen_capture(app: &AppHandle) {
    if app.try_state::<GlobalShortcut<Wry>>().is_some()
        && let Err(error) = app
            .global_shortcut()
            .register(capture_accelerator(host_platform()))
    {
        tracing::warn!(%error, "failed to register the screen capture shortcut");
    }
}

#[tauri::command]
pub fn get_screen_capture_shortcut(app: AppHandle) -> Option<&'static str> {
    let platform = host_platform();
    let shortcut = app.try_state::<GlobalShortcut<Wry>>()?;
    shortcut
        .is_registered(capture_accelerator(platform))
        .then_some(if platform == "darwin" {
            "⌘⌥4"
        } else {
            "Ctrl+Alt+4"
        })
}

pub fn handle_global_shortcut(app: &AppHandle, shortcut: &Shortcut, state: ShortcutState) {
    if state != ShortcutState::Pressed {
        return;
    }
    if capture_accelerator(host_platform())
        .parse::<Shortcut>()
        .is_ok_and(|capture| capture == *shortcut)
    {
        super::native_desktop::screen_picker::capture_and_pin_from_desktop(app);
    } else if let Err(error) = super::desktop::open_command_palette(app) {
        tracing::warn!(%error, "failed to open the command palette from its global shortcut");
    }
}

pub fn sync_global_shortcut(app: &AppHandle, settings: &AppSettings) {
    let status = apply_global_shortcut(app, settings);
    *STATUS.lock().unwrap_or_else(|error| error.into_inner()) = status.clone();
    if let Err(error) = app.emit(GLOBAL_SHORTCUT_STATUS_EVENT, &status) {
        eprintln!("MooTool Next Tauri could not publish global shortcut status: {error}");
    }
}

#[tauri::command]
pub fn get_global_shortcut_status() -> GlobalShortcutStatus {
    STATUS
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .clone()
}

#[tauri::command]
pub fn retry_global_shortcut(
    app: AppHandle,
    repository: tauri::State<'_, crate::repositories::settings::SettingsRepository>,
) -> GlobalShortcutStatus {
    sync_global_shortcut(&app, &repository.snapshot());
    get_global_shortcut_status()
}

fn apply_global_shortcut(app: &AppHandle, settings: &AppSettings) -> GlobalShortcutStatus {
    let configured = settings.shortcuts.global_search.clone();
    let enabled = settings.shortcuts.global_search_enabled;
    let validation = validate_configured_shortcut(settings, host_platform());
    let native = native_accelerator(&validation.accelerator);
    let has_plugin = app.try_state::<GlobalShortcut<Wry>>().is_some();
    let mut active = ACTIVE_ACCELERATOR
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let same_shortcut = enabled
        && validation.state == GlobalShortcutState::Registered
        && active.as_deref() == Some(validation.accelerator.as_str())
        && has_plugin
        && app.global_shortcut().is_registered(native.as_str());
    if same_shortcut {
        return validation;
    }
    if let Some(previous) = active.take()
        && has_plugin
        && let Err(error) = app
            .global_shortcut()
            .unregister(native_accelerator(&previous).as_str())
    {
        eprintln!("MooTool Next Tauri could not unregister global shortcut: {error}");
    }
    if !enabled {
        return GlobalShortcutStatus {
            state: GlobalShortcutState::Disabled,
            accelerator: configured,
        };
    }
    if validation.state != GlobalShortcutState::Registered || !has_plugin {
        return if validation.state == GlobalShortcutState::Registered {
            GlobalShortcutStatus {
                state: GlobalShortcutState::Unavailable,
                accelerator: validation.accelerator,
            }
        } else {
            validation
        };
    }
    match app.global_shortcut().register(native.as_str()) {
        Ok(()) => {
            *active = Some(validation.accelerator.clone());
            validation
        }
        Err(error) => {
            eprintln!("MooTool Next Tauri could not register global shortcut: {error}");
            GlobalShortcutStatus {
                state: GlobalShortcutState::Unavailable,
                accelerator: validation.accelerator,
            }
        }
    }
}

fn validate_configured_shortcut(settings: &AppSettings, platform: &str) -> GlobalShortcutStatus {
    let shortcuts = &settings.shortcuts;
    let mut status = validate_global_shortcut(&shortcuts.global_search, platform);
    if status.state == GlobalShortcutState::Registered
        && [&shortcuts.search, &shortcuts.settings]
            .iter()
            .any(|shortcut| {
                normalize_shortcut(shortcut, platform).as_ref() == Some(&status.accelerator)
            })
    {
        status.state = GlobalShortcutState::Conflict;
    }
    status
}

pub fn validate_global_shortcut(value: &str, platform: &str) -> GlobalShortcutStatus {
    let Some(accelerator) = normalize_shortcut(value, platform) else {
        return GlobalShortcutStatus {
            state: GlobalShortcutState::Invalid,
            accelerator: value.to_string(),
        };
    };
    let reserved = is_fixed_menu_shortcut(&accelerator, platform)
        || RESERVED_KEYS.iter().any(|keys| {
            normalize_shortcut(&format!("CommandOrControl+{keys}"), platform).as_deref()
                == Some(accelerator.as_str())
        });
    let in_app_search = accelerator.ends_with("+K")
        && accelerator
            .split('+')
            .any(|part| matches!(part, "Control" | "Command" | "Super"));
    GlobalShortcutStatus {
        state: if reserved || in_app_search || accelerator == capture_accelerator(platform) {
            GlobalShortcutState::Conflict
        } else {
            GlobalShortcutState::Registered
        },
        accelerator,
    }
}

#[cfg(test)]
mod tests {
    use super::{
        GlobalShortcutState, Shortcut, validate_configured_shortcut, validate_global_shortcut,
    };
    use crate::contracts::settings::AppSettings;
    use crate::contracts::shortcuts::native_accelerator;

    #[test]
    fn electron_combinations_survive_settings_and_native_parsing() {
        let mut settings = AppSettings::default();
        for (input, expected) in [
            ("Shift + CmdOrCtrl + Up", "CommandOrControl+Shift+ArrowUp"),
            ("Ctrl+Return", "Control+Enter"),
            ("Alt+ArrowLeft", "Alt+Left"),
            ("option+Enter", "Alt+Enter"),
            ("Alt+F24", "Alt+F24"),
            ("Win+Shift+Space", "Super+Shift+Space"),
        ] {
            settings.shortcuts.global_search = input.into();
            settings.validate().unwrap();
            assert_eq!(
                native_accelerator(input).parse::<Shortcut>().unwrap(),
                expected.parse::<Shortcut>().unwrap()
            );
        }
    }

    #[test]
    fn configured_shortcuts_conflict_even_with_different_key_names_or_order() {
        let mut settings = AppSettings::default();
        settings.shortcuts.search = "Shift+Control+ArrowLeft".into();
        settings.shortcuts.settings = "Alt+Enter".into();
        for input in ["Ctrl+Shift+Left", "Option+Return"] {
            settings.shortcuts.global_search = input.into();
            assert_eq!(
                validate_configured_shortcut(&settings, "darwin").state,
                GlobalShortcutState::Conflict
            );
        }
        settings.shortcuts.global_search = "Ctrl+Alt+Down".into();
        assert_eq!(
            validate_configured_shortcut(&settings, "darwin").state,
            GlobalShortcutState::Registered
        );
    }

    #[test]
    fn normalizes_the_electron_default_global_shortcut() {
        let darwin = validate_global_shortcut("CommandOrControl+Shift+Space", "darwin");
        assert_eq!(darwin.state, GlobalShortcutState::Registered);
        assert_eq!(darwin.accelerator, "Command+Shift+Space");
        assert_eq!(
            validate_global_shortcut("cmdorctrl+shift+space", "win32").accelerator,
            "Control+Shift+Space"
        );
        assert_eq!(
            validate_global_shortcut("Shift+Alt+P", "linux").accelerator,
            "Alt+Shift+P"
        );
        assert_eq!(
            validate_global_shortcut("Super+P", "darwin").accelerator,
            "Command+P"
        );
    }

    #[test]
    fn rejects_reserved_invalid_and_conflicting_shortcuts() {
        for shortcut in ["Ctrl+0", "Ctrl+-", "Ctrl+=", "Ctrl+Shift+H"] {
            assert_eq!(
                validate_global_shortcut(shortcut, "win32").state,
                GlobalShortcutState::Conflict
            );
        }
        assert_eq!(
            validate_global_shortcut("CommandOrControl+K", "darwin").state,
            GlobalShortcutState::Conflict
        );
        assert_eq!(
            validate_global_shortcut("CommandOrControl+,", "linux").state,
            GlobalShortcutState::Conflict
        );
        assert_eq!(
            validate_global_shortcut("CommandOrControl+Alt+4", "darwin").state,
            GlobalShortcutState::Conflict
        );
        assert_eq!(
            validate_global_shortcut("CommandOrControl+Shift+Z", "darwin").state,
            GlobalShortcutState::Conflict
        );
        assert_eq!(
            validate_global_shortcut("Control+Alt+K", "linux").state,
            GlobalShortcutState::Conflict
        );
        assert_eq!(
            validate_global_shortcut("Shift+A", "darwin").state,
            GlobalShortcutState::Invalid
        );
        assert_eq!(
            validate_global_shortcut("Command+Shift+P", "win32").state,
            GlobalShortcutState::Invalid
        );
        assert_eq!(
            validate_global_shortcut("Control+Control+K", "linux").state,
            GlobalShortcutState::Invalid
        );
        assert_eq!(
            validate_global_shortcut("", "darwin").state,
            GlobalShortcutState::Invalid
        );
    }
}
