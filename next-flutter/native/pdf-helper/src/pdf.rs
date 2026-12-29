//! Local image-stream compression, not a page rasterizer. Production UI must
//! invoke an isolated worker with aggregate resource limits, never parse an
//! untrusted document on the GUI thread. Unsupported streams remain untouched.
use super::{
    files,
    task::{Cancel, Progress},
};
use image::{ExtendedColorType, ImageEncoder};
use lopdf::{Dictionary, Document, LoadOptions, Object, ObjectId, Stream};
use std::{
    collections::{BTreeMap, BTreeSet},
    io::{Read, Write},
    path::Path,
};

pub(super) const MAX_PDF: usize = 50 * 1024 * 1024;
const MAX_OBJECTS: usize = 80_000;
const MAX_IMAGE_PIXELS: usize = 8_000_000;
const MAX_TOTAL_PIXELS: usize = 20_000_000;
const MAX_PAGES: usize = 500;

pub struct PdfResult {
    pub data: Vec<u8>,
    pub original_size: usize,
    pub pages: usize,
    pub quality: Option<u8>,
    pub dpi: Option<u16>,
    pub resized_images: usize,
    pub attempts: usize,
    pub optimized_images: usize,
    pub target: Option<usize>,
}
impl PdfResult {
    pub fn reached_target(&self) -> bool {
        self.target.is_some_and(|target| self.data.len() <= target)
    }
}

pub fn read_selected(path: &Path, cancel: &Cancel) -> Result<Vec<u8>, String> {
    let path = files::selected_path(path)?;
    let mut file = files::open_regular(&path)?;
    let before = files::identity(&file)?;
    if before.size == 0 || before.size > MAX_PDF as u64 {
        return Err("PDF must be a regular file up to 50 MiB".into());
    }
    let mut bytes = Vec::with_capacity(before.size as usize);
    let mut buf = [0u8; 65536];
    loop {
        cancel.check()?;
        let read = file.read(&mut buf).map_err(|_| "PDF read failed")?;
        if read == 0 {
            break;
        }
        if bytes.len() + read > before.size as usize {
            return Err("PDF changed while reading".into());
        }
        bytes.extend_from_slice(&buf[..read]);
    }
    if bytes.len() != before.size as usize || files::identity(&file)? != before {
        return Err("PDF changed while reading".into());
    }
    Ok(bytes)
}
pub(super) fn load(data: &[u8]) -> Result<Document, String> {
    if data.len() > MAX_PDF || !data.starts_with(b"%PDF-") {
        return Err("Invalid PDF or exceeds 50 MiB".into());
    }
    let doc = Document::load_mem_with_options(
        data,
        LoadOptions {
            strict: true,
            max_decompressed_size: Some(32 * 1024 * 1024),
            ..Default::default()
        },
    )
    .map_err(|_| "Invalid, encrypted or unsupported PDF structure")?;
    if doc.is_encrypted() || doc.was_encrypted() || doc.trailer.has(b"Encrypt") {
        return Err("Encrypted or restricted PDFs are not eligible".into());
    }
    if doc.objects.len() > MAX_OBJECTS
        || doc.max_id > 500_000
        || !(1..=MAX_PAGES).contains(&doc.get_pages().len())
    {
        return Err("PDF structure exceeds limits".into());
    }
    Ok(doc)
}
fn name<'a>(dict: &'a Dictionary, key: &[u8]) -> Option<&'a [u8]> {
    dict.get(key).ok()?.as_name().ok()
}
fn int(dict: &Dictionary, key: &[u8]) -> Option<usize> {
    usize::try_from(dict.get(key).ok()?.as_i64().ok()?).ok()
}
pub(super) fn inspect(doc: &Document) -> Result<(BTreeSet<ObjectId>, bool), String> {
    let mut queue: Vec<(&Object, usize)> = doc.objects.values().map(|o| (o, 0)).collect();
    let mut masks = BTreeSet::new();
    let mut safe_color = true;
    let mut visited = 0usize;
    if doc
        .catalog()
        .map_err(|_| "Missing PDF catalog")?
        .has(b"Perms")
    {
        return Err("Signed PDF is not eligible".into());
    }
    while let Some((obj, depth)) = queue.pop() {
        visited += 1;
        if visited > 600_000 || depth > 64 {
            return Err("PDF object graph exceeds limits".into());
        }
        let dict = match obj {
            Object::Dictionary(d) => Some(d),
            Object::Stream(s) => Some(&s.dict),
            Object::Array(items) => {
                queue.extend(items.iter().map(|v| (v, depth + 1)));
                None
            }
            _ => None,
        };
        if let Some(d) = dict {
            if d.has(b"ByteRange")
                || name(d, b"Type") == Some(b"Sig")
                || name(d, b"FT") == Some(b"Sig")
                || d.has(b"DocMDP")
            {
                return Err("Signed PDF is not eligible".into());
            }
            if d.has(b"DefaultRGB") || d.has(b"DefaultGray") || d.has(b"OutputIntents") {
                safe_color = false;
            }
            for key in [b"SMask".as_slice(), b"Mask".as_slice()] {
                if let Ok(v) = d.get(key) {
                    if let Ok(id) = v.as_reference() {
                        masks.insert(id);
                    } else if matches!(v, Object::Dictionary(_)) {
                        safe_color = false;
                    }
                }
            }
            queue.extend(d.iter().map(|(_, v)| (v, depth + 1)));
        }
    }
    Ok((masks, safe_color))
}
struct SourceImage {
    id: ObjectId,
    dict: Dictionary,
    original_length: usize,
    w: u32,
    h: u32,
    pixels: Vec<u8>,
}
fn rgb_jpeg(bytes: &[u8], w: usize, h: usize) -> Option<Vec<u8>> {
    if bytes.windows(11).any(|part| part == b"ICC_PROFILE") || !bytes.starts_with(&[0xff, 0xd8]) {
        return None;
    }
    let mut i = 2;
    let mut dimensions = false;
    while i < bytes.len() {
        if bytes[i] != 0xff {
            return None;
        }
        while i < bytes.len() && bytes[i] == 0xff {
            i += 1;
        }
        let marker = *bytes.get(i)?;
        i += 1;
        if marker == 0xda {
            break;
        }
        if marker == 0xd9 || marker == 0x00 {
            return None;
        }
        let len = u16::from_be_bytes([*bytes.get(i)?, *bytes.get(i + 1)?]) as usize;
        if len < 2 || i.checked_add(len)? > bytes.len() {
            return None;
        }
        if matches!(marker, 0xc0..=0xc2) {
            if len < 8 || bytes[i + 2] != 8 || bytes[i + 7] != 3 {
                return None;
            }
            let dh = u16::from_be_bytes([bytes[i + 3], bytes[i + 4]]) as usize;
            let dw = u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]) as usize;
            if dw != w || dh != h {
                return None;
            }
            dimensions = true;
        }
        i += len;
    }
    if !dimensions {
        return None;
    }
    use image::ImageDecoder;
    let mut decoder = image::codecs::jpeg::JpegDecoder::new(std::io::Cursor::new(bytes)).ok()?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(w as u32);
    limits.max_image_height = Some(h as u32);
    limits.max_alloc = Some(48 * 1024 * 1024);
    decoder.set_limits(limits).ok()?;
    if decoder.dimensions() != (w as u32, h as u32)
        || decoder.color_type() != image::ColorType::Rgb8
    {
        return None;
    }
    let mut pixels = vec![0; w * h * 3];
    decoder.read_image(&mut pixels).ok()?;
    Some(pixels)
}
fn collect(
    doc: &Document,
    masks: &BTreeSet<ObjectId>,
    safe_color: bool,
    cancel: &Cancel,
) -> Result<Vec<SourceImage>, String> {
    if !safe_color {
        return Ok(vec![]);
    }
    let allowed = [
        b"Type".as_slice(),
        b"Subtype",
        b"Width",
        b"Height",
        b"ColorSpace",
        b"BitsPerComponent",
        b"Filter",
        b"Length",
        b"Interpolate",
        b"Name",
        b"Intent",
    ];
    let mut total = 0;
    let mut images = vec![];
    for (&id, obj) in &doc.objects {
        cancel.check()?;
        let Object::Stream(s) = obj else { continue };
        let d = &s.dict;
        if name(d, b"Subtype") != Some(b"Image")
            || name(d, b"ColorSpace") != Some(b"DeviceRGB")
            || int(d, b"BitsPerComponent") != Some(8)
            || masks.contains(&id)
            || d.iter().any(|(k, _)| !allowed.contains(&k.as_slice()))
        {
            continue;
        }
        let (Some(w), Some(h)) = (int(d, b"Width"), int(d, b"Height")) else {
            continue;
        };
        let Some(n) = w.checked_mul(h) else { continue };
        if n == 0 || w > 8192 || h > 8192 || n > MAX_IMAGE_PIXELS || total + n > MAX_TOTAL_PIXELS {
            continue;
        }
        let pixels = match name(d, b"Filter") {
            None if !d.has(b"Filter") => s.content.clone(),
            Some(b"FlateDecode") => match s.decompressed_content_with_limit(n * 3) {
                Ok(v) => v,
                Err(_) => continue,
            },
            Some(b"DCTDecode") => match rgb_jpeg(&s.content, w, h) {
                Some(v) => v,
                None => continue,
            },
            _ => continue,
        };
        if pixels.len() != n * 3 {
            continue;
        }
        total += n;
        images.push(SourceImage {
            id,
            dict: d.clone(),
            original_length: s.content.len(),
            w: w as u32,
            h: h as u32,
            pixels,
        });
    }
    Ok(images)
}
struct Budget(Vec<u8>);
impl Write for Budget {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        if self.0.len() + buf.len() > MAX_PDF {
            return Err(std::io::Error::other("PDF output exceeds limit"));
        }
        self.0.extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}
fn generated(obj: &Object) -> bool {
    obj.type_name()
        .is_ok_and(|x| matches!(x, b"ObjStm" | b"XRef" | b"Linearized"))
}
fn same(first: &Object, second: &Object) -> bool {
    match (first, second) {
        (Object::Stream(a), Object::Stream(b)) => {
            let mut ad = a.dict.clone();
            let mut bd = b.dict.clone();
            ad.remove(b"Length");
            bd.remove(b"Length");
            ad == bd && a.content == b.content
        }
        _ => first == second,
    }
}
fn checked_candidate(
    original: &Document,
    candidate: &Document,
    edited: &BTreeMap<ObjectId, Object>,
) -> bool {
    if original.get_pages() != candidate.get_pages()
        || original.trailer.get(b"Root").ok() != candidate.trailer.get(b"Root").ok()
        || original.trailer.get(b"Info").ok() != candidate.trailer.get(b"Info").ok()
    {
        return false;
    }
    original.objects.iter().all(|(id, object)| {
        generated(object)
            || candidate
                .objects
                .get(id)
                .is_some_and(|other| same(edited.get(id).unwrap_or(object), other))
    })
}
pub fn compress(
    source: &[u8],
    quality: u8,
    dpi: Option<u16>,
    target: Option<usize>,
    cancel: Cancel,
    progress: Progress,
) -> Result<PdfResult, String> {
    if !(1..=100).contains(&quality)
        || dpi.is_some_and(|v| !(72..=600).contains(&v))
        || target.is_some_and(|n| n == 0 || n > MAX_PDF)
    {
        return Err("Invalid quality or target size".into());
    }
    cancel.check()?;
    let doc = load(source)?;
    let (masks, safe_color) = inspect(&doc)?;
    let mut result = PdfResult {
        data: source.to_vec(),
        original_size: source.len(),
        pages: doc.get_pages().len(),
        quality: None,
        dpi: None,
        resized_images: 0,
        attempts: 0,
        optimized_images: 0,
        target,
    };
    if result.reached_target() {
        return Ok(result);
    }
    let images = collect(&doc, &masks, safe_color, &cancel)?;
    let placements = super::pdf_placement::analyze(&doc);
    let profiles = if target.is_some() {
        vec![
            (95, Some(300)),
            (90, Some(240)),
            (80, Some(180)),
            (65, Some(144)),
            (45, Some(100)),
            (30, Some(72)),
        ]
    } else {
        vec![(quality, dpi)]
    };
    for (index, (q, profile_dpi)) in profiles.iter().enumerate() {
        cancel.check()?;
        let mut candidate = doc.clone();
        let mut edited = BTreeMap::new();
        let mut resized = 0;
        for image in &images {
            cancel.check()?;
            let mut scaled = None;
            if let Some(dpi) = profile_dpi
                && let Some((pw, ph)) = placements.as_ref().and_then(|p| p.get(&image.id))
            {
                let ratio = (pw * f64::from(*dpi) / 72. / f64::from(image.w))
                    .max(ph * f64::from(*dpi) / 72. / f64::from(image.h))
                    .min(1.);
                let (nw, nh) = (
                    ((f64::from(image.w) * ratio).ceil() as u32).max(1),
                    ((f64::from(image.h) * ratio).ceil() as u32).max(1),
                );
                if nw < image.w
                    && nh < image.h
                    && let Some(rgb) =
                        image::RgbImage::from_raw(image.w, image.h, image.pixels.clone())
                {
                    scaled = Some(image::imageops::resize(
                        &rgb,
                        nw,
                        nh,
                        image::imageops::FilterType::Lanczos3,
                    ));
                }
            }
            let (w, h, pixels) = scaled
                .as_ref()
                .map_or((image.w, image.h, image.pixels.as_slice()), |v| {
                    (v.width(), v.height(), v.as_raw().as_slice())
                });
            let mut jpeg = vec![];
            if image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, *q)
                .write_image(pixels, w, h, ExtendedColorType::Rgb8)
                .is_err()
            {
                continue;
            }
            if jpeg.len() + 32 >= image.original_length {
                continue;
            }
            let mut dict = image.dict.clone();
            dict.set("Filter", Object::Name(b"DCTDecode".to_vec()));
            dict.set("Width", i64::from(w));
            dict.set("Height", i64::from(h));
            if scaled.is_some() {
                resized += 1;
            }
            let changed = Object::Stream(Stream::new(dict, jpeg));
            candidate.objects.insert(image.id, changed.clone());
            edited.insert(image.id, changed);
        }
        result.attempts += 1;
        let mut budget = Budget(vec![]);
        if candidate.save_to(&mut budget).is_ok()
            && budget.0.len() < result.data.len()
            && let Ok(parsed) = load(&budget.0)
            && checked_candidate(&doc, &parsed, &edited)
        {
            result.data = budget.0;
            result.quality = (!edited.is_empty()).then_some(*q);
            result.optimized_images = edited.len();
            result.resized_images = resized;
            result.dpi = if resized > 0 { *profile_dpi } else { None };
            if result.reached_target() {
                break;
            }
        }
        progress.set((index + 1) * 100 / profiles.len());
        if images.is_empty() {
            break;
        }
    }
    cancel.check()?;
    progress.set(100);
    Ok(result)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use lopdf::{
        content::{Content, Operation},
        dictionary,
    };
    pub(crate) fn fixture() -> Vec<u8> {
        let mut doc = Document::with_version("1.5");
        let pages = doc.new_object_id();
        let mut seed = 12345u32;
        let bytes = (0..750 * 500 * 3)
            .map(|_| {
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                (seed >> 24) as u8
            })
            .collect();
        let mut picture = Stream::new(
            dictionary! {"Type"=>"XObject","Subtype"=>"Image","Width"=>750,"Height"=>500,"BitsPerComponent"=>8,"ColorSpace"=>"DeviceRGB"},
            bytes,
        );
        picture.compress().unwrap();
        let image = doc.add_object(picture);
        let font =
            doc.add_object(dictionary! {"Type"=>"Font","Subtype"=>"Type1","BaseFont"=>"Helvetica"});
        let content = Content {
            operations: vec![
                Operation::new("BT", vec![]),
                Operation::new("Tf", vec!["F1".into(), 20.into()]),
                Operation::new("Td", vec![30.into(), 700.into()]),
                Operation::new(
                    "Tj",
                    vec![Object::string_literal("Synthetic selectable text")],
                ),
                Operation::new("ET", vec![]),
                Operation::new("re", vec![30.into(), 50.into(), 100.into(), 40.into()]),
                Operation::new("S", vec![]),
                Operation::new("q", vec![]),
                Operation::new(
                    "cm",
                    vec![
                        500.into(),
                        0.into(),
                        0.into(),
                        350.into(),
                        30.into(),
                        200.into(),
                    ],
                ),
                Operation::new("Do", vec!["Im1".into()]),
                Operation::new("Q", vec![]),
            ],
        }
        .encode()
        .unwrap();
        let contents = doc.add_object(Stream::new(dictionary! {}, content));
        let page=doc.add_object(dictionary!{"Type"=>"Page","Parent"=>pages,"MediaBox"=>vec![0.into(),0.into(),612.into(),792.into()],"Contents"=>contents,"Resources"=>dictionary!{"XObject"=>dictionary!{"Im1"=>image},"Font"=>dictionary!{"F1"=>font}}});
        doc.objects.insert(
            pages,
            dictionary! {"Type"=>"Pages","Kids"=>vec![page.into()],"Count"=>1}.into(),
        );
        let catalog = doc.add_object(dictionary! {"Type"=>"Catalog","Pages"=>pages});
        doc.trailer.set("Root", catalog);
        let mut out = vec![];
        doc.save_to(&mut out).unwrap();
        out
    }
    #[test]
    fn dpi_only_for_proven_page_placement_and_preserves_special_images() {
        let source = fixture();
        let doc = load(&source).unwrap();
        let placement = super::super::pdf_placement::analyze(&doc).unwrap();
        let (&id, &size) = placement.iter().next().unwrap();
        assert_eq!(size, (500.0, 350.0));
        let low = compress(
            &source,
            80,
            Some(72),
            None,
            Cancel::default(),
            Progress::default(),
        )
        .unwrap();
        assert!(low.data.len() < source.len());
        assert_eq!(low.dpi, Some(72));
        assert_eq!(low.resized_images, 1);
        let out = load(&low.data).unwrap();
        let img = out.get_object(id).unwrap().as_stream().unwrap();
        assert_eq!(int(&img.dict, b"Width"), Some(525));
        assert_eq!(int(&img.dict, b"Height"), Some(350));
        // A document with annotation appearances is never safely downsized.
        let mut annotated = load(&source).unwrap();
        let page = *annotated.get_pages().values().next().unwrap();
        annotated
            .get_dictionary_mut(page)
            .unwrap()
            .set("Annots", Object::Array(vec![]));
        let mut bytes = vec![];
        annotated.save_to(&mut bytes).unwrap();
        let result = compress(
            &bytes,
            80,
            Some(72),
            None,
            Cancel::default(),
            Progress::default(),
        )
        .unwrap();
        assert_eq!(result.resized_images, 0);
        assert_eq!(result.dpi, None);
        // Recompress an already encoded direct RGB JPEG when no embedded ICC.
        let again = compress(
            &low.data,
            25,
            None,
            None,
            Cancel::default(),
            Progress::default(),
        )
        .unwrap();
        assert!(again.data.len() < low.data.len());
        assert_eq!(again.optimized_images, 1);
        // Recognizable signatures never get rewritten.
        let mut signed = load(&source).unwrap();
        let root = signed.trailer.get(b"Root").unwrap().as_reference().unwrap();
        signed
            .get_dictionary_mut(root)
            .unwrap()
            .set("ByteRange", Object::Array(vec![0.into(), 100.into()]));
        let mut signed_bytes = vec![];
        signed.save_to(&mut signed_bytes).unwrap();
        assert!(
            compress(
                &signed_bytes,
                80,
                None,
                None,
                Cancel::default(),
                Progress::default()
            )
            .is_err()
        );
    }
    #[test]
    fn actual_compression_preserves_text_and_vector_objects() {
        let input = fixture();
        let target = input.len() / 2;
        let result = compress(
            &input,
            90,
            None,
            Some(target),
            Cancel::default(),
            Progress::default(),
        )
        .unwrap();
        assert!(
            result.reached_target(),
            "size {} vs {}",
            result.data.len(),
            target
        );
        assert_eq!(result.optimized_images, 1);
        assert_eq!(result.original_size, input.len());
        assert_eq!(result.pages, 1);
        assert!(result.quality.is_some());
        let a = load(&input).unwrap();
        let b = load(&result.data).unwrap();
        let before = a.get_page_content(*a.get_pages().get(&1).unwrap());
        let after = b.get_page_content(*b.get_pages().get(&1).unwrap());
        assert_eq!(before, after);
        assert!(String::from_utf8_lossy(&after).contains("Synthetic selectable text"));
        assert!(String::from_utf8_lossy(&after).contains(" re"));
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("input.pdf");
        std::fs::write(&file, &input).unwrap();
        assert_eq!(read_selected(&file, &Cancel::default()).unwrap(), input);
        assert!(files::export_new(&file, &result.data).is_err());
        let impossible = compress(
            &input,
            80,
            None,
            Some(1),
            Cancel::default(),
            Progress::default(),
        )
        .unwrap();
        assert!(!impossible.reached_target());
        assert!(impossible.data.len() <= input.len());
        println!(
            "PDF synthetic {} -> {} target {}",
            input.len(),
            result.data.len(),
            target
        );
    }
}
