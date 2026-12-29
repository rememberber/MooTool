//! Conservative local page assembly. Copies original stream bytes and resources,
//! resolves page inheritance, rejects document features that cannot be remapped.
use super::{
    pdf::{self, MAX_PDF, PdfResult},
    task::{Cancel, Progress},
};
use lopdf::{Dictionary, Document, Object, ObjectId, dictionary};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet, VecDeque},
    io::{self, Write},
};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Selection {
    pub bytes: usize,
    // Empty means every page. Otherwise explicitly ordered 1-based ranges.
    pub ranges: String,
}
fn requested_pages(text: &str, count: usize) -> Result<Vec<usize>, String> {
    if text.trim().is_empty() {
        return Ok((1..=count).collect());
    }
    if text.trim().eq_ignore_ascii_case("odd") || text.trim().eq_ignore_ascii_case("even") {
        let odd = text.trim().eq_ignore_ascii_case("odd");
        let pages = (1..=count)
            .filter(|page| (*page % 2 == 1) == odd)
            .collect::<Vec<_>>();
        return if pages.is_empty() {
            Err("No pages selected".into())
        } else {
            Ok(pages)
        };
    }
    let mut order = Vec::new();
    let mut seen = BTreeSet::new();
    for part in text.split(',') {
        let (a, b) = part
            .trim()
            .split_once('-')
            .unwrap_or((part.trim(), part.trim()));
        let (a, b) = (
            a.trim()
                .parse::<usize>()
                .map_err(|_| "Invalid page range")?,
            b.trim()
                .parse::<usize>()
                .map_err(|_| "Invalid page range")?,
        );
        if a == 0 || b == 0 || a > count || b > count {
            return Err("Page range is outside source".into());
        }
        let span = a.abs_diff(b) + 1;
        if order.len() + span > 500 {
            return Err("Page selection exceeds 500 pages".into());
        }
        for i in 0..span {
            let page = if a <= b { a + i } else { a - i };
            if !seen.insert(page) {
                return Err("Repeated pages are not supported; select each page once".into());
            }
            order.push(page);
        }
    }
    Ok(order)
}
fn only(dict: &Dictionary, keys: &[&[u8]]) -> bool {
    dict.iter().all(|(k, _)| keys.contains(&k.as_slice()))
}
fn flat_page(doc: &Document, id: ObjectId) -> Result<Dictionary, String> {
    let mut page = doc
        .get_dictionary(id)
        .map_err(|_| "Invalid page object")?
        .clone();
    if !only(
        &page,
        &[
            b"Type",
            b"Parent",
            b"Resources",
            b"MediaBox",
            b"CropBox",
            b"Rotate",
            b"Contents",
            b"BleedBox",
            b"TrimBox",
            b"ArtBox",
            b"Group",
            b"UserUnit",
        ],
    ) {
        return Err("Page has annotations or unsupported document features".into());
    }
    let mut parent = page.get(b"Parent").ok().and_then(|v| v.as_reference().ok());
    if parent.is_none() {
        return Err("Missing page parent".into());
    }
    let mut visited = BTreeSet::new();
    while let Some(id) = parent {
        if !visited.insert(id) || visited.len() > 64 {
            return Err("Invalid page ancestry".into());
        }
        let d = doc
            .get_dictionary(id)
            .map_err(|_| "Invalid page ancestry")?;
        if !only(
            d,
            &[
                b"Type",
                b"Parent",
                b"Kids",
                b"Count",
                b"Resources",
                b"MediaBox",
                b"CropBox",
                b"Rotate",
            ],
        ) || d.get(b"Type").and_then(Object::as_name).ok() != Some(b"Pages")
        {
            return Err("Unsupported page-tree attributes".into());
        }
        for k in [b"Resources".as_slice(), b"MediaBox", b"CropBox", b"Rotate"] {
            if !page.has(k)
                && let Ok(v) = d.get(k)
            {
                page.set(k.to_vec(), v.clone());
            }
        }
        parent = d
            .get(b"Parent")
            .ok()
            .map(|o| o.as_reference().map_err(|_| "Invalid parent"))
            .transpose()?;
    }
    if !page.has(b"MediaBox") {
        return Err("Page has no media box".into());
    }
    if !page.has(b"Resources") {
        page.set("Resources", Dictionary::new());
    }
    page.remove(b"Parent");
    Ok(page)
}
fn remap_obj(
    o: &mut Object,
    doc: &Document,
    output: &mut Document,
    map: &mut BTreeMap<ObjectId, ObjectId>,
    pending: &mut VecDeque<ObjectId>,
    depth: usize,
    visits: &mut usize,
) -> Result<(), String> {
    *visits += 1;
    if depth > 64 || *visits > 600_000 {
        return Err("Page resource graph exceeds limits".into());
    }
    match o {
        Object::Reference(id) => {
            let old = *id;
            if !doc.objects.contains_key(&old) {
                return Err("Missing referenced PDF object".into());
            }
            let new = *map.entry(old).or_insert_with(|| {
                pending.push_back(old);
                output.new_object_id()
            });
            *id = new;
        }
        Object::Array(a) => {
            for item in a {
                remap_obj(item, doc, output, map, pending, depth + 1, visits)?;
            }
        }
        Object::Dictionary(d) => remap_dict(d, doc, output, map, pending, depth + 1, visits)?,
        Object::Stream(s) => {
            if s.dict.has(b"F") || s.dict.has(b"FFilter") || s.dict.has(b"FDecodeParms") {
                return Err("External PDF streams are not supported".into());
            }
            s.dict.set("Length", s.content.len() as i64);
            remap_dict(&mut s.dict, doc, output, map, pending, depth + 1, visits)?;
        }
        _ => {}
    }
    Ok(())
}
fn remap_dict(
    d: &mut Dictionary,
    doc: &Document,
    output: &mut Document,
    map: &mut BTreeMap<ObjectId, ObjectId>,
    pending: &mut VecDeque<ObjectId>,
    depth: usize,
    visits: &mut usize,
) -> Result<(), String> {
    let kind = d.get(b"Type").and_then(Object::as_name).ok();
    if matches!(
        kind,
        Some(
            b"Page"
                | b"Pages"
                | b"Catalog"
                | b"Annot"
                | b"Action"
                | b"Filespec"
                | b"EmbeddedFile"
                | b"Sig"
        )
    ) || [
        b"AA".as_slice(),
        b"OpenAction",
        b"JavaScript",
        b"JS",
        b"Launch",
        b"EmbeddedFiles",
        b"RichMedia",
        b"AcroForm",
        b"StructParent",
        b"StructParents",
        b"OC",
        b"Ref",
    ]
    .iter()
    .any(|k| d.has(k))
    {
        return Err("Interactive, linked or tagged document features are not supported".into());
    }
    for (_, v) in d.iter_mut() {
        remap_obj(v, doc, output, map, pending, depth + 1, visits)?;
    }
    Ok(())
}
struct Budget(Vec<u8>);
impl Write for Budget {
    fn write(&mut self, b: &[u8]) -> io::Result<usize> {
        if b.len() > MAX_PDF - self.0.len() {
            return Err(io::Error::other("PDF output exceeds 50 MiB"));
        }
        self.0.extend_from_slice(b);
        Ok(b.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}
pub fn organize(
    body: &[u8],
    sources: &[Selection],
    cancel: Cancel,
    progress: Progress,
) -> Result<PdfResult, String> {
    if sources.is_empty() || sources.len() > 20 || body.len() > MAX_PDF {
        return Err("Select 1–20 PDFs totaling at most 50 MiB".into());
    }
    let mut offset = 0usize;
    let mut output = Document::with_version("1.7");
    let pages_root = output.new_object_id();
    let mut pages = Vec::new();
    let mut visits = 0;
    let mut total_pages = 0;
    let mut source_objects = 0;
    for (index, selection) in sources.iter().enumerate() {
        cancel.check()?;
        let end = offset
            .checked_add(selection.bytes)
            .filter(|e| *e <= body.len())
            .ok_or("Invalid PDF source length")?;
        let doc = pdf::load(&body[offset..end])?;
        offset = end;
        pdf::inspect(&doc)?;
        if !matches!(
            doc.version.as_str(),
            "1.0" | "1.1" | "1.2" | "1.3" | "1.4" | "1.5" | "1.6" | "1.7"
        ) {
            return Err("Unsupported PDF version for organization".into());
        }
        if let Ok(version) = doc
            .catalog()
            .map_err(|_| "Missing catalog")?
            .get(b"Version")
            && !matches!(
                version.as_name().ok(),
                Some(b"1.0" | b"1.1" | b"1.2" | b"1.3" | b"1.4" | b"1.5" | b"1.6" | b"1.7")
            )
        {
            return Err("Unsupported PDF catalog version".into());
        }
        source_objects += doc.objects.len();
        if source_objects > 80_000 {
            return Err("Total PDF objects exceed limit".into());
        }
        if !only(
            doc.catalog().map_err(|_| "Missing catalog")?,
            &[b"Type", b"Pages", b"Version"],
        ) {
            return Err("PDF contains bookmarks, forms, attachments, or other unsupported document-level features".into());
        }
        let source_pages = doc.get_pages().into_values().collect::<Vec<_>>();
        total_pages += source_pages.len();
        if total_pages > 500 {
            return Err("Source documents exceed 500 total pages".into());
        }
        let order = requested_pages(&selection.ranges, source_pages.len())?;
        if pages.len() + order.len() > 500 {
            return Err("Result exceeds 500 pages".into());
        }
        let mut map = BTreeMap::new();
        let mut pending = VecDeque::new();
        for number in order {
            let mut page = flat_page(&doc, source_pages[number - 1])?;
            // Remap all resources but not the page's own Type marker or Parent.
            for (_, value) in page.iter_mut() {
                remap_obj(
                    value,
                    &doc,
                    &mut output,
                    &mut map,
                    &mut pending,
                    0,
                    &mut visits,
                )?;
            }
            page.set("Parent", pages_root);
            pages.push(output.add_object(page));
        }
        while let Some(old) = pending.pop_front() {
            cancel.check()?;
            let mut value = doc
                .objects
                .get(&old)
                .ok_or("Missing resource object")?
                .clone();
            remap_obj(
                &mut value,
                &doc,
                &mut output,
                &mut map,
                &mut pending,
                0,
                &mut visits,
            )?;
            output.objects.insert(map[&old], value);
        }
        progress.set((index + 1) * 80 / sources.len());
    }
    if offset != body.len() || pages.is_empty() {
        return Err("Incomplete PDF selection".into());
    }
    output.objects.insert(pages_root,dictionary!{"Type"=>"Pages","Count"=>pages.len() as i64,"Kids"=>pages.iter().copied().map(Object::Reference).collect::<Vec<_>>()}.into());
    let root = output.add_object(dictionary! {"Type"=>"Catalog","Pages"=>pages_root});
    output.trailer.set("Root", root);
    let mut data = Budget(Vec::new());
    output
        .save_to(&mut data)
        .map_err(|_| "PDF output could not be serialized within limits")?;
    let checked = pdf::load(&data.0)?;
    if checked.get_pages().into_values().collect::<Vec<_>>() != pages {
        return Err("PDF page ordering verification failed".into());
    }
    // Verify all copied resource/page objects, allowing stream Length normalization.
    for (id, before) in &output.objects {
        if let Ok(dict) = before.as_dict()
            && matches!(
                dict.get(b"Type").and_then(Object::as_name).ok(),
                Some(b"XRef")
            )
        {
            continue;
        }
        let after = checked.objects.get(id).ok_or("Missing generated object")?;
        match (before, after) {
            (Object::Stream(a), Object::Stream(b)) => {
                let (mut ad, mut bd) = (a.dict.clone(), b.dict.clone());
                ad.remove(b"Length");
                bd.remove(b"Length");
                if ad != bd || a.content != b.content {
                    return Err("PDF stream verification failed".into());
                }
            }
            _ if before != after => return Err("PDF object verification failed".into()),
            _ => {}
        }
    }
    progress.set(100);
    Ok(PdfResult {
        data: data.0,
        original_size: body.len(),
        pages: pages.len(),
        quality: None,
        dpi: None,
        resized_images: 0,
        attempts: 0,
        optimized_images: 0,
        target: None,
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    #[test]
    fn odd_even_selection_is_explicit() {
        assert_eq!(requested_pages("odd", 5).unwrap(), vec![1, 3, 5]);
        assert_eq!(requested_pages("even", 5).unwrap(), vec![2, 4]);
        assert!(requested_pages("even", 1).is_err());
    }
    use lopdf::Stream;
    pub(crate) fn fixture(labels: &[&str], width: i64) -> Vec<u8> {
        let mut doc = Document::with_version("1.5");
        let root = doc.new_object_id();
        let font =
            doc.add_object(dictionary! {"Type"=>"Font","Subtype"=>"Type1","BaseFont"=>"Helvetica"});
        let mut children = Vec::new();
        for label in labels {
            let stream = doc.add_object(Stream::new(
                Dictionary::new(),
                format!("BT /F1 16 Tf 20 20 Td ({label}) Tj ET\n10 10 15 15 re S").into_bytes(),
            ));
            children.push(Object::Reference(doc.add_object(
                dictionary! {"Type"=>"Page","Parent"=>root,"Contents"=>stream},
            )));
        }
        doc.objects.insert(root,dictionary!{"Type"=>"Pages","Count"=>labels.len() as i64,"Kids"=>children,
            "MediaBox"=>vec![0.into(),0.into(),width.into(),792.into()],"Rotate"=>90,"Resources"=>dictionary!{"Font"=>dictionary!{"F1"=>font}}}.into());
        let catalog = doc.add_object(dictionary! {"Type"=>"Catalog","Pages"=>root});
        doc.trailer.set("Root", catalog);
        let mut bytes = Vec::new();
        doc.save_to(&mut bytes).unwrap();
        bytes
    }
    pub(crate) fn verify(bytes: &[u8], labels: &[&str], widths: &[i64]) {
        let doc = pdf::load(bytes).unwrap();
        for ((id, label), width) in doc.get_pages().into_values().zip(labels).zip(widths) {
            let content = doc.get_page_content(id);
            assert!(String::from_utf8_lossy(&content).contains(label));
            assert!(String::from_utf8_lossy(&content).contains("re S"));
            let d = doc.get_dictionary(id).unwrap();
            assert_eq!(
                d.get(b"MediaBox").unwrap().as_array().unwrap()[2]
                    .as_i64()
                    .unwrap(),
                *width
            );
            assert_eq!(d.get(b"Rotate").unwrap().as_i64().unwrap(), 90);
            let fonts = d
                .get(b"Resources")
                .unwrap()
                .as_dict()
                .unwrap()
                .get(b"Font")
                .unwrap()
                .as_dict()
                .unwrap();
            let font = doc
                .get_dictionary(fonts.get(b"F1").unwrap().as_reference().unwrap())
                .unwrap();
            assert_eq!(
                font.get(b"BaseFont").unwrap().as_name().unwrap(),
                b"Helvetica"
            );
        }
    }
    #[test]
    fn ordering_inherited_resources_and_rejection() {
        let a = fixture(&["first", "second"], 612);
        let b = fixture(&["third", "fourth"], 420);
        let mut source = a.clone();
        source.extend_from_slice(&b);
        let selections = vec![
            Selection {
                bytes: a.len(),
                ranges: "2-1".into(),
            },
            Selection {
                bytes: b.len(),
                ranges: "2".into(),
            },
        ];
        let result =
            organize(&source, &selections, Cancel::default(), Progress::default()).unwrap();
        assert_eq!(result.pages, 3);
        verify(
            &result.data,
            &["second", "first", "fourth"],
            &[612, 612, 420],
        );
        for range in ["0", "3", "1,1", "1-3", "hello"] {
            assert!(
                organize(
                    &a,
                    &[Selection {
                        bytes: a.len(),
                        ranges: range.into()
                    }],
                    Cancel::default(),
                    Progress::default()
                )
                .is_err()
            );
        }
        let mut doc = pdf::load(&a).unwrap();
        let root = doc.trailer.get(b"Root").unwrap().as_reference().unwrap();
        doc.get_dictionary_mut(root)
            .unwrap()
            .set("Outlines", Dictionary::new());
        let mut complex = Vec::new();
        doc.save_to(&mut complex).unwrap();
        assert!(
            organize(
                &complex,
                &[Selection {
                    bytes: complex.len(),
                    ranges: String::new()
                }],
                Cancel::default(),
                Progress::default()
            )
            .is_err()
        );
    }
}
