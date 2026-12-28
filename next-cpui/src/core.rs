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

/// RFC 6901 pointer; the empty pointer selects the entire value.
pub fn json_pointer(input: &str, pointer: &str) -> Result<String, String> {
    bounded(input)?;
    if pointer.len() > 4096 || (!pointer.is_empty() && !pointer.starts_with('/')) {
        return Err("Use a JSON Pointer, e.g. /items/0; empty selects the root.".into());
    }
    let bytes = pointer.as_bytes();
    if bytes
        .iter()
        .enumerate()
        .any(|(i, b)| *b == b'~' && !matches!(bytes.get(i + 1), Some(b'0' | b'1')))
    {
        return Err("Invalid pointer escape; use ~0 or ~1.".into());
    }
    let value: serde_json::Value = serde_json::from_str(input).map_err(|e| e.to_string())?;
    let selected = value.pointer(pointer).ok_or("JSON pointer not found.")?;
    output(serde_json::to_string_pretty(selected).map_err(|e| e.to_string())?)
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

pub fn uuids(count: u32, uppercase: bool, hyphens: bool) -> Result<String, String> {
    if !(1..=100).contains(&count) {
        return Err("Generate 1 to 100 UUIDs at a time.".into());
    }
    Ok((0..count)
        .map(|_| {
            let v = uuid::Uuid::new_v4();
            let text = if hyphens {
                v.hyphenated().to_string()
            } else {
                v.simple().to_string()
            };
            if uppercase { text.to_uppercase() } else { text }
        })
        .collect::<Vec<_>>()
        .join("\n"))
}

/// Small bounded arithmetic parser. No eval, files, shell, names or side effects.
pub fn calculate(input: &str) -> Result<String, String> {
    if input.len() > 4096 {
        return Err("Expression exceeds 4096 bytes.".into());
    }
    struct Parser<'a> {
        b: &'a [u8],
        i: usize,
    }
    impl Parser<'_> {
        fn ws(&mut self) {
            while self.b.get(self.i).is_some_and(u8::is_ascii_whitespace) {
                self.i += 1;
            }
        }
        fn eat(&mut self, ch: u8) -> bool {
            self.ws();
            if self.b.get(self.i) == Some(&ch) {
                self.i += 1;
                true
            } else {
                false
            }
        }
        fn finite(v: f64) -> Result<f64, String> {
            if v.is_finite() {
                Ok(v)
            } else {
                Err("Non-finite result or division by zero.".into())
            }
        }
        fn expr(&mut self, depth: usize) -> Result<f64, String> {
            if depth > 64 {
                return Err("Expression nesting is limited to 64.".into());
            }
            let mut v = self.term(depth)?;
            loop {
                if self.eat(b'+') {
                    v = Self::finite(v + self.term(depth)?)?;
                } else if self.eat(b'-') {
                    v = Self::finite(v - self.term(depth)?)?;
                } else {
                    break;
                }
            }
            Ok(v)
        }
        fn term(&mut self, depth: usize) -> Result<f64, String> {
            let mut v = self.factor(depth)?;
            loop {
                if self.eat(b'*') {
                    v = Self::finite(v * self.factor(depth)?)?;
                } else if self.eat(b'/') {
                    v = Self::finite(v / self.factor(depth)?)?;
                } else if self.eat(b'%') {
                    v = Self::finite(v % self.factor(depth)?)?;
                } else {
                    break;
                }
            }
            Ok(v)
        }
        fn factor(&mut self, depth: usize) -> Result<f64, String> {
            if depth > 64 {
                return Err("Expression nesting is limited to 64.".into());
            }
            if self.eat(b'+') {
                return self.factor(depth + 1);
            }
            if self.eat(b'-') {
                return Self::finite(-self.factor(depth + 1)?);
            }
            if self.eat(b'(') {
                let v = self.expr(depth + 1)?;
                if self.eat(b')') {
                    return Ok(v);
                }
                return Err("Missing closing parenthesis.".into());
            }
            self.ws();
            let start = self.i;
            while self
                .b
                .get(self.i)
                .is_some_and(|b| b.is_ascii_digit() || *b == b'.')
            {
                self.i += 1;
            }
            if start == self.i {
                return Err("Expected a number or parentheses.".into());
            }
            let text = std::str::from_utf8(&self.b[start..self.i]).map_err(|e| e.to_string())?;
            Self::finite(text.parse::<f64>().map_err(|_| "Invalid number.")?)
        }
    }
    let mut p = Parser {
        b: input.as_bytes(),
        i: 0,
    };
    let value = p.expr(0)?;
    p.ws();
    if p.i != p.b.len() {
        return Err("Unexpected input. Allowed: numbers, + - * / % ( ).".into());
    }
    Ok(value.to_string())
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
    fn pointer_queries_and_order() {
        assert_eq!(
            json("{\"b\":1,\"a\":2}", false).unwrap(),
            "{\"b\":1,\"a\":2}"
        );
        assert_eq!(json_pointer("{\"a/b\":[7,8]}", "/a~1b/1").unwrap(), "8");
        assert!(json_pointer("{}", "/missing").is_err());
        assert!(json_pointer("{}", "/bad~2").is_err());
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
    fn uuid_v4_and_bounds() {
        let text = uuids(3, false, true).unwrap();
        let ids: Vec<_> = text
            .lines()
            .map(|s| uuid::Uuid::parse_str(s).unwrap())
            .collect();
        assert_eq!(ids.len(), 3);
        assert!(ids.iter().all(|id| id.get_version_num() == 4));
        assert_ne!(ids[0], ids[1]);
        assert!(uuids(101, false, true).is_err());
        assert_eq!(uuids(1, true, false).unwrap().len(), 32);
    }
    #[test]
    fn calculator_safe_precedence() {
        assert_eq!(calculate("2 + 3 * (4 - 1)").unwrap(), "11");
        assert_eq!(calculate("-5 % 3").unwrap(), "-2");
        assert!(calculate("2/0").is_err());
        assert!(calculate("system()").is_err());
        assert!(calculate(&format!("{}1{}", "(".repeat(65), ")".repeat(65))).is_err());
    }
    #[test]
    fn input_limit() {
        assert!(bounded(&"a".repeat(MAX_TEXT + 1)).is_err());
    }
}
