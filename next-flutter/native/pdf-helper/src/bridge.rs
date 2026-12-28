//! Parent bridge: accepts only explicit selected paths via a bounded stdin
//! protocol; the actual PDF parser child receives anonymous frozen bytes.
//! Closing stdin (caller exit/cancellation) cancels and reaps the parser.
use crate::{
    files, media,
    pdf::{MAX_PDF, PdfResult},
    pdf_worker,
    task::{Cancel, Progress},
};
use serde::{Deserialize, Serialize};
use std::{
    io::{Read, Write},
    path::{Path, PathBuf},
};

const MAX_HEADER: usize = 64 * 1024;
pub const ARG: &str = "--flutter-pdf-bridge-v1";
#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
enum Request {
    Compress {
        path: PathBuf,
        quality: u8,
        dpi: Option<u16>,
        target: Option<usize>,
    },
    Organize {
        sources: Vec<Source>,
    },
    Export {
        path: PathBuf,
        bytes: usize,
    },
    ReadMedia {
        path: PathBuf,
    },
    ExportMedia {
        path: PathBuf,
        bytes: usize,
    },
    ScanQr {
        path: PathBuf,
    },
    RenameMedia {
        path: PathBuf,
        destination: PathBuf,
        sha256: String,
    },
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Source {
    path: PathBuf,
    ranges: String,
}
#[derive(Serialize)]
struct Reply {
    error: Option<String>,
    original_size: usize,
    pages: usize,
    quality: Option<u8>,
    dpi: Option<u16>,
    resized_images: usize,
    attempts: usize,
    optimized_images: usize,
    target: Option<usize>,
    output_size: usize,
}
impl Reply {
    fn empty(error: Option<String>) -> Self {
        Self {
            error,
            original_size: 0,
            pages: 0,
            quality: None,
            dpi: None,
            resized_images: 0,
            attempts: 0,
            optimized_images: 0,
            target: None,
            output_size: 0,
        }
    }
    fn from_result(r: &PdfResult) -> Self {
        Self {
            error: None,
            original_size: r.original_size,
            pages: r.pages,
            quality: r.quality,
            dpi: r.dpi,
            resized_images: r.resized_images,
            attempts: r.attempts,
            optimized_images: r.optimized_images,
            target: r.target,
            output_size: r.data.len(),
        }
    }
}
fn validate_path(path: &Path) -> Result<(), String> {
    if !path.is_absolute()
        || path
            .extension()
            .and_then(|v| v.to_str())
            .is_none_or(|v| !v.eq_ignore_ascii_case("pdf"))
    {
        Err("Choose an absolute local PDF path".into())
    } else {
        Ok(())
    }
}
fn reply(metadata: &Reply, data: &[u8]) -> Result<(), String> {
    let header = serde_json::to_vec(metadata).map_err(|_| "Cannot encode bridge response")?;
    if header.len() > MAX_HEADER || data.len() > MAX_PDF {
        return Err("Bridge response exceeds bounds".into());
    }
    let mut output = std::io::stdout().lock();
    output
        .write_all(&(header.len() as u32).to_be_bytes())
        .and_then(|_| output.write_all(&header))
        .and_then(|_| output.write_all(data))
        .and_then(|_| output.flush())
        .map_err(|_| "Bridge result delivery failed".into())
}
pub fn main() -> Result<(), String> {
    if std::env::var("MOOTOOL_FLUTTER_PDF_BRIDGE").as_deref() != Ok("1") {
        return Err("Unexpected bridge invocation".into());
    }
    let mut input = std::io::stdin().lock();
    let mut length = [0u8; 4];
    input
        .read_exact(&mut length)
        .map_err(|_| "Invalid bridge header")?;
    let length = u32::from_be_bytes(length) as usize;
    if length == 0 || length > MAX_HEADER {
        return Err("Bridge header exceeds limit".into());
    }
    let mut header = vec![0; length];
    input
        .read_exact(&mut header)
        .map_err(|_| "Truncated bridge header")?;
    let request: Request = serde_json::from_slice(&header).map_err(|_| "Invalid bridge request")?;
    let mut export = vec![];
    if let Request::Export { bytes, .. } | Request::ExportMedia { bytes, .. } = &request {
        let limit = if matches!(request, Request::ExportMedia { .. }) {
            media::MAX_MEDIA
        } else {
            MAX_PDF
        };
        if *bytes == 0 || *bytes > limit {
            return Err("Export exceeds limit".into());
        }
        export.resize(*bytes, 0);
        input
            .read_exact(&mut export)
            .map_err(|_| "Truncated export")?;
        if matches!(request, Request::Export { .. }) && !export.starts_with(b"%PDF-") {
            return Err("Invalid prepared PDF".into());
        }
    }
    drop(input);
    let cancel = Cancel::default();
    let signal = cancel.clone();
    // One byte or EOF is enough: no second request can run. On normal finish
    // the bridge exits and the waiting monitor thread is dropped by the OS.
    std::thread::spawn(move || {
        let _ = std::io::stdin().read(&mut [0u8; 1]);
        signal.request();
    });
    enum Value {
        Pdf(PdfResult),
        Raw(Vec<u8>),
        Empty,
    }
    let result = (|| -> Result<Value, String> {
        cancel.check()?;
        match request {
            Request::Compress {
                path,
                quality,
                dpi,
                target,
            } => {
                validate_path(&path)?;
                pdf_worker::compress_selected(
                    &path,
                    pdf_worker::Request {
                        quality,
                        dpi,
                        target,
                    },
                    cancel.clone(),
                    Progress::default(),
                )
                .map(Value::Pdf)
            }
            Request::Organize { sources } => {
                if sources.is_empty() || sources.len() > 20 {
                    return Err("Choose 1–20 PDFs".into());
                }
                let sources = sources
                    .into_iter()
                    .map(|v| {
                        validate_path(&v.path)?;
                        if v.ranges.len() > 1024 {
                            return Err("Page range exceeds limit".into());
                        }
                        Ok((v.path, v.ranges))
                    })
                    .collect::<Result<Vec<_>, String>>()?;
                pdf_worker::organize_selected(&sources, cancel.clone(), Progress::default())
                    .map(Value::Pdf)
            }
            Request::Export { path, .. } => {
                validate_path(&path)?;
                cancel.check()?;
                files::export_new(&path, &export)?;
                Ok(Value::Empty)
            }
            Request::ReadMedia { path } => media::read_selected(&path, &cancel).map(Value::Raw),
            Request::ScanQr { path } => media::recognize(&path, cancel.clone()).map(Value::Raw),
            Request::RenameMedia {
                path,
                destination,
                sha256,
            } => {
                media::validate_path(&path)?;
                media::validate_path(&destination)?;
                files::rename_media(&path, &destination, &sha256, &cancel)?;
                Ok(Value::Empty)
            }
            Request::ExportMedia { path, .. } => {
                media::validate_path(&path)?;
                cancel.check()?;
                files::export_new(&path, &export)?;
                Ok(Value::Empty)
            }
        }
    })();
    match result {
        Ok(Value::Pdf(result)) => reply(&Reply::from_result(&result), &result.data),
        Ok(Value::Empty) => reply(&Reply::empty(None), &[]),
        Ok(Value::Raw(data)) => {
            let mut meta = Reply::empty(None);
            meta.output_size = data.len();
            reply(&meta, &data)
        }
        Err(error) => reply(&Reply::empty(Some(error)), &[]),
    }
}
