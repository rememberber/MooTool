//! Wry packs both the shell and child WebViews into Tao's vertical GtkBox.
//! GtkBox divides the window between visible siblings and ignores absolute
//! child bounds. Only the shell should participate in the window's layout.
use gtk::prelude::*;
use tauri::{AppHandle, Manager, Webview};

use super::{SHELL_WEBVIEW_LABEL, ToolWebviewBounds};

pub(crate) fn install(app: &AppHandle) -> Result<(), String> {
    let shell = app
        .get_webview(SHELL_WEBVIEW_LABEL)
        .ok_or("missing shell WebView")?;
    shell
        .with_webview(|native| {
            let shell = native.inner();
            let Some(parent) = shell.parent().and_then(|p| p.downcast::<gtk::Box>().ok()) else {
                tracing::error!("unexpected GTK shell container");
                return;
            };
            let overlay = gtk::Overlay::new();
            parent.remove(&shell);
            overlay.add(&shell);
            parent.pack_start(&overlay, true, true, 0);
            overlay.show();
        })
        .map_err(|error| format!("failed to install GTK workspace: {error}"))
}

pub(super) fn dock(webview: &Webview, bounds: ToolWebviewBounds) -> Result<(), String> {
    webview
        .with_webview(move |native| {
            let child = native.inner();
            // Both add_child and reparent put the tool in the default box.
            // Subsequent ResizeObserver updates only need to move/size the overlay.
            if let Some(parent) = child.parent().and_then(|p| p.downcast::<gtk::Box>().ok()) {
                let Some(overlay) = parent
                    .children()
                    .into_iter()
                    .find_map(|widget| widget.downcast::<gtk::Overlay>().ok())
                else {
                    tracing::error!("missing GTK workspace overlay");
                    return;
                };
                parent.remove(&child);
                overlay.add_overlay(&child);
            }
            child.set_halign(gtk::Align::Start);
            child.set_valign(gtk::Align::Start);
            child.set_margin_start(bounds.x.round() as i32);
            child.set_margin_top(bounds.y.round() as i32);
            child.set_size_request(bounds.width.round() as i32, bounds.height.round() as i32);
        })
        .map_err(|error| format!("failed to position GTK workspace tool: {error}"))
}

pub(super) fn prepare_detach(webview: &Webview) -> Result<(), String> {
    // Let the destination window shrink below the old workspace dimensions.
    webview
        .with_webview(|native| {
            let child = native.inner();
            child.set_margin_start(0);
            child.set_margin_top(0);
            child.set_size_request(-1, -1);
            child.set_halign(gtk::Align::Fill);
            child.set_valign(gtk::Align::Fill);
        })
        .map_err(|error| format!("failed to reset GTK workspace tool: {error}"))
}
