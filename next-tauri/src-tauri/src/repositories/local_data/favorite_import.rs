use rusqlite::{Connection, OptionalExtension, Statement, params};

use crate::contracts::{
    local_data::{FavoriteFolder, NamedFavorite},
    product_import::ProductImportCounts,
};

use super::{
    DEFAULT_FAVORITE_FOLDER, FAVORITE_LABEL_LIMIT, database_error, map_favorite_folder,
    map_named_favorite, table_exists, trim_favorite_field,
};

const VALID_FAVORITES: &str =
    "kind IN ('regex', 'cron', 'color') AND TRIM(name) <> '' AND TRIM(value) <> ''";
const JAVA_FOLDER_VIEW: &str = "temp.java_import_favorite_folder";
const JAVA_ITEM_VIEW: &str = "temp.java_import_favorite";

#[derive(Debug, Default)]
pub(super) struct FavoriteImportSource {
    folders: Vec<FavoriteFolder>,
    count: usize,
    grouped: bool,
    sorted: bool,
    item_table: &'static str,
}

impl FavoriteImportSource {
    pub fn folder_count(&self) -> usize {
        self.folders.len()
    }
    pub fn favorite_count(&self) -> usize {
        self.count
    }
}

pub(super) fn scan(source: &Connection) -> Result<FavoriteImportSource, String> {
    scan_tables(
        source,
        table_exists(source, "t_next_favorite_folder")?.then_some("main.t_next_favorite_folder"),
        table_exists(source, "t_next_favorite")?.then_some("main.t_next_favorite"),
    )
}

pub(super) fn scan_java(source: &Connection) -> Result<FavoriteImportSource, String> {
    let mut folders =
        vec!["SELECT 0 AS id, '' AS kind, '' AS title, '' AS create_time WHERE 0".to_string()];
    let mut items = vec![
        "SELECT 0 AS id, '' AS kind, 0 AS folder_id, '' AS name, '' AS value,
                '' AS description, '' AS create_time, 0 AS sort_order WHERE 0"
            .to_string(),
    ];
    // Normalize the legacy tables in TEMP so the source stays read-only and both products use
    // the same merge, conflict handling, and rollback.
    for kind in ["regex", "cron", "color"] {
        let folder_table = format!("t_favorite_{kind}_list");
        let item_table = format!("t_favorite_{kind}_item");
        let has_folders = table_exists(source, &folder_table)?;
        if has_folders {
            folders.push(format!(
                "SELECT CASE WHEN TRIM(title) = '{DEFAULT_FAVORITE_FOLDER}' THEN 0 ELSE id END,
                        '{kind}', TRIM(title), CAST(COALESCE(create_time, '') AS TEXT)
                 FROM main.{folder_table} WHERE TRIM(COALESCE(title, '')) <> ''"
            ));
        }
        if table_exists(source, &item_table)? {
            let (folder_id, remark, join) = if has_folders {
                (
                    format!(
                        "CASE WHEN TRIM(folder.title) = '{DEFAULT_FAVORITE_FOLDER}' THEN 0 ELSE COALESCE(folder.id, 0) END"
                    ),
                    "TRIM(COALESCE(folder.remark, ''))",
                    format!(
                        "LEFT JOIN main.{folder_table} folder ON folder.id = item.list_id AND TRIM(COALESCE(folder.title, '')) <> ''"
                    ),
                )
            } else {
                ("0".into(), "''", String::new())
            };
            items.push(format!(
                "SELECT item.id, '{kind}', {folder_id},
                        COALESCE(NULLIF(TRIM(item.name), ''), 'Legacy {kind} ' || item.id), item.value,
                        TRIM(TRIM(COALESCE(item.remark, '')) || char(10) || {remark}, char(10)),
                        CAST(COALESCE(item.create_time, '') AS TEXT),
                        ROW_NUMBER() OVER (PARTITION BY {folder_id} ORDER BY COALESCE(item.sort_num, item.id), item.id) - 1
                 FROM main.{item_table} item {join} WHERE TRIM(COALESCE(item.value, '')) <> ''"
            ));
        }
    }
    if folders.len() == 1 && items.len() == 1 {
        return Ok(FavoriteImportSource::default());
    }
    source
        .execute_batch(&format!(
            "CREATE VIEW {JAVA_ITEM_VIEW} AS {};
             CREATE VIEW {JAVA_FOLDER_VIEW} AS
             WITH folders AS ({})
             SELECT * FROM folders
             UNION ALL
             SELECT 0, item.kind, '{DEFAULT_FAVORITE_FOLDER}', MIN(item.create_time)
             FROM {JAVA_ITEM_VIEW} item WHERE item.folder_id = 0
               AND NOT EXISTS (SELECT 1 FROM folders WHERE kind = item.kind AND id = 0)
             GROUP BY item.kind;",
            items.join(" UNION ALL "),
            folders.join(" UNION ALL "),
        ))
        .map_err(database_error)?;
    scan_tables(source, Some(JAVA_FOLDER_VIEW), Some(JAVA_ITEM_VIEW))
}

fn scan_tables(
    source: &Connection,
    folder_table: Option<&str>,
    item_table: Option<&'static str>,
) -> Result<FavoriteImportSource, String> {
    let mut folders = if let Some(folder_table) = folder_table {
        let mut statement = source
            .prepare(&format!(
                "SELECT id, kind, title, create_time FROM {folder_table}
                 WHERE kind IN ('regex', 'cron', 'color') AND TRIM(title) <> '' ORDER BY id"
            ))
            .map_err(database_error)?;
        let rows = statement
            .query_map([], map_favorite_folder)
            .map_err(database_error)?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(database_error)?
    } else {
        Vec::new()
    };
    let Some(item_table) = item_table else {
        return Ok(FavoriteImportSource {
            folders,
            ..Default::default()
        });
    };
    let fields = source
        .prepare(&format!("SELECT * FROM {item_table} LIMIT 0"))
        .map_err(database_error)?;
    let columns = fields.column_names();
    let grouped = folder_table.is_some() && columns.contains(&"folder_id");
    let sorted = columns.contains(&"sort_order");
    let count = source
        .query_row(
            &format!("SELECT COUNT(*) FROM {item_table} WHERE {VALID_FAVORITES}"),
            [],
            |row| row.get::<_, u32>(0),
        )
        .map_err(database_error)? as usize;
    if !grouped && count > 0 {
        let mut statement = source
            .prepare(&format!(
                "SELECT kind, MIN(create_time) FROM {item_table} WHERE {VALID_FAVORITES}
             GROUP BY kind ORDER BY MIN(id)"
            ))
            .map_err(database_error)?;
        let rows = statement
            .query_map([], |row| {
                Ok(FavoriteFolder {
                    id: 0,
                    kind: row.get(0)?,
                    title: DEFAULT_FAVORITE_FOLDER.into(),
                    create_time: row.get(1)?,
                })
            })
            .map_err(database_error)?;
        for default in rows {
            let default = default.map_err(database_error)?;
            if let Some(folder) = folders
                .iter_mut()
                .find(|folder| folder.kind == default.kind && folder.title == default.title)
            {
                folder.id = 0;
            } else {
                folders.push(default);
            }
        }
    }
    Ok(FavoriteImportSource {
        folders,
        count,
        grouped,
        sorted,
        item_table,
    })
}

pub(super) fn merge(
    target: &Connection,
    source: &Connection,
    plan: &FavoriteImportSource,
    imported: &mut ProductImportCounts,
) -> Result<(), String> {
    if plan.folders.is_empty() {
        return Ok(());
    }
    let mut read = if plan.count > 0 {
        let folder_id = if plan.grouped { "folder_id" } else { "0" };
        let sort_order = if plan.sorted {
            "COALESCE(sort_order, 0)"
        } else {
            "0"
        };
        Some(source.prepare(&format!(
            "SELECT id, kind, {folder_id}, name, value, description, create_time, {sort_order} AS position
             FROM {} WHERE kind = ?1 AND {folder_id} = ?2 AND {VALID_FAVORITES}
             ORDER BY position, name COLLATE NOCASE, id",
            plan.item_table
        )).map_err(database_error)?)
    } else {
        None
    };
    for folder in &plan.folders {
        let (target_id, inserted) = import_folder(target, folder)?;
        imported.tool_favorite_folders += usize::from(inserted);
        if let Some(read) = read.as_mut() {
            imported.tool_favorites += import_favorites(target, read, folder, target_id)?;
        }
    }
    Ok(())
}

fn import_folder(target: &Connection, folder: &FavoriteFolder) -> Result<(i64, bool), String> {
    let title = trim_favorite_field(&folder.title, FAVORITE_LABEL_LIMIT);
    let inserted = target
        .execute(
            "INSERT INTO t_next_favorite_folder (kind, title, create_time) VALUES (?1, ?2, ?3)
         ON CONFLICT(kind, title) DO NOTHING",
            params![folder.kind, title, folder.create_time],
        )
        .map_err(database_error)?
        > 0;
    let id = target
        .query_row(
            "SELECT id FROM t_next_favorite_folder WHERE kind = ?1 AND title = ?2",
            params![folder.kind, title],
            |row| row.get(0),
        )
        .map_err(database_error)?;
    Ok((id, inserted))
}

fn import_favorites(
    target: &Connection,
    read: &mut Statement<'_>,
    folder: &FavoriteFolder,
    target_folder: i64,
) -> Result<usize, String> {
    let mut position = target
        .query_row(
            "SELECT MAX(sort_order) FROM t_next_favorite WHERE folder_id = ?1",
            [target_folder],
            |row| row.get::<_, Option<i64>>(0),
        )
        .map_err(database_error)?;
    let mut existing = target.prepare(
        "SELECT value, description FROM t_next_favorite WHERE kind = ?1 AND folder_id = ?2 AND name = ?3",
    ).map_err(database_error)?;
    let mut insert = target.prepare(
        "INSERT INTO t_next_favorite (kind, folder_id, name, value, description, create_time, sort_order)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
    ).map_err(database_error)?;
    let rows = read
        .query_map(params![folder.kind, folder.id], |row| {
            Ok((map_named_favorite(row)?, row.get::<_, i64>(7)?))
        })
        .map_err(database_error)?;
    let mut imported = 0;
    for row in rows {
        let (favorite, source_position) = row.map_err(database_error)?;
        let Some(name) = import_name(&mut existing, target_folder, &favorite)? else {
            continue;
        };
        let order = match position {
            Some(last) => last
                .checked_add(1)
                .ok_or("favorite order is out of range")?,
            None => source_position,
        };
        if position.is_some() {
            position = Some(order);
        }
        imported += insert
            .execute(params![
                favorite.kind,
                target_folder,
                name,
                favorite.value,
                favorite.description,
                favorite.create_time,
                order,
            ])
            .map_err(database_error)?;
    }
    Ok(imported)
}

fn import_name(
    existing: &mut Statement<'_>,
    folder_id: i64,
    favorite: &NamedFavorite,
) -> Result<Option<String>, String> {
    for suffix in 1u32.. {
        let ending = if suffix == 1 {
            String::new()
        } else {
            format!(" ({suffix})")
        };
        let base = trim_favorite_field(&favorite.name, FAVORITE_LABEL_LIMIT - ending.len());
        let name = format!("{base}{ending}");
        let stored = existing
            .query_row(params![favorite.kind, folder_id, name], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .optional()
            .map_err(database_error)?;
        match stored {
            None => return Ok(Some(name)),
            Some((value, description))
                if value == favorite.value && description == favorite.description =>
            {
                return Ok(None);
            }
            Some(_) => continue,
        }
    }
    unreachable!()
}
