use rusqlite::{Connection, params};

use crate::contracts::product_import::{ProductImportCounts, ProductImportSource};

use super::{
    FUNC_HISTORY_LIMIT, database_error, favorite_import, http_import, map_func_history,
    normalize_func_type, table_exists,
};

#[derive(Debug, Default)]
pub struct DatabaseImportSource {
    connection: Option<Connection>,
    pub(super) http: http_import::HttpImportCounts,
    pub(super) favorites: favorite_import::FavoriteImportSource,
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

    pub fn has_favorites(&self) -> bool {
        self.favorites.folder_count() > 0 || self.favorites.favorite_count() > 0
    }

    pub fn keep(&mut self, http: bool, tool_history: bool, tool_favorites: bool) {
        if !http {
            self.http = Default::default();
        }
        if !tool_history {
            self.history_types.clear();
        }
        if !tool_favorites {
            self.favorites = Default::default();
        }
    }

    pub(super) fn merge(
        &self,
        target: &Connection,
        imported: &mut ProductImportCounts,
    ) -> Result<(), String> {
        let Some(source) = self.connection.as_ref() else {
            return Ok(());
        };
        if self.has_http() {
            http_import::merge(target, source, &self.http, imported)?;
        }
        if self.has_favorites() {
            favorite_import::merge(target, source, &self.favorites, imported)?;
        }
        for (kind, _) in &self.history_types {
            imported.tool_history += import_tool_history(target, source, kind)?;
        }
        Ok(())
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
    let history_types = if product == ProductImportSource::NextElectron
        && table_exists(&source, "t_func_history")?
    {
        let mut statement = source
            .prepare(
                "SELECT func_type, MIN(COUNT(*), ?1) FROM t_func_history
             WHERE func_type IS NOT NULL GROUP BY func_type ORDER BY func_type",
            )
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
        history_types,
    })
}

fn import_tool_history(
    target: &Connection,
    source: &Connection,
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
        .prepare(
            "SELECT id, func_type, summary, input_text, output_text, extra_data, create_time
         FROM t_func_history WHERE func_type = ?1
         ORDER BY create_time DESC, id DESC LIMIT ?2",
        )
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
        .prepare(
            "SELECT id, func_type, summary, input_text, output_text, extra_data, create_time
         FROM t_func_history WHERE id = ?1",
        )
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
