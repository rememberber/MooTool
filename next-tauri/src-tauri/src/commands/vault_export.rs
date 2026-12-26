use std::{
    collections::HashSet,
    io::{Read, Seek, Write},
    path::{Path, PathBuf},
};
use tauri_plugin_dialog::DialogExt;

// Read the entire selection before presenting the picker, as Electron does.
// Keep one bounded buffer for the batch, spilling larger selections to a
// temporary file that is dropped on cancellation or failure.
pub(super) struct ExportBatch {
    bodies: tempfile::SpooledTempFile,
    entries: Vec<(String, Option<&'static str>, u64)>,
}

impl ExportBatch {
    pub fn prepare(
        paths: Vec<String>,
        mut read: impl FnMut(&str) -> Result<(String, Option<&'static str>), String>,
    ) -> Result<Self, String> {
        if paths.is_empty() || paths.len() > 500 {
            return Err("Invalid vault export".into());
        }
        let mut bodies = tempfile::spooled_tempfile(8 * 1024 * 1024);
        let mut entries = Vec::new();
        let mut seen = HashSet::new();
        for path in paths {
            if !seen.insert(path.clone()) {
                continue;
            }
            let (body, extension) = read(&path)?;
            bodies.write_all(body.as_bytes()).map_err(export_error)?;
            entries.push((path, extension, body.len() as u64));
        }
        bodies.rewind().map_err(export_error)?;
        Ok(Self { bodies, entries })
    }

    pub fn choose_and_write(
        self,
        caller: &tauri::Webview,
        check_workspace: impl Fn() -> Result<(), String>,
    ) -> Result<Option<usize>, String> {
        self.export(check_workspace, || {
            caller
                .dialog()
                .file()
                .set_parent(&caller.window())
                .blocking_pick_folder()
                .map(|picked| {
                    picked
                        .into_path()
                        .map_err(|_| "Invalid Vault export directory".to_string())
                })
                .transpose()
        })
    }

    fn export(
        mut self,
        check_workspace: impl Fn() -> Result<(), String>,
        choose: impl FnOnce() -> Result<Option<PathBuf>, String>,
    ) -> Result<Option<usize>, String> {
        check_workspace()?;
        let Some(directory) = choose()? else {
            return Ok(None);
        };
        check_workspace()?;
        let mut content = String::new();
        for (path, extension, size) in &self.entries {
            content.clear();
            let bytes = Read::by_ref(&mut self.bodies)
                .take(*size)
                .read_to_string(&mut content)
                .map_err(export_error)?;
            if bytes as u64 != *size {
                return Err("Incomplete Vault export data".into());
            }
            write_exported_vault_file(&directory, path, &content, *extension)?;
        }
        Ok(Some(self.entries.len()))
    }
}

fn export_error(error: std::io::Error) -> String {
    format!("failed to export Vault file: {error}")
}

pub(super) fn write_exported_vault_file(
    directory: &Path,
    relative_path: &str,
    content: &str,
    note_extension: Option<&str>,
) -> Result<(), String> {
    let path = relative_path.replace('\\', "/");
    let leaf = path.rsplit('/').next().unwrap_or(&path);
    let source_extension = std::path::Path::new(leaf)
        .extension()
        .and_then(|extension| extension.to_str());
    let name = if note_extension.is_some() {
        path.replace('/', "-")
    } else {
        leaf.to_string()
    };
    let stem = source_extension.map_or(name.as_str(), |extension| {
        &name[..name.len() - extension.len() - 1]
    });
    let base = sanitize_export_name(stem);
    let extension = match (source_extension, note_extension) {
        (Some(source), Some(syntax)) if source.eq_ignore_ascii_case("txt") && syntax != "txt" => {
            syntax
        }
        (Some(source), _) => source,
        (None, Some(_)) => "txt",
        (None, None) => "json",
    };
    let extension = if extension.is_empty() {
        note_extension.unwrap_or("json").to_string()
    } else {
        sanitize_export_name(extension)
    };
    let mut file = tempfile::NamedTempFile::new_in(directory).map_err(export_error)?;
    file.write_all(content.as_bytes()).map_err(export_error)?;
    for suffix in 0..10_000 {
        let name = if suffix == 0 {
            format!("{base}.{extension}")
        } else {
            format!("{base}-{suffix}.{extension}")
        };
        match file.persist_noclobber(directory.join(name)) {
            Ok(_) => return Ok(()),
            Err(error) if error.error.kind() == std::io::ErrorKind::AlreadyExists => {
                file = error.file
            }
            Err(error) => return Err(export_error(error.error)),
        }
    }
    Err("too many export name collisions".into())
}

fn sanitize_export_name(value: &str) -> String {
    let sanitized: String = value
        .chars()
        .map(|character| {
            if matches!(
                character,
                '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'
            ) || character.is_ascii_control()
            {
                '_'
            } else {
                character
            }
        })
        .collect();
    let sanitized = sanitized.trim();
    if sanitized.is_empty() {
        "untitled".to_string()
    } else {
        sanitized.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::Cell, fs};

    #[test]
    fn snapshots_in_selection_order_before_choosing_and_never_overwrites() {
        let output = tempfile::tempdir().unwrap();
        let dir = output.path();
        fs::write(dir.join("a.json"), "keep").unwrap();
        let paths = ["one/a.json", "two/a.json", "one/a.json", "empty.json"];
        let mut reads = Vec::new();
        let batch = ExportBatch::prepare(paths.map(String::from).to_vec(), |path| {
            reads.push(path.to_owned());
            Ok((
                if path == "empty.json" {
                    String::new()
                } else {
                    format!("文本 {path}")
                },
                None,
            ))
        })
        .unwrap();
        assert_eq!(reads, ["one/a.json", "two/a.json", "empty.json"]);
        assert_eq!(
            batch.export(|| Ok(()), || Ok(Some(dir.into()))).unwrap(),
            Some(3)
        );
        assert_eq!(fs::read_to_string(dir.join("a.json")).unwrap(), "keep");
        assert_eq!(
            fs::read_to_string(dir.join("a-1.json")).unwrap(),
            "文本 one/a.json"
        );
        assert_eq!(
            fs::read_to_string(dir.join("a-2.json")).unwrap(),
            "文本 two/a.json"
        );
        assert_eq!(fs::read(dir.join("empty.json")).unwrap(), b"");
    }

    #[test]
    fn invalid_sources_cancellation_and_switches_produce_no_outputs() {
        let output = tempfile::tempdir().unwrap();
        let paths = vec!["Work/test.md".into(), "other.txt".into()];
        assert!(
            ExportBatch::prepare(paths.clone(), |path| {
                if path == "other.txt" {
                    return Err("missing".into());
                }
                Ok(("ok".into(), Some("md")))
            })
            .is_err()
        );
        let prepare =
            || ExportBatch::prepare(paths.clone(), |_| Ok(("body".into(), Some("md")))).unwrap();
        assert_eq!(prepare().export(|| Ok(()), || Ok(None)).unwrap(), None);
        assert!(
            prepare()
                .export(|| Err("changed".into()), || panic!("unexpected picker"))
                .is_err()
        );
        let switched = Cell::new(false);
        assert!(
            prepare()
                .export(
                    || if switched.get() {
                        Err("changed".into())
                    } else {
                        Ok(())
                    },
                    || {
                        switched.set(true);
                        Ok(Some(output.path().into()))
                    }
                )
                .is_err()
        );
        assert_eq!(fs::read_dir(output.path()).unwrap().count(), 0);
    }

    #[test]
    fn large_selections_spill_and_keep_exact_utf8_boundaries() {
        let output = tempfile::tempdir().unwrap();
        let batch = ExportBatch::prepare(vec!["work/big.txt".into(), "next.txt".into()], |path| {
            Ok((
                if path == "next.txt" {
                    "次".into()
                } else {
                    "x".repeat(8 * 1024 * 1024) + "終"
                },
                Some("md"),
            ))
        })
        .unwrap();
        assert!(batch.bodies.is_rolled());
        batch
            .export(|| Ok(()), || Ok(Some(output.path().into())))
            .unwrap();
        assert!(
            fs::read_to_string(output.path().join("work-big.md"))
                .unwrap()
                .ends_with('終')
        );
        assert_eq!(
            fs::read_to_string(output.path().join("next.md")).unwrap(),
            "次"
        );
    }
}
