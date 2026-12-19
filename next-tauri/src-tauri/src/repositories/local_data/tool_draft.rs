use std::collections::HashMap;

use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};

use super::{ProductImportSource, database_error, table_exists};

// A regex source can contain a million UTF-16 units. A JSON escape can
// require six bytes per unit, before the pattern, options and replacement.
fn max_bytes(kind: &str) -> usize {
    if kind == "regex" {
        8 * 1024 * 1024
    } else {
        1024 * 1024
    }
}

const KINDS: [&str; 2] = ["regex", "calculator"];

#[derive(Debug)]
pub(crate) struct Draft {
    pub(super) kind: &'static str,
    // Count a malformed or oversized source row as skipped in the import report.
    pub(crate) value: Option<String>,
}

pub(super) fn validate_kind(kind: &str) -> Result<&'static str, String> {
    KINDS
        .into_iter()
        .find(|&name| name == kind)
        .ok_or_else(|| "Invalid draft kind".into())
}

pub(super) fn read(connection: &Connection, kind: &str) -> Result<Option<String>, String> {
    Ok(electron_draft(connection, validate_kind(kind)?)?.and_then(|draft| draft.value))
}

pub(super) fn valid(kind: &str, value: &str) -> bool {
    value.len() <= max_bytes(kind)
        && serde_json::from_str::<Value>(value).is_ok_and(|data| valid_fields(kind, &data))
}

fn valid_fields(kind: &str, data: &Value) -> bool {
    data.is_object()
        && (kind != "regex"
            || data
                .get("source")
                .and_then(Value::as_str)
                .is_none_or(|text| text.encode_utf16().count() <= 1_000_000))
}

pub(crate) fn scan(
    source: &Connection,
    product: ProductImportSource,
    settings: &HashMap<String, String>,
) -> Result<Vec<Draft>, String> {
    if product == ProductImportSource::Java && !table_exists(source, "t_func_content")? {
        return Ok(Vec::new());
    }
    let mut drafts = Vec::new();
    for kind in KINDS {
        let draft = match product {
            ProductImportSource::NextElectron => electron_draft(source, kind)?,
            ProductImportSource::Java => java_draft(source, kind, settings)?,
        };
        if let Some(draft) = draft {
            drafts.push(draft);
        }
    }
    Ok(drafts)
}

fn electron_draft(connection: &Connection, kind: &'static str) -> Result<Option<Draft>, String> {
    if table_exists(connection, "t_tool_draft")?
        && let Some(draft) = query_draft(
            connection,
            kind,
            "SELECT CASE WHEN typeof(value) = 'text' AND length(CAST(value AS BLOB)) <= ?2
                         THEN value END FROM t_tool_draft WHERE kind = ?1",
            |value| valid(kind, &value).then_some(value),
        )?
    {
        return Ok(Some(draft));
    }
    // Earlier Electron migrations stored the Java workspace as a history entry.
    if !table_exists(connection, "t_func_history")? {
        return Ok(None);
    }
    query_draft(
        connection,
        kind,
        "SELECT CASE WHEN typeof(input_text) = 'text' AND length(CAST(input_text AS BLOB)) <= ?2
                     THEN input_text END FROM t_func_history
         WHERE lower(func_type) = ?1 AND instr(extra_data, 't_func_content') > 0
         ORDER BY create_time DESC, id DESC LIMIT 1",
        |text| {
            bounded(
                kind,
                if kind == "regex" {
                    json!({ "source": text })
                } else {
                    json!({ "log": [text] })
                },
            )
        },
    )
}

fn java_draft(
    source: &Connection,
    kind: &'static str,
    settings: &HashMap<String, String>,
) -> Result<Option<Draft>, String> {
    let setting = |key: &str| settings.get(key).map(String::as_str).unwrap_or_default();
    query_draft(
        source,
        kind,
        "SELECT CASE WHEN content IS NULL THEN ''
                     WHEN typeof(content) = 'text' AND length(CAST(content AS BLOB)) <= ?2
                     THEN content END FROM t_func_content
         WHERE lower(func) = ?1 ORDER BY id DESC LIMIT 1",
        |text| {
            bounded(
                kind,
                if kind == "regex" {
                    json!({ "pattern": setting("func.regex.regexText"), "source": text, "engine": "java" })
                } else {
                    json!({ "expression": setting("func.calculator.calculatorInputExpress"), "log": [text] })
                },
            )
        },
    )
}

// Apply the size guard in SELECT so an oversized latest row never revives an older draft.
fn query_draft(
    connection: &Connection,
    kind: &'static str,
    sql: &str,
    decode: impl FnOnce(String) -> Option<String>,
) -> Result<Option<Draft>, String> {
    connection
        .query_row(sql, params![kind, max_bytes(kind) as i64], |row| {
            let value = row
                .get_ref(0)?
                .as_str()
                .ok()
                .map(str::to_owned)
                .and_then(decode);
            Ok(Draft { kind, value })
        })
        .optional()
        .map_err(database_error)
}

fn bounded(kind: &str, draft: Value) -> Option<String> {
    if !valid_fields(kind, &draft) {
        return None;
    }
    let value = draft.to_string();
    (value.len() <= max_bytes(kind)).then_some(value)
}
