//! Bounded, aligned line diff. Raw LF/CRLF and missing final newline are meaningful.
//! Uses exact interned line IDs and trims equal prefix/suffix before a capped LCS.
use super::{MAX_OUTPUT, bounded};
use std::{collections::HashMap, fmt::Write};
const MAX_LINES: usize = 50_000;
const MAX_CELLS: usize = 4_000_000;
const MAX_CHANGES: usize = 10_000;

fn line_text(line: &str) -> (&str, &str) {
    if let Some(s) = line.strip_suffix("\r\n") {
        (s, " [CRLF]")
    } else if let Some(s) = line.strip_suffix('\n') {
        (s, " [LF]")
    } else {
        (line, " [no final newline]")
    }
}
pub fn aligned(a: &str, b: &str) -> Result<String, String> {
    bounded(a)?;
    bounded(b)?;
    if a == b {
        return Ok("No differing lines.".into());
    }
    let aa: Vec<&str> = a.split_inclusive('\n').take(MAX_LINES + 1).collect();
    let bb: Vec<&str> = b.split_inclusive('\n').take(MAX_LINES + 1).collect();
    if aa.len() > MAX_LINES || bb.len() > MAX_LINES {
        return Err("Too many lines for comparison (limit 50,000).".into());
    }
    let prefix = aa.iter().zip(&bb).take_while(|(x, y)| x == y).count();
    let suffix = aa[prefix..]
        .iter()
        .rev()
        .zip(bb[prefix..].iter().rev())
        .take_while(|(x, y)| x == y)
        .count();
    let left = &aa[prefix..aa.len() - suffix];
    let right = &bb[prefix..bb.len() - suffix];
    let rows = left.len() + 1;
    let cols = right.len() + 1;
    let cells = rows.checked_mul(cols).ok_or("Diff matrix overflow.")?;
    if cells > MAX_CELLS {
        return Err(
            "Too many divergent lines for exact alignment. Compare smaller sections.".into(),
        );
    }
    let mut ids = HashMap::<&str, u32>::new();
    let mut intern = |line| {
        let next = ids.len() as u32;
        *ids.entry(line).or_insert(next)
    };
    let li: Vec<u32> = left.iter().map(|s| intern(*s)).collect();
    let ri: Vec<u32> = right.iter().map(|s| intern(*s)).collect();
    let mut dp = vec![0u32; cells];
    for i in (0..left.len()).rev() {
        for j in (0..right.len()).rev() {
            let at = i * cols + j;
            dp[at] = if li[i] == ri[j] {
                1 + dp[at + cols + 1]
            } else {
                dp[at + cols].max(dp[at + 1])
            };
        }
    }
    let (mut i, mut j, mut changes) = (0, 0, 0usize);
    let mut out = String::new();
    while i < left.len() || j < right.len() {
        if i < left.len() && j < right.len() && li[i] == ri[j] {
            i += 1;
            j += 1;
            continue;
        }
        changes += 1;
        if changes > MAX_CHANGES {
            return Err("Diff contains too many changes (limit 10,000).".into());
        }
        if i < left.len() && (j == right.len() || dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) {
            let (text, end) = line_text(left[i]);
            if out.len().saturating_add(text.len() + 80) > MAX_OUTPUT {
                return Err("Diff output exceeds 2 MiB.".into());
            }
            writeln!(out, "Line {} (A) − {text}{end}", prefix + i + 1)
                .map_err(|e| e.to_string())?;
            i += 1;
        } else {
            let (text, end) = line_text(right[j]);
            if out.len().saturating_add(text.len() + 80) > MAX_OUTPUT {
                return Err("Diff output exceeds 2 MiB.".into());
            }
            writeln!(out, "Line {} (B) + {text}{end}", prefix + j + 1)
                .map_err(|e| e.to_string())?;
            j += 1;
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn insert_and_delete_align() {
        let d = aligned("a\nb\nc\n", "a\nx\nb\nc\n").unwrap();
        assert_eq!(d, "Line 2 (B) + x [LF]\n");
        assert_eq!(
            aligned("a\nx\nb\n", "a\nb\n").unwrap(),
            "Line 2 (A) − x [LF]\n"
        );
    }
    #[test]
    fn final_newlines_and_unicode() {
        let d = aligned("中文\r\n", "中文\n").unwrap();
        assert!(d.contains("− 中文 [CRLF]") && d.contains("+ 中文 [LF]"));
        let d = aligned("a\n", "a").unwrap();
        assert!(d.contains("[no final newline]"));
        assert_eq!(aligned("", "").unwrap(), "No differing lines.");
    }
    #[test]
    fn bound_divergent() {
        assert!(aligned(&"a\n".repeat(2100), &"b\n".repeat(2100)).is_err());
        assert_eq!(
            aligned(&"same\n".repeat(20_000), &"same\n".repeat(20_000)).unwrap(),
            "No differing lines."
        );
    }
}
