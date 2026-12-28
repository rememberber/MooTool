//! Conservative DPI analysis for ordinary page-level image XObjects. Any
//! ambiguous drawing context disables downsampling for the whole document.
use lopdf::{Dictionary, Document, Object, ObjectId, content::Content};
use std::collections::{BTreeMap, BTreeSet};

type Matrix = [f64; 6];
const IDENTITY: Matrix = [1., 0., 0., 1., 0., 0.];
fn multiply(a: Matrix, b: Matrix) -> Matrix {
    [
        a[0] * b[0] + a[2] * b[1],
        a[1] * b[0] + a[3] * b[1],
        a[0] * b[2] + a[2] * b[3],
        a[1] * b[2] + a[3] * b[3],
        a[0] * b[4] + a[2] * b[5] + a[4],
        a[1] * b[4] + a[3] * b[5] + a[5],
    ]
}
fn resolved<'a>(doc: &'a Document, obj: &'a Object) -> Option<&'a Dictionary> {
    match obj {
        Object::Dictionary(d) => Some(d),
        Object::Reference(id) => doc.get_dictionary(*id).ok(),
        _ => None,
    }
}
fn resources(doc: &Document, page: ObjectId) -> Option<&Dictionary> {
    let mut seen = BTreeSet::new();
    let mut next = page;
    loop {
        if seen.len() > 32 || !seen.insert(next) {
            return None;
        }
        let d = doc.get_dictionary(next).ok()?;
        if let Ok(value) = d.get(b"Resources") {
            return resolved(doc, value);
        }
        next = d.get(b"Parent").ok()?.as_reference().ok()?;
    }
}
fn name<'a>(d: &'a Dictionary, key: &[u8]) -> Option<&'a [u8]> {
    d.get(key).ok()?.as_name().ok()
}

pub(super) fn analyze(doc: &Document) -> Option<BTreeMap<ObjectId, (f64, f64)>> {
    // Even unused forms, patterns and appearance streams can reference an
    // image at a larger scale; no resizing when not all placements are known.
    let catalog = doc.catalog().ok()?;
    let permitted = [
        b"Type".as_slice(),
        b"Pages",
        b"Version",
        b"Outlines",
        b"Metadata",
        b"PageMode",
        b"PageLabels",
        b"ViewerPreferences",
    ];
    if catalog
        .iter()
        .any(|(k, _)| !permitted.contains(&k.as_slice()))
    {
        return None;
    }
    let mut pending: Vec<(&Object, usize)> = doc.objects.values().map(|v| (v, 0)).collect();
    let mut total = 0;
    while let Some((obj, depth)) = pending.pop() {
        total += 1;
        if total > 600000 || depth > 64 {
            return None;
        }
        let d = match obj {
            Object::Dictionary(d) => Some(d),
            Object::Stream(s) => Some(&s.dict),
            Object::Array(items) => {
                pending.extend(items.iter().map(|v| (v, depth + 1)));
                None
            }
            _ => None,
        };
        if let Some(d) = d {
            if matches!(name(d, b"Subtype"), Some(b"Form" | b"Type3"))
                || d.has(b"Pattern")
                || d.has(b"PatternType")
                || d.has(b"AP")
                || d.has(b"Annots")
                || d.get(b"SMask")
                    .is_ok_and(|v| !matches!(v,Object::Name(n) if n==b"None"))
                || d.get(b"UserUnit")
                    .is_ok_and(|v| v.as_float_f64().ok() != Some(1.0))
            {
                return None;
            }
            pending.extend(d.iter().map(|(_, v)| (v, depth + 1)));
        }
    }
    let mut placements = BTreeMap::<ObjectId, (f64, f64)>::new();
    let mut byte_budget = 32 * 1024 * 1024;
    let mut operation_budget = 500_000usize;
    for page in doc.get_pages().into_values() {
        let resource = resources(doc, page);
        if let Some(d) = resource {
            let permitted = [
                b"Font".as_slice(),
                b"XObject",
                b"ExtGState",
                b"ProcSet",
                b"ColorSpace",
                b"Shading",
                b"Properties",
            ];
            if d.iter().any(|(k, _)| !permitted.contains(&k.as_slice())) {
                return None;
            }
        }
        let xobjects = resource
            .and_then(|d| d.get(b"XObject").ok())
            .and_then(|o| resolved(doc, o));
        let raw = doc
            .get_page_content_with_limit(page, byte_budget.min(4 * 1024 * 1024))
            .ok()?;
        byte_budget = byte_budget.checked_sub(raw.len())?;
        let content = Content::decode(&raw).ok()?;
        operation_budget = operation_budget.checked_sub(content.operations.len())?;
        let mut ctm = IDENTITY;
        let mut stack = vec![];
        for op in &content.operations {
            match op.operator.as_str() {
                "q" => {
                    if !op.operands.is_empty() || stack.len() >= 64 {
                        return None;
                    }
                    stack.push(ctm);
                }
                "Q" => {
                    if !op.operands.is_empty() {
                        return None;
                    }
                    ctm = stack.pop()?;
                }
                "cm" => {
                    if op.operands.len() != 6 {
                        return None;
                    }
                    let mut b = IDENTITY;
                    for (index, obj) in op.operands.iter().enumerate() {
                        b[index] = obj.as_float_f64().ok()?;
                        if !b[index].is_finite() || b[index].abs() > 1e9 {
                            return None;
                        }
                    }
                    ctm = multiply(ctm, b);
                    if ctm.iter().any(|v| !v.is_finite() || v.abs() > 1e9) {
                        return None;
                    }
                }
                "Do" => {
                    if op.operands.len() != 1 {
                        return None;
                    }
                    let object_name = op.operands[0].as_name().ok()?;
                    let id = xobjects?.get(object_name).ok()?.as_reference().ok()?;
                    let stream = doc.get_object(id).ok()?.as_stream().ok()?;
                    if name(&stream.dict, b"Subtype") != Some(b"Image") {
                        return None;
                    }
                    let w = ctm[0].hypot(ctm[1]);
                    let h = ctm[2].hypot(ctm[3]);
                    if w <= 0. || h <= 0. || w > 1e7 || h > 1e7 {
                        return None;
                    }
                    placements
                        .entry(id)
                        .and_modify(|p| {
                            p.0 = p.0.max(w);
                            p.1 = p.1.max(h)
                        })
                        .or_insert((w, h));
                }
                // Standard operators that do not affect the page CTM.
                "w" | "J" | "j" | "M" | "d" | "ri" | "i" | "gs" | "m" | "l" | "c" | "v" | "y"
                | "h" | "re" | "S" | "s" | "f" | "F" | "f*" | "B" | "B*" | "b" | "b*" | "n"
                | "W" | "W*" | "BT" | "ET" | "Tc" | "Tw" | "Tz" | "TL" | "Tf" | "Tr" | "Ts"
                | "Td" | "TD" | "Tm" | "T*" | "Tj" | "TJ" | "'" | "\"" | "d0" | "d1" | "CS"
                | "cs" | "SC" | "SCN" | "sc" | "scn" | "G" | "g" | "RG" | "rg" | "K" | "k"
                | "sh" | "MP" | "DP" | "BMC" | "BDC" | "EMC" => {}
                // Inline images, unknown extensions, compatibility sections.
                _ => return None,
            }
        }
        if !stack.is_empty() {
            return None;
        }
    }
    Some(placements)
}
