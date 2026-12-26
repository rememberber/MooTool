use std::{
    collections::{HashMap, HashSet},
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};

use serde::Serialize;
use tauri::{
    AppHandle, Manager, Monitor, PhysicalPosition, PhysicalSize, Webview, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder, WindowEvent, webview::NewWindowResponse, window::Color,
};
use tokio::sync::oneshot;

use crate::{
    contracts::{error::AppResult, image::ImageAsset},
    repositories::local_data::LocalDataRepository,
};

const TOOLBAR_HEIGHT: f64 = 32.0;
const MIN_WIDTH: f64 = 144.0;
const MIN_IMAGE_HEIGHT: f64 = 40.0;
const ZOOM_STEP: f64 = 1.15;

#[derive(Default)]
pub(crate) struct PinnedImages {
    windows: Mutex<HashMap<String, Pin>>,
    next_id: AtomicU64,
}

struct Pin {
    image: ImageAsset,
    ready: Option<oneshot::Sender<()>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PinnedImage {
    name: String,
    data_url: String,
}

#[derive(Clone, Copy)]
pub(crate) struct PinBounds {
    pub position: PhysicalPosition<i32>,
    pub size: PhysicalSize<u32>,
}

impl PinBounds {
    fn center(self) -> (f64, f64) {
        (
            f64::from(self.position.x) + f64::from(self.size.width) / 2.0,
            f64::from(self.position.y) + f64::from(self.size.height) / 2.0,
        )
    }
}

#[tauri::command]
pub(crate) async fn pin_image_assets(
    caller: Webview,
    app: AppHandle,
    names: Vec<String>,
    workspace: String,
) -> AppResult<()> {
    super::require_image_tool(&caller)?;
    if names.is_empty() {
        return Ok(());
    }
    super::validate_image_count(names.len())?;
    let monitor = caller
        .window()
        .current_monitor()
        .map_err(|error| error.to_string())?
        .or(app.primary_monitor().map_err(|error| error.to_string())?)
        .ok_or("no display is available for pinned images")?;
    let worker = app.clone();
    let images = tauri::async_runtime::spawn_blocking(move || {
        let mut seen = HashSet::new();
        names
            .into_iter()
            .filter(|name| seen.insert(name.clone()))
            .map(|name| {
                super::read_image_asset(
                    worker.clone(),
                    worker.state::<LocalDataRepository>(),
                    name,
                    workspace.clone(),
                )
            })
            .collect::<AppResult<Vec<_>>>()
    })
    .await
    .map_err(|error| error.to_string())??;
    open(&app, images, &monitor, None).await
}

struct OpeningPins<'a> {
    app: &'a AppHandle,
    windows: Vec<WebviewWindow>,
    complete: bool,
}

impl Drop for OpeningPins<'_> {
    fn drop(&mut self) {
        if self.complete {
            return;
        }
        for window in &self.windows {
            remove_pin(self.app, window.label());
            let _ = window.destroy();
        }
    }
}

pub(crate) async fn open(
    app: &AppHandle,
    images: Vec<ImageAsset>,
    monitor: &Monitor,
    capture: Option<PinBounds>,
) -> AppResult<()> {
    let state = app.state::<PinnedImages>();
    let area = monitor.work_area();
    let work = PinBounds {
        position: area.position,
        size: area.size,
    };
    let scale = monitor.scale_factor();
    let count = images.len();
    let cascade_step = (TOOLBAR_HEIGHT * scale).min(
        (f64::from(work.size.width.min(work.size.height)) * 0.2
            / count.saturating_sub(1).max(1) as f64)
            .floor(),
    );
    let mut pending = OpeningPins {
        app,
        windows: Vec::with_capacity(count),
        complete: false,
    };
    let mut ready = Vec::with_capacity(count);
    for (index, image) in images.into_iter().enumerate() {
        let label = format!(
            "pinned-image-{}",
            state.next_id.fetch_add(1, Ordering::Relaxed)
        );
        let bounds = initial_bounds(
            &image,
            work,
            scale,
            capture,
            count,
            index as f64 * cascade_step,
        );
        let builder = WebviewWindowBuilder::new(
            app,
            &label,
            WebviewUrl::App("index.html?surface=pinned-image".into()),
        )
        .title(&image.summary.name)
        .background_color(Color(36, 36, 38, 255))
        .decorations(false)
        .resizable(false)
        .minimizable(false)
        .maximizable(false)
        .visible(false)
        .focused(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .on_new_window(|_, _| NewWindowResponse::Deny);
        #[cfg(target_os = "macos")]
        let builder = builder
            .visible_on_all_workspaces(true)
            .accept_first_mouse(true);
        let (sender, rendered) = oneshot::channel();
        state
            .windows
            .lock()
            .map_err(|_| "pinned images are unavailable")?
            .insert(
                label.clone(),
                Pin {
                    image,
                    ready: Some(sender),
                },
            );
        let window = match builder.build() {
            Ok(window) => window,
            Err(error) => {
                remove_pin(app, &label);
                return Err(format!("failed to open pinned image: {error}").into());
            }
        };
        let owner = app.clone();
        window.on_window_event(move |event| {
            if matches!(event, WindowEvent::Destroyed) {
                remove_pin(&owner, &label);
            }
        });
        pending.windows.push(window.clone());
        set_bounds(&window, bounds)?;
        ready.push(rendered);
    }
    tokio::time::timeout(Duration::from_secs(15), async {
        for rendered in ready {
            rendered
                .await
                .map_err(|_| "pinned image closed before loading")?;
        }
        Ok::<_, &str>(())
    })
    .await
    .map_err(|_| "pinned image did not finish loading")??;
    for window in &pending.windows {
        window.show().map_err(|error| error.to_string())?;
    }
    pending.complete = true;
    Ok(())
}

fn remove_pin(app: &AppHandle, label: &str) {
    if let Ok(mut windows) = app.state::<PinnedImages>().windows.lock() {
        windows.remove(label);
    }
}

fn with_pin<T>(caller: &Webview, read: impl FnOnce(&mut Pin) -> T) -> AppResult<T> {
    let state = caller.state::<PinnedImages>();
    let mut windows = state
        .windows
        .lock()
        .map_err(|_| "pinned images are unavailable")?;
    Ok(read(
        windows
            .get_mut(caller.label())
            .ok_or("pinned image is unavailable")?,
    ))
}

#[tauri::command]
pub(crate) fn get_pinned_image(caller: Webview) -> AppResult<PinnedImage> {
    with_pin(&caller, |pin| PinnedImage {
        name: pin.image.summary.name.clone(),
        data_url: pin.image.data_url.clone(),
    })
}

#[tauri::command]
pub(crate) fn pinned_image_ready(caller: Webview) -> AppResult<()> {
    with_pin(&caller, |pin| {
        if let Some(ready) = pin.ready.take() {
            let _ = ready.send(());
        }
    })
}

#[tauri::command]
pub(crate) fn close_pinned_image(caller: Webview) -> AppResult<()> {
    with_pin(&caller, |_| ())?;
    Ok(caller.window().close().map_err(|error| error.to_string())?)
}

#[tauri::command]
pub(crate) fn drag_pinned_image(caller: Webview) -> AppResult<()> {
    with_pin(&caller, |_| ())?;
    Ok(caller
        .window()
        .start_dragging()
        .map_err(|error| error.to_string())?)
}

#[tauri::command]
pub(crate) async fn zoom_pinned_image(caller: Webview, direction: i8) -> AppResult<()> {
    if !matches!(direction, -1 | 1) {
        return Err("pinned image zoom direction must be -1 or 1".into());
    }
    let image = with_pin(&caller, |pin| pin.image.summary.clone())?;
    let window = caller.window();
    // On macOS a newly shown, non-activating pin can still have no screen.
    // Use the same fallback as when we first placed it in the gallery.
    let monitor = window
        .current_monitor()
        .map_err(|error| error.to_string())?
        .or(window
            .primary_monitor()
            .map_err(|error| error.to_string())?)
        .ok_or("no display is available for pinned images")?;
    let rect = monitor.work_area();
    let work = PinBounds {
        position: rect.position,
        size: rect.size,
    };
    let scale = monitor.scale_factor();
    let current = PinBounds {
        position: window.outer_position().map_err(|error| error.to_string())?,
        size: window.inner_size().map_err(|error| error.to_string())?,
    };
    let bounds = zoom_bounds(current, work, scale, image.width, image.height, direction);
    window
        .set_position(bounds.position)
        .and_then(|_| window.set_size(bounds.size))
        .map_err(|error| error.to_string().into())
}

fn zoom_bounds(
    current: PinBounds,
    work: PinBounds,
    scale: f64,
    width: u32,
    height: u32,
    direction: i8,
) -> PinBounds {
    let image_width = f64::from(width.max(1));
    let image_height = f64::from(height.max(1));
    let current_scale = f64::from(current.size.width) / image_width;
    let current_scale =
        current_scale.min((f64::from(current.size.height) - TOOLBAR_HEIGHT * scale) / image_height);
    let minimum = (MIN_WIDTH * scale / image_width).min(MIN_IMAGE_HEIGHT * scale / image_height);
    let next_scale = (current_scale * ZOOM_STEP.powi(i32::from(direction)))
        .max(minimum)
        .min(max_scale(image_width, image_height, work, scale, 1.0));
    let size = window_size(image_width, image_height, next_scale, scale);
    center(size, work, current.center())
}

#[test]
fn zoom_minimum_pin_on_a_small_display_keeps_its_center() {
    for factor in [1, 2] {
        let work = PinBounds {
            position: PhysicalPosition::new(0, 0),
            size: PhysicalSize::new(1024 * factor, 684 * factor),
        };
        let pin = center(
            PhysicalSize::new(144 * factor, 72 * factor),
            work,
            work.center(),
        );
        let enlarged = zoom_bounds(pin, work, f64::from(factor), 1, 2, 1);
        assert_eq!(enlarged.size, PhysicalSize::new(144 * factor, 78 * factor));
        assert_eq!(enlarged.center(), pin.center());
        let restored = zoom_bounds(enlarged, work, f64::from(factor), 1, 2, -1);
        assert_eq!(restored.size, pin.size);
        assert_eq!(restored.position, pin.position);
    }
}

fn initial_bounds(
    image: &ImageAsset,
    work: PinBounds,
    scale: f64,
    capture: Option<PinBounds>,
    count: usize,
    offset: f64,
) -> PinBounds {
    let width = f64::from(image.summary.width.max(1));
    let height = f64::from(image.summary.height.max(1));
    if let Some(capture) = capture {
        let ratio = (f64::from(capture.size.width) / width)
            .min(f64::from(capture.size.height) / height)
            .min(max_scale(width, height, work, scale, 1.0));
        let (x, y) = capture.center();
        return center(
            window_size(width, height, ratio, scale),
            work,
            (x, y - TOOLBAR_HEIGHT * scale / 2.0),
        );
    }
    let ratio = scale.min(max_scale(width, height, work, scale, 0.65));
    let size = window_size(width, height, ratio, scale);
    if count == 1 {
        return center(size, work, work.center());
    }
    let x = f64::from(work.position.x)
        + f64::from(work.size.width) * 0.15
        + offset
        + f64::from(size.width) / 2.0;
    let y = f64::from(work.position.y)
        + f64::from(work.size.height) * 0.15
        + offset
        + f64::from(size.height) / 2.0;
    center(size, work, (x, y))
}

fn max_scale(width: f64, height: f64, work: PinBounds, scale: f64, fraction: f64) -> f64 {
    (f64::from(work.size.width) * fraction / width)
        .min((f64::from(work.size.height) * fraction - TOOLBAR_HEIGHT * scale) / height)
}

fn window_size(width: f64, height: f64, ratio: f64, scale: f64) -> PhysicalSize<u32> {
    PhysicalSize::new(
        (width * ratio).max(MIN_WIDTH * scale).round() as u32,
        ((height * ratio).max(MIN_IMAGE_HEIGHT * scale) + TOOLBAR_HEIGHT * scale).round() as u32,
    )
}

fn center(size: PhysicalSize<u32>, work: PinBounds, center: (f64, f64)) -> PinBounds {
    fn axis(origin: i32, available: u32, requested: u32, center: f64) -> i32 {
        let origin = f64::from(origin);
        (center - f64::from(requested) / 2.0).round().clamp(
            origin,
            origin + f64::from(available.saturating_sub(requested)),
        ) as i32
    }
    PinBounds {
        position: PhysicalPosition::new(
            axis(work.position.x, work.size.width, size.width, center.0),
            axis(work.position.y, work.size.height, size.height, center.1),
        ),
        size,
    }
}

fn set_bounds(window: &WebviewWindow, bounds: PinBounds) -> AppResult<()> {
    window
        .set_position(bounds.position)
        .and_then(|_| window.set_size(bounds.size))
        .map_err(|error| error.to_string().into())
}
