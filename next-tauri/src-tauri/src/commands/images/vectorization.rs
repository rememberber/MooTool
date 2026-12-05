use std::{
    collections::{HashMap, HashSet, hash_map::Entry},
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};

use tauri::{AppHandle, State, Webview, ipc::Channel};
use tauri_plugin_dialog::DialogExt;
use vtracer::CancelToken;

use crate::{
    contracts::{
        error::AppResult,
        image::{
            ImageVectorizeFailure, ImageVectorizeOptions, ImageVectorizeProgress,
            ImageVectorizeRequest, ImageVectorizeResult,
        },
    },
    repositories::{local_data::LocalDataRepository, settings::SettingsRepository},
};

use super::{
    MAX_IMAGE_BYTES, atomic_write, image_directory, unique_export_path, validate_dimensions,
    validate_export_directory, validate_export_file_target, validate_file_name, write_new_file,
};

#[derive(Default)]
pub(crate) struct ImageVectorizeJobs {
    active: Mutex<HashMap<String, (String, CancelToken)>>,
}

struct Job<'a> {
    jobs: &'a ImageVectorizeJobs,
    owner: &'a str,
    cancel: CancelToken,
}

impl Drop for Job<'_> {
    fn drop(&mut self) {
        if let Ok(mut active) = self.jobs.active.lock() {
            active.remove(self.owner);
        }
    }
}

impl ImageVectorizeJobs {
    fn start<'a>(&'a self, owner: &'a str, id: String) -> Result<Job<'a>, String> {
        if id.is_empty() || id.len() > 128 {
            return Err("invalid image vectorization job ID".into());
        }
        let mut active = self
            .active
            .lock()
            .map_err(|_| "image vectorization jobs are unavailable")?;
        let Entry::Vacant(entry) = active.entry(owner.into()) else {
            return Err("image vectorization is already running".into());
        };
        let cancel = CancelToken::new();
        entry.insert((id, cancel.clone()));
        Ok(Job {
            jobs: self,
            owner,
            cancel,
        })
    }

    fn cancel(&self, owner: &str, id: Option<&str>) -> bool {
        if let Ok(active) = self.active.lock()
            && let Some((current, cancel)) = active.get(owner)
            && id.is_none_or(|id| id == current)
        {
            cancel.cancel();
            return true;
        }
        false
    }

    pub(crate) fn close_workspace(&self, owner: &str) {
        self.cancel(owner, None);
    }
}

enum Destination {
    File(PathBuf),
    Directory(PathBuf),
}

impl Destination {
    fn path(&self) -> &Path {
        match self {
            Self::File(path) | Self::Directory(path) => path,
        }
    }
}

struct Source {
    name: String,
    path: Result<PathBuf, String>,
}

#[tauri::command]
pub(crate) async fn vectorize_image_assets(
    app: AppHandle,
    webview: Webview,
    repository: State<'_, LocalDataRepository>,
    settings: State<'_, SettingsRepository>,
    jobs: State<'_, ImageVectorizeJobs>,
    input: ImageVectorizeRequest,
    progress: Channel<ImageVectorizeProgress>,
) -> AppResult<Option<ImageVectorizeResult>> {
    let ImageVectorizeRequest {
        names,
        options,
        job_id,
    } = input;
    validate_vectorize_options(&options)?;
    if names.is_empty() || names.len() > 50 {
        return Err("select between 1 and 50 images to vectorize".into());
    }
    let mut seen = HashSet::new();
    for name in &names {
        validate_file_name(name)?;
        if !seen.insert(name) {
            return Err("image vectorization includes a repeated input".into());
        }
    }
    let job = jobs.start(webview.label(), job_id)?;
    let source_directory = image_directory(&app)?;
    let sources = names
        .into_iter()
        .map(|name| {
            let path = repository.get_image_asset(&name).and_then(|asset| {
                asset
                    .map(|asset| source_directory.join(asset.name))
                    .ok_or_else(|| "image asset is no longer in the library".into())
            });
            Source { name, path }
        })
        .collect::<Vec<_>>();

    let Some(destination) = choose_destination(&app, &webview, &settings, &sources)? else {
        return Ok(None);
    };
    let cancel = job.cancel.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        vectorize_sources(sources, destination, &options, &cancel, |update| {
            if progress.send(update.clone()).is_err() {
                cancel.cancel();
            }
        })
    })
    .await
    .map_err(|error| format!("image vectorization task failed: {error}"))?;
    Ok(Some(result))
}

#[tauri::command]
pub(crate) fn cancel_image_vectorization(
    webview: Webview,
    jobs: State<'_, ImageVectorizeJobs>,
    job_id: String,
) -> bool {
    jobs.cancel(webview.label(), Some(&job_id))
}

fn choose_destination(
    app: &AppHandle,
    webview: &Webview,
    settings: &SettingsRepository,
    sources: &[Source],
) -> Result<Option<Destination>, String> {
    let mut dialog = app.dialog().file().set_parent(&webview.window());
    if let Some(directory) = crate::commands::settings::configured_export_directory(settings) {
        dialog = dialog.set_directory(directory);
    }
    let single = sources.len() == 1;
    let selection = if single {
        dialog
            .add_filter("SVG vector image", &["svg"])
            .set_file_name(svg_name(&sources[0].name))
            .blocking_save_file()
    } else {
        dialog.blocking_pick_folder()
    };
    let Some(selection) = selection else {
        return Ok(None);
    };
    let mut path = selection
        .into_path()
        .map_err(|_| "selected SVG export target is not a local filesystem path")?;
    if single {
        path.set_extension("svg");
        validate_export_file_target(&path)?;
        Ok(Some(Destination::File(path)))
    } else {
        validate_export_directory(&path)?;
        Ok(Some(Destination::Directory(path)))
    }
}

fn svg_name(name: &str) -> String {
    Path::new(name)
        .with_extension("svg")
        .to_string_lossy()
        .into_owned()
}

fn vectorize_sources(
    sources: Vec<Source>,
    destination: Destination,
    options: &ImageVectorizeOptions,
    cancel: &CancelToken,
    mut publish: impl FnMut(&ImageVectorizeProgress),
) -> ImageVectorizeResult {
    let mut progress = ImageVectorizeProgress {
        total: sources.len(),
        completed: 0,
        succeeded: 0,
        current: String::new(),
        failures: Vec::new(),
        cancelled: false,
    };
    let mut files = Vec::with_capacity(sources.len());
    for Source { name, path } in sources {
        if cancel.is_cancelled() {
            break;
        }
        progress.current.clone_from(&name);
        publish(&progress);
        if cancel.is_cancelled() {
            break;
        }
        match path.and_then(|path| export_svg(&name, &path, &destination, options, cancel)) {
            Ok(path) => {
                progress.succeeded += 1;
                files.push(path.display().to_string());
            }
            Err(_) if cancel.is_cancelled() => break,
            Err(error) => progress
                .failures
                .push(ImageVectorizeFailure { name, error }),
        }
        progress.completed += 1;
        publish(&progress);
    }
    progress.current.clear();
    progress.cancelled = cancel.is_cancelled() && progress.completed < progress.total;
    publish(&progress);
    ImageVectorizeResult {
        output_path: destination.path().display().to_string(),
        files,
        progress,
    }
}

fn export_svg(
    name: &str,
    source: &Path,
    destination: &Destination,
    options: &ImageVectorizeOptions,
    cancel: &CancelToken,
) -> Result<PathBuf, String> {
    let metadata = source
        .symlink_metadata()
        .map_err(|error| format!("failed to inspect stored image: {error}"))?;
    if !metadata.is_file() || metadata.len() == 0 || metadata.len() > MAX_IMAGE_BYTES as u64 {
        return Err("stored image must be a regular 1 byte to 20 MiB file".into());
    }
    let bytes =
        fs::read(source).map_err(|error| format!("failed to read stored image: {error}"))?;
    let svg = vectorize_bytes(&bytes, options, cancel)?;
    if svg.len() > MAX_IMAGE_BYTES {
        return Err("vectorized SVG exceeds the 20 MiB export limit".into());
    }
    if cancel.is_cancelled() {
        return Err("image vectorization cancelled".into());
    }
    match destination {
        Destination::File(target) => {
            atomic_write(target, svg.as_bytes())?;
            Ok(target.clone())
        }
        Destination::Directory(directory) => {
            let target = unique_export_path(directory, &svg_name(name))?;
            write_new_file(&target, svg.as_bytes())?;
            Ok(target)
        }
    }
}

fn validate_vectorize_options(options: &ImageVectorizeOptions) -> Result<(), String> {
    if !matches!(options.preset.as_str(), "poster" | "photo" | "bw")
        || !matches!(options.detail.as_str(), "low" | "medium" | "high")
        || !(2..=64).contains(&options.color_count)
        || options.filter_speckle > 128
    {
        return Err("invalid image vectorization options".into());
    }
    Ok(())
}

fn vectorize_bytes(
    bytes: &[u8],
    options: &ImageVectorizeOptions,
    cancel: &CancelToken,
) -> Result<String, String> {
    if cancel.is_cancelled() {
        return Err("image vectorization cancelled".into());
    }
    let decoded = image::load_from_memory(bytes)
        .map_err(|error| format!("failed to decode image for vectorization: {error}"))?
        .to_rgba8();
    let (width, height) = decoded.dimensions();
    validate_dimensions(width, height)?;
    if u64::from(width) * u64::from(height) > 50_000_000 {
        return Err("vectorization supports images up to 50 megapixels".into());
    }
    let preset = match options.preset.as_str() {
        "poster" => vtracer::Preset::Poster,
        "photo" => vtracer::Preset::Photo,
        "bw" => vtracer::Preset::Bw,
        _ => return Err("invalid vectorization preset".into()),
    };
    let mut config = vtracer::Config::from_preset(preset);
    config.hierarchical = if options.preset == "photo" {
        vtracer::Hierarchical::Stacked
    } else {
        vtracer::Hierarchical::Cutout
    };
    config.filter_speckle = options.filter_speckle;
    config.max_colors = (options.preset != "bw").then_some(options.color_count as usize);
    config.simplify = Some(match options.detail.as_str() {
        "low" => 2.5,
        "high" => 0.5,
        _ => 1.25,
    });
    config.path_precision = Some(if options.detail == "high" { 3 } else { 2 });
    config.optimize = 2;
    let image = vtracer::ColorImage {
        pixels: decoded.into_raw(),
        width: width as usize,
        height: height as usize,
    };
    let pipeline = config
        .build()
        .map_err(|error| format!("failed to configure vectorizer: {error}"))?;
    let document = pipeline
        .run_with_progress(&image, cancel, &mut |_| {})
        .map_err(|error| format!("failed to vectorize image: {error}"))?;
    let svg = pipeline.writer.write(&document);
    if !svg.contains("<svg") || !svg.contains("<path") || svg.contains("<image") {
        return Err("vectorizer returned invalid SVG path output".into());
    }
    Ok(svg)
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;

    use super::*;

    fn fixture_png() -> Vec<u8> {
        let mut source = image::RgbaImage::new(16, 16);
        for (x, y, pixel) in source.enumerate_pixels_mut() {
            *pixel = if x < 8 || y < 8 {
                image::Rgba([220, 40, 40, 255])
            } else {
                image::Rgba([30, 80, 220, 255])
            };
        }
        let mut encoded = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(source)
            .write_to(&mut encoded, image::ImageFormat::Png)
            .unwrap();
        encoded.into_inner()
    }

    fn options() -> ImageVectorizeOptions {
        ImageVectorizeOptions {
            preset: "poster".into(),
            color_count: 8,
            detail: "medium".into(),
            filter_speckle: 0,
        }
    }

    #[test]
    fn vectorizes_bitmap_to_svg_paths() {
        let svg = vectorize_bytes(&fixture_png(), &options(), &CancelToken::new()).unwrap();
        assert!(svg.contains("<svg"));
        assert!(svg.contains("<path"));
        assert!(!svg.contains("<image"));
    }

    #[test]
    fn rejects_invalid_vectorization_options() {
        let invalid = ImageVectorizeOptions {
            preset: "unknown".into(),
            color_count: 1,
            detail: "extreme".into(),
            filter_speckle: 129,
        };
        assert!(validate_vectorize_options(&invalid).is_err());
    }

    #[test]
    fn svg_batch_keeps_outputs_and_allocates_unique_names_across_failures() {
        let directory = tempfile::tempdir().unwrap();
        let bitmap = directory.path().join("source.png");
        let broken = directory.path().join("broken.png");
        fs::write(&bitmap, fixture_png()).unwrap();
        fs::write(&broken, b"invalid image").unwrap();
        let existing = directory.path().join("sample.svg");
        fs::write(&existing, "existing").unwrap();
        let result = vectorize_sources(
            vec![
                Source {
                    name: "sample.png".into(),
                    path: Ok(bitmap.clone()),
                },
                Source {
                    name: "broken.png".into(),
                    path: Ok(broken),
                },
                Source {
                    name: "sample.jpg".into(),
                    path: Ok(bitmap),
                },
            ],
            Destination::Directory(directory.path().into()),
            &options(),
            &CancelToken::new(),
            |_| {},
        );
        assert_eq!(result.progress.completed, 3);
        assert_eq!(result.progress.succeeded, 2);
        assert_eq!(result.progress.failures.len(), 1);
        assert_eq!(result.progress.failures[0].name, "broken.png");
        assert_eq!(fs::read_to_string(existing).unwrap(), "existing");
        let exported = ["sample-2.svg", "sample-3.svg"].map(|name| directory.path().join(name));
        assert_eq!(
            result.files,
            exported.each_ref().map(|path| path.display().to_string())
        );
        assert!(
            exported
                .iter()
                .all(|path| fs::read_to_string(path).unwrap().contains("<svg"))
        );
        assert!(!directory.path().join("broken.svg").exists());
    }

    #[test]
    fn svg_batch_cancels_only_the_matching_job_and_keeps_completed_exports() {
        let directory = tempfile::tempdir().unwrap();
        let bitmap = directory.path().join("source.png");
        fs::write(&bitmap, fixture_png()).unwrap();
        let jobs = ImageVectorizeJobs::default();
        let job = jobs.start("tool-image", "current".into()).unwrap();
        assert!(jobs.start("tool-image", "overlapping".into()).is_err());
        assert!(!jobs.cancel("another-view", Some("current")));
        assert!(!jobs.cancel("tool-image", Some("previous")));
        let result = vectorize_sources(
            vec![
                Source {
                    name: "finished.png".into(),
                    path: Ok(bitmap.clone()),
                },
                Source {
                    name: "next.png".into(),
                    path: Ok(bitmap),
                },
            ],
            Destination::Directory(directory.path().into()),
            &options(),
            &job.cancel,
            |progress| {
                if progress.completed == 1 {
                    assert!(jobs.cancel("tool-image", Some("current")));
                }
            },
        );
        assert!(result.progress.cancelled);
        assert_eq!(result.progress.completed, 1);
        assert_eq!(result.progress.succeeded, 1);
        assert!(result.progress.failures.is_empty());
        assert!(directory.path().join("finished.svg").is_file());
        assert!(!directory.path().join("next.svg").exists());
        drop(job);
        assert!(jobs.start("tool-image", "next".into()).is_ok());
    }
}
