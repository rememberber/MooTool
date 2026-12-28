//! Bounded, local single-frame images. Never publish over a selected original.
//! Decoding and encoding run on a Task; only explicit user selections are read.
use super::{
    files,
    task::{Cancel, Progress},
};
use image::{DynamicImage, GenericImageView, ImageDecoder, ImageFormat, ImageReader, Limits};
use std::{
    io::{BufReader, Cursor, Read},
    path::{Path, PathBuf},
};

const MAX_SOURCE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_SIDE: u32 = 8192;
const MAX_PIXELS: u64 = 24_000_000;
const MAX_OUTPUT_BYTES: usize = 128 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OutputFormat {
    Png,
    Jpeg,
    WebP,
    Bmp,
}
impl OutputFormat {
    pub fn extension(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Jpeg => "jpg",
            Self::WebP => "webp",
            Self::Bmp => "bmp",
        }
    }
    fn format(self) -> ImageFormat {
        match self {
            Self::Png => ImageFormat::Png,
            Self::Jpeg => ImageFormat::Jpeg,
            Self::WebP => ImageFormat::WebP,
            Self::Bmp => ImageFormat::Bmp,
        }
    }
}
#[derive(Clone, Copy)]
pub struct Options {
    pub format: OutputFormat,
    pub max_side: u32,
    pub jpeg_quality: u8,
    /// Transparency can be lost only when user explicitly chooses the white matte.
    pub white_matte: bool,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Corner {
    TopLeft,
    TopRight,
    BottomLeft,
    BottomRight,
    Center,
}
#[derive(Clone)]
pub struct Watermark {
    pub path: PathBuf,
    /// Percentage of the smaller output dimension; never enlarge the logo.
    pub size_percent: u8,
    pub opacity_percent: u8,
    pub corner: Corner,
}
pub struct ResultImage {
    pub bytes: Vec<u8>,
    pub source_bytes: u64,
    pub source_dimensions: (u32, u32),
    pub output_dimensions: (u32, u32),
    pub extension: &'static str,
    pub preview: (u32, u32, Vec<u8>),
    pub watermark_applied: bool,
}

fn decode_selected(path: &Path, cancel: &Cancel) -> Result<(DynamicImage, u64), String> {
    let path = files::selected_path(path)?;
    let mut file = files::open_regular(&path)?;
    let before = files::identity(&file)?;
    if before.size == 0 || before.size > MAX_SOURCE_BYTES {
        return Err("Selected image exceeds the 64 MiB input limit or is empty".into());
    }
    let mut bytes = Vec::with_capacity(before.size as usize);
    let mut buf = [0u8; 64 * 1024];
    loop {
        cancel.check()?;
        let n = file.read(&mut buf).map_err(|_| "Cannot read image")?;
        if n == 0 {
            break;
        }
        if bytes.len() as u64 + n as u64 > before.size {
            return Err("Image changed while reading".into());
        }
        bytes.extend_from_slice(&buf[..n]);
    }
    if bytes.len() as u64 != before.size || files::identity(&file)? != before {
        return Err("Image changed while reading".into());
    }
    let format = image::guess_format(&bytes).map_err(|_| "Unrecognized image format")?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_SIDE);
    limits.max_image_height = Some(MAX_SIDE);
    limits.max_alloc = Some(192 * 1024 * 1024);
    match format {
        ImageFormat::Png => {
            let png =
                image::codecs::png::PngDecoder::with_limits(Cursor::new(&bytes), limits.clone())
                    .map_err(|_| "Invalid PNG")?;
            if png.is_apng().map_err(|_| "Invalid PNG animation header")? {
                return Err("Animated PNG is not supported".into());
            }
        }
        ImageFormat::WebP => {
            let webp = image::codecs::webp::WebPDecoder::new(Cursor::new(&bytes))
                .map_err(|_| "Invalid WebP")?;
            if webp.has_animation() {
                return Err("Animated WebP is not supported".into());
            }
        }
        ImageFormat::Jpeg | ImageFormat::Bmp => {}
        _ => return Err("Only PNG, JPEG, WebP and BMP still images are supported".into()),
    }
    let mut reader = ImageReader::with_format(BufReader::new(Cursor::new(&bytes)), format);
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
    Ok((image, before.size))
}

pub fn transform(
    path: &Path,
    options: Options,
    cancel: Cancel,
    progress: Progress,
) -> Result<ResultImage, String> {
    transform_with_watermark(path, options, None, cancel, progress)
}

pub fn transform_with_watermark(
    path: &Path,
    options: Options,
    watermark: Option<Watermark>,
    cancel: Cancel,
    progress: Progress,
) -> Result<ResultImage, String> {
    if options.max_side == 0
        || options.max_side > MAX_SIDE
        || !(1..=100).contains(&options.jpeg_quality)
    {
        return Err("Invalid maximum side or JPEG quality".into());
    }
    let (mut src, source_bytes) = decode_selected(path, &cancel)?;
    let source_dimensions = src.dimensions();
    cancel.check()?;
    progress.set(35);
    if src.width().max(src.height()) > options.max_side {
        src = src.resize(
            options.max_side,
            options.max_side,
            image::imageops::FilterType::Lanczos3,
        );
    }
    cancel.check()?;
    let watermark_applied = watermark.is_some();
    if let Some(mark) = watermark {
        if !(5..=100).contains(&mark.size_percent) || !(1..=100).contains(&mark.opacity_percent) {
            return Err("Watermark size must be 5–100%, opacity 1–100%".into());
        }
        let output = src.dimensions();
        let max = (output.0.min(output.1) * u32::from(mark.size_percent) / 100).max(1);
        let (mut logo, _) = decode_selected(&mark.path, &cancel)?;
        if logo.width().max(logo.height()) > max {
            logo = logo.resize(max, max, image::imageops::FilterType::Lanczos3);
        }
        let mut overlay = logo.to_rgba8();
        for pixel in overlay.pixels_mut() {
            pixel[3] = ((u16::from(pixel[3]) * u16::from(mark.opacity_percent) + 50) / 100) as u8;
        }
        cancel.check()?;
        let mut base = src.to_rgba8();
        let (x, y) = match mark.corner {
            Corner::TopLeft => (0, 0),
            Corner::TopRight => (output.0 - overlay.width(), 0),
            Corner::BottomLeft => (0, output.1 - overlay.height()),
            Corner::BottomRight => (output.0 - overlay.width(), output.1 - overlay.height()),
            Corner::Center => (
                (output.0 - overlay.width()) / 2,
                (output.1 - overlay.height()) / 2,
            ),
        };
        // Integer source-over blending: retain fully opaque pixels exactly.
        // The image crate's generic float blend can truncate 255 to 254.
        for (px, py, fg) in overlay.enumerate_pixels() {
            let bg = base.get_pixel_mut(x + px, y + py);
            let sa = u32::from(fg[3]);
            let da = u32::from(bg[3]);
            if sa == 0 {
                continue;
            }
            let alpha = sa * 255 + da * (255 - sa);
            for c in 0..3 {
                bg[c] =
                    ((u32::from(fg[c]) * sa * 255 + u32::from(bg[c]) * da * (255 - sa) + alpha / 2)
                        / alpha) as u8;
            }
            bg[3] = ((alpha + 127) / 255) as u8;
        }
        src = DynamicImage::ImageRgba8(base);
    }
    cancel.check()?;
    progress.set(65);
    let output_dimensions = src.dimensions();
    let mut bytes = Cursor::new(Vec::new());
    if matches!(options.format, OutputFormat::Jpeg | OutputFormat::Bmp) {
        let rgba = src.to_rgba8();
        let translucent = rgba.pixels().any(|p| p[3] < 255);
        if translucent && !options.white_matte {
            return Err(
                "Output would lose alpha. Choose PNG/WebP or explicitly permit a white matte."
                    .into(),
            );
        }
        let mut rgb = image::RgbImage::new(rgba.width(), rgba.height());
        for (x, y, p) in rgba.enumerate_pixels() {
            let a = u16::from(p[3]);
            let matte = |v: u8| ((u16::from(v) * a + 255 * (255 - a) + 127) / 255) as u8;
            rgb.put_pixel(x, y, image::Rgb([matte(p[0]), matte(p[1]), matte(p[2])]));
        }
        cancel.check()?;
        if matches!(options.format, OutputFormat::Jpeg) {
            image::codecs::jpeg::JpegEncoder::new_with_quality(&mut bytes, options.jpeg_quality)
                .encode_image(&rgb)
                .map_err(|_| "JPEG encode failed")?;
        } else {
            DynamicImage::ImageRgb8(rgb)
                .write_to(&mut bytes, ImageFormat::Bmp)
                .map_err(|_| "BMP encode failed")?;
        }
    } else {
        src.write_to(&mut bytes, options.format.format())
            .map_err(|_| "Image encode failed")?;
    }
    drop(src);
    cancel.check()?;
    let bytes = bytes.into_inner();
    if bytes.len() > MAX_OUTPUT_BYTES {
        return Err("Image exceeds the 128 MiB output limit".into());
    }
    // Thumbnail of actual encoded output, not a second approximation of the
    // input. Read our own bounded output with the same decoder budget.
    let thumbnail = image::load_from_memory_with_format(&bytes, options.format.format())
        .map_err(|_| "Could not verify encoded image")?
        .thumbnail(480, 320)
        .to_rgba8();
    let preview = (thumbnail.width(), thumbnail.height(), thumbnail.into_raw());
    progress.set(100);
    Ok(ResultImage {
        bytes,
        source_bytes,
        source_dimensions,
        output_dimensions,
        extension: options.format.extension(),
        preview,
        watermark_applied,
    })
}

/// Recognize only QR codes in explicitly selected images. Decode a bounded
/// grayscale scan, return raw payload as UTF-8 or hex, never visit a URL.
pub fn scan_qr(path: &Path, cancel: Cancel, progress: Progress) -> Result<String, String> {
    let (mut img, _) = decode_selected(path, &cancel)?;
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
    progress.set(45);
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
    progress.set(100);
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

/// Representative local color swatches; sample an area-bounded image and
/// ignore mostly-transparent pixels. Quantize nearby RGB values before sorting.
pub fn palette(path: &Path, cancel: Cancel, progress: Progress) -> Result<Vec<[u8; 3]>, String> {
    let (img, _) = decode_selected(path, &cancel)?;
    let pixels = img.thumbnail(256, 256).to_rgba8();
    let mut buckets = std::collections::BTreeMap::<[u8; 3], (u32, [u32; 3])>::new();
    for pixel in pixels.pixels() {
        if pixel[3] < 128 {
            continue;
        }
        let key = [pixel[0] / 32, pixel[1] / 32, pixel[2] / 32];
        let (count, sum) = buckets.entry(key).or_default();
        *count += 1;
        for i in 0..3 {
            sum[i] += u32::from(pixel[i]);
        }
    }
    cancel.check()?;
    let mut sorted: Vec<_> = buckets.into_iter().collect();
    sorted.sort_unstable_by(|a, b| b.1.0.cmp(&a.1.0).then_with(|| a.0.cmp(&b.0)));
    let output = sorted
        .into_iter()
        .take(8)
        .map(|(_, (count, sum))| sum.map(|v| ((v + count / 2) / count) as u8))
        .collect::<Vec<_>>();
    progress.set(100);
    if output.is_empty() {
        Err("No opaque colors found".into())
    } else {
        Ok(output)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    #[test]
    fn actual_format_dimensions_alpha_and_no_clobber() {
        let dir = tempfile::tempdir().unwrap();
        let input = dir.path().join("source.png");
        let image = image::RgbaImage::from_pixel(20, 10, image::Rgba([32, 90, 150, 80]));
        image.save(&input).unwrap();
        let original = fs::read(&input).unwrap();
        let mut opt = Options {
            format: OutputFormat::Png,
            max_side: 10,
            jpeg_quality: 80,
            white_matte: false,
        };
        let res = transform(&input, opt, Cancel::default(), Progress::default()).unwrap();
        assert_eq!(res.source_bytes, original.len() as u64);
        assert_eq!(res.source_dimensions, (20, 10));
        assert_eq!(res.output_dimensions, (10, 5));
        assert_eq!(res.extension, "png");
        assert_eq!(
            image::load_from_memory(&res.bytes)
                .unwrap()
                .to_rgba8()
                .get_pixel(0, 0)[3],
            80
        );
        opt.format = OutputFormat::Jpeg;
        assert!(transform(&input, opt, Cancel::default(), Progress::default()).is_err());
        opt.white_matte = true;
        let jpg = transform(&input, opt, Cancel::default(), Progress::default()).unwrap();
        assert_eq!(image::guess_format(&jpg.bytes).unwrap(), ImageFormat::Jpeg);
        assert!(files::export_new(&input, &jpg.bytes).is_err());
        assert_eq!(fs::read(&input).unwrap(), original);
        for format in [OutputFormat::WebP, OutputFormat::Bmp] {
            opt.format = format;
            let result = transform(&input, opt, Cancel::default(), Progress::default()).unwrap();
            assert_eq!(image::guess_format(&result.bytes).unwrap(), format.format());
        }
    }
    #[test]
    fn watermark_palette_and_independent_qr_decode() {
        let dir = tempfile::tempdir().unwrap();
        let input = dir.path().join("base.png");
        let mask = dir.path().join("mark.png");
        image::RgbaImage::from_pixel(64, 32, image::Rgba([0, 0, 255, 255]))
            .save(&input)
            .unwrap();
        image::RgbaImage::from_pixel(8, 8, image::Rgba([255, 0, 0, 255]))
            .save(&mask)
            .unwrap();
        let opts = Options {
            format: OutputFormat::Png,
            max_side: 64,
            jpeg_quality: 90,
            white_matte: false,
        };
        let output = transform_with_watermark(
            &input,
            opts,
            Some(Watermark {
                path: mask,
                size_percent: 50,
                opacity_percent: 50,
                corner: Corner::BottomRight,
            }),
            Cancel::default(),
            Progress::default(),
        )
        .unwrap();
        let pixels = image::load_from_memory(&output.bytes).unwrap().to_rgba8();
        assert_eq!(pixels.get_pixel(0, 0).0, [0, 0, 255, 255]);
        let p = pixels.get_pixel(63, 31);
        assert!(
            p[0] >= 125 && p[0] <= 130 && p[2] >= 125 && p[2] <= 130 && p[3] == 255,
            "actual pixel {:?}",
            p
        );
        assert_eq!(
            palette(&input, Cancel::default(), Progress::default()).unwrap(),
            vec![[0, 0, 255]]
        );
        let payloads = [
            "MooTool QR test",
            "你好 QR 🧪",
            "https://example.invalid/private",
        ];
        for (i, payload) in payloads.into_iter().enumerate() {
            let (side, rgba, _) = crate::core::developer::qr(payload).unwrap();
            let path = dir.path().join(format!("{i}.png"));
            image::RgbaImage::from_raw(side, side, rgba)
                .unwrap()
                .save(&path)
                .unwrap();
            let decoded = scan_qr(&path, Cancel::default(), Progress::default()).unwrap();
            assert!(decoded.contains(payload));
        }
        assert!(scan_qr(&input, Cancel::default(), Progress::default()).is_err());
    }
    #[test]
    fn animation_and_oversized_headers_are_refused() {
        use base64::Engine;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("animated.png");
        let bytes=base64::engine::general_purpose::STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACGFjVEwAAAACAAAAAPONk3AAAAAaZmNUTAAAAAAAAAABAAAAAQAAAAAAAAAAAAEACgAAWn8w0AAAAA1JREFUeJxj+M/A8B8ABQAB/4mZPR0AAAAaZmNUTAAAAAEAAAABAAAAAQAAAAAAAAAAAAEACgAAwQzaBAAAABFmZEFUAAAAAnicY2D4z/AfAAQBAf9i5+mcAAAAAElFTkSuQmCC").unwrap();
        fs::write(&path, bytes).unwrap();
        let error = decode_selected(&path, &Cancel::default()).unwrap_err();
        assert!(error.contains("Animated PNG"), "{error}");
        let path = dir.path().join("oversized.png");
        fs::write(&path,base64::engine::general_purpose::STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAIAEAAAABCAYAAACZiUteAAAACUlEQVR4nGMAAAABAAFe/335AAAAAElFTkSuQmCC").unwrap()).unwrap();
        assert!(decode_selected(&path, &Cancel::default()).is_err());
        // Construct a genuine two-frame lossless WebP from the application's
        // still-image encoder. Every frame holds the exact VP8L payload.
        let still = dir.path().join("still.webp");
        image::RgbaImage::from_pixel(2, 2, image::Rgba([31, 90, 140, 255]))
            .save(&still)
            .unwrap();
        let data = fs::read(&still).unwrap();
        assert_eq!(&data[12..16], b"VP8L");
        fn riff_chunk(out: &mut Vec<u8>, tag: &[u8; 4], payload: &[u8]) {
            out.extend_from_slice(tag);
            out.extend_from_slice(&(payload.len() as u32).to_le_bytes());
            out.extend_from_slice(payload);
            if !payload.len().is_multiple_of(2) {
                out.push(0);
            }
        }
        let mut webp = b"WEBP".to_vec();
        riff_chunk(&mut webp, b"VP8X", &[2, 0, 0, 0, 1, 0, 0, 1, 0, 0]);
        riff_chunk(&mut webp, b"ANIM", &[0; 6]);
        for _ in 0..2 {
            let mut frame = vec![0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 100, 0, 0, 0];
            frame.extend_from_slice(&data[12..]);
            riff_chunk(&mut webp, b"ANMF", &frame);
        }
        let mut encoded = b"RIFF".to_vec();
        encoded.extend_from_slice(&(webp.len() as u32).to_le_bytes());
        encoded.extend_from_slice(&webp);
        let path = dir.path().join("animated.webp");
        fs::write(&path, encoded).unwrap();
        let error = decode_selected(&path, &Cancel::default()).unwrap_err();
        assert!(error.contains("Animated WebP"), "{error}");
    }
    #[test]
    fn invalid_cancel_and_non_image_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("not.png");
        fs::write(&path, b"not an image").unwrap();
        let opts = Options {
            format: OutputFormat::Png,
            max_side: 128,
            jpeg_quality: 90,
            white_matte: false,
        };
        assert!(transform(&path, opts, Cancel::default(), Progress::default()).is_err());
        let cancel = Cancel::default();
        cancel.request();
        assert_eq!(
            transform(&path, opts, cancel, Progress::default())
                .err()
                .unwrap(),
            "Cancelled"
        );
    }
}
