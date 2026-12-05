use std::collections::HashMap;

use rusqlite::{Connection, OptionalExtension, params};

use crate::contracts::{
    network::{HttpRequestHistory, SavedHttpRequest},
    product_import::ProductImportCounts,
};

use super::{database_error, json_text, map_http_history, map_saved_http_request, table_exists};

const REQUEST_FIELDS: &str =
    "SELECT id, COALESCE(msg_name, ''), COALESCE(method, 'GET'), COALESCE(url, ''),
    COALESCE(params, '[]'), COALESCE(headers, '[]'), COALESCE(cookies, '[]'),
    COALESCE(body, ''), COALESCE(body_type, 'application/json'),
    CAST(COALESCE(create_time, '') AS TEXT), CAST(COALESCE(modified_time, '') AS TEXT)";
const READ_HISTORY: &str =
    "SELECT id, request_id, COALESCE(title, ''), COALESCE(method, 'GET'), COALESCE(url, ''),
    COALESCE(params, '[]'), COALESCE(headers, '[]'), COALESCE(cookies, '[]'),
    COALESCE(body, ''), COALESCE(body_type, 'application/json'),
    COALESCE(response_body, ''), COALESCE(response_headers, ''), COALESCE(response_cookies, ''),
    COALESCE(status, ''), COALESCE(cost_time, 0), CAST(COALESCE(create_time, '') AS TEXT),
    CAST(COALESCE(modified_time, '') AS TEXT)
    FROM t_http_request_history";

#[derive(Debug, Default)]
pub(super) struct HttpImportCounts {
    pub request_count: usize,
    pub history_count: usize,
    request_query: Option<String>,
}

pub(super) fn scan(source: &Connection) -> Result<HttpImportCounts, String> {
    let (request_count, request_query) = if table_exists(source, "t_msg_http")? {
        let fields = source
            .prepare("SELECT * FROM t_msg_http LIMIT 0")
            .map_err(database_error)?;
        let columns = fields.column_names();
        // Java databases created before HTTP history do not have these response columns.
        let response_fields = ["response_body", "response_headers", "response_cookies"]
            .map(|field| {
                if columns.contains(&field) {
                    format!("COALESCE({field}, '')")
                } else {
                    "''".into()
                }
            })
            .join(", ");
        let query = format!("{REQUEST_FIELDS}, {response_fields} FROM t_msg_http ORDER BY id");
        source.prepare(&query).map_err(database_error)?;
        let count = source
            .query_row("SELECT COUNT(*) FROM t_msg_http", [], read_count)
            .map_err(database_error)?;
        (count, Some(query))
    } else {
        (0, None)
    };
    let history_count = if table_exists(source, "t_http_request_history")? {
        source.prepare(READ_HISTORY).map_err(database_error)?;
        source
            .query_row(
                "SELECT MIN(COUNT(*), 500) FROM t_http_request_history",
                [],
                read_count,
            )
            .map_err(database_error)?
    } else {
        0
    };
    Ok(HttpImportCounts {
        request_count,
        history_count,
        request_query,
    })
}

pub(super) fn merge(
    target: &Connection,
    source: &Connection,
    records: &HttpImportCounts,
    imported: &mut ProductImportCounts,
) -> Result<(), String> {
    let mut request_ids = HashMap::new();
    if let Some(query) = &records.request_query {
        let mut statement = source.prepare(query).map_err(database_error)?;
        let rows = statement
            .query_map([], map_saved_http_request)
            .map_err(database_error)?;
        for request in rows {
            let request = request.map_err(database_error)?;
            let source_id = request.id;
            let (id, inserted) = import_request(target, request)?;
            request_ids.insert(source_id, id);
            imported.http_requests += usize::from(inserted);
        }
    }
    if records.history_count > 0 {
        imported.http_history = import_history(target, source, &request_ids)?;
    }
    Ok(())
}

fn import_history(
    target: &Connection,
    source: &Connection,
    request_ids: &HashMap<i64, i64>,
) -> Result<usize, String> {
    let history_count: usize = target
        .query_row(
            "SELECT COUNT(*) FROM t_http_request_history",
            [],
            read_count,
        )
        .map_err(database_error)?;
    let available = 500usize.saturating_sub(history_count);
    if available == 0 {
        return Ok(0);
    }
    let mut existing = target.prepare(
        "SELECT id, request_id, title, method, url, params, headers, cookies, body, body_type,
                response_body, response_headers, response_cookies, status, cost_time, create_time, modified_time
         FROM t_http_request_history WHERE request_id IS ?1 AND create_time = ?2 AND url = ?3 AND method = ?4"
    ).map_err(database_error)?;
    let mut newest = source
        .prepare(&format!("{READ_HISTORY} ORDER BY id DESC LIMIT 500"))
        .map_err(database_error)?;
    let mut selected = Vec::new();
    for entry in newest
        .query_map([], map_http_history)
        .map_err(database_error)?
    {
        let entry = map_history_request(entry.map_err(database_error)?, request_ids);
        let matches = existing
            .query_map(
                params![
                    entry.request_id_value,
                    entry.create_time,
                    entry.url,
                    entry.method
                ],
                map_http_history,
            )
            .map_err(database_error)?;
        let mut duplicate = false;
        for previous in matches {
            if same_history(&previous.map_err(database_error)?, &entry) {
                duplicate = true;
                break;
            }
        }
        if !duplicate {
            selected.push(entry.id);
            if selected.len() >= available {
                break;
            }
        }
    }
    let mut read_entry = source
        .prepare(&format!("{READ_HISTORY} WHERE id = ?1"))
        .map_err(database_error)?;
    let mut imported = 0;
    for id in selected.into_iter().rev() {
        let entry = map_history_request(
            read_entry
                .query_row([id], map_http_history)
                .map_err(database_error)?,
            request_ids,
        );
        imported += target.execute(
            "INSERT INTO t_http_request_history (request_id, title, method, url, params, headers, cookies,
                 body, body_type, response_body, response_headers, response_cookies, status, cost_time, create_time, modified_time)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
            params![entry.request_id_value, entry.title, entry.method, entry.url,
                json_text(&entry.params)?, json_text(&entry.headers)?, json_text(&entry.cookies)?,
                entry.body, entry.body_type, entry.response_body, entry.response_headers, entry.response_cookies,
                entry.status, entry.cost_time, entry.create_time, entry.modified_time],
        ).map_err(database_error)?;
    }
    Ok(imported)
}

fn map_history_request(
    mut entry: HttpRequestHistory,
    request_ids: &HashMap<i64, i64>,
) -> HttpRequestHistory {
    entry.request_id_value = entry
        .request_id_value
        .and_then(|id| request_ids.get(&id).copied());
    entry
}

fn read_count(row: &rusqlite::Row<'_>) -> rusqlite::Result<usize> {
    row.get::<_, u32>(0).map(|count| count as usize)
}

fn import_request(
    target: &Connection,
    mut request: SavedHttpRequest,
) -> Result<(i64, bool), String> {
    let base = request.name.clone();
    for suffix in 1.. {
        request.name = if suffix == 1 {
            base.clone()
        } else {
            let ending = format!(" ({suffix})");
            let limit = 200usize.saturating_sub(ending.len());
            let mut units = 0;
            let prefix = base
                .chars()
                .take_while(|character| {
                    units += character.len_utf16();
                    units <= limit
                })
                .collect::<String>();
            format!("{prefix}{ending}")
        };
        let existing = target
            .query_row(
                "SELECT id, msg_name, method, url, params, headers, cookies, body, body_type,
                    create_time, modified_time, response_body, response_headers, response_cookies
             FROM t_msg_http WHERE msg_name = ?1",
                [&request.name],
                map_saved_http_request,
            )
            .optional()
            .map_err(database_error)?;
        if let Some(mut existing) = existing {
            let id = existing.id;
            existing.id = request.id;
            if existing == request {
                return Ok((id, false));
            }
            continue;
        }
        target.execute(
            "INSERT INTO t_msg_http (msg_name, method, url, params, headers, cookies, body, body_type,
                 create_time, modified_time, response_body, response_headers, response_cookies)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
            params![request.name, request.method, request.url,
                json_text(&request.params)?, json_text(&request.headers)?, json_text(&request.cookies)?,
                request.body, request.body_type, request.create_time, request.modified_time,
                request.response_body, request.response_headers, request.response_cookies],
        ).map_err(database_error)?;
        return Ok((target.last_insert_rowid(), true));
    }
    unreachable!()
}

fn same_history(previous: &HttpRequestHistory, incoming: &HttpRequestHistory) -> bool {
    // Different databases allocate their own row IDs.
    previous.request_id_value == incoming.request_id_value
        && previous.create_time == incoming.create_time
        && previous.modified_time == incoming.modified_time
        && previous.cost_time == incoming.cost_time
        && previous.title == incoming.title
        && previous.method == incoming.method
        && previous.url == incoming.url
        && previous.status == incoming.status
        && previous.params == incoming.params
        && previous.headers == incoming.headers
        && previous.cookies == incoming.cookies
        && previous.body == incoming.body
        && previous.body_type == incoming.body_type
        && previous.response_body == incoming.response_body
        && previous.response_headers == incoming.response_headers
        && previous.response_cookies == incoming.response_cookies
}
