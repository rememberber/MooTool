use std::path::{Component, Path, PathBuf};

use super::{ProductImportLocations, Value, json_string};

// Discovery reads only the chosen profile. Even stat calls on configured paths
// (which can point to network volumes) must wait for the user's choice.
pub(super) fn configured(
    root: &Path,
    settings_path: &Path,
    contents: Option<&[u8]>,
) -> Result<Option<ProductImportLocations>, String> {
    let Some(contents) = contents else {
        return Ok(None);
    };
    if settings_path != root.join("mootool-next.json")
        || root
            .file_name()
            .is_some_and(|name| name.eq_ignore_ascii_case("config"))
    {
        return Ok(None);
    }
    let document: Value = serde_json::from_slice(contents)
        .map_err(|error| format!("Electron settings JSON is invalid: {error}"))?;
    let settings = document.get("settings").unwrap_or(&document);
    let directory = |keys: &[&str], fallback: PathBuf| -> Result<PathBuf, String> {
        let Some(raw) = json_string(settings, keys).filter(|v| !v.trim().is_empty()) else {
            return Ok(fallback);
        };
        let path = PathBuf::from(raw);
        if !path.is_absolute()
            || raw.len() > 4096
            || raw.chars().any(char::is_control)
            || path.components().any(|part| part == Component::ParentDir)
        {
            return Err(format!("Invalid Electron directory: {}", keys.join(".")));
        }
        Ok(path)
    };
    let data = directory(&["data", "directory"], root.to_owned())?;
    let notes = directory(&["vault", "quickNotePath"], data.join("quick-notes"))?;
    let vault = directory(&["vault", "jsonPath"], data.join("json-vault"))?;
    if data == root && notes == root.join("quick-notes") && vault == root.join("json-vault") {
        return Ok(None);
    }
    Ok(Some(ProductImportLocations {
        database: data.join("MooToolNext.db").display().to_string(),
        quick_notes: notes.display().to_string(),
        json_vault: vault.display().to_string(),
        images: data.join("images").display().to_string(),
    }))
}

pub(super) fn approved_paths(
    root: &Path,
    settings_path: &Path,
    contents: Option<&[u8]>,
    approved: &ProductImportLocations,
) -> Result<[PathBuf; 4], String> {
    if configured(root, settings_path, contents)?.as_ref() != Some(approved) {
        return Err("Electron source locations changed; choose the source directory again".into());
    }
    let database = PathBuf::from(&approved.database);
    let data = database
        .parent()
        .ok_or("Invalid Electron database directory")?;
    let notes = PathBuf::from(&approved.quick_notes);
    let vault = PathBuf::from(&approved.json_vault);
    let images = PathBuf::from(&approved.images);
    for path in [data, &notes, &vault, &images] {
        match path.symlink_metadata() {
            Ok(metadata) if metadata.is_dir() => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            _ => {
                return Err(format!(
                    "Expected a real Electron directory: {}",
                    path.display()
                ));
            }
        }
    }
    Ok([database, notes, vault, images])
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::super::{
        AppSettings, Connection, LocalDataRepository, ProductImportSource::NextElectron,
        get_electron_import_locations, scan_with_locations,
    };
    use super::*;
    use serde_json::json;

    #[test]
    fn configured_profile_scans_separate_stores_only_after_approval() {
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path().canonicalize().unwrap();
        let root = base.join("profile");
        let data = base.join("数据 1");
        let notes = base.join("My notes");
        let vault = base.join("My JSON");
        for folder in [&root, &data.join("images"), &notes, &vault] {
            fs::create_dir_all(folder).unwrap();
        }
        let settings = root.join("mootool-next.json");
        fs::write(
            &settings,
            json!({"settings":{
                "data":{"directory": data},
                "vault":{"quickNotePath":notes, "jsonPath":vault}
            }})
            .to_string(),
        )
        .unwrap();
        let database = data.join("MooToolNext.db");
        Connection::open(&database)
            .unwrap()
            .execute_batch(
                "CREATE TABLE t_tool_draft(kind TEXT PRIMARY KEY, value TEXT NOT NULL);
             INSERT INTO t_tool_draft VALUES ('calculator', '{\"expression\":\"4+5\"}');",
            )
            .unwrap();
        fs::write(notes.join("Note.md"), "External").unwrap();
        fs::write(vault.join("Doc.json"), "{}").unwrap();
        image::RgbImage::new(2, 3)
            .save(data.join("images").join("photo.png"))
            .unwrap();
        let locations = get_electron_import_locations(root.display().to_string())
            .unwrap()
            .unwrap();
        let repo = LocalDataRepository::open_in_memory().unwrap();
        let scan = |approved: Option<&ProductImportLocations>| {
            scan_with_locations(&root, &repo, NextElectron, None, &[], approved)
        };
        let local = scan(None).unwrap();
        assert!(!local.preview.database_found);
        assert_eq!(local.preview.total_items, 0);
        let external = scan(Some(&locations)).unwrap();
        assert_eq!(external.preview.source_locations.as_ref(), Some(&locations));
        let counts = external.preview.items;
        assert_eq!(
            (
                counts.tool_drafts,
                counts.quick_notes,
                counts.vault_files,
                counts.images
            ),
            (1, 1, 1, 1)
        );
        let mut target = AppSettings::default();
        external.settings_patch.apply(&mut target);
        assert_eq!(target.data, AppSettings::default().data);
        assert_eq!(target.vault, AppSettings::default().vault);
        fs::write(notes.join("Note.md"), "Changed").unwrap();
        assert_ne!(
            external.preview.fingerprint,
            scan(Some(&locations)).unwrap().preview.fingerprint
        );
        assert!(
            scan_with_locations(
                &root,
                &repo,
                NextElectron,
                None,
                &[data.join("images")],
                Some(&locations)
            )
            .is_err()
        );
        let mut forged = locations.clone();
        forged.json_vault = notes.display().to_string();
        assert!(scan(Some(&forged)).is_err());
        fs::write(settings, json!({"data":{"directory":data}}).to_string()).unwrap();
        assert!(scan(Some(&locations)).is_err());
        let defaults = get_electron_import_locations(root.display().to_string())
            .unwrap()
            .unwrap();
        assert_eq!(Path::new(&defaults.quick_notes), data.join("quick-notes"));
        assert_eq!(Path::new(&defaults.json_vault), data.join("json-vault"));
        let missing = scan(Some(&defaults)).unwrap().preview.warnings;
        assert!(missing.contains(&"quickNotesNotFound".to_owned()));
        assert!(missing.contains(&"jsonVaultNotFound".to_owned()));
        assert!(!missing.contains(&"imagesNotFound".to_owned()));
    }

    #[test]
    fn backup_paths_and_foreign_or_relative_paths_cannot_redirect_scans() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let direct = root.join("mootool-next.json");
        for value in ["", "  "] {
            let doc = json!({"data":{"directory":value}}).to_string();
            assert_eq!(
                configured(root, &direct, Some(doc.as_bytes())).unwrap(),
                None
            );
        }
        for value in ["../data", "~/data", "data", "file://host/path"] {
            let doc = json!({"vault":{"jsonPath":value}}).to_string();
            assert!(configured(root, &direct, Some(doc.as_bytes())).is_err());
        }
        let backup = root.join("config");
        fs::create_dir(&backup).unwrap();
        let settings = backup.join("mootool-next.json");
        let doc = json!({"vault":{"jsonPath":root.join("outside")}}).to_string();
        fs::write(&settings, &doc).unwrap();
        let candidate = configured(root, &direct, Some(doc.as_bytes()))
            .unwrap()
            .unwrap();
        for selected in [root, &backup] {
            assert_eq!(
                get_electron_import_locations(selected.display().to_string()).unwrap(),
                None
            );
            assert!(approved_paths(selected, &settings, Some(doc.as_bytes()), &candidate).is_err());
        }
    }

    #[cfg(unix)]
    #[test]
    fn discovery_does_not_follow_symlinks_and_scan_rejects_them() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let link = root.join("redirect");
        std::os::unix::fs::symlink(root, &link).unwrap();
        let path = root.join("mootool-next.json");
        let doc = json!({"data":{"directory":link}}).to_string();
        let contents = Some(doc.as_bytes());
        let approved = configured(root, &path, contents).unwrap().unwrap();
        assert!(approved_paths(root, &path, contents, &approved).is_err());
    }
}
