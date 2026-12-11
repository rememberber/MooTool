use std::{
    path::{Path, PathBuf},
    time::Duration,
};

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager, State, Webview, ipc::Response};
use tokio::{
    fs,
    io::{AsyncReadExt, AsyncWriteExt},
    sync::{Mutex, OnceCell},
};

use crate::contracts::{error::AppResult, tool_webview::ManagedToolId};

use super::OcrStatus;

const MODEL_RELEASE: &str = "rapidocr-v3.10.0";
const MODEL_SOURCE: &str =
    "https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv6";
const TOTAL_BYTES: u64 = DETECTOR.size + RECOGNIZER.size;

struct Model {
    source_path: &'static str,
    file_name: &'static str,
    size: u64,
    sha256: &'static str,
}

const DETECTOR: Model = Model {
    source_path: "det/PP-OCRv6_det_small.onnx",
    file_name: "PP-OCRv6_det_small.onnx",
    size: 9_929_594,
    sha256: "090f04abcd9d9a7498bc4ebf677e4cb9bdce1fe4197ddb7e529f1ef44e1ff94f",
};
const RECOGNIZER: Model = Model {
    source_path: "rec/PP-OCRv6_rec_small.onnx",
    file_name: "PP-OCRv6_rec_small.onnx",
    size: 21_234_383,
    sha256: "6f327246b50388f3c176ae304bd95767ea6dc0c9ae92153ef8cbe210b3c14884",
};

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Status {
    Missing,
    Downloading,
    Restart,
    Installed,
    Error,
}

#[derive(Clone, Copy, Debug, Serialize)]
pub struct ComponentState {
    status: Status,
    percent: f64,
    total: u64,
}

impl Default for ComponentState {
    fn default() -> Self {
        Self {
            status: Status::Missing,
            percent: 0.0,
            total: TOTAL_BYTES,
        }
    }
}

#[derive(Default)]
pub struct OcrComponent {
    initialized: OnceCell<()>,
    state: Mutex<ComponentState>,
    download: Mutex<()>,
}

impl OcrComponent {
    async fn initialize(&self, root: &Path) {
        self.initialized
            .get_or_init(|| async {
                clean_interrupted_downloads(root).await;
                let installed = root.join(MODEL_RELEASE);
                if read_verified(&installed, &DETECTOR).await.is_ok()
                    && read_verified(&installed, &RECOGNIZER).await.is_ok()
                {
                    *self.state.lock().await = ComponentState {
                        status: Status::Installed,
                        percent: 100.0,
                        total: TOTAL_BYTES,
                    };
                }
            })
            .await;
    }
}

async fn clean_interrupted_downloads(root: &Path) {
    let Ok(mut entries) = fs::read_dir(root).await else {
        return;
    };
    while let Ok(Some(entry)) = entries.next_entry().await {
        if !entry
            .file_name()
            .to_string_lossy()
            .starts_with(".ocr-download-")
        {
            continue;
        }
        let Ok(metadata) = entry.metadata().await else {
            continue;
        };
        // Permit another instance to finish an active download before pruning.
        if metadata.is_dir()
            && metadata
                .modified()
                .ok()
                .and_then(|time| time.elapsed().ok())
                .is_some_and(|age| age > Duration::from_secs(3600))
        {
            let _ = fs::remove_dir_all(entry.path()).await;
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ModelKind {
    Detector,
    Recognizer,
}

pub fn supported() -> bool {
    cfg!(all(
        any(target_os = "windows", target_os = "linux"),
        any(target_arch = "x86_64", target_arch = "aarch64")
    ))
}

fn ensure_image_workspace(webview: &Webview) -> AppResult<()> {
    if !supported() || webview.label() != ManagedToolId::Image.webview_label() {
        return Err("image.ocr.error.unavailable".into());
    }
    Ok(())
}

fn component_root(app: &AppHandle) -> AppResult<PathBuf> {
    if let Some(config) = app.try_state::<super::super::native_acceptance::NativeAcceptanceConfig>()
    {
        return Ok(config.data_root.join("components").join("ocr"));
    }
    app.path()
        .app_local_data_dir()
        .map(|directory| directory.join("components").join("ocr"))
        .map_err(|_| "image.ocr.error.unavailable".into())
}

pub async fn component_status(app: &AppHandle, manager: &OcrComponent) -> AppResult<OcrStatus> {
    manager.initialize(&component_root(app)?).await;
    let component = *manager.state.lock().await;
    let installed = component.status == Status::Installed;
    Ok(OcrStatus {
        available: installed,
        engine: installed.then(|| "pp-ocrv6-small".into()),
        languages: if installed {
            vec!["auto".into()]
        } else {
            vec![]
        },
        reason: (!installed).then(|| "component".into()),
        component: Some(component),
    })
}

#[tauri::command]
pub async fn download_image_ocr_component(
    webview: Webview,
    manager: State<'_, OcrComponent>,
) -> AppResult<ComponentState> {
    ensure_image_workspace(&webview)?;
    let root = component_root(webview.app_handle())?;
    manager.initialize(&root).await;
    let Ok(_download) = manager.download.try_lock() else {
        return Ok(*manager.state.lock().await);
    };
    {
        let mut state = manager.state.lock().await;
        if matches!(state.status, Status::Installed | Status::Restart) {
            return Ok(*state);
        }
        *state = ComponentState {
            status: Status::Downloading,
            ..ComponentState::default()
        };
    }
    let installed = install(&root, &manager).await;
    let mut state = manager.state.lock().await;
    if let Err(error) = installed {
        tracing::warn!(error = %error, "Offline OCR component installation failed");
        *state = ComponentState {
            status: Status::Error,
            ..ComponentState::default()
        };
    } else {
        *state = ComponentState {
            status: Status::Restart,
            percent: 100.0,
            total: TOTAL_BYTES,
        };
    }
    Ok(*state)
}

#[tauri::command]
pub async fn read_image_ocr_model(
    webview: Webview,
    manager: State<'_, OcrComponent>,
    model: ModelKind,
) -> AppResult<Response> {
    ensure_image_workspace(&webview)?;
    let root = component_root(webview.app_handle())?;
    manager.initialize(&root).await;
    if manager.state.lock().await.status != Status::Installed {
        return Err("image.ocr.error.unavailable".into());
    }
    let model = match model {
        ModelKind::Detector => &DETECTOR,
        ModelKind::Recognizer => &RECOGNIZER,
    };
    match read_verified(&root.join(MODEL_RELEASE), model).await {
        Ok(bytes) => Ok(Response::new(bytes)),
        Err(error) => {
            let mut state = manager.state.lock().await;
            if state.status == Status::Installed {
                *state = ComponentState::default()
            }
            Err(error.into())
        }
    }
}

#[tauri::command]
pub async fn restart_for_image_ocr_component(
    webview: Webview,
    manager: State<'_, OcrComponent>,
) -> AppResult<()> {
    ensure_image_workspace(&webview)?;
    if manager.state.lock().await.status != Status::Restart {
        return Ok(());
    }
    super::super::update::relaunch_after_product_update(webview.app_handle().clone())
}

async fn read_verified(root: &Path, model: &Model) -> Result<Vec<u8>, &'static str> {
    let file = fs::File::open(root.join(model.file_name))
        .await
        .map_err(|_| "image.ocr.error.unavailable")?;
    let mut bytes = Vec::with_capacity(model.size as usize);
    file.take(model.size + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(|_| "image.ocr.error.unavailable")?;
    if bytes.len() as u64 != model.size || format!("{:x}", Sha256::digest(&bytes)) != model.sha256 {
        return Err("image.ocr.error.unavailable");
    }
    Ok(bytes)
}

async fn install(root: &Path, manager: &OcrComponent) -> Result<(), String> {
    fs::create_dir_all(root)
        .await
        .map_err(|error| error.to_string())?;
    let stage = tempfile::Builder::new()
        .prefix(".ocr-download-")
        .tempdir_in(root)
        .map_err(|error| error.to_string())?;
    let files = stage.path().join("models");
    fs::create_dir(&files)
        .await
        .map_err(|error| error.to_string())?;
    let client = reqwest::Client::builder()
        .https_only(true)
        .user_agent(concat!("MooTool-Next-Tauri/", env!("CARGO_PKG_VERSION")))
        .redirect(reqwest::redirect::Policy::limited(5))
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|error| error.to_string())?;
    let mut downloaded = 0;
    for model in [&DETECTOR, &RECOGNIZER] {
        let response = client
            .get(format!("{MODEL_SOURCE}/{}", model.source_path))
            .header(reqwest::header::ACCEPT, "application/octet-stream")
            .send()
            .await
            .and_then(reqwest::Response::error_for_status)
            .map_err(|error| format!("{}: {}", model.file_name, error.without_url()))?;
        let mut stream = response.bytes_stream();
        let mut file = fs::File::create_new(files.join(model.file_name))
            .await
            .map_err(|error| error.to_string())?;
        let mut hash = Sha256::new();
        let mut received = 0;
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|error| error.without_url().to_string())?;
            received += chunk.len() as u64;
            if received > model.size {
                return Err("Model exceeds expected size".into());
            }
            hash.update(&chunk);
            file.write_all(&chunk)
                .await
                .map_err(|error| error.to_string())?;
            manager.state.lock().await.percent =
                (downloaded + received) as f64 * 100.0 / TOTAL_BYTES as f64;
        }
        if received != model.size || format!("{:x}", hash.finalize()) != model.sha256 {
            return Err("Model size or checksum mismatch".into());
        }
        file.sync_all().await.map_err(|error| error.to_string())?;
        downloaded += received;
    }
    let destination = root.join(MODEL_RELEASE);
    let backup = stage.path().join("previous");
    match fs::rename(&destination, &backup).await {
        Ok(()) => (),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
        Err(error) => return Err(error.to_string()),
    }
    if let Err(error) = fs::rename(&files, &destination).await {
        let _ = fs::rename(&backup, &destination).await;
        return Err(error.to_string());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn reads_only_the_expected_model_bytes() {
        let root = tempfile::tempdir().unwrap();
        let model = Model {
            source_path: "fixture.onnx",
            file_name: "fixture.onnx",
            size: 3,
            sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
        };
        let path = root.path().join(model.file_name);
        assert!(read_verified(root.path(), &model).await.is_err());
        fs::write(&path, b"abc").await.unwrap();
        assert_eq!(read_verified(root.path(), &model).await.unwrap(), b"abc");
        for unverified in [&b"abd"[..], &b"ab"[..], &b"abcd"[..]] {
            fs::write(&path, unverified).await.unwrap();
            assert!(read_verified(root.path(), &model).await.is_err());
        }
    }
}
