//! Read only the explicitly selected repository's own HEAD and refs.
//! No shell, Git executable, config, hooks, objects, remotes, network or writes.
use super::{files, task::Cancel};
use std::{
    io::Read,
    path::{Path, PathBuf},
};
fn directory(path: &Path) -> Result<(), String> {
    let m = std::fs::symlink_metadata(path).map_err(|_| "Repository directory unavailable")?;
    if !m.is_dir() || m.file_type().is_symlink() {
        return Err(
            "Only normal Git directories are supported; worktrees/links are not read".into(),
        );
    }
    Ok(())
}
fn read(path: &Path, limit: usize, cancel: &Cancel) -> Result<String, String> {
    cancel.check()?;
    let mut f = files::open_regular(path)?;
    let before = files::identity(&f)?;
    if before.size > limit as u64 {
        return Err("Git metadata exceeds limit".into());
    }
    let mut data = Vec::with_capacity(before.size as usize);
    (&mut f)
        .take(limit as u64 + 1)
        .read_to_end(&mut data)
        .map_err(|_| "Cannot read Git metadata")?;
    if data.len() as u64 != before.size || files::identity(&f)? != before {
        return Err("Git metadata changed".into());
    }
    cancel.check()?;
    String::from_utf8(data).map_err(|_| "Git metadata is not UTF-8".into())
}
fn hash(s: &str) -> bool {
    matches!(s.len(), 40 | 64) && s.bytes().all(|v| v.is_ascii_hexdigit())
}
fn valid_ref(r: &str) -> bool {
    r.starts_with("refs/heads/")
        && r.len() <= 255
        && !r.contains("..")
        && !r.contains("@{")
        && r.split('/').all(|part| {
            !part.is_empty()
                && !part.starts_with('.')
                && !part.ends_with('.')
                && !part.ends_with(".lock")
                && part
                    .bytes()
                    .all(|v| v.is_ascii_alphanumeric() || b"._-".contains(&v))
        })
}
fn ref_path(root: &Path, r: &str) -> Result<PathBuf, String> {
    let mut path = root.to_path_buf();
    let mut parts = r.split('/').peekable();
    while let Some(part) = parts.next() {
        path.push(part);
        if parts.peek().is_some() {
            match std::fs::symlink_metadata(&path) {
                Ok(meta) if meta.is_dir() && !meta.file_type().is_symlink() => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                _ => return Err("Git ref directory is not a regular directory".into()),
            }
        }
    }
    Ok(path)
}
pub fn inspect(root: &Path, cancel: Cancel) -> Result<String, String> {
    cancel.check()?;
    if !root.is_absolute() {
        return Err("Select an absolute repository folder".into());
    }
    directory(root)?;
    let root = std::fs::canonicalize(root).map_err(|_| "Cannot resolve selected repository")?;
    let git = root.join(".git");
    directory(&git)?;
    let head = read(&git.join("HEAD"), 4096, &cancel)?;
    let head = head.trim();
    if hash(head) {
        return Ok(format!(
            "Detached HEAD\nCommit: {head}\nRead-only metadata; working tree not scanned."
        ));
    }
    let r = head
        .strip_prefix("ref: ")
        .filter(|v| valid_ref(v))
        .ok_or("Unsupported HEAD reference")?;
    let path = ref_path(&git, r)?;
    let commit = match std::fs::symlink_metadata(&path) {
        Ok(_) => {
            let v = read(&path, 4096, &cancel)?;
            let v = v.trim();
            if !hash(v) {
                return Err("Invalid loose Git ref".into());
            }
            Some(v.to_owned())
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            let packed = git.join("packed-refs");
            match std::fs::symlink_metadata(&packed) {
                Ok(_) => {
                    let v = read(&packed, 4 * 1024 * 1024, &cancel)?;
                    let mut found = None;
                    for line in v.lines() {
                        cancel.check()?;
                        if let Some((id, reference)) = line.split_once(' ')
                            && reference == r
                        {
                            if !hash(id) || found.is_some() {
                                return Err("Invalid or ambiguous packed ref".into());
                            }
                            found = Some(id.to_owned());
                        }
                    }
                    found
                }
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
                Err(_) => return Err("Cannot inspect packed refs".into()),
            }
        }
        Err(_) => return Err("Cannot inspect Git ref".into()),
    };
    let branch = r.strip_prefix("refs/heads/").unwrap_or(r);
    Ok(format!(
        "Branch: {branch}\nCommit: {}\nRead-only metadata; working tree not scanned.",
        commit.unwrap_or_else(|| "Unborn / unresolved branch".into())
    ))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn explicit_loose_packed_and_detached_metadata() {
        let root = tempfile::tempdir().unwrap();
        let git = root.path().join(".git");
        std::fs::create_dir_all(git.join("refs/heads")).unwrap();
        let id = "1234567890abcdef1234567890abcdef12345678";
        std::fs::write(git.join("HEAD"), "ref: refs/heads/main\n").unwrap();
        assert!(
            inspect(root.path(), Cancel::default())
                .unwrap()
                .contains("Unborn")
        );
        std::fs::write(
            git.join("packed-refs"),
            format!("# pack\n{id} refs/heads/main\n"),
        )
        .unwrap();
        assert!(
            inspect(root.path(), Cancel::default())
                .unwrap()
                .contains(id)
        );
        std::fs::write(git.join("refs/heads/main"), format!("{id}\n")).unwrap();
        assert!(
            inspect(root.path(), Cancel::default())
                .unwrap()
                .contains("Branch: main")
        );
        std::fs::write(git.join("HEAD"), format!("{id}\n")).unwrap();
        assert!(
            inspect(root.path(), Cancel::default())
                .unwrap()
                .contains("Detached HEAD")
        );
        std::fs::write(git.join("HEAD"), "ref: refs/heads/../../config\n").unwrap();
        assert!(inspect(root.path(), Cancel::default()).is_err());
        #[cfg(unix)]
        {
            std::fs::remove_file(git.join("HEAD")).unwrap();
            std::os::unix::fs::symlink(git.join("packed-refs"), git.join("HEAD")).unwrap();
            assert!(inspect(root.path(), Cancel::default()).is_err());
        }
    }
}
