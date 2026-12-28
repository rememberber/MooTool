//! Bounded schema-free protobuf wire inspection. No descriptor discovery,
//! inferred field types, recursive message parsing, or network.
use super::{files, task::Cancel};
use base64::Engine;
use std::{io::Read, path::Path};

const MAX_BYTES: usize = 1024 * 1024;
const MAX_FIELDS: usize = 2048;
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Encoding {
    Hex,
    Base64,
}

pub fn inspect_text(text: &str, encoding: Encoding, cancel: &Cancel) -> Result<String, String> {
    if text.len() > MAX_BYTES * 3 {
        return Err("Encoded input exceeds limit".into());
    }
    let compact: String = text.chars().filter(|v| !v.is_ascii_whitespace()).collect();
    let data = match encoding {
        Encoding::Hex => hex::decode(&compact).map_err(|_| "Invalid hexadecimal input")?,
        Encoding::Base64 => base64::engine::general_purpose::STANDARD
            .decode(&compact)
            .map_err(|_| "Invalid standard Base64 input")?,
    };
    inspect(&data, cancel)
}

pub fn inspect_file(path: &Path, cancel: &Cancel) -> Result<String, String> {
    cancel.check()?;
    let path = files::selected_path(path)?;
    let mut file = files::open_regular(&path)?;
    let before = files::identity(&file)?;
    if before.size > MAX_BYTES as u64 {
        return Err("Protobuf file exceeds 1 MiB".into());
    }
    let mut data = Vec::with_capacity(before.size as usize);
    (&mut file)
        .take((MAX_BYTES + 1) as u64)
        .read_to_end(&mut data)
        .map_err(|_| "Cannot read selected file")?;
    if files::identity(&file)? != before || data.len() as u64 != before.size {
        return Err("Selected file changed; select it again".into());
    }
    inspect(&data, cancel)
}

fn varint(buf: &[u8], pos: &mut usize) -> Result<u64, String> {
    let mut value = 0u64;
    for i in 0..10 {
        let byte = *buf.get(*pos).ok_or("Truncated varint")?;
        *pos += 1;
        if i == 9 && byte > 1 {
            return Err("Varint exceeds 64 bits".into());
        }
        value |= u64::from(byte & 127) << (7 * i);
        if byte & 128 == 0 {
            return Ok(value);
        }
    }
    Err("Overlong varint".into())
}

fn inspect(buf: &[u8], cancel: &Cancel) -> Result<String, String> {
    cancel.check()?;
    if buf.len() > MAX_BYTES {
        return Err("Decoded input exceeds 1 MiB".into());
    }
    if buf.is_empty() {
        return Ok("0 bytes · empty message (schema-free)".into());
    }
    let mut pos = 0usize;
    let mut fields = 0;
    let mut output = format!("{} bytes · schema-free wire inspection\n", buf.len());
    while pos < buf.len() {
        cancel.check()?;
        fields += 1;
        if fields > MAX_FIELDS {
            return Err("Field count exceeds 2048; inspect a smaller message".into());
        }
        let offset = pos;
        let tag = varint(buf, &mut pos)?;
        let field = tag >> 3;
        if field == 0 || field > 0x1fffffff {
            return Err("Invalid field number".into());
        }
        let kind = tag & 7;
        let detail = match kind {
            0 => format!("varint · unsigned {}", varint(buf, &mut pos)?),
            1 | 5 => {
                let len = if kind == 1 { 8 } else { 4 };
                let end = pos.checked_add(len).ok_or("Invalid fixed-width size")?;
                let raw = buf.get(pos..end).ok_or("Truncated fixed-width field")?;
                pos = end;
                format!("fixed{} · raw hex {}", len * 8, hex::encode(raw))
            }
            2 => {
                let len = usize::try_from(varint(buf, &mut pos)?).map_err(|_| "Length overflow")?;
                let end = pos.checked_add(len).ok_or("Length overflow")?;
                let raw = buf
                    .get(pos..end)
                    .ok_or("Truncated length-delimited field")?;
                pos = end;
                let clipped = &raw[..raw.len().min(64)];
                format!(
                    "length-delimited · {len} bytes · hex {}{}",
                    hex::encode(clipped),
                    if raw.len() > 64 { "…" } else { "" }
                )
            }
            3 | 4 => return Err("Deprecated group wire type is not supported".into()),
            _ => return Err("Invalid wire type".into()),
        };
        output.push_str(&format!("@{offset:06x}  field {field}  {detail}\n"));
    }
    Ok(output)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unsigned_and_opaque_wire_fields() {
        let data = [0x08, 0x96, 1, 0x12, 3, b'a', b'b', b'c', 0x1d, 1, 2, 3, 4];
        let c = Cancel::default();
        let text = inspect(&data, &c).unwrap();
        assert!(text.contains("field 1  varint · unsigned 150"));
        assert!(text.contains("field 2  length-delimited · 3 bytes · hex 616263"));
        assert!(text.contains("field 3  fixed32 · raw hex 01020304"));
        assert_eq!(
            inspect_text(&hex::encode(data), Encoding::Hex, &c).unwrap(),
            text
        );
        assert_eq!(
            inspect_text(
                &base64::engine::general_purpose::STANDARD.encode(data),
                Encoding::Base64,
                &c
            )
            .unwrap(),
            text
        );
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("wire.bin");
        std::fs::write(&path, data).unwrap();
        assert_eq!(inspect_file(&path, &c).unwrap(), text);
        assert!(inspect(&[8, 128], &c).is_err());
        assert!(inspect(&[0], &c).is_err());
        assert!(inspect(&[0x12, 0x10, 1], &c).is_err());
        assert!(inspect(&[0x0b], &c).is_err());
        assert!(inspect(&[0xff; 10], &c).is_err());
        assert!(inspect(&[0x08, 0].repeat(MAX_FIELDS + 1), &c).is_err());
        c.request();
        assert!(inspect(&data, &c).is_err());
    }
}
