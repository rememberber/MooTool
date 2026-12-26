use super::{Path, ProductImportLocations, SourceFile, Value, json_string};
use crate::{
    contracts::{product_import::ProductImportTarget, vault::VaultSelections},
    repositories::settings::vault_active_files::{ActiveFiles, VaultKind},
};
use sha2::{Digest, Sha256};
use unicode_normalization::UnicodeNormalization;

pub(super) fn target(
    locations: ProductImportLocations,
    workspace: &str,
) -> Result<ProductImportTarget, String> {
    let bytes = serde_json::to_vec(&(&locations, workspace)).map_err(|e| e.to_string())?;
    Ok(ProductImportTarget {
        locations,
        confirmation: format!("{:x}", Sha256::digest(bytes)),
    })
}

// Electron keys are JSON.stringify([kind, resolve(root)]). Treat them strictly
// as text, including when a Windows backup is being imported on another OS.
fn portable(value: &str) -> String {
    let path = value.replace('\\', "/");
    let path = path
        .trim_end_matches('/')
        .strip_prefix("//?/")
        .unwrap_or(path.trim_end_matches('/'));
    let text: String = path.nfc().collect();
    if text.as_bytes().get(1) == Some(&b':') {
        text.to_lowercase()
    } else {
        text
    }
}

pub(super) fn electron_selection(
    document: &Value,
    locations: &ProductImportLocations,
    backup: bool,
    json: &[SourceFile],
    notes: &[SourceFile],
) -> VaultSelections {
    let Some(entries) = document.get("vaultActiveFiles").and_then(Value::as_object) else {
        return VaultSelections::default();
    };
    let settings = document.get("settings").unwrap_or(document);
    let selection =
        |kind: &str, root: &str, setting: &str, default_folder: &str, files: &[SourceFile]| {
            if files.is_empty() {
                return None;
            }
            let configured = json_string(settings, &["vault", setting])
                .filter(|s| !s.is_empty())
                .map(portable)
                .or_else(|| {
                    json_string(settings, &["data", "directory"])
                        .filter(|s| !s.is_empty())
                        .map(|data| portable(&format!("{data}/{default_folder}")))
                });
            let expected = if backup {
                configured
            } else {
                Some(portable(root))
            };
            let mut candidates = entries.iter().filter_map(|(key, value)| {
                let (tool, original) = serde_json::from_str::<(String, String)>(key).ok()?;
                if tool != kind {
                    return None;
                }
                let original = portable(&original);
                // Backups with default roots have no original profile path in
                // settings. Only accept a single unambiguous default directory.
                if !expected.as_ref().map_or_else(
                    || original.ends_with(&format!("/{default_folder}")),
                    |root| root == &original,
                ) {
                    return None;
                }
                let path = value.as_str()?.replace('\\', "/");
                if path.chars().any(|c| c.is_control() || c == ':')
                    || path
                        .split('/')
                        .any(|part| part.is_empty() || part == "." || part == "..")
                {
                    return None;
                }
                Some(path)
            });
            let requested = candidates.next()?;
            if candidates.next().is_some() {
                return None;
            }
            // Never construct a filesystem access from a saved path. Map to
            // the actual spelling in the already approved scan.
            let mut matched = files.iter().filter_map(|file| {
                let relative = file
                    .relative
                    .to_str()?
                    .replace(std::path::MAIN_SEPARATOR, "/");
                relative.nfc().eq(requested.nfc()).then_some(relative)
            });
            let name = matched.next()?;
            matched.next().is_none().then_some(name)
        };
    VaultSelections {
        json: selection(
            "json",
            &locations.json_vault,
            "jsonPath",
            "json-vault",
            json,
        ),
        quick_note: selection(
            "quickNote",
            &locations.quick_notes,
            "quickNotePath",
            "quick-notes",
            notes,
        ),
    }
}

pub(super) fn remember_import(
    active: &ActiveFiles,
    locations: &ProductImportLocations,
    files: &VaultSelections,
    json_folder: Option<&Path>,
    note_folder: Option<&Path>,
) -> VaultSelections {
    let remember = |kind, root: &str, folder: Option<&Path>, selected: &Option<String>| {
        let parent = folder?.file_name()?.to_str()?;
        let relative = format!("{parent}/{}", selected.as_ref()?);
        active.remember_if_empty(kind, Path::new(root), &relative);
        Some(relative)
    };
    VaultSelections {
        json: remember(
            VaultKind::Json,
            &locations.json_vault,
            json_folder,
            &files.json,
        ),
        quick_note: remember(
            VaultKind::QuickNote,
            &locations.quick_notes,
            note_folder,
            &files.quick_note,
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::repositories::settings::SettingsRepository;
    use serde_json::json;

    fn locations() -> ProductImportLocations {
        ProductImportLocations {
            database: "/data/db".into(),
            images: "/data/images".into(),
            quick_notes: "/notes".into(),
            json_vault: "/json".into(),
        }
    }

    #[test]
    fn preview_changes_when_only_the_destination_or_database_identity_changes() {
        let token = target(locations(), "before").unwrap().confirmation;
        assert_ne!(token, target(locations(), "restored").unwrap().confirmation);
        let mut moved = locations();
        moved.json_vault = "/other".into();
        assert_ne!(token, target(moved, "before").unwrap().confirmation);
    }

    #[test]
    fn matches_only_included_files_and_never_guesses_between_old_vaults() {
        let key = |kind: &str, root: &str| json!([kind, root]).to_string();
        let mut document = json!({"settings": {"vault": {"jsonPath": "D:\\My JSON"}}, "vaultActiveFiles": {
            (key("json", "D:\\My JSON")): "工作\\doc.json",
            (key("quickNote", "/old/quick-notes")): "café.md",
            (key("quickNote", "/ignored")): "other.md"
        }});
        let scanned = |name: &str| SourceFile {
            source: name.into(),
            relative: name.into(),
        };
        let json = [scanned("工作/doc.json")];
        let notes = [scanned("cafe\u{301}.md")];
        let select =
            |doc: &Value, backup| electron_selection(doc, &locations(), backup, &json, &notes);
        assert!(select(&document, false).is_empty());
        let restored = select(&document, true);
        assert_eq!(restored.json.as_deref(), Some("工作/doc.json"));
        assert_eq!(restored.quick_note.as_deref(), Some("cafe\u{301}.md"));
        document["vaultActiveFiles"][key("quickNote", "/other/quick-notes")] = json!("other.md");
        document["vaultActiveFiles"][key("json", "D:\\My JSON")] = json!("../doc.json");
        assert!(select(&document, true).is_empty());
        document["vaultActiveFiles"][key("json", "/json")] = json!("missing.json");
        assert!(select(&document, false).is_empty());
    }

    #[test]
    fn uses_the_published_folder_and_preserves_local_selections_across_restart() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("settings.json");
        let repo = SettingsRepository::open(path.clone()).unwrap();
        let notes = Path::new("/notes");
        repo.active_files
            .remember(VaultKind::QuickNote, notes, "local.md");
        let published = remember_import(
            &repo.active_files,
            &locations(),
            &VaultSelections {
                json: Some("Work/last.json".into()),
                quick_note: Some("new.md".into()),
            },
            Some(Path::new("/json/Imported Next Electron-2")),
            Some(Path::new("/notes/Imported Next Electron")),
        );
        assert_eq!(
            published.quick_note.as_deref(),
            Some("Imported Next Electron/new.md")
        );
        assert_eq!(
            published.json.as_deref(),
            Some("Imported Next Electron-2/Work/last.json")
        );
        let files = SettingsRepository::open(path).unwrap().active_files;
        assert_eq!(
            files.get(VaultKind::Json, Path::new("/json")).as_deref(),
            Some("Imported Next Electron-2/Work/last.json")
        );
        assert_eq!(
            files.get(VaultKind::QuickNote, notes).as_deref(),
            Some("local.md")
        );
    }
}
