use rusqlite::{Connection, params};

use crate::contracts::product_import::{ProductImportCounts, ProductImportSource};

use super::{
    FUNC_HISTORY_LIMIT, database_error, favorite_import, http_import, map_func_history,
    normalize_func_type, table_exists,
};

const JAVA_TOOL_HISTORY_TABLE: &str = "temp.java_import_tool_history";

fn is_conversion_history(kind: &str) -> bool {
    matches!(kind, "encode" | "crypto" | "protobuf")
}

#[derive(Debug, Default)]
pub struct DatabaseImportSource {
    connection: Option<Connection>,
    pub(super) http: http_import::HttpImportCounts,
    pub(super) favorites: favorite_import::FavoriteImportSource,
    history_table: Option<&'static str>,
    history_types: Vec<(String, usize)>,
}

impl DatabaseImportSource {
    pub(crate) fn source_connection(&self) -> Option<&Connection> {
        self.connection.as_ref()
    }

    pub fn has_http(&self) -> bool {
        self.http.request_count > 0 || self.http.history_count > 0
    }

    pub fn tool_history_count(&self) -> usize {
        self.history_types.iter().map(|(_, count)| count).sum()
    }

    pub fn java_conversion_history_count(&self) -> usize {
        if self.history_table != Some(JAVA_TOOL_HISTORY_TABLE) {
            return 0;
        }
        self.history_types
            .iter()
            .filter(|(kind, _)| is_conversion_history(kind))
            .map(|(_, count)| count)
            .sum()
    }

    pub fn has_favorites(&self) -> bool {
        self.favorites.folder_count() > 0 || self.favorites.favorite_count() > 0
    }

    pub fn keep(
        &mut self,
        http: bool,
        tool_history: bool,
        tool_favorites: bool,
        java_conversion_history: bool,
    ) {
        if !http {
            self.http = Default::default();
        }
        let is_java = self.history_table == Some(JAVA_TOOL_HISTORY_TABLE);
        self.history_types.retain(|(kind, _)| {
            if is_java && is_conversion_history(kind) {
                java_conversion_history
            } else {
                tool_history
            }
        });
        if !tool_favorites {
            self.favorites = Default::default();
        }
    }

    pub(super) fn merge(
        &self,
        target: &Connection,
        imported: &mut ProductImportCounts,
    ) -> Result<usize, String> {
        let Some(source) = self.connection.as_ref() else {
            return Ok(0);
        };
        if self.has_http() {
            http_import::merge(target, source, &self.http, imported)?;
        }
        if self.has_favorites() {
            favorite_import::merge(target, source, &self.favorites, imported)?;
        }
        let mut java_conversions = 0;
        if let Some(table) = self.history_table {
            for (kind, _) in &self.history_types {
                let count = import_tool_history(target, source, table, kind)?;
                imported.tool_history += count;
                if table == JAVA_TOOL_HISTORY_TABLE && is_conversion_history(kind) {
                    java_conversions += count;
                }
            }
        }
        Ok(java_conversions)
    }
}

pub(crate) fn scan(
    source: Connection,
    product: ProductImportSource,
) -> Result<DatabaseImportSource, String> {
    let http = http_import::scan(&source)?;
    let favorites = match product {
        ProductImportSource::Java => favorite_import::scan_java(&source)?,
        ProductImportSource::NextElectron => favorite_import::scan(&source)?,
    };
    let history_table = if table_exists(&source, "t_func_history")? {
        match product {
            ProductImportSource::NextElectron => Some(electron_tool_history_table(&source)?),
            ProductImportSource::Java => java_tool_history_table(&source)?,
        }
    } else {
        None
    };
    let history_types = if let Some(table) = history_table {
        let mut statement = source
            .prepare(&format!(
                "SELECT func_type, MIN(COUNT(*), ?1) FROM {table}
                 WHERE func_type IS NOT NULL GROUP BY func_type ORDER BY func_type"
            ))
            .map_err(database_error)?;
        let counts = statement
            .query_map([FUNC_HISTORY_LIMIT], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, u32>(1)? as usize))
            })
            .map_err(database_error)?;
        counts
            .collect::<Result<Vec<_>, _>>()
            .map_err(database_error)?
            .into_iter()
            .filter(|(kind, _)| normalize_func_type(kind).is_ok())
            .collect()
    } else {
        Vec::new()
    };
    Ok(DatabaseImportSource {
        connection: Some(source),
        http,
        favorites,
        history_table,
        history_types,
    })
}

fn electron_tool_history_table(source: &Connection) -> Result<&'static str, String> {
    let has_java_types = source
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM main.t_func_history WHERE func_type IN ('EnCode', 'Crypto', 'ProtoBuf'))",
            [],
            |row| row.get::<_, bool>(0),
        )
        .map_err(database_error)?;
    if !has_java_types {
        return Ok("main.t_func_history");
    }
    source
        .execute_batch(
            "CREATE TEMP VIEW electron_import_tool_history AS
         SELECT id, CASE WHEN func_type IN ('EnCode', 'Crypto', 'ProtoBuf')
                         THEN LOWER(func_type) ELSE func_type END AS func_type,
                summary, input_text, output_text, extra_data, create_time
         FROM main.t_func_history;",
        )
        .map_err(database_error)?;
    Ok("temp.electron_import_tool_history")
}

fn java_tool_history_table(source: &Connection) -> Result<Option<&'static str>, String> {
    let statement = source
        .prepare("SELECT * FROM main.t_func_history LIMIT 0")
        .map_err(database_error)?;
    let columns = statement.column_names();
    if ["input_text", "output_text", "extra_data", "create_time"]
        .iter()
        .any(|column| !columns.contains(column))
    {
        return Ok(None);
    }
    source.execute_batch(
        "CREATE TEMP VIEW java_import_tool_history AS
         SELECT id,
                CASE LOWER(TRIM(func_type))
                    WHEN 'regex' THEN 'regex'
                    WHEN 'cron' THEN 'cron'
                    WHEN 'ymlproperties' THEN 'ymlProperties'
                    WHEN 'encode' THEN 'encode'
                    WHEN 'crypto' THEN 'crypto'
                    WHEN 'protobuf' THEN 'protobuf'
                END AS func_type,
                summary, input_text, output_text, extra_data, CAST(create_time AS TEXT) AS create_time
         FROM main.t_func_history
         WHERE LOWER(TRIM(func_type)) IN ('regex', 'cron', 'ymlproperties', 'encode', 'crypto', 'protobuf')
           AND (COALESCE(input_text, '') <> '' OR COALESCE(output_text, '') <> '');"
    ).map_err(database_error)?;
    Ok(Some(JAVA_TOOL_HISTORY_TABLE))
}

fn import_tool_history(
    target: &Connection,
    source: &Connection,
    table: &str,
    source_kind: &str,
) -> Result<usize, String> {
    let kind = normalize_func_type(source_kind)?;
    let retained: u32 = target
        .query_row(
            "SELECT MIN(COUNT(*), ?2) FROM t_func_history WHERE func_type = ?1",
            params![kind, FUNC_HISTORY_LIMIT],
            |row| row.get(0),
        )
        .map_err(database_error)?;
    let available = FUNC_HISTORY_LIMIT.saturating_sub(retained) as usize;
    if available == 0 {
        return Ok(0);
    }
    let mut recent = source
        .prepare(&format!(
            "SELECT id, func_type, summary, input_text, output_text, extra_data, create_time
             FROM {table} WHERE func_type = ?1 ORDER BY create_time DESC, id DESC LIMIT ?2"
        ))
        .map_err(database_error)?;
    let mut existing = target
        .prepare(
            "SELECT EXISTS(SELECT 1 FROM t_func_history WHERE func_type = ?1
           AND COALESCE(create_time, '') = ?2 AND COALESCE(summary, '') = ?3
           AND COALESCE(input_text, '') = ?4 AND COALESCE(output_text, '') = ?5
           AND extra_data IS ?6)",
        )
        .map_err(database_error)?;
    let mut selected = Vec::new();
    for row in recent
        .query_map(params![source_kind, FUNC_HISTORY_LIMIT], map_func_history)
        .map_err(database_error)?
    {
        let row = row.map_err(database_error)?;
        let found = existing
            .query_row(
                params![
                    kind,
                    row.create_time,
                    row.summary,
                    row.input_text,
                    row.output_text,
                    row.extra_data
                ],
                |row| row.get::<_, bool>(0),
            )
            .map_err(database_error)?;
        if !found {
            selected.push(row.id);
            if selected.len() >= available {
                break;
            }
        }
    }

    let mut read = source
        .prepare(&format!(
            "SELECT id, func_type, summary, input_text, output_text, extra_data, create_time
             FROM {table} WHERE id = ?1"
        ))
        .map_err(database_error)?;
    let mut insert = target.prepare(
        "INSERT INTO t_func_history (func_type, summary, input_text, output_text, extra_data, create_time)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
    ).map_err(database_error)?;
    let mut imported = 0;
    for id in selected.into_iter().rev() {
        let row = read
            .query_row([id], map_func_history)
            .map_err(database_error)?;
        imported += insert
            .execute(params![
                kind,
                row.summary,
                row.input_text,
                row.output_text,
                row.extra_data,
                row.create_time
            ])
            .map_err(database_error)?;
    }
    Ok(imported)
}
