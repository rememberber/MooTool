//! Bounded native file transfer and isolated QR recognition, adapted from the
//! same repo CPUI 8152777f image core (MIT). No paths enter the QR decoder.
use crate::{files, pdf_worker, task::Cancel};
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, Limits};
use std::{
    io::{BufReader, Cursor, Read, Seek, SeekFrom, Write},
    path::Path,
    process::{Command, Stdio},
    time::{Duration, Instant},
};
pub const MAX_MEDIA: usize = 20 * 1024 * 1024;
const MAX_SIDE: u32 = 4096;
const MAX_PIXELS: u64 = 16_777_216;
const MAX_TEXT: u64 = 150 * 1024;
pub const ARG: &str = "--flutter-media-worker-v1";

pub fn validate_path(path: &Path) -> Result<(), String> {
    if !path.is_absolute()
        || path.extension().and_then(|e| e.to_str()).is_none_or(|v| {
            !["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"]
                .iter()
                .any(|e| v.eq_ignore_ascii_case(e))
        })
    {
        return Err("Choose an absolute local image path".into());
    }
    Ok(())
}
pub fn read_selected(path: &Path, cancel: &Cancel) -> Result<Vec<u8>, String> {
    validate_path(path)?;
    let path = files::selected_path(path)?;
    let mut f = files::open_regular(&path)?;
    let before = files::identity(&f)?;
    if before.size == 0 || before.size > MAX_MEDIA as u64 {
        return Err("Image must be a regular file up to 20 MiB".into());
    }
    let mut bytes = Vec::with_capacity(before.size as usize);
    let mut scratch = [0u8; 65536];
    loop {
        cancel.check()?;
        let n = f
            .read(&mut scratch)
            .map_err(|_| "Cannot read selected image")?;
        if n == 0 {
            break;
        }
        if bytes.len() + n > before.size as usize {
            return Err("Selected image changed".into());
        }
        bytes.extend_from_slice(&scratch[..n]);
    }
    if bytes.len() as u64 != before.size || files::identity(&f)? != before {
        return Err("Selected image changed".into());
    }
    Ok(bytes)
}
fn decode(bytes: &[u8], cancel: &Cancel) -> Result<DynamicImage, String> {
    if bytes.is_empty() || bytes.len() > MAX_MEDIA {
        return Err("Image exceeds bounds".into());
    }
    let format = image::guess_format(bytes).map_err(|_| "Unrecognized image format")?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_SIDE);
    limits.max_image_height = Some(MAX_SIDE);
    limits.max_alloc = Some(192 * 1024 * 1024);
    match format {
        ImageFormat::Png => {
            let png =
                image::codecs::png::PngDecoder::with_limits(Cursor::new(bytes), limits.clone())
                    .map_err(|_| "Invalid PNG")?;
            if png.is_apng().map_err(|_| "Invalid PNG animation header")? {
                return Err("Animated PNG is not supported".into());
            }
        }
        ImageFormat::WebP => {
            let webp = image::codecs::webp::WebPDecoder::new(Cursor::new(bytes))
                .map_err(|_| "Invalid WebP")?;
            if webp.has_animation() {
                return Err("Animated WebP is not supported".into());
            }
        }
        ImageFormat::Jpeg | ImageFormat::Bmp => {}
        _ => return Err("Only PNG, JPEG, WebP and BMP still images are supported".into()),
    }
    let mut reader = ImageReader::with_format(BufReader::new(Cursor::new(bytes)), format);
    reader.limits(limits);
    let mut decoder = reader
        .into_decoder()
        .map_err(|_| "Cannot initialize bounded decoder")?;
    let (w, h) = decoder.dimensions();
    if w == 0 || h == 0 || w > MAX_SIDE || h > MAX_SIDE || u64::from(w) * u64::from(h) > MAX_PIXELS
    {
        return Err("Image dimensions exceed 8192 side / 24 megapixel limit".into());
    }
    let orientation = decoder
        .orientation()
        .map_err(|_| "Cannot read image orientation")?;
    cancel.check()?;
    let mut image = DynamicImage::from_decoder(decoder).map_err(|_| "Image decode failed")?;
    image.apply_orientation(orientation);
    Ok(image)
}
fn scan_qr(bytes: &[u8], cancel: Cancel) -> Result<String, String> {
    let mut img = decode(bytes, &cancel)?;
    if img.width().max(img.height()) > 2048 {
        img = img.resize(2048, 2048, image::imageops::FilterType::Lanczos3);
    }
    // Matte transparency onto white so a see-through quiet zone is readable.
    let rgba = img.to_rgba8();
    let gray = image::GrayImage::from_fn(rgba.width(), rgba.height(), |x, y| {
        let p = rgba.get_pixel(x, y);
        let a = u32::from(p[3]);
        let l =
            (299 * u32::from(p[0]) + 587 * u32::from(p[1]) + 114 * u32::from(p[2]) + 500) / 1000;
        image::Luma([((l * a + 255 * (255 - a) + 127) / 255) as u8])
    });
    cancel.check()?;

    let mut scanner = quircs::Quirc::default();
    let mut output = vec![];
    for code in scanner
        .identify(gray.width() as usize, gray.height() as usize, gray.as_raw())
        .take(16)
    {
        cancel.check()?;
        let Ok(code) = code else { continue };
        let Ok(data) = code.decode() else { continue };
        if data.payload.len() > 4096 {
            continue;
        }
        let text = match std::str::from_utf8(&data.payload) {
            Ok(value)
                if !value
                    .chars()
                    .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t')) =>
            {
                format!(
                    "UTF-8 ({} B)
{value}",
                    data.payload.len()
                )
            }
            _ => format!(
                "Raw hex ({} B)
{}",
                data.payload.len(),
                hex::encode(&data.payload)
            ),
        };
        if !output.contains(&text) {
            output.push(text);
        }
    }
    cancel.check()?;

    if output.is_empty() {
        Err("No readable QR code found. Try a sharper image or crop around the code.".into())
    } else {
        Ok(output.join(
            "

────────

",
        ))
    }
}
pub fn worker_main() -> Result<(), String> {
    if std::env::var("MOOTOOL_FLUTTER_MEDIA_WORKER").as_deref() != Ok("1") {
        return Err("Unexpected media worker invocation".into());
    }
    pdf_worker::establish_limits()?;
    let mut bytes = Vec::new();
    std::io::stdin()
        .take(MAX_MEDIA as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Cannot read media bytes")?;
    let result = scan_qr(&bytes, Cancel::default())?;
    if result.len() as u64 > MAX_TEXT {
        return Err("QR output exceeds bounds".into());
    }
    std::io::stdout()
        .write_all(result.as_bytes())
        .map_err(|_| "Cannot write QR output".into())
}
pub fn recognize(path: &Path, cancel: Cancel) -> Result<Vec<u8>, String> {
    let bytes = read_selected(path, &cancel)?;
    let mut input = tempfile::tempfile().map_err(|_| "Cannot stage local QR input")?;
    let mut output = tempfile::tempfile().map_err(|_| "Cannot stage local QR output")?;
    input
        .write_all(&bytes)
        .and_then(|_| input.seek(SeekFrom::Start(0)))
        .map_err(|_| "Cannot prepare input")?;
    let executable = std::env::current_exe().map_err(|_| "Local helper missing")?;
    let mut child = Command::new(executable)
        .arg(ARG)
        .env_clear()
        .env("MOOTOOL_FLUTTER_MEDIA_WORKER", "1")
        .env("LANG", "C")
        .stdin(Stdio::from(input))
        .stdout(Stdio::from(
            output.try_clone().map_err(|_| "Cannot duplicate output")?,
        ))
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "Cannot start QR worker")?;
    let deadline = Instant::now() + Duration::from_secs(30);
    let mut missing = 0;
    let completed = loop {
        match child.try_wait() {
            Ok(Some(s)) => {
                break if s.success() {
                    Ok(())
                } else {
                    Err("No supported QR found or image rejected".into())
                };
            }
            Err(_) => break Err("Cannot observe QR worker".into()),
            Ok(None) => {}
        }
        if let Err(e) = cancel.check() {
            break Err(e);
        }
        if Instant::now() >= deadline {
            break Err("QR recognition timed out".into());
        }
        if output
            .metadata()
            .map(|m| m.len() > MAX_TEXT)
            .unwrap_or(true)
        {
            break Err("QR output exceeds bounds".into());
        }
        match pdf_worker::resident_bytes(&child) {
            Some(n) if n > 512 * 1024 * 1024 => break Err("QR memory threshold exceeded".into()),
            Some(_) => missing = 0,
            None => {
                missing += 1;
                if missing > 20 {
                    break Err("Cannot monitor QR worker".into());
                }
            }
        }
        std::thread::sleep(Duration::from_millis(25));
    };
    if completed.is_err() {
        let _ = child.kill();
        let _ = child.wait();
    }
    completed?;
    cancel.check()?;
    output
        .seek(SeekFrom::Start(0))
        .map_err(|_| "Cannot rewind QR output")?;
    let mut result = String::new();
    output
        .take(MAX_TEXT + 1)
        .read_to_string(&mut result)
        .map_err(|_| "Invalid QR response")?;
    if result.is_empty() || result.len() as u64 > MAX_TEXT {
        return Err("Invalid QR response".into());
    }
    Ok(result.into_bytes())
}
