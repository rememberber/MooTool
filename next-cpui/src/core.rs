use base64::{Engine as _, engine::general_purpose::STANDARD};
use chrono::{DateTime, Local, Utc};
use regex::RegexBuilder;
use sha2::{Digest, Sha256, Sha512};

pub const MAX_TEXT: usize = 1024 * 1024;
pub const MAX_OUTPUT: usize = 2 * 1024 * 1024;

pub fn bounded(input: &str) -> Result<(), String> {
    if input.len() > MAX_TEXT {
        Err("Input exceeds 1 MiB.".into())
    } else {
        Ok(())
    }
}

pub fn json(input: &str, pretty: bool) -> Result<String, String> {
    bounded(input)?;
    let value: serde_json::Value = serde_json::from_str(input).map_err(|e| e.to_string())?;
    let value = if pretty {
        serde_json::to_string_pretty(&value)
    } else {
        serde_json::to_string(&value)
    }
    .map_err(|e| e.to_string())?;
    output(value)
}

fn output(value: String) -> Result<String, String> {
    (value.len() <= MAX_OUTPUT)
        .then_some(value)
        .ok_or_else(|| "Result exceeds 2 MiB.".into())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Codec {
    Base64,
    Url,
    Hex,
}
pub fn encode(input: &str, codec: Codec, decode: bool) -> Result<String, String> {
    bounded(input)?;
    let value = match (codec, decode) {
        (Codec::Base64, false) => STANDARD.encode(input.as_bytes()),
        (Codec::Base64, true) => {
            String::from_utf8(STANDARD.decode(input.trim()).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?
        }
        (Codec::Url, false) => urlencoding::encode(input).into_owned(),
        (Codec::Url, true) => {
            let bytes = input.as_bytes();
            for (i, b) in bytes.iter().enumerate() {
                if *b == b'%'
                    && (i + 2 >= bytes.len()
                        || !bytes[i + 1].is_ascii_hexdigit()
                        || !bytes[i + 2].is_ascii_hexdigit())
                {
                    return Err("Invalid percent encoding.".into());
                }
            }
            urlencoding::decode(input)
                .map_err(|e| e.to_string())?
                .into_owned()
        }
        (Codec::Hex, false) => hex::encode(input.as_bytes()),
        (Codec::Hex, true) => String::from_utf8(
            hex::decode(input.split_whitespace().collect::<String>()).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?,
    };
    output(value)
}

pub fn hash(input: &str) -> Result<String, String> {
    bounded(input)?;
    Ok(format!(
        "SHA-256\n{:x}\n\nSHA-512\n{:x}",
        Sha256::digest(input),
        Sha512::digest(input)
    ))
}

pub fn timestamp(input: &str, milliseconds: bool) -> Result<String, String> {
    let n: i64 = input
        .trim()
        .parse()
        .map_err(|_| "Enter an integer Unix timestamp.")?;
    let utc = if milliseconds {
        DateTime::from_timestamp_millis(n)
    } else {
        DateTime::from_timestamp(n, 0)
    }
    .ok_or("Timestamp out of range.")?;
    Ok(format!(
        "UTC: {}\nLocal: {}\nUnix s: {}\nUnix ms: {}",
        utc.to_rfc3339(),
        utc.with_timezone(&Local).to_rfc3339(),
        utc.timestamp(),
        utc.timestamp_millis()
    ))
}
pub fn date_timestamp(input: &str) -> Result<String, String> {
    let date = DateTime::parse_from_rfc3339(input.trim())
        .map_err(|_| "Use RFC 3339 with a timezone, e.g. 2026-01-01T12:00:00+08:00.")?;
    Ok(format!(
        "UTC: {}\nLocal: {}\nUnix s: {}\nUnix ms: {}",
        date.with_timezone(&Utc).to_rfc3339(),
        date.with_timezone(&Local).to_rfc3339(),
        date.timestamp(),
        date.timestamp_millis()
    ))
}

pub fn regex_find(pattern: &str, input: &str, insensitive: bool) -> Result<String, String> {
    bounded(input)?;
    if pattern.is_empty() || pattern.len() > 4096 {
        return Err("Pattern must contain 1 to 4096 bytes.".into());
    }
    let regex = RegexBuilder::new(pattern)
        .case_insensitive(insensitive)
        .size_limit(2 * 1024 * 1024)
        .dfa_size_limit(2 * 1024 * 1024)
        .build()
        .map_err(|e| e.to_string())?;
    let mut result = String::new();
    let mut count = 0usize;
    for m in regex.find_iter(input).take(1001) {
        count += 1;
        if count > 1000 {
            result.push_str("… (first 1000 matches)\n");
            break;
        }
        let row = format!(
            "#{}  [{}..{}]  {:?}\n",
            count,
            m.start(),
            m.end(),
            m.as_str()
        );
        if result.len() + row.len() > MAX_OUTPUT - 100 {
            result.push_str("… (result size limit)\n");
            break;
        }
        result.push_str(&row);
    }
    if count == 0 {
        result.push_str("No matches.");
    }
    Ok(result)
}

pub fn compare_lines(a: &str, b: &str) -> Result<String, String> {
    bounded(a)?;
    bounded(b)?;
    let mut result = String::new();
    let mut differences = 0usize;
    let mut left = a.lines();
    let mut right = b.lines();
    for i in 1.. {
        match (left.next(), right.next()) {
            (None, None) => break,
            (x, y) if x == y => (),
            (x, y) => {
                differences += 1;
                let row = format!("Line {i}\n− {}\n+ {}\n\n", x.unwrap_or(""), y.unwrap_or(""));
                if result.len() + row.len() > MAX_OUTPUT - 100 {
                    result.push_str("… (result size limit)");
                    break;
                }
                result.push_str(&row);
                if differences == 1000 {
                    result.push_str("… (first 1000 differing lines)");
                    break;
                }
            }
        }
    }
    if result.is_empty() {
        return Ok("No differing lines.".into());
    }
    output(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn json_validates_and_formats() {
        assert_eq!(json("{\"x\":1}", true).unwrap(), "{\n  \"x\": 1\n}");
        assert!(json("{", false).is_err());
    }
    #[test]
    fn codecs_roundtrip_unicode() {
        for c in [Codec::Base64, Codec::Url, Codec::Hex] {
            let s = "你好 🐄 + %";
            assert_eq!(encode(&encode(s, c, false).unwrap(), c, true).unwrap(), s);
        }
        assert!(encode("%ZZ", Codec::Url, true).is_err());
    }
    #[test]
    fn hashes_known() {
        assert!(
            hash("abc")
                .unwrap()
                .contains("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
        );
    }
    #[test]
    fn time_timezone() {
        assert!(
            timestamp("0", false)
                .unwrap()
                .contains("1970-01-01T00:00:00+00:00")
        );
        assert!(
            date_timestamp("1970-01-01T08:00:00+08:00")
                .unwrap()
                .contains("Unix s: 0")
        );
    }
    #[test]
    fn regex_bounded() {
        assert!(regex_find("a+", "baaa", false).unwrap().contains("[1..4]"));
        assert!(regex_find("(", "a", false).is_err());
        assert!(
            regex_find("a", &"a".repeat(1001), false)
                .unwrap()
                .contains("first 1000")
        );
    }
    #[test]
    fn compare_exact() {
        assert!(compare_lines("a\nb", "a\nc").unwrap().contains("Line 2"));
        assert_eq!(compare_lines("a", "a").unwrap(), "No differing lines.");
    }
    #[test]
    fn input_limit() {
        assert!(bounded(&"a".repeat(MAX_TEXT + 1)).is_err());
    }
}
