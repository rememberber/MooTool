use crate::contracts::settings::WindowMaterial;
use serde::Serialize;
use tauri::AppHandle;

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
enum MaterialReason {
    Selected,
    Platform,
    SystemVersion,
    Extension,
    #[cfg(target_os = "macos")]
    Accessibility,
    #[cfg(target_os = "macos")]
    NativeFailure,
}

#[derive(Clone, Copy, Debug, Serialize)]
pub struct WindowMaterialStatus {
    requested: WindowMaterial,
    effective: WindowMaterial,
    reason: MaterialReason,
}

fn resolve(
    requested: WindowMaterial,
    mac: bool,
    modern: bool,
    glass: bool,
) -> WindowMaterialStatus {
    use MaterialReason::*;
    use WindowMaterial::*;
    let (effective, reason) = match requested {
        Solid => (Solid, Selected),
        _ if !mac => (Solid, Platform),
        Vibrancy => (Vibrancy, Selected),
        LiquidGlass if !modern => (Vibrancy, SystemVersion),
        Auto if !modern => (Vibrancy, Selected),
        _ if !glass => (Vibrancy, Extension),
        _ => (LiquidGlass, Selected),
    };
    WindowMaterialStatus {
        requested,
        effective,
        reason,
    }
}

#[cfg(not(target_os = "macos"))]
pub fn initialize(_: &AppHandle, requested: WindowMaterial) -> WindowMaterialStatus {
    resolve(requested, false, false, false)
}

#[cfg(target_os = "macos")]
pub fn initialize(app: &AppHandle, requested: WindowMaterial) -> WindowMaterialStatus {
    use tauri::Manager;
    let modern = objc2::available!(macos = 26.0);
    let glass = modern && objc2::runtime::AnyClass::get(c"NSGlassEffectView").is_some();
    let mut status = resolve(requested, true, modern, glass);
    if status.effective != WindowMaterial::Solid {
        let attached = app.get_webview("main").is_some_and(|webview| {
            webview
                .set_background_color(Some(tauri::window::Color(0, 0, 0, 0)))
                .is_ok()
                && attach(&webview.window(), status.effective)
        });
        if !attached {
            status.effective = WindowMaterial::Solid;
            status.reason = MaterialReason::NativeFailure;
        }
    }
    status
}

#[cfg(target_os = "macos")]
pub fn initialize_detached(window: &tauri::Window) {
    use tauri::Manager;
    let material = window.state::<WindowMaterialStatus>().effective;
    if material != WindowMaterial::Solid {
        let target = window.clone();
        let _ = window.run_on_main_thread(move || {
            if !attach(&target, material) {
                eprintln!("Could not attach native material to {}", target.label());
            }
        });
    }
}

#[cfg(target_os = "macos")]
fn attach(window: &tauri::Window, material: WindowMaterial) -> bool {
    use objc2::{MainThreadMarker, MainThreadOnly};
    use objc2_app_kit::{
        NSAutoresizingMaskOptions, NSColor, NSGlassEffectView, NSView, NSVisualEffectBlendingMode,
        NSVisualEffectMaterial, NSVisualEffectView, NSWindow, NSWindowOrderingMode,
    };
    let (Some(mtm), Ok(raw)) = (MainThreadMarker::new(), window.ns_window()) else {
        return false;
    };
    // SAFETY: Tauri owns this live NSWindow. Only borrow it on the main thread
    // while adding a view that the content view will retain.
    let Some(native) = (unsafe { raw.cast::<NSWindow>().as_ref() }) else {
        return false;
    };
    let Some(parent) = native.contentView() else {
        return false;
    };
    let add = |view: &NSView| {
        view.setAutoresizingMask(
            NSAutoresizingMaskOptions::ViewWidthSizable
                | NSAutoresizingMaskOptions::ViewHeightSizable,
        );
        parent.addSubview_positioned_relativeTo(view, NSWindowOrderingMode::Below, None);
    };
    if material == WindowMaterial::LiquidGlass {
        // resolve() checks both the OS version and class availability.
        let glass =
            NSGlassEffectView::initWithFrame(NSGlassEffectView::alloc(mtm), parent.bounds());
        glass.setCornerRadius(0.0);
        add(&glass);
    } else {
        let effect =
            NSVisualEffectView::initWithFrame(NSVisualEffectView::alloc(mtm), parent.bounds());
        effect.setMaterial(NSVisualEffectMaterial::Sidebar);
        effect.setBlendingMode(NSVisualEffectBlendingMode::BehindWindow);
        add(&effect);
    }
    native.setOpaque(false);
    native.setBackgroundColor(Some(&NSColor::clearColor()));
    true
}

#[tauri::command]
pub fn get_window_material_status(
    state: tauri::State<'_, WindowMaterialStatus>,
) -> WindowMaterialStatus {
    let status = *state.inner();
    #[cfg(target_os = "macos")]
    {
        let workspace = objc2_app_kit::NSWorkspace::sharedWorkspace();
        if workspace.accessibilityDisplayShouldIncreaseContrast()
            || workspace.accessibilityDisplayShouldReduceTransparency()
        {
            return WindowMaterialStatus {
                effective: WindowMaterial::Solid,
                reason: MaterialReason::Accessibility,
                ..status
            };
        }
    }
    status
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn material_matches_platform_version_and_availability() {
        use MaterialReason::*;
        use WindowMaterial::*;
        for (mode, mac, modern, glass, effective, reason) in [
            (Solid, true, true, true, Solid, Selected),
            (Auto, false, false, false, Solid, Platform),
            (Vibrancy, true, true, true, Vibrancy, Selected),
            (Auto, true, false, false, Vibrancy, Selected),
            (LiquidGlass, true, false, false, Vibrancy, SystemVersion),
            (Auto, true, true, false, Vibrancy, Extension),
            (Auto, true, true, true, LiquidGlass, Selected),
            (LiquidGlass, true, true, true, LiquidGlass, Selected),
        ] {
            let status = resolve(mode, mac, modern, glass);
            assert_eq!(
                (status.requested, status.effective, status.reason),
                (mode, effective, reason)
            );
        }
    }
}
