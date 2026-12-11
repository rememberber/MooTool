use std::{
    io::Cursor,
    path::PathBuf,
    process::Stdio,
    sync::Mutex,
    time::{Duration, Instant},
};

use base64::{Engine as _, engine::general_purpose::STANDARD};
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, Limits};
use serde::{Deserialize, Serialize};
use tokio::{io::AsyncWriteExt, process::Command, sync::watch, time::timeout};

use crate::contracts::error::AppResult;

pub mod component;

const LANGUAGES: &[&str] = &["zh-Hans", "zh-Hant", "en-US", "ja-JP"];
const MAX_DATA_URL_CHARS: usize = 48 * 1024 * 1024;
const MAX_PNG_BYTES: usize = 32 * 1024 * 1024;
const MAX_SIDE: u32 = 16_384;
const MAX_PIXELS: u64 = 32_000_000;
const RECOGNITION_TIMEOUT: Duration = Duration::from_secs(120);

struct ActiveTask {
    request_id: String,
    cancel: watch::Sender<bool>,
}

static ACTIVE: Mutex<Option<ActiveTask>> = Mutex::new(None);

struct RecognitionTask(watch::Receiver<bool>);

impl RecognitionTask {
    fn begin(request_id: String) -> Result<Self, &'static str> {
        let mut active = ACTIVE.lock().unwrap_or_else(|error| error.into_inner());
        if active.is_some() {
            return Err("image.ocr.error.busy");
        }
        let (cancel, receiver) = watch::channel(false);
        *active = Some(ActiveTask { request_id, cancel });
        Ok(Self(receiver))
    }
}

impl Drop for RecognitionTask {
    fn drop(&mut self) {
        *ACTIVE.lock().unwrap_or_else(|error| error.into_inner()) = None;
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrStatus {
    pub available: bool,
    pub engine: Option<String>,
    pub languages: Vec<String>,
    pub reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub component: Option<component::ComponentState>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrRequest {
    pub request_id: String,
    pub language: String,
    pub source: OcrSource,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrSource {
    pub name: String,
    pub data_url: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrLine {
    pub text: String,
    pub confidence: f32,
    #[serde(rename = "box")]
    pub bounds: OcrBox,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct OcrBox {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrResult {
    pub request_id: String,
    pub source_name: String,
    pub engine: String,
    pub language: String,
    pub width: u32,
    pub height: u32,
    pub text: String,
    pub lines: Vec<OcrLine>,
    pub duration_ms: u64,
}

#[derive(Deserialize)]
struct HelperStatus {
    languages: Vec<String>,
}

#[derive(Deserialize)]
struct HelperOutput {
    width: u32,
    height: u32,
    lines: Vec<HelperLine>,
}

#[derive(Deserialize)]
struct HelperLine {
    text: String,
    confidence: f32,
    #[serde(rename = "box")]
    bounds: OcrBox,
}

impl HelperLine {
    fn normalize(self, width: u32, height: u32) -> AppResult<OcrLine> {
        let OcrBox {
            x,
            y,
            width: w,
            height: h,
        } = self.bounds;
        let tolerance = 0.01;
        if !(0.0..=1.0).contains(&self.confidence)
            || [x, y, w, h]
                .into_iter()
                .any(|value| !value.is_finite() || value < -tolerance)
            || x + w > f64::from(width) + tolerance
            || y + h > f64::from(height) + tolerance
        {
            return Err("image.ocr.error.failed".into());
        }
        Ok(OcrLine {
            text: self.text,
            confidence: self.confidence,
            bounds: OcrBox {
                x: x.max(0.0),
                y: y.max(0.0),
                width: w.max(0.0),
                height: h.max(0.0),
            },
        })
    }
}

#[derive(Deserialize)]
struct HelperError {
    error: String,
}

#[tauri::command]
pub async fn image_text_recognition_status(
    app: tauri::AppHandle,
    manager: tauri::State<'_, component::OcrComponent>,
) -> AppResult<OcrStatus> {
    if component::supported() {
        return component::component_status(&app, &manager).await;
    }
    Ok(recognition_status().await)
}

#[tauri::command]
pub async fn recognize_image_text(request: OcrRequest) -> AppResult<OcrResult> {
    validate_request(&request)?;
    let helper = helper_path()
        .filter(|path| cfg!(target_os = "macos") && path.is_file())
        .ok_or("image.ocr.error.unavailable")?;
    let mut task = RecognitionTask::begin(request.request_id.clone())?;
    let started = Instant::now();
    let OcrRequest {
        request_id,
        language,
        source,
    } = request;
    let OcrSource { name, data_url } = source;
    let decoded = tauri::async_runtime::spawn_blocking(move || decode_png(&data_url))
        .await
        .map_err(|_| "image.ocr.error.failed")?;
    if *task.0.borrow() {
        return Err("image.ocr.error.cancelled".into());
    }
    let (width, height, png) = decoded?;
    let remaining = RECOGNITION_TIMEOUT.saturating_sub(started.elapsed());
    let output = tokio::select! {
        biased;
        _ = task.0.wait_for(|cancelled| *cancelled) => return Err("image.ocr.error.cancelled".into()),
        output = timeout(remaining, run_helper(helper, &language, png)) => {
            output.map_err(|_| "image.ocr.error.timeout")??
        }
    };
    parse_result(output, request_id, name, language, width, height, started)
}

#[tauri::command]
pub async fn cancel_image_text_recognition(request_id: String) -> bool {
    let Some(cancel) = ({
        let active = ACTIVE.lock().unwrap_or_else(|error| error.into_inner());
        active
            .as_ref()
            .filter(|task| task.request_id == request_id)
            .map(|task| task.cancel.clone())
    }) else {
        return false;
    };
    let _ = cancel.send(true);
    cancel.closed().await;
    true
}

async fn recognition_status() -> OcrStatus {
    if !cfg!(target_os = "macos") {
        return unavailable("platform");
    }
    let Some(helper) = helper_path().filter(|path| path.is_file()) else {
        return unavailable("component");
    };
    let mut command = Command::new(helper);
    command.arg("--status").kill_on_drop(true);
    let Ok(Ok(output)) = timeout(Duration::from_secs(5), command.output()).await else {
        return unavailable("component");
    };
    if !output.status.success() {
        return unavailable("system");
    }
    let Ok(status) = serde_json::from_slice::<HelperStatus>(&output.stdout) else {
        return unavailable("component");
    };
    let languages = LANGUAGES
        .iter()
        .filter(|language| status.languages.iter().any(|item| item == *language))
        .map(|language| (*language).to_string())
        .collect::<Vec<_>>();
    if languages.is_empty() {
        return unavailable("system");
    }
    let mut offered = vec!["auto".to_string()];
    offered.extend(languages);
    OcrStatus {
        available: true,
        engine: Some("apple-vision".into()),
        languages: offered,
        reason: None,
        component: None,
    }
}

fn unavailable(reason: &str) -> OcrStatus {
    OcrStatus {
        available: false,
        engine: None,
        languages: Vec::new(),
        reason: Some(reason.into()),
        component: None,
    }
}

async fn run_helper(
    helper: PathBuf,
    language: &str,
    png: Vec<u8>,
) -> Result<std::process::Output, &'static str> {
    let mut child = Command::new(helper)
        .arg("--recognize")
        .arg(language)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| "image.ocr.error.unavailable")?;
    let mut stdin = child.stdin.take().ok_or("image.ocr.error.failed")?;
    // Vision reads the entire image before it writes any output.
    stdin
        .write_all(&png)
        .await
        .map_err(|_| "image.ocr.error.failed")?;
    drop(stdin);
    child
        .wait_with_output()
        .await
        .map_err(|_| "image.ocr.error.failed")
}

fn parse_result(
    output: std::process::Output,
    request_id: String,
    source_name: String,
    language: String,
    width: u32,
    height: u32,
    started: Instant,
) -> AppResult<OcrResult> {
    if !output.status.success() {
        let code = serde_json::from_slice::<HelperError>(&output.stdout)
            .map(|error| error.error)
            .unwrap_or_else(|_| "failed".into());
        return Err(format!("image.ocr.error.{code}").into());
    }
    let parsed = serde_json::from_slice::<HelperOutput>(&output.stdout)
        .map_err(|_| "image.ocr.error.failed".to_string())?;
    if parsed.width != width || parsed.height != height {
        return Err("image.ocr.error.failed".into());
    }
    if parsed.lines.len() > 2_000
        || parsed
            .lines
            .iter()
            .map(|line| line.text.encode_utf16().count() + 1)
            .sum::<usize>()
            > 100_000
    {
        return Err("image.ocr.error.tooLarge".into());
    }
    let lines = parsed
        .lines
        .into_iter()
        .map(|line| line.normalize(width, height))
        .collect::<AppResult<Vec<_>>>()?;
    Ok(OcrResult {
        request_id,
        source_name,
        engine: "apple-vision".into(),
        language,
        width,
        height,
        text: lines
            .iter()
            .map(|line| line.text.as_str())
            .collect::<Vec<_>>()
            .join("\n"),
        lines,
        duration_ms: started.elapsed().as_millis() as u64,
    })
}

fn validate_request(request: &OcrRequest) -> Result<(), String> {
    if !request
        .request_id
        .chars()
        .all(|char| char.is_ascii_alphanumeric() || char == '-' || char == '_')
        || request.request_id.is_empty()
        || request.request_id.len() > 64
    {
        return Err("image.ocr.error.input".into());
    }
    if request.language != "auto" && !LANGUAGES.contains(&request.language.as_str()) {
        return Err("image.ocr.error.language".into());
    }
    let name = &request.source.name;
    if name.trim().is_empty()
        || name.encode_utf16().count() > 160
        || name
            .chars()
            .any(|char| char == '/' || char == '\\' || char.is_control())
    {
        return Err("image.ocr.error.input".into());
    }
    if request.source.data_url.len() > MAX_DATA_URL_CHARS {
        return Err("image.ocr.error.tooLarge".into());
    }
    Ok(())
}

fn decode_png(data_url: &str) -> Result<(u32, u32, Vec<u8>), String> {
    let (header, encoded) = data_url
        .split_once(',')
        .ok_or_else(|| "image.ocr.error.input".to_string())?;
    if !header.starts_with("data:image/") || !header.contains(";base64") {
        return Err("image.ocr.error.input".into());
    }
    let bytes = STANDARD
        .decode(encoded.trim())
        .map_err(|_| "image.ocr.error.input".to_string())?;
    let mut decoder = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|_| "image.ocr.error.input")?
        .into_decoder()
        .map_err(|_| "image.ocr.error.input")?;
    let (width, height) = decoder.dimensions();
    if width == 0
        || height == 0
        || width > MAX_SIDE
        || height > MAX_SIDE
        || u64::from(width) * u64::from(height) > MAX_PIXELS
    {
        return Err("image.ocr.error.tooLarge".into());
    }
    let mut limits = Limits::default();
    limits
        .reserve(decoder.total_bytes())
        .map_err(|_| "image.ocr.error.tooLarge")?;
    decoder
        .set_limits(limits)
        .map_err(|_| "image.ocr.error.input")?;
    let image = DynamicImage::from_decoder(decoder).map_err(|_| "image.ocr.error.input")?;
    let mut png = Cursor::new(Vec::new());
    image
        .write_to(&mut png, ImageFormat::Png)
        .map_err(|_| "image.ocr.error.input".to_string())?;
    let bytes = png.into_inner();
    if bytes.len() > MAX_PNG_BYTES {
        return Err("image.ocr.error.tooLarge".into());
    }
    Ok((width, height, bytes))
}

fn helper_path() -> Option<PathBuf> {
    let executable = std::env::current_exe().ok()?;
    let directory = executable.parent()?;
    #[cfg(test)]
    let directory = if directory.ends_with("deps") {
        directory.parent()?
    } else {
        directory
    };
    Some(directory.join("mootool-ocr"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_a_path_like_image_name() {
        let request = OcrRequest {
            request_id: "sample-id".into(),
            language: "auto".into(),
            source: OcrSource {
                name: "/tmp/secret.png".into(),
                data_url: "data:image/png;base64,YQ==".into(),
            },
        };
        assert_eq!(
            validate_request(&request).unwrap_err(),
            "image.ocr.error.input"
        );
    }

    #[test]
    fn validates_multibyte_filenames_using_the_text_field_limit() {
        let mut request = OcrRequest {
            request_id: "sample-id".into(),
            language: "auto".into(),
            source: OcrSource {
                name: format!("{}.png", "图".repeat(156)),
                data_url: "data:image/png;base64,YQ==".into(),
            },
        };
        assert!(validate_request(&request).is_ok());
        request.source.name.push('图');
        assert_eq!(
            validate_request(&request).unwrap_err(),
            "image.ocr.error.input"
        );
    }

    #[test]
    fn normalizes_small_vision_rounding_errors_at_the_image_edge() {
        let result = |x| HelperLine {
            text: "Sample".into(),
            confidence: 0.9,
            bounds: OcrBox {
                x,
                y: 0.0,
                width: 30.0,
                height: 12.0,
            },
        };
        assert_eq!(result(-0.005).normalize(30, 12).unwrap().bounds.x, 0.0);
        assert!(result(-0.02).normalize(30, 12).is_err());
        assert!(result(1.0).normalize(30, 12).is_err());
    }

    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn bundled_vision_helper_reads_a_blank_png() {
        let status = recognition_status().await;
        assert!(status.available, "{:?}", status.reason);
        assert_eq!(status.engine.as_deref(), Some("apple-vision"));
        assert!(status.languages.iter().any(|language| language == "en-US"));
        let image = image::RgbaImage::from_pixel(80, 40, image::Rgba([255, 255, 255, 255]));
        let mut png = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(image)
            .write_to(&mut png, ImageFormat::Png)
            .expect("png");
        let data_url = format!("data:image/png;base64,{}", STANDARD.encode(png.get_ref()));
        let result = recognize_image_text(OcrRequest {
            request_id: "blank-image".into(),
            language: "auto".into(),
            source: OcrSource {
                name: "blank.png".into(),
                data_url,
            },
        })
        .await
        .expect("recognize");
        assert_eq!(result.width, 80);
        assert_eq!(result.height, 40);
        assert!(result.text.is_empty());
    }
}
