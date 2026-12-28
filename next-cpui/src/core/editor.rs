//! Bounded editor search, replacement, and structural JSON inspection.
use super::{MAX_OUTPUT, MAX_TEXT, bounded};
use regex::{Regex, RegexBuilder};
use serde_json::Value;
use std::ops::Range;

const MAX_MATCHES: usize = 10_000;
const MAX_PATTERN: usize = 4096;
const MAX_NODES: usize = 2000;

fn matcher(
    pattern: &str,
    regex: bool,
    case_sensitive: bool,
    whole_word: bool,
) -> Result<Regex, String> {
    if pattern.is_empty() || pattern.len() > MAX_PATTERN {
        return Err("Enter a non-empty pattern of at most 4 KiB.".into());
    }
    let pattern = if regex {
        pattern.to_owned()
    } else {
        regex::escape(pattern)
    };
    let pattern = if whole_word {
        format!(r"\b(?:{pattern})\b")
    } else {
        pattern
    };
    RegexBuilder::new(&pattern)
        .case_insensitive(!case_sensitive)
        .size_limit(2 * 1024 * 1024)
        .dfa_size_limit(2 * 1024 * 1024)
        .build()
        .map_err(|e| e.to_string())
}

pub fn search(
    text: &str,
    pattern: &str,
    regex: bool,
    case_sensitive: bool,
    whole_word: bool,
) -> Result<Vec<Range<usize>>, String> {
    bounded(text)?;
    let compiled = matcher(pattern, regex, case_sensitive, whole_word)?;
    let mut matches = Vec::new();
    for item in compiled.find_iter(text) {
        if matches.len() >= MAX_MATCHES {
            return Err("Too many matches (limit 10,000); refine the search.".into());
        }
        matches.push(item.range());
    }
    Ok(matches)
}

fn append(out: &mut String, value: &str, limit: usize) -> Result<(), String> {
    if value.len() > limit.saturating_sub(out.len()) {
        return Err("Replacement exceeds editor size limit.".into());
    }
    out.push_str(value);
    Ok(())
}

pub fn replace(
    text: &str,
    pattern: &str,
    replacement: &str,
    regex: bool,
    case_sensitive: bool,
    whole_word: bool,
    all: bool,
) -> Result<(String, usize), String> {
    bounded(text)?;
    bounded(replacement)?;
    let compiled = matcher(pattern, regex, case_sensitive, whole_word)?;
    let mut out = String::new();
    let mut last = 0;
    let mut total = 0;
    for capture in compiled.captures_iter(text) {
        if total >= MAX_MATCHES {
            return Err("Too many matches (limit 10,000); refine the search.".into());
        }
        let m = capture.get(0).ok_or("No match")?;
        append(&mut out, &text[last..m.start()], MAX_TEXT)?;
        if regex {
            // A template may repeat groups. Bound expansion before allocating the complete output.
            // Replacement templates are deliberately capped more tightly than literal replacements.
            if replacement.len() > MAX_PATTERN {
                return Err("Regex replacement template exceeds 4 KiB.".into());
            }
            let mut expanded = String::new();
            // Worst-case 4 KiB template with 1 MiB capture could otherwise allocate gigabytes.
            // Compute directly into the final bounded buffer using literal spans and references.
            expand_bounded(&compiled, &capture, replacement, &mut expanded)?;
            append(&mut out, &expanded, MAX_TEXT)?;
        } else {
            append(&mut out, replacement, MAX_TEXT)?;
        }
        total += 1;
        last = m.end();
        if !all {
            break;
        }
    }
    append(&mut out, &text[last..], MAX_TEXT)?;
    Ok((out, total))
}

/// Supports $0..$99, ${name}, $$ as explicit replacement constructs.
/// A bare $ or unsupported reference is an error, never silently drops content.
fn expand_bounded(
    compiled: &Regex,
    cap: &regex::Captures<'_>,
    template: &str,
    out: &mut String,
) -> Result<(), String> {
    let mut rest = template;
    while let Some(at) = rest.find('$') {
        append(out, &rest[..at], MAX_TEXT)?;
        rest = &rest[at + 1..];
        if let Some(tail) = rest.strip_prefix('$') {
            append(out, "$", MAX_TEXT)?;
            rest = tail;
            continue;
        }
        if let Some(tail) = rest.strip_prefix('{') {
            let end = tail.find('}').ok_or("Unclosed replacement reference.")?;
            let name = &tail[..end];
            let group = if let Ok(i) = name.parse::<usize>() {
                if i >= cap.len() {
                    return Err("Unknown numeric capture reference.".into());
                }
                cap.get(i)
            } else {
                if !compiled
                    .capture_names()
                    .flatten()
                    .any(|valid| valid == name)
                {
                    return Err("Unknown named capture reference.".into());
                }
                cap.name(name)
            };
            if let Some(value) = group {
                append(out, value.as_str(), MAX_TEXT)?;
            }
            rest = &tail[end + 1..];
            continue;
        }
        let n = rest.bytes().take_while(u8::is_ascii_digit).count().min(2);
        if n == 0 {
            return Err("Use $0, $1, ${name}, or $$ in regex replacement.".into());
        }
        let i: usize = rest[..n].parse().map_err(|_| "Invalid capture index.")?;
        if i >= cap.len() {
            return Err("Unknown numeric capture reference.".into());
        }
        if let Some(value) = cap.get(i) {
            append(out, value.as_str(), MAX_TEXT)?;
        }
        rest = &rest[n..];
    }
    append(out, rest, MAX_TEXT)
}

#[derive(Debug, PartialEq, Eq)]
pub struct JsonNode {
    pub pointer: String,
    pub depth: usize,
    pub label: String,
    pub summary: String,
}
fn escape_key(key: &str) -> String {
    key.replace('~', "~0").replace('/', "~1")
}

pub fn json_nodes(input: &str) -> Result<Vec<JsonNode>, String> {
    bounded(input)?;
    let root: Value = serde_json::from_str(input).map_err(|e| e.to_string())?;
    let mut rows = Vec::new();
    let mut bytes = 0;
    fn walk(
        v: &Value,
        pointer: String,
        label: String,
        depth: usize,
        rows: &mut Vec<JsonNode>,
        bytes: &mut usize,
    ) -> Result<(), String> {
        if rows.len() >= MAX_NODES {
            return Err("JSON tree exceeds 2000 nodes; query a smaller subtree.".into());
        }
        let summary = match v {
            Value::Object(o) => format!("Object · {} keys", o.len()),
            Value::Array(a) => format!("Array · {} items", a.len()),
            Value::String(s) => {
                let snippet: String = s.chars().take(100).collect();
                let suffix = if s.chars().count() > 100 { "…" } else { "" };
                format!("{snippet:?}{suffix}")
            }
            _ => v.to_string(),
        };
        *bytes = bytes.saturating_add(pointer.len() + label.len() + summary.len());
        if *bytes > MAX_OUTPUT || pointer.len() > 4096 {
            return Err("JSON tree exceeds structural size limit.".into());
        }
        rows.push(JsonNode {
            pointer: pointer.clone(),
            depth,
            label,
            summary,
        });
        match v {
            Value::Array(a) => {
                for (i, value) in a.iter().enumerate() {
                    let name = i.to_string();
                    walk(
                        value,
                        format!("{pointer}/{name}"),
                        name,
                        depth + 1,
                        rows,
                        bytes,
                    )?;
                }
            }
            Value::Object(o) => {
                for (name, value) in o {
                    walk(
                        value,
                        format!("{pointer}/{}", escape_key(name)),
                        name.clone(),
                        depth + 1,
                        rows,
                        bytes,
                    )?;
                }
            }
            _ => (),
        }
        Ok(())
    }
    walk(&root, String::new(), "$".into(), 0, &mut rows, &mut bytes)?;
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unicode_search_and_literal_replace() {
        assert_eq!(
            search("中文🌱 中文🌱", "🌱", false, true, false).unwrap(),
            vec![6..10, 17..21]
        );
        assert_eq!(
            replace("A a aaa", "a", "$1", false, false, true, true).unwrap(),
            ("$1 $1 aaa".into(), 2)
        );
    }
    #[test]
    fn regex_capture_and_zero_width() {
        assert_eq!(
            replace(
                "a12 b34",
                r"([a-z])([0-9]+)",
                "$2-$1",
                true,
                true,
                false,
                true
            )
            .unwrap(),
            ("12-a 34-b".into(), 2)
        );
        assert_eq!(
            replace("a\nb", r"(?m)^", "> ", true, true, false, true).unwrap(),
            ("> a\n> b".into(), 2)
        );
        assert!(replace("ab", r"(a)", "$9", true, true, false, true).is_err());
    }
    #[test]
    fn search_limits_and_replacement_bounds() {
        assert!(search(&"a".repeat(10001), "a", false, true, false).is_err());
        assert!(replace("aa", "a", &"x".repeat(MAX_TEXT), false, true, false, true).is_err());
        let big = "a".repeat(MAX_TEXT / 2);
        assert!(replace(&big, "(a+)", "$1$1$1", true, true, false, true).is_err());
    }
    #[test]
    fn pointer_tree_roundtrip_and_bound() {
        let input = r#"{"a/b":{"~key":[true,"中文"]},"other":null}"#;
        let nodes = json_nodes(input).unwrap();
        assert!(
            nodes
                .iter()
                .any(|node| node.pointer == "/a~1b/~0key/1" && node.summary.contains("中文"))
        );
        for n in nodes {
            assert!(super::super::json_pointer(input, &n.pointer).is_ok());
        }
        let big = format!(
            "[{}]",
            std::iter::repeat_n("0", 2100).collect::<Vec<_>>().join(",")
        );
        assert!(json_nodes(&big).is_err());
    }
}

/// One-based line numbers with byte-accurate ranges (including empty last line).
pub fn line_range(text: &str, number: usize) -> Option<std::ops::Range<usize>> {
    if number == 0 {
        return None;
    }
    let mut start = 0;
    for (i, line) in text.split('\n').enumerate() {
        if i + 1 == number {
            return Some(start..start + line.trim_end_matches('\r').len());
        }
        start += line.len() + 1;
    }
    None
}

/// Deliberately small, inert Markdown inline subset. Unpaired markers are literal.
pub fn markdown_runs(mut text: &str) -> Vec<(u8, &str)> {
    let mut runs = Vec::new();
    while !text.is_empty() {
        if runs.len() >= 256 {
            runs.push((0, text));
            break;
        }
        let marker = if text.starts_with("**") {
            "**"
        } else if text.starts_with('`') {
            "`"
        } else {
            ""
        };
        if !marker.is_empty() {
            if let Some(end) = text[marker.len()..].find(marker) {
                let end = marker.len() + end;
                runs.push((if marker == "**" { 1 } else { 2 }, &text[marker.len()..end]));
                text = &text[end + marker.len()..];
                continue;
            }
            runs.push((0, &text[..marker.len()]));
            text = &text[marker.len()..];
            continue;
        }
        let end = [text.find("**"), text.find('`')]
            .into_iter()
            .flatten()
            .min()
            .unwrap_or(text.len());
        runs.push((0, &text[..end]));
        text = &text[end..];
    }
    runs
}
#[cfg(test)]
mod preview_tests {
    use super::*;
    #[test]
    fn line_ranges_and_safe_markdown() {
        assert_eq!(line_range("中文\r\nfirst\n", 1), Some(0..6));
        assert_eq!(line_range("中文\r\nfirst\n", 3), Some(14..14));
        assert_eq!(line_range("a", 0), None);
        assert_eq!(
            markdown_runs("**bold** and `code` ![x](https://invalid.example)"),
            vec![
                (1, "bold"),
                (0, " and "),
                (2, "code"),
                (0, " ![x](https://invalid.example)")
            ]
        );
        assert_eq!(markdown_runs("**中文"), vec![(0, "**"), (0, "中文")]);
    }
}

/// Bounded byte ranges marking line-level Markdown syntax, including code fences.
pub fn markdown_markers(text: &str) -> Vec<std::ops::Range<usize>> {
    let mut markers = Vec::new();
    let mut offset = 0;
    let mut fenced = false;
    for line in text.split_inclusive('\n') {
        let left = line.trim_start();
        let start = offset + line.len() - left.len();
        if left.starts_with("```") {
            fenced = !fenced;
            markers.push(start..start + 3);
        } else if !fenced {
            let count = left.bytes().take_while(|b| *b == b'#').count();
            let len = if (1..=6).contains(&count) && left.as_bytes().get(count) == Some(&b' ') {
                count
            } else if left.starts_with("- ") || left.starts_with("* ") || left.starts_with("> ") {
                1
            } else {
                0
            };
            if len != 0 {
                markers.push(start..start + len);
            }
        }
        if markers.len() >= 256 {
            break;
        }
        offset += line.len();
    }
    markers
}
