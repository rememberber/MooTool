//! Deliberately bounded JSONPath selection subset: $, .field, ['key'], ["key"],
//! [index], [*], .*; filters/recursive selectors/slices/scripts are refused.
use super::{MAX_OUTPUT, bounded};
use serde_json::Value;
#[derive(Debug)]
enum Step {
    Key(String),
    Index(usize),
    Wildcard,
}
fn parse(path: &str) -> Result<Vec<Step>, String> {
    if path.len() > 4096 {
        return Err("Path exceeds 4 KiB.".into());
    }
    let mut rest = path
        .strip_prefix('$')
        .ok_or("JSONPath must begin with $.")?;
    let mut out = Vec::new();
    while !rest.is_empty() {
        if out.len() >= 128 {
            return Err("Too many path segments.".into());
        }
        if let Some(tail) = rest.strip_prefix('.') {
            if let Some(next) = tail.strip_prefix('*') {
                out.push(Step::Wildcard);
                rest = next;
                continue;
            }
            let end = tail.find(['.', '[']).unwrap_or(tail.len());
            let key = &tail[..end];
            if key.is_empty()
                || !key
                    .chars()
                    .all(|c| c.is_alphanumeric() || c == '_' || c == '-')
            {
                return Err(
                    "Unsupported JSONPath selector. Use dot names or quoted bracket keys.".into(),
                );
            }
            out.push(Step::Key(key.into()));
            rest = &tail[end..];
        } else if let Some(tail) = rest.strip_prefix('[') {
            if let Some(next) = tail.strip_prefix("*]") {
                out.push(Step::Wildcard);
                rest = next;
                continue;
            }
            if let Some(quote) = tail.chars().next().filter(|ch| *ch == '\'' || *ch == '"') {
                let mut key = String::new();
                let mut end = None;
                let mut iter = tail.char_indices().skip(1);
                while let Some((i, ch)) = iter.next() {
                    if ch == quote {
                        end = Some(i + 1);
                        break;
                    }
                    if ch == '\\' {
                        let Some((_, n)) = iter.next() else {
                            return Err("Unclosed key escape.".into());
                        };
                        if n != quote && n != '\\' {
                            return Err(
                                "Only quote and backslash escapes in bracket keys are supported."
                                    .into(),
                            );
                        }
                        key.push(n);
                    } else {
                        key.push(ch);
                    }
                }
                let end = end.ok_or("Unclosed quoted bracket key.")?;
                rest = tail[end..]
                    .strip_prefix(']')
                    .ok_or("Missing closing bracket.")?;
                out.push(Step::Key(key));
            } else {
                let end = tail.find(']').ok_or("Missing closing bracket.")?;
                let value = &tail[..end];
                if value.is_empty() || !value.bytes().all(|b| b.is_ascii_digit()) {
                    return Err(
                        "Only nonnegative indices, quoted keys and wildcard are supported.".into(),
                    );
                }
                out.push(Step::Index(
                    value.parse().map_err(|_| "Index out of range.")?,
                ));
                rest = &tail[end + 1..];
            }
        } else {
            return Err("Unsupported JSONPath selector.".into());
        }
    }
    Ok(out)
}
pub fn query(input: &str, path: &str) -> Result<String, String> {
    bounded(input)?;
    let steps = parse(path)?;
    let root: Value = serde_json::from_str(input).map_err(|e| e.to_string())?;
    let mut active = vec![&root];
    let mut plural = false;
    for step in steps {
        let mut next = Vec::new();
        for val in active {
            match &step {
                Step::Key(key) => {
                    if let Some(v) = val.as_object().and_then(|o| o.get(key)) {
                        next.push(v);
                    }
                }
                Step::Index(i) => {
                    if let Some(v) = val.as_array().and_then(|a| a.get(*i)) {
                        next.push(v);
                    }
                }
                Step::Wildcard => {
                    plural = true;
                    if let Some(a) = val.as_array() {
                        if next.len() + a.len() > 2000 {
                            return Err("JSONPath exceeds 2000 matches.".into());
                        }
                        next.extend(a.iter());
                    } else if let Some(o) = val.as_object() {
                        if next.len() + o.len() > 2000 {
                            return Err("JSONPath exceeds 2000 matches.".into());
                        }
                        next.extend(o.values());
                    }
                }
            }
            if next.len() > 2000 {
                return Err("JSONPath exceeds 2000 matches.".into());
            }
        }
        active = next;
    }
    // Serialize into a capped buffer without cloning selected values.
    use std::io::{self, Write};
    struct Bounded(Vec<u8>);
    impl Write for Bounded {
        fn write(&mut self, b: &[u8]) -> io::Result<usize> {
            if b.len() > MAX_OUTPUT.saturating_sub(self.0.len()) {
                return Err(io::Error::other("JSONPath output exceeds 2 MiB."));
            }
            self.0.extend_from_slice(b);
            Ok(b.len())
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }
    let mut out = Bounded(Vec::new());
    if plural {
        serde_json::to_writer_pretty(&mut out, &active).map_err(|e| e.to_string())?;
    } else {
        serde_json::to_writer_pretty(&mut out, active.first().ok_or("JSONPath not found.")?)
            .map_err(|e| e.to_string())?;
    }
    String::from_utf8(out.0).map_err(|e| e.to_string())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn query_selection_and_wildcard() {
        let input = r#"{"items":[{"name":"one"},{"name":"二"}],"a.b":{"with space": true}}"#;
        assert_eq!(query(input, "$.items[0].name").unwrap(), "\"one\"");
        assert_eq!(
            serde_json::from_str::<Value>(&query(input, "$.items[*].name").unwrap()).unwrap(),
            serde_json::json!(["one", "二"])
        );
        assert_eq!(query(input, "$['a.b'][\"with space\"]").unwrap(), "true");
        assert_eq!(query(input, "$.items[*].missing").unwrap(), "[]");
        assert!(query(input, "$.nope").is_err());
    }
    #[test]
    fn explicit_unsupported_and_limit() {
        for p in [
            "$..name",
            "$.items[?(@.x)]",
            "$.items[0:3]",
            "$.items[-1]",
            "$.items[0,1]",
            "$[]",
        ] {
            assert!(query("{}", p).is_err(), "{p}");
        }
        let input = format!(
            "[{}]",
            std::iter::repeat_n("0", 2100).collect::<Vec<_>>().join(",")
        );
        assert!(query(&input, "$[*]").is_err());
    }
}
