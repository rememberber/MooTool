use std::{collections::HashMap, fs, io::Read, path::Path, sync::LazyLock};

use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256, Sha384, Sha512};
use tauri_plugin_dialog::DialogExt;

use super::external_files::MAX_TEXT_BYTES;
use super::file_digest::{Md5, Sha1, Sm3, StreamingDigest};
use crate::{contracts::error::AppResult, repositories::settings::SettingsRepository};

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
    caller: tauri::Webview,
    algorithm: String,
) -> AppResult<Option<UserFileDigest>> {
    if !matches!(
        algorithm.as_str(),
        "md5" | "sha1" | "sha256" | "sha384" | "sha512" | "sm3"
    ) {
        return Err("file digest supports MD5, SHA-1, SHA-256, SHA-384, SHA-512, or SM3".into());
    }
    let selection = app
        .dialog()
        .file()
        .set_parent(&caller.window())
        .blocking_pick_file();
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

#[derive(Deserialize)]
struct TextFilter<'a> {
    name: &'a str,
    #[serde(borrow)]
    extensions: Vec<&'a str>,
}

fn text_filter(kind: &str) -> Result<&'static TextFilter<'static>, String> {
    static FILTERS: LazyLock<HashMap<String, TextFilter<'static>>> = LazyLock::new(|| {
        serde_json::from_str(include_str!(
            "../../../src/platform/contracts/textFileFilters.json"
        ))
        .expect("invalid bundled text file filters")
    });
    FILTERS
        .get(kind)
        .ok_or_else(|| "Unsupported text file type".into())
}

#[tauri::command]
pub async fn pick_text_file(
    app: tauri::AppHandle,
    caller: tauri::Webview,
    kind: Option<String>,
) -> AppResult<Option<UserTextFile>> {
    let kind = kind.as_deref().unwrap_or("text");
    let pick = text_filter(kind)?;
    let selection = app
        .dialog()
        .file()
        .set_parent(&caller.window())
        .add_filter(pick.name, &pick.extensions)
        .blocking_pick_file();
    let Some(selection) = selection else {
        return Ok(None);
    };
    let path = selection
        .into_path()
        .map_err(|_| "selected text file is not a local filesystem path")?;
    let content = read_picked_text(&path, kind)?;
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

fn read_picked_text(path: &Path, kind: &str) -> Result<String, String> {
    let bytes =
        super::external_files::read_bytes(path, kind == "source").map_err(text_read_error)?;
    if kind == "note" {
        return super::external_files::decode_source(&bytes).map_err(text_read_error);
    }
    // Match Electron's UTF-8 text picker, including an initial BOM and replacement characters.
    Ok(String::from_utf8(bytes)
        .unwrap_or_else(|error| String::from_utf8_lossy(error.as_bytes()).into_owned()))
}

fn text_read_error(error: super::external_files::SourceError) -> String {
    use super::external_files::SourceError;
    match error {
        SourceError::Unreadable => "Failed to read the selected text file",
        SourceError::TooLarge => "File exceeds 20 MB limit",
        SourceError::Encoding => "Invalid text file",
    }
    .into()
}

#[tauri::command]
pub async fn export_text_file(
    app: tauri::AppHandle,
    caller: tauri::Webview,
    settings: tauri::State<'_, SettingsRepository>,
    default_name: String,
    content: String,
    kind: Option<String>,
) -> AppResult<Option<String>> {
    validate_default_name(&default_name)?;
    validate_text_export(&content)?;
    let filter = text_filter(kind.as_deref().unwrap_or("text"))?;
    let mut dialog = app
        .dialog()
        .file()
        .set_parent(&caller.window())
        .add_filter(filter.name, &filter.extensions)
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

fn validate_text_export(content: &str) -> Result<(), String> {
    // SaveTextFileInput checks JavaScript string length, not the number of bytes written.
    if content.len() as u64 > MAX_TEXT_BYTES
        && content.encode_utf16().count() as u64 > MAX_TEXT_BYTES
    {
        return Err("Invalid text file".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn export_binary_data_url(
    app: tauri::AppHandle,
    caller: tauri::Webview,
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
        .set_parent(&caller.window())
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
    fn matches_electron_file_types_and_rejects_unknown_filters() {
        assert_eq!(text_filter("json").unwrap().extensions, ["json"]);
        assert_eq!(text_filter("html").unwrap().extensions, ["html", "htm"]);
        assert_eq!(
            text_filter("text").unwrap().extensions,
            ["txt", "text", "log"]
        );
        assert_eq!(text_filter("markdown").unwrap().extensions, ["md"]);
        assert_eq!(text_filter("xml").unwrap().extensions, ["xml"]);
        assert!(text_filter("source").unwrap().extensions.contains(&"nginx"));
        assert!(text_filter("note").unwrap().extensions.contains(&"ts"));
        assert!(text_filter("all").is_err());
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
            read_picked_text(&path, "source").unwrap(),
            "\u{feff}# invalid \u{fffd} byte"
        );
        assert!(read_picked_text(&path, "note").is_err());
        fs::write(&path, [0xfe, 0xff, 0x4e, 0x2d]).unwrap();
        assert_eq!(read_picked_text(&path, "note").unwrap(), "中");
        let large = "x".repeat(5 * 1024 * 1024 + 1);
        fs::write(&path, &large).unwrap();
        assert_eq!(read_picked_text(&path, "json").unwrap(), large);
        assert!(validate_text_export(&large).is_ok());
        let unicode = "界".repeat(MAX_TEXT_BYTES as usize / 2);
        assert!(unicode.len() as u64 > MAX_TEXT_BYTES);
        assert!(validate_text_export(&unicode).is_ok());
        assert!(validate_text_export(&"x".repeat(MAX_TEXT_BYTES as usize + 1)).is_err());
        fs::File::create(&path)
            .unwrap()
            .set_len(MAX_TEXT_BYTES + 1)
            .unwrap();
        assert_eq!(
            read_picked_text(&path, "json").unwrap_err(),
            "File exceeds 20 MB limit"
        );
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
