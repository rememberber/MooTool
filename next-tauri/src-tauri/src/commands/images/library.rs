use std::{
    fs::{self, File, Metadata},
    io::{BufReader, ErrorKind},
    path::Path,
    time::UNIX_EPOCH,
};

use super::{
    ImageAssetSummary, LocalDataRepository, MAX_IMAGE_BYTES, inspect_reader, normalize_image_name,
    validate_file_name,
};

pub(in crate::commands) fn modified_millis(metadata: &Metadata) -> Result<i64, String> {
    Ok(metadata
        .modified()
        .map_err(|error| format!("cannot read image modification time: {error}"))?
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .try_into()
        .unwrap_or(i64::MAX))
}

fn entries(root: &Path) -> Result<Option<fs::ReadDir>, String> {
    match fs::symlink_metadata(root) {
        Ok(meta) if meta.is_dir() => fs::read_dir(root)
            .map(Some)
            .map_err(|error| format!("failed to list image library: {error}")),
        Ok(_) => Err("image library must be a regular directory".into()),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("failed to inspect image library: {error}")),
    }
}

// The directory is the source of truth. Read headers, not decoded pixels or
// Base64 data, so a refresh does not hold the whole gallery in memory.
pub(in crate::commands) fn refresh(
    root: &Path,
    repository: &LocalDataRepository,
) -> Result<Vec<ImageAssetSummary>, String> {
    let mut assets = Vec::new();
    for entry in entries(root)?.into_iter().flatten() {
        let entry = entry.map_err(|error| format!("failed to inspect image entry: {error}"))?;
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        if validate_file_name(&name).is_err() || !super::supported_extension(Path::new(&name)) {
            continue;
        }
        let metadata = match entry.metadata() {
            Ok(meta) if meta.is_file() && (1..=MAX_IMAGE_BYTES as u64).contains(&meta.len()) => {
                meta
            }
            Ok(_) => continue,
            Err(error) if error.kind() == ErrorKind::NotFound => continue,
            Err(error) => return Err(format!("failed to inspect {name}: {error}")),
        };
        let file = match File::open(entry.path()) {
            Ok(file) => file,
            Err(error) if error.kind() == ErrorKind::NotFound => continue,
            Err(error) => return Err(format!("failed to open {name}: {error}")),
        };
        let Ok((mime_type, width, height)) = inspect_reader(BufReader::new(file)) else {
            continue;
        };
        if normalize_image_name(&name, mime_type)? != name {
            continue;
        }
        assets.push(ImageAssetSummary {
            name,
            mime_type: mime_type.into(),
            width,
            height,
            size_bytes: metadata.len() as usize,
            updated_at: modified_millis(&metadata)?,
        });
    }
    assets.sort_by(|a, b| {
        b.updated_at
            .cmp(&a.updated_at)
            .then_with(|| a.name.cmp(&b.name))
    });
    repository.sync_image_assets(&assets)?;
    Ok(assets)
}

pub(super) const CHANGED: &str = "image changed since it was loaded";

pub(in crate::commands) fn check_version(
    path: &Path,
    asset: &ImageAssetSummary,
    expected: Option<i64>,
) -> Result<(), String> {
    let metadata = fs::symlink_metadata(path).map_err(|_| CHANGED)?;
    if !metadata.is_file()
        || metadata.len() != asset.size_bytes as u64
        || modified_millis(&metadata)? != asset.updated_at
        || expected.is_some_and(|time| time != asset.updated_at)
    {
        return Err(CHANGED.into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn set_time(path: &Path, seconds: u64) {
        File::options()
            .write(true)
            .open(path)
            .unwrap()
            .set_modified(UNIX_EPOCH + Duration::from_secs(seconds))
            .unwrap();
    }

    #[test]
    fn reconciles_external_creates_replacements_renames_and_deletions() {
        let db = LocalDataRepository::open_in_memory().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("images");
        assert!(refresh(&root, &db).unwrap().is_empty());
        fs::create_dir(&root).unwrap();
        let png = root.join("画像 1.png");
        let other = root.join("B.JPEG");
        image::RgbImage::new(7, 4).save(&png).unwrap();
        image::RgbImage::new(5, 3).save(&other).unwrap();
        set_time(&png, 1_700_000_001);
        set_time(&other, 1_700_000_000);
        let first = refresh(&root, &db).unwrap();
        assert_eq!(first.len(), 2);
        assert_eq!(first[0].name, "画像 1.png");
        assert_eq!(first[0].updated_at, 1_700_000_001_000);
        assert_eq!(first[1].mime_type, "image/jpeg");
        assert_eq!(db.list_image_assets().unwrap(), first);

        image::RgbImage::new(8, 2).save(&png).unwrap();
        fs::rename(&other, root.join("renamed.jpeg")).unwrap();
        let next = refresh(&root, &db).unwrap();
        assert_eq!((next[0].width, next[0].height), (8, 2));
        assert_eq!(next[1].name, "renamed.jpeg");
        assert_eq!(db.list_image_assets().unwrap(), next);
        assert_eq!(refresh(&root, &db).unwrap(), next);
        fs::remove_file(&png).unwrap();
        assert_eq!(refresh(&root, &db).unwrap(), next[1..]);
        assert!(db.get_image_asset("画像 1.png").unwrap().is_none());
    }

    #[test]
    fn skips_invalid_entries_and_retains_the_index_when_a_scan_fails() {
        let db = LocalDataRepository::open_in_memory().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let valid = root.join("valid.bmp");
        image::RgbImage::new(4, 3).save(&valid).unwrap();
        for name in ["wrong.png", "unsupported.txt", ".hidden.bmp"] {
            fs::copy(&valid, root.join(name)).unwrap();
        }
        fs::create_dir(root.join("nested.png")).unwrap();
        fs::copy(&valid, root.join("nested.png/nested.bmp")).unwrap();
        fs::write(root.join("broken.bmp"), b"broken").unwrap();
        let huge = root.join("oversize.bmp");
        fs::copy(&valid, &huge).unwrap();
        File::options()
            .write(true)
            .open(&huge)
            .unwrap()
            .set_len(MAX_IMAGE_BYTES as u64 + 1)
            .unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&valid, root.join("link.bmp")).unwrap();

        let indexed = refresh(root, &db).unwrap();
        assert_eq!(indexed.len(), 1);
        assert_eq!(indexed[0].name, "valid.bmp");
        assert!(refresh(&valid, &db).is_err());
        assert_eq!(db.list_image_assets().unwrap(), indexed);
        assert_eq!(fs::read(root.join("broken.bmp")).unwrap(), b"broken");
    }

    #[test]
    fn protects_external_changes_even_if_a_backup_refreshed_the_index() {
        let db = LocalDataRepository::open_in_memory().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let file = root.join("original.png");
        image::RgbImage::new(3, 2).save(&file).unwrap();
        set_time(&file, 1_700_000_000);
        let original = refresh(root, &db).unwrap().remove(0);
        let bytes = fs::read(&file).unwrap();
        let save = |create, version| {
            super::super::store_image(root, &db, original.clone(), &bytes, create, version)
        };
        assert!(save(true, None).is_err());
        image::RgbImage::new(11, 5).save(&file).unwrap();
        let external = fs::read(&file).unwrap();
        assert_eq!(save(false, Some(original.updated_at)).unwrap_err(), CHANGED);
        let latest = refresh(root, &db).unwrap().remove(0);
        assert_eq!(save(false, Some(original.updated_at)).unwrap_err(), CHANGED);
        assert_eq!(fs::read(&file).unwrap(), external);
        let saved = save(false, Some(latest.updated_at)).unwrap();
        assert_eq!(fs::read(&file).unwrap(), bytes);
        assert_eq!(refresh(root, &db).unwrap(), [saved]);
    }

    #[test]
    fn rename_never_replaces_an_unindexed_target_and_keeps_file_time() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("source.png");
        let target = dir.path().join("target.png");
        fs::write(&source, b"original").unwrap();
        set_time(&source, 1_700_000_000);
        fs::write(&target, b"unexpected").unwrap();
        assert!(super::super::rename_no_replace(&source, &target).is_err());
        assert_eq!(fs::read(&target).unwrap(), b"unexpected");
        assert_eq!(fs::read(&source).unwrap(), b"original");
        fs::remove_file(&target).unwrap();
        super::super::rename_no_replace(&source, &target).unwrap();
        assert!(!source.exists());
        assert_eq!(fs::read(&target).unwrap(), b"original");
        assert_eq!(
            modified_millis(&target.metadata().unwrap()).unwrap(),
            1_700_000_000_000
        );
    }
}
