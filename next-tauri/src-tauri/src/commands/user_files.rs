use std::{fs, io::Read, path::Path};

use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use serde::Serialize;
use sha2::{Digest, Sha256, Sha384, Sha512};
use tauri_plugin_dialog::DialogExt;

use super::file_digest::{Md5, Sha1, Sm3, StreamingDigest};
use crate::{contracts::error::AppResult, repositories::settings::SettingsRepository};

const MAX_TEXT_BYTES: u64 = 5 * 1024 * 1024;
const MAX_SOURCE_BYTES: u64 = 20 * 1024 * 1024;
const MAX_BINARY_BYTES: usize = 20 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserTextFile {
    name: String,
    path: String,
    content: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserFileDigest {
    name: String,
    path: String,
    digest: String,
}

#[tauri::command]
pub async fn digest_user_file(
    app: tauri::AppHandle,
    algorithm: String,
) -> AppResult<Option<UserFileDigest>> {
    if !matches!(
        algorithm.as_str(),
        "md5" | "sha1" | "sha256" | "sha384" | "sha512" | "sm3"
    ) {
        return Err("file digest supports MD5, SHA-1, SHA-256, SHA-384, SHA-512, or SM3".into());
    }
    let selection = app.dialog().file().blocking_pick_file();
    let Some(selection) = selection else {
        return Ok(None);
    };
    let path = selection
        .into_path()
        .map_err(|_| "selected digest file is not a local filesystem path")?;
    let metadata = fs::symlink_metadata(&path)
        .map_err(|error| format!("failed to inspect digest file: {error}"))?;
    if !metadata.is_file()
        || metadata.file_type().is_symlink()
        || metadata.len() > 2 * 1024 * 1024 * 1024
    {
        return Err("digest source must be a regular non-symlink file up to 2 GiB".into());
    }
    let digest = digest_path(&path, &algorithm)?;
    let name = path
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or_else(|| "digest filename must be valid UTF-8".to_string())?
        .to_string();
    Ok(Some(UserFileDigest {
        name,
        path: path.display().to_string(),
        digest,
    }))
}

pub(super) fn digest_path(path: &Path, algorithm: &str) -> Result<String, String> {
    let mut file =
        fs::File::open(path).map_err(|error| format!("failed to open digest file: {error}"))?;
    let mut buffer = [0_u8; 64 * 1024];
    macro_rules! read_file {
        ($hasher:expr) => {{
            let mut hasher = $hasher;
            loop {
                let count = file
                    .read(&mut buffer)
                    .map_err(|error| format!("failed to read digest file: {error}"))?;
                if count == 0 {
                    break;
                }
                hasher.update(&buffer[..count]);
            }
            hasher
        }};
    }
    Ok(match algorithm {
        "md5" => read_file!(Md5::default()).finalize(),
        "sha1" => read_file!(Sha1::default()).finalize(),
        "sha256" => format!("{:x}", read_file!(Sha256::new()).finalize()),
        "sha384" => format!("{:x}", read_file!(Sha384::new()).finalize()),
        "sha512" => format!("{:x}", read_file!(Sha512::new()).finalize()),
        "sm3" => read_file!(Sm3::default()).finalize(),
        _ => return Err("unsupported file digest algorithm".into()),
    })
}

struct TextPick {
    name: &'static str,
    extensions: &'static [&'static str],
    limit: u64,
    limit_message: &'static str,
    follow_symlinks: bool,
}

fn text_pick(kind: Option<&str>) -> TextPick {
    if kind == Some("source") {
        TextPick {
            name: "Source files",
            extensions: &[
                "java", "xml", "html", "htm", "conf", "nginx", "txt", "text", "log",
            ],
            limit: MAX_SOURCE_BYTES,
            limit_message: "File exceeds 20 MB limit",
            follow_symlinks: true,
        }
    } else if kind == Some("json") {
        TextPick {
            name: "JSON files",
            extensions: &["json"],
            limit: MAX_SOURCE_BYTES,
            limit_message: "File exceeds 20 MB limit",
            follow_symlinks: false,
        }
    } else {
        TextPick {
            name: "Text files",
            extensions: &["txt", "hosts", "conf", "md", "json", "yaml", "yml", "svg"],
            limit: MAX_TEXT_BYTES,
            limit_message: "selected text file must be a regular UTF-8 file up to 5 MiB",
            follow_symlinks: false,
        }
    }
}

#[tauri::command]
pub async fn pick_text_file(
    app: tauri::AppHandle,
    kind: Option<String>,
) -> AppResult<Option<UserTextFile>> {
    let pick = text_pick(kind.as_deref());
    let selection = app
        .dialog()
        .file()
        .add_filter(pick.name, pick.extensions)
        .blocking_pick_file();
    let Some(selection) = selection else {
        return Ok(None);
    };
    let path = selection
        .into_path()
        .map_err(|_| "selected text file is not a local filesystem path")?;
    let metadata = if pick.follow_symlinks {
        fs::metadata(&path)
    } else {
        fs::symlink_metadata(&path)
    }
    .map_err(|error| format!("failed to inspect selected text file: {error}"))?;
    if !metadata.is_file()
        || (!pick.follow_symlinks && metadata.file_type().is_symlink())
        || metadata.len() > pick.limit
    {
        return Err(if metadata.len() > pick.limit {
            pick.limit_message.into()
        } else {
            "selected text file must be a regular UTF-8 file up to 5 MiB".into()
        });
    }
    let content = if kind.as_deref() == Some("source") {
        read_source_text(&path)?
    } else {
        fs::read_to_string(&path)
            .map_err(|error| format!("failed to read selected UTF-8 text file: {error}"))?
    };
    let name = path
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or_else(|| "selected text filename is not valid UTF-8".to_string())?;
    Ok(Some(UserTextFile {
        name: name.into(),
        path: path.display().to_string(),
        content,
    }))
}

fn read_source_text(path: &Path) -> Result<String, String> {
    let mut bytes = Vec::new();
    fs::File::open(path)
        .and_then(|file| file.take(MAX_SOURCE_BYTES + 1).read_to_end(&mut bytes))
        .map_err(|error| format!("failed to read selected source file: {error}"))?;
    if bytes.len() as u64 > MAX_SOURCE_BYTES {
        return Err("File exceeds 20 MB limit".into());
    }
    Ok(String::from_utf8(bytes)
        .unwrap_or_else(|error| String::from_utf8_lossy(error.as_bytes()).into_owned()))
}

#[tauri::command]
pub async fn export_text_file(
    app: tauri::AppHandle,
    settings: tauri::State<'_, SettingsRepository>,
    default_name: String,
    content: String,
    kind: Option<String>,
) -> AppResult<Option<String>> {
    validate_default_name(&default_name)?;
    let source = kind.as_deref() == Some("source");
    validate_text_export(&content, source)?;
    let filter = text_pick(kind.as_deref());
    let mut dialog = app
        .dialog()
        .file()
        .add_filter(filter.name, filter.extensions)
        .set_file_name(&default_name);
    if let Some(directory) = super::settings::configured_export_directory(&settings) {
        dialog = dialog.set_directory(directory);
    }
    let selection = dialog.blocking_save_file();
    let Some(selection) = selection else {
        return Ok(None);
    };
    let path = selection
        .into_path()
        .map_err(|_| "selected export target is not a local filesystem path")?;
    validate_export_target(&path)?;
    fs::write(&path, content)
        .map_err(|error| format!("failed to export text file {}: {error}", path.display()))?;
    Ok(Some(path.display().to_string()))
}

fn validate_text_export(content: &str, source: bool) -> Result<(), String> {
    if source {
        if content.len() as u64 > MAX_SOURCE_BYTES
            && content.encode_utf16().count() as u64 > MAX_SOURCE_BYTES
        {
            return Err("Invalid text file".into());
        }
    } else if content.len() as u64 > MAX_TEXT_BYTES {
        return Err("exported text cannot exceed 5 MiB".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn export_binary_data_url(
    app: tauri::AppHandle,
    settings: tauri::State<'_, SettingsRepository>,
    default_name: String,
    data_url: String,
) -> AppResult<Option<String>> {
    validate_default_name(&default_name)?;
    let (media_type, encoded) = data_url
        .split_once(",")
        .ok_or_else(|| "binary export requires a base64 data URL".to_string())?;
    if !media_type.ends_with(";base64")
        || !matches!(
            media_type
                .trim_start_matches("data:")
                .trim_end_matches(";base64"),
            "image/png" | "image/jpeg" | "image/webp"
        )
    {
        return Err("binary export only accepts PNG, JPEG, or WebP data URLs".into());
    }
    let bytes = BASE64
        .decode(encoded)
        .map_err(|_| "binary export data URL is not valid base64".to_string())?;
    if bytes.is_empty() || bytes.len() > MAX_BINARY_BYTES {
        return Err("binary export must contain 1 byte to 20 MiB".into());
    }
    let mut dialog = app
        .dialog()
        .file()
        .add_filter("Images", &["png", "jpg", "jpeg", "webp"])
        .set_file_name(&default_name);
    if let Some(directory) = super::settings::configured_export_directory(&settings) {
        dialog = dialog.set_directory(directory);
    }
    let selection = dialog.blocking_save_file();
    let Some(selection) = selection else {
        return Ok(None);
    };
    let path = selection
        .into_path()
        .map_err(|_| "selected binary export target is not a local filesystem path")?;
    validate_export_target(&path)?;
    fs::write(&path, bytes)
        .map_err(|error| format!("failed to export binary file {}: {error}", path.display()))?;
    Ok(Some(path.display().to_string()))
}

fn validate_default_name(value: &str) -> Result<(), String> {
    if value.trim().is_empty()
        || value.chars().count() > 180
        || value.starts_with('.')
        || value
            .chars()
            .any(|character| character.is_control() || matches!(character, '/' | '\\' | ':'))
    {
        return Err("invalid default export filename".into());
    }
    Ok(())
}

fn validate_export_target(path: &Path) -> Result<(), String> {
    if !path.is_absolute() {
        return Err("export target must be an absolute path".into());
    }
    if let Ok(metadata) = fs::symlink_metadata(path)
        && (metadata.file_type().is_symlink() || !metadata.is_file())
    {
        return Err("export target must be a regular non-symlink file".into());
    }
    let parent = path
        .parent()
        .ok_or_else(|| "export target has no parent directory".to_string())?;
    let metadata = fs::metadata(parent)
        .map_err(|error| format!("failed to inspect export directory: {error}"))?;
    if !metadata.is_dir() {
        return Err("export target parent must be a directory".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_reformat_sources_with_the_electron_limit() {
        let source = text_pick(Some("source"));
        assert_eq!(source.limit, 20 * 1024 * 1024);
        assert_eq!(source.limit_message, "File exceeds 20 MB limit");
        assert!(source.extensions.contains(&"nginx"));
        assert_eq!(text_pick(None).limit, 5 * 1024 * 1024);
    }

    #[test]
    fn validates_safe_default_export_names() {
        assert!(validate_default_name("hosts.txt").is_ok());
        assert!(validate_default_name("../hosts").is_err());
        assert!(validate_default_name("C:hosts").is_err());
    }

    #[test]
    fn uses_electron_source_decoding_and_export_limits() {
        let directory = tempfile::TempDir::new().expect("source directory");
        let path = directory.path().join("example.conf");
        fs::write(&path, b"\xef\xbb\xbf# invalid \xff byte").expect("source fixture");
        assert_eq!(
            read_source_text(&path).unwrap(),
            "\u{feff}# invalid \u{fffd} byte"
        );
        assert!(validate_text_export(&"x".repeat(MAX_TEXT_BYTES as usize + 1), true).is_ok());
        assert!(validate_text_export(&"x".repeat(MAX_TEXT_BYTES as usize + 1), false).is_err());
        let unicode_source = "界".repeat(MAX_SOURCE_BYTES as usize / 2);
        assert!(unicode_source.len() as u64 > MAX_SOURCE_BYTES);
        assert!(validate_text_export(&unicode_source, true).is_ok());
        assert!(validate_text_export(&"x".repeat(MAX_SOURCE_BYTES as usize + 1), true).is_err());
    }

    #[test]
    fn digests_files_with_streaming_sha2() {
        let directory = tempfile::TempDir::new().expect("digest directory");
        let path = directory.path().join("sample.bin");
        fs::write(&path, b"abc").expect("digest fixture");
        assert_eq!(
            digest_path(&path, "sha256").expect("digest"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}
