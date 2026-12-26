use std::{
    fs,
    io::{Cursor, Write},
    path::{Path, PathBuf},
};

use base64::{Engine as _, engine::general_purpose::STANDARD};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

use crate::{
    contracts::{
        error::AppResult,
        image::{ImageAsset, ImageAssetInput, ImageAssetSummary},
        tool_webview::ManagedToolId,
    },
    repositories::{local_data::LocalDataRepository, settings::SettingsRepository},
};

const MAX_IMAGE_SELECTION: usize = 100;

fn validate_image_count(count: usize) -> Result<(), String> {
    if !(1..=MAX_IMAGE_SELECTION).contains(&count) {
        return Err(format!("select between 1 and {MAX_IMAGE_SELECTION} images"));
    }
    Ok(())
}

const MAX_IMAGE_BYTES: usize = 20 * 1024 * 1024;
const IMAGE_FILE_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "gif", "bmp", "webp"];
static IMAGE_MUTATIONS: std::sync::Mutex<()> = std::sync::Mutex::new(());

pub(super) mod library;
pub(crate) mod pinned_windows;
pub(crate) mod vectorization;

pub(super) fn require_image_tool(caller: &tauri::Webview) -> AppResult<()> {
    if caller.label() == ManagedToolId::Image.webview_label() {
        Ok(())
    } else {
        Err("this command is restricted to the image tool".into())
    }
}

pub(super) fn lock_library() -> Result<std::sync::MutexGuard<'static, ()>, String> {
    IMAGE_MUTATIONS
        .lock()
        .map_err(|_| "image library is unavailable".into())
}

// Data directory changes and full restores take this same lock. Check the
// editor identity inside it, before resolving any file or changing the index.
fn lock_workspace(
    repository: &LocalDataRepository,
    workspace: &str,
) -> Result<std::sync::MutexGuard<'static, ()>, String> {
    let guard = lock_library()?;
    if repository.workspace()?.key != workspace {
        return Err(library::CHANGED.into());
    }
    Ok(guard)
}

#[tauri::command]
pub async fn list_image_assets(
    app: tauri::AppHandle,
    workspace: String,
) -> AppResult<Vec<ImageAssetSummary>> {
    Ok(tauri::async_runtime::spawn_blocking(move || {
        let repository = app.state::<LocalDataRepository>();
        let _guard = lock_workspace(&repository, &workspace)?;
        library::refresh(&image_directory(&app)?, &repository)
    })
    .await
    .map_err(|error| format!("image library task failed: {error}"))??)
}

fn supported_extension(path: &Path) -> bool {
    path.extension().is_some_and(|ext| {
        IMAGE_FILE_EXTENSIONS
            .iter()
            .any(|allowed| ext.eq_ignore_ascii_case(allowed))
    })
}

#[tauri::command]
pub fn save_image_asset(
    app: tauri::AppHandle,
    repository: tauri::State<'_, LocalDataRepository>,
    input: ImageAssetInput,
    workspace: String,
) -> AppResult<ImageAssetSummary> {
    let _guard = lock_workspace(&repository, &workspace)?;
    let (mime_type, bytes) = decode_data_url(&input.data_url)?;
    let directory = image_directory(&app)?;
    let name = if input.create_only {
        unique_image_name(&repository, &directory, &input.name, mime_type)?
    } else {
        normalize_image_name(&input.name, mime_type)?
    };
    let summary = ImageAssetSummary {
        name,
        mime_type: mime_type.into(),
        width: input.width,
        height: input.height,
        size_bytes: bytes.len(),
        updated_at: 0,
    };
    Ok(store_image(
        &directory,
        &repository,
        summary,
        &bytes,
        input.create_only,
        input.expected_updated_at,
    )?)
}

#[tauri::command]
pub fn import_image_files(
    app: tauri::AppHandle,
    repository: tauri::State<'_, LocalDataRepository>,
    paths: Vec<String>,
    workspace: String,
) -> AppResult<Vec<ImageAssetSummary>> {
    let _guard = lock_workspace(&repository, &workspace)?;
    validate_image_count(paths.len())?;
    let directory = image_directory(&app)?;
    let mut imported = Vec::with_capacity(paths.len());
    let mut skipped = None;
    for value in paths {
        let path = PathBuf::from(value);
        if !path.is_absolute() {
            rollback_imported_images(&app, &repository, &imported);
            return Err("dropped image paths must be absolute".into());
        }
        if !supported_extension(&path) {
            skipped.get_or_insert_with(|| "unsupported image extension".to_string());
            continue;
        }
        let metadata = match fs::symlink_metadata(&path) {
            Ok(metadata) => metadata,
            Err(error) => {
                rollback_imported_images(&app, &repository, &imported);
                return Err(format!("failed to inspect dropped image: {error}").into());
            }
        };
        if !metadata.is_file()
            || metadata.file_type().is_symlink()
            || metadata.len() == 0
            || metadata.len() > MAX_IMAGE_BYTES as u64
        {
            skipped.get_or_insert_with(|| {
                "dropped image must be a regular 1 byte to 20 MiB file".to_string()
            });
            continue;
        }
        let bytes = match fs::read(&path) {
            Ok(bytes) => bytes,
            Err(error) => {
                rollback_imported_images(&app, &repository, &imported);
                return Err(format!("failed to read dropped image: {error}").into());
            }
        };
        let (mime_type, width, height) = match inspect_image_bytes(&bytes) {
            Ok(info) => info,
            Err(error) => {
                skipped.get_or_insert(error);
                continue;
            }
        };
        let requested_name = match path.file_name().and_then(|value| value.to_str()) {
            Some(name) => name,
            None => {
                rollback_imported_images(&app, &repository, &imported);
                return Err("dropped image name is not valid UTF-8".into());
            }
        };
        let name = match unique_image_name(&repository, &directory, requested_name, mime_type) {
            Ok(name) => name,
            Err(error) => {
                rollback_imported_images(&app, &repository, &imported);
                return Err(error.into());
            }
        };
        match persist_image_bytes(&app, &repository, &name, mime_type, width, height, &bytes) {
            Ok(summary) => imported.push(summary),
            Err(error) => {
                rollback_imported_images(&app, &repository, &imported);
                return Err(error.into());
            }
        }
    }
    if imported.is_empty()
        && let Some(error) = skipped
    {
        return Err(error.into());
    }
    Ok(imported)
}

#[tauri::command]
pub(crate) async fn select_and_import_images(
    app: tauri::AppHandle,
    caller: tauri::Webview,
    workspace: String,
) -> AppResult<Vec<ImageAssetSummary>> {
    require_image_tool(&caller)?;
    let Some(selection) = app
        .dialog()
        .file()
        .set_parent(&caller.window())
        .add_filter("Images", IMAGE_FILE_EXTENSIONS)
        .blocking_pick_files()
    else {
        return Ok(Vec::new());
    };
    let paths = selection
        .into_iter()
        .map(|file| {
            file.into_path()
                .ok()
                .and_then(|path| path.into_os_string().into_string().ok())
                .ok_or("selected image must have a local UTF-8 path")
        })
        .collect::<Result<Vec<_>, _>>()?;
    tauri::async_runtime::spawn_blocking(move || {
        import_image_files(app.clone(), app.state(), paths, workspace)
    })
    .await
    .map_err(|error| error.to_string())?
}

pub(crate) fn persist_image_bytes(
    app: &tauri::AppHandle,
    repository: &LocalDataRepository,
    requested_name: &str,
    mime_type: &str,
    width: u32,
    height: u32,
    bytes: &[u8],
) -> Result<ImageAssetSummary, String> {
    let summary = ImageAssetSummary {
        name: normalize_image_name(requested_name, mime_type)?,
        mime_type: mime_type.into(),
        width,
        height,
        size_bytes: bytes.len(),
        updated_at: 0,
    };
    store_image(
        &image_directory(app)?,
        repository,
        summary,
        bytes,
        true,
        None,
    )
}

fn store_image(
    directory: &Path,
    repository: &LocalDataRepository,
    mut summary: ImageAssetSummary,
    bytes: &[u8],
    create_only: bool,
    expected: Option<i64>,
) -> Result<ImageAssetSummary, String> {
    if bytes.is_empty() || bytes.len() > MAX_IMAGE_BYTES {
        return Err("image must contain 1 byte to 20 MiB".into());
    }
    validate_image_signature(&summary.mime_type, bytes)?;
    if inspect_image_bytes(bytes)? != (summary.mime_type.as_str(), summary.width, summary.height) {
        return Err("image metadata does not match the encoded image".into());
    }
    fs::create_dir_all(directory)
        .map_err(|error| format!("failed to create image library: {error}"))?;
    validate_export_directory(directory)?;
    let path = directory.join(&summary.name);
    let mut temporary = tempfile::NamedTempFile::new_in(directory)
        .map_err(|error| format!("failed to prepare image: {error}"))?;
    temporary
        .write_all(bytes)
        .and_then(|_| temporary.flush())
        .map_err(|error| format!("failed to write image: {error}"))?;
    let previous = if create_only {
        None
    } else if let Some(asset) = repository.get_image_asset(&summary.name)? {
        library::check_version(&path, &asset, expected)?;
        let original = read_stored_image(&path)?;
        library::check_version(&path, &asset, expected)?;
        Some(original)
    } else if expected.is_some() {
        return Err(library::CHANGED.into());
    } else {
        None
    };
    if previous.is_some() {
        temporary.persist(&path)
    } else {
        temporary.persist_noclobber(&path)
    }
    .map_err(|error| format!("failed to save image: {}", error.error))?;
    let result = (|| {
        summary.updated_at =
            library::modified_millis(&fs::metadata(&path).map_err(|error| error.to_string())?)?;
        repository.save_image_asset(&summary)
    })();
    if let Err(error) = result {
        if let Some(previous) = previous {
            let _ = atomic_write(&path, &previous);
        } else {
            let _ = fs::remove_file(path);
        }
        return Err(error);
    }
    Ok(summary)
}

pub(crate) fn remove_persisted_image(
    app: &tauri::AppHandle,
    repository: &LocalDataRepository,
    name: &str,
) {
    if validate_file_name(name).is_err() {
        return;
    }
    if let Ok(directory) = image_directory(app) {
        let _ = fs::remove_file(directory.join(name));
    }
    let _ = repository.delete_image_asset(name);
}

fn rollback_imported_images(
    app: &tauri::AppHandle,
    repository: &LocalDataRepository,
    imported: &[ImageAssetSummary],
) {
    for asset in imported {
        remove_persisted_image(app, repository, &asset.name);
    }
}

#[tauri::command]
pub fn read_image_asset(
    app: tauri::AppHandle,
    repository: tauri::State<'_, LocalDataRepository>,
    name: String,
    workspace: String,
) -> AppResult<ImageAsset> {
    validate_file_name(&name)?;
    let _guard = lock_workspace(&repository, &workspace)?;
    let indexed = repository
        .get_image_asset(&name)?
        .ok_or_else(|| "image asset not found".to_string())?;
    let path = image_directory(&app)?.join(&name);
    let bytes = read_stored_image(&path)?;
    let (mime, width, height) = inspect_image_bytes(&bytes)?;
    if normalize_image_name(&name, mime)? != name {
        return Err(library::CHANGED.into());
    }
    let summary = ImageAssetSummary {
        name,
        mime_type: mime.into(),
        width,
        height,
        size_bytes: bytes.len(),
        updated_at: library::modified_millis(
            &fs::symlink_metadata(&path).map_err(|error| error.to_string())?,
        )?,
    };
    if summary != indexed {
        repository.save_image_asset(&summary)?;
    }
    Ok(ImageAsset {
        data_url: format!(
            "data:{};base64,{}",
            summary.mime_type,
            STANDARD.encode(bytes)
        ),
        summary,
    })
}

#[tauri::command]
pub(crate) async fn open_image_asset(
    app: tauri::AppHandle,
    caller: tauri::Webview,
    name: String,
    workspace: String,
) -> AppResult<()> {
    require_image_tool(&caller)?;
    tauri::async_runtime::spawn_blocking(move || {
        validate_file_name(&name)?;
        let _guard = lock_workspace(&app.state::<LocalDataRepository>(), &workspace)?;
        let asset = app
            .state::<LocalDataRepository>()
            .get_image_asset(&name)?
            .ok_or("image asset not found")?;
        if normalize_image_name(&name, &asset.mime_type)? != name {
            return Err("image name does not match its recorded format".into());
        }
        let directory = image_directory(&app)?;
        validate_export_directory(&directory)?;
        let path = directory.join(name);
        let metadata = fs::symlink_metadata(&path)
            .map_err(|error| format!("failed to inspect stored image: {error}"))?;
        if !metadata.is_file() {
            return Err("stored image is not a regular file".into());
        }
        super::vault::open_path(&path)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn export_image_assets(
    caller: tauri::Webview,
    app: tauri::AppHandle,
    repository: tauri::State<'_, LocalDataRepository>,
    settings: tauri::State<'_, SettingsRepository>,
    names: Vec<String>,
    workspace: String,
) -> AppResult<Option<String>> {
    require_image_tool(&caller)?;
    validate_image_count(names.len())?;
    let source_directory = {
        let _guard = lock_workspace(&repository, &workspace)?;
        image_directory(&app)?
    };
    validate_export_directory(&source_directory)?;
    let mut sources = Vec::with_capacity(names.len());
    for name in names {
        validate_file_name(&name)?;
        let summary = repository
            .get_image_asset(&name)?
            .ok_or_else(|| format!("image asset not found: {name}"))?;
        let path = source_directory.join(&summary.name);
        sources.push((summary.name, path));
    }

    let mut dialog = app.dialog().file().set_parent(&caller.window());
    if let Some(directory) = super::settings::configured_export_directory(&settings) {
        dialog = dialog.set_directory(directory);
    }
    let selection = dialog.blocking_pick_folder();
    let Some(selection) = selection else {
        return Ok(None);
    };
    let destination = selection
        .into_path()
        .map_err(|_| "selected export directory is not a local filesystem path")?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock_workspace(&app.state::<LocalDataRepository>(), &workspace)?;
        export_images(&destination, sources)?;
        Ok(Some(destination.display().to_string()))
    })
    .await
    .map_err(|error| format!("image export task failed: {error}"))?
}

fn export_images(destination: &Path, sources: Vec<(String, PathBuf)>) -> Result<(), String> {
    validate_export_directory(destination)?;
    let mut exported = Vec::with_capacity(sources.len());
    for (name, source) in sources {
        let result = unique_export_path(destination, &name).and_then(|target| {
            copy_new_file(&source, &target)?;
            Ok(target)
        });
        match result {
            Ok(target) => exported.push(target),
            Err(error) => {
                for path in exported {
                    let _ = fs::remove_file(path);
                }
                return Err(error);
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub fn rename_image_asset(
    app: tauri::AppHandle,
    repository: tauri::State<'_, LocalDataRepository>,
    name: String,
    next_name: String,
    expected_updated_at: Option<i64>,
    workspace: String,
) -> AppResult<ImageAssetSummary> {
    let _guard = lock_workspace(&repository, &workspace)?;
    validate_file_name(&name)?;
    let current = repository
        .get_image_asset(&name)?
        .ok_or_else(|| "image asset not found".to_string())?;
    let next = normalize_image_name(&next_name, &current.mime_type)?;
    if next == name {
        return Ok(current);
    }
    if repository.get_image_asset(&next)?.is_some() {
        return Err("an image with the requested name already exists".into());
    }
    let directory = image_directory(&app)?;
    validate_export_directory(&directory)?;
    let source = directory.join(&name);
    let target = directory.join(&next);
    library::check_version(&source, &current, expected_updated_at)?;
    rename_no_replace(&source, &target)?;
    match repository.rename_image_asset(&name, &next, current.updated_at) {
        Ok(summary) => Ok(summary),
        Err(error) => {
            let _ = rename_no_replace(&target, &source);
            Err(error.into())
        }
    }
}

fn rename_no_replace(source: &Path, target: &Path) -> Result<(), String> {
    // A directory entry may have appeared since the last scan. A normal Unix
    // rename would silently replace it, even if the index did not know about it.
    match fs::hard_link(source, target) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            return Err("an image with the requested name already exists".into());
        }
        Err(_) => {
            let modified = fs::metadata(source)
                .and_then(|metadata| metadata.modified())
                .map_err(|error| error.to_string())?;
            copy_new_file(source, target)?;
            if let Err(error) = fs::File::options()
                .write(true)
                .open(target)
                .and_then(|file| file.set_modified(modified))
            {
                let _ = fs::remove_file(target);
                return Err(format!("failed to preserve image timestamp: {error}"));
            }
        }
    }
    if let Err(error) = fs::remove_file(source) {
        let _ = fs::remove_file(target);
        return Err(format!("failed to rename image: {error}"));
    }
    Ok(())
}

#[tauri::command]
pub fn delete_image_assets(
    app: tauri::AppHandle,
    repository: tauri::State<'_, LocalDataRepository>,
    names: Vec<String>,
    expected_updates: Option<std::collections::HashMap<String, i64>>,
    workspace: String,
) -> AppResult<usize> {
    let _guard = lock_workspace(&repository, &workspace)?;
    validate_image_count(names.len())?;
    let directory = image_directory(&app)?;
    validate_export_directory(&directory)?;
    let mut pending = Vec::new();
    for name in names {
        validate_file_name(&name)?;
        let Some(asset) = repository.get_image_asset(&name)? else {
            if expected_updates.is_some() {
                return Err(library::CHANGED.into());
            }
            continue;
        };
        let path = directory.join(&name);
        let expected = expected_updates
            .as_ref()
            .and_then(|items| items.get(&name).copied());
        library::check_version(&path, &asset, expected)?;
        pending.push((asset, path));
    }
    let mut deleted = 0;
    for (asset, path) in pending {
        let previous_bytes = read_stored_image(&path)?;
        library::check_version(&path, &asset, None)?;
        match fs::remove_file(&path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(format!("failed to delete image file: {error}").into()),
        }
        match repository.delete_image_asset(&asset.name) {
            Ok(true) => deleted += 1,
            Ok(false) => {
                let _ = write_new_file(&path, &previous_bytes);
            }
            Err(error) => {
                let _ = write_new_file(&path, &previous_bytes);
                return Err(error.into());
            }
        }
    }
    Ok(deleted)
}

fn image_directory(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let settings = app
        .try_state::<crate::repositories::settings::SettingsRepository>()
        .map(|repository| repository.snapshot())
        .unwrap_or_default();
    crate::commands::settings::images_directory(app, &settings)
        .map_err(|error| format!("failed to resolve image library directory: {error}"))
}

fn decode_data_url(value: &str) -> Result<(&str, Vec<u8>), String> {
    let (header, payload) = value
        .split_once(',')
        .ok_or_else(|| "invalid image data URL".to_string())?;
    let mime_type = header
        .strip_prefix("data:")
        .and_then(|value| value.strip_suffix(";base64"))
        .ok_or_else(|| "image must use a Base64 data URL".to_string())?;
    image_extension(mime_type)?;
    if payload.len() > MAX_IMAGE_BYTES.div_ceil(3) * 4 {
        return Err("image cannot exceed 20 MiB".into());
    }
    let bytes = STANDARD
        .decode(payload)
        .map_err(|_| "invalid image Base64 payload".to_string())?;
    if bytes.is_empty() || bytes.len() > MAX_IMAGE_BYTES {
        return Err("image must contain 1 byte to 20 MiB".into());
    }
    Ok((mime_type, bytes))
}

fn validate_image_signature(mime_type: &str, bytes: &[u8]) -> Result<(), String> {
    let valid = match mime_type {
        "image/png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "image/jpeg" => bytes.starts_with(&[0xff, 0xd8, 0xff]),
        "image/webp" => bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"),
        "image/gif" => bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"),
        "image/bmp" => bytes.starts_with(b"BM"),
        _ => false,
    };
    if valid {
        Ok(())
    } else {
        Err("image bytes do not match the declared format".into())
    }
}

pub(super) fn inspect_image_bytes(bytes: &[u8]) -> Result<(&'static str, u32, u32), String> {
    inspect_reader(Cursor::new(bytes))
}

fn inspect_reader(
    source: impl std::io::BufRead + std::io::Seek,
) -> Result<(&'static str, u32, u32), String> {
    let reader = image::ImageReader::new(source)
        .with_guessed_format()
        .map_err(|error| format!("failed to inspect image format: {error}"))?;
    let format = reader
        .format()
        .ok_or_else(|| "image format is not supported".to_string())?;
    let mime_type = match format {
        image::ImageFormat::Png => "image/png",
        image::ImageFormat::Jpeg => "image/jpeg",
        image::ImageFormat::WebP => "image/webp",
        image::ImageFormat::Gif => "image/gif",
        image::ImageFormat::Bmp => "image/bmp",
        _ => return Err("supported image formats are PNG, JPEG, WebP, GIF, and BMP".into()),
    };
    let (width, height) = reader
        .into_dimensions()
        .map_err(|error| format!("failed to read image dimensions: {error}"))?;
    validate_dimensions(width, height)?;
    Ok((mime_type, width, height))
}

fn unique_image_name(
    repository: &LocalDataRepository,
    directory: &Path,
    requested_name: &str,
    mime_type: &str,
) -> Result<String, String> {
    let requested = requested_name.trim();
    if requested.is_empty() || requested.starts_with('.') || requested.contains(['/', '\\', '\0']) {
        return Err("invalid image file name".into());
    }
    let path = Path::new(requested);
    let stem = path
        .file_stem()
        .and_then(|name| name.to_str())
        .ok_or("invalid image name")?;
    let safe = safe_image_stem(stem);
    let expected = image_extension(mime_type)?;
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .filter(|value| {
            value.eq_ignore_ascii_case(expected)
                || (mime_type == "image/jpeg" && value.eq_ignore_ascii_case("jpeg"))
        })
        .unwrap_or(expected);
    let is_available = |name: &str| -> Result<bool, String> {
        if repository.get_image_asset(name)?.is_some() {
            return Ok(false);
        }
        match fs::symlink_metadata(directory.join(name)) {
            Ok(_) => Ok(false),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(true),
            Err(error) => Err(format!("failed to check image name: {error}")),
        }
    };
    for index in 1..10_000 {
        let candidate = numbered_image_name(&safe, extension, index);
        if is_available(&candidate)? {
            return Ok(candidate);
        }
    }
    Err("could not allocate a unique image name".into())
}

fn safe_image_stem(stem: &str) -> String {
    let mut safe = String::new();
    for ch in stem.chars() {
        if ch.is_ascii_alphanumeric()
            || matches!(ch, '.' | '_' | '-' | '\u{4e00}'..='\u{9fff}' | '\u{3040}'..='\u{30ff}')
        {
            safe.push(ch);
        } else {
            safe.push_str(if ch.len_utf16() == 2 { "__" } else { "_" });
        }
    }
    safe
}

fn numbered_image_name(stem: &str, extension: &str, index: usize) -> String {
    let suffix = if index == 1 {
        format!(".{extension}")
    } else {
        format!("-{index}.{extension}")
    };
    let mut name = String::new();
    let mut units = suffix.encode_utf16().count();
    for ch in stem.chars() {
        units += ch.len_utf16();
        if units > 160 || name.len() + ch.len_utf8() + suffix.len() > 255 {
            break;
        }
        name.push(ch);
    }
    name + &suffix
}

fn normalize_image_name(value: &str, mime_type: &str) -> Result<String, String> {
    validate_file_name(value.trim())?;
    let expected_extension = image_extension(mime_type)?;
    let path = Path::new(value.trim());
    let stem = path
        .file_stem()
        .and_then(|value| value.to_str())
        .ok_or_else(|| "invalid image name".to_string())?;
    let extension = path.extension().and_then(|value| value.to_str());
    if stem.is_empty() {
        return Err("image name cannot be empty".into());
    }
    Ok(
        if extension.is_some_and(|value| {
            value.eq_ignore_ascii_case(expected_extension)
                || (mime_type == "image/jpeg" && value.eq_ignore_ascii_case("jpeg"))
        }) {
            value.trim().to_string()
        } else {
            format!("{stem}.{expected_extension}")
        },
    )
}

fn validate_file_name(value: &str) -> Result<(), String> {
    if value.is_empty()
        || value.chars().count() > 180
        || value == "."
        || value == ".."
        || value.starts_with('.')
        || value
            .chars()
            .any(|character| character.is_control() || matches!(character, '/' | '\\' | ':'))
    {
        return Err("invalid image file name".into());
    }
    Ok(())
}

fn validate_dimensions(width: u32, height: u32) -> Result<(), String> {
    if width == 0 || height == 0 || width > 50_000 || height > 50_000 {
        return Err("image dimensions must be between 1 and 50000 pixels".into());
    }
    Ok(())
}

fn image_extension(mime_type: &str) -> Result<&'static str, String> {
    match mime_type {
        "image/png" => Ok("png"),
        "image/jpeg" => Ok("jpg"),
        "image/webp" => Ok("webp"),
        "image/gif" => Ok("gif"),
        "image/bmp" => Ok("bmp"),
        _ => Err("unsupported image format".into()),
    }
}

fn validate_export_directory(path: &Path) -> Result<(), String> {
    if !path.is_absolute() {
        return Err("image export directory must be absolute".into());
    }
    let metadata = fs::symlink_metadata(path)
        .map_err(|error| format!("failed to inspect image export directory: {error}"))?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err("image export target must be a regular non-symlink directory".into());
    }
    Ok(())
}

fn validate_export_file_target(path: &Path) -> Result<(), String> {
    if !path.is_absolute() {
        return Err("image export target must be absolute".into());
    }
    if let Ok(metadata) = fs::symlink_metadata(path)
        && (metadata.file_type().is_symlink() || !metadata.is_file())
    {
        return Err("image export target must be a regular non-symlink file".into());
    }
    let parent = path
        .parent()
        .ok_or_else(|| "image export target has no parent directory".to_string())?;
    validate_export_directory(parent)
}

fn atomic_write(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = target
        .parent()
        .ok_or_else(|| "image export target has no parent directory".to_string())?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent)
        .map_err(|error| format!("failed to create temporary export file: {error}"))?;
    temporary
        .write_all(bytes)
        .and_then(|()| temporary.flush())
        .map_err(|error| format!("failed to write temporary export file: {error}"))?;
    temporary
        .persist(target)
        .map_err(|error| format!("failed to save exported file: {}", error.error))?;
    Ok(())
}

fn unique_export_path(directory: &Path, name: &str) -> Result<PathBuf, String> {
    validate_file_name(name)?;
    let original = directory.join(name);
    if !original.exists() {
        return Ok(original);
    }
    let path = Path::new(name);
    let stem = path
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("Image");
    let extension = path.extension().and_then(|value| value.to_str());
    for suffix in 2..10_000 {
        let candidate = match extension {
            Some(extension) => directory.join(numbered_image_name(stem, extension, suffix)),
            None => directory.join(format!("{stem}-{suffix}")),
        };
        if !candidate.exists() {
            return Ok(candidate);
        }
    }
    Err("could not allocate a unique image export name".into())
}

// Validate after the native picker returns. The library may have changed
// while the user was choosing a destination.
fn read_stored_image(source: &Path) -> Result<Vec<u8>, String> {
    validate_export_directory(source.parent().ok_or("missing image directory")?)?;
    let metadata = source
        .symlink_metadata()
        .map_err(|error| format!("failed to inspect stored image: {error}"))?;
    if !metadata.is_file() || metadata.len() == 0 || metadata.len() > MAX_IMAGE_BYTES as u64 {
        return Err("stored image must be a regular 1 byte to 20 MiB file".into());
    }
    let bytes =
        fs::read(source).map_err(|error| format!("failed to read stored image: {error}"))?;
    if bytes.len() as u64 != metadata.len() {
        return Err(library::CHANGED.into());
    }
    Ok(bytes)
}

pub(super) fn copy_new_file(source: &Path, target: &Path) -> Result<(), String> {
    write_new_file(target, &read_stored_image(source)?)
}

fn write_new_file(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(target)
        .map_err(|error| {
            format!(
                "failed to create image export {}: {error}",
                target.display()
            )
        })?;
    if let Err(error) = file.write_all(bytes).and_then(|()| file.flush()) {
        drop(file);
        let _ = fs::remove_file(target);
        return Err(format!(
            "failed to export image {}: {error}",
            target.display()
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invalidates_a_pending_gallery_action_on_same_path_restore() {
        let dir = tempfile::tempdir().unwrap();
        let db = LocalDataRepository::open_in_memory().unwrap();
        let key = db.workspace().unwrap().key;
        let backup = dir.path().join("copy.db");
        db.backup_to(&backup).unwrap();
        assert!(lock_workspace(&db, &key).is_ok());
        db.restore_from(&backup).unwrap();
        assert_eq!(lock_workspace(&db, &key).unwrap_err(), library::CHANGED);
        assert!(lock_workspace(&db, &db.workspace().unwrap().key).is_ok());
    }

    #[test]
    fn validates_names_signatures_and_limits() {
        assert_eq!(normalize_image_name("moo", "image/png").unwrap(), "moo.png");
        assert_eq!(
            normalize_image_name("moo.jpeg", "image/jpeg").unwrap(),
            "moo.jpeg"
        );
        assert!(normalize_image_name("../moo.png", "image/png").is_err());
        assert!(validate_image_signature("image/png", b"not png").is_err());
        assert!(validate_dimensions(0, 10).is_err());
        assert_eq!(image_extension("image/webp").unwrap(), "webp");
        assert!(validate_image_count(0).is_err());
        assert!(validate_image_count(100).is_ok());
        assert!(validate_image_count(101).is_err());
    }

    #[test]
    fn exports_one_or_many_to_a_directory_and_rolls_back_only_new_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let source = root.join("photo.jpg");
        fs::write(&source, b"original").unwrap();
        export_images(root, vec![("photo.jpg".into(), source.clone())]).unwrap();
        let previous = root.join("photo-2.jpg");
        assert_eq!(fs::read(&previous).unwrap(), b"original");
        for (name, path) in [
            ("missing.png", root.join("missing.png")),
            ("../bad", source.clone()),
        ] {
            let result = export_images(
                root,
                vec![("photo.jpg".into(), source.clone()), (name.into(), path)],
            );
            assert!(result.is_err());
            assert!(!root.join("photo-3.jpg").exists());
            assert!(previous.is_file());
            assert_eq!(fs::read(&source).unwrap(), b"original");
        }
    }

    #[test]
    fn reserves_extension_and_number_within_both_filename_limits() {
        assert_eq!(numbered_image_name("report", "JPEG", 1), "report.JPEG");
        let long = numbered_image_name(&"x".repeat(161), "jpg", 12);
        assert_eq!(long, format!("{}-12.jpg", "x".repeat(153)));
        let cjk = numbered_image_name(&"图".repeat(100), "png", 2);
        assert_eq!(cjk, format!("{}-2.png", "图".repeat(83)));
        assert_eq!(cjk.len(), 255);
    }

    #[test]
    fn exports_without_overwriting_bulk_targets() {
        let directory = tempfile::TempDir::new().expect("temporary image export directory");
        let source = directory.path().join("source.png");
        fs::write(&source, b"source image bytes").unwrap();
        let existing = directory.path().join("image.png");
        fs::write(&existing, b"existing image bytes").unwrap();

        let target = unique_export_path(directory.path(), "image.png").unwrap();
        assert_eq!(target.file_name().unwrap(), "image-2.png");
        copy_new_file(&source, &target).unwrap();

        assert_eq!(fs::read(&existing).unwrap(), b"existing image bytes");
        assert_eq!(fs::read(&target).unwrap(), b"source image bytes");
        assert!(copy_new_file(&source, &target).is_err());
        assert_eq!(fs::read(&target).unwrap(), b"source image bytes");
    }
}
