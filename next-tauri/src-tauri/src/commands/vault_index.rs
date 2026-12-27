// Recovery is restricted to the Vault's own index. Linked worktrees and
// separate Git directories may be owned by another application.
use std::{
    fs::{self, Metadata},
    path::Path,
    time::Duration,
};

const STALE_AFTER: Duration = Duration::from_secs(5 * 60);

fn old_lock(path: &Path) -> Option<Metadata> {
    let metadata = path.symlink_metadata().ok()?;
    // A nonempty file may contain a recoverable index. Leave it untouched.
    (metadata.is_file()
        && metadata.len() == 0
        && metadata.modified().ok()?.elapsed().ok()? >= STALE_AFTER)
        .then_some(metadata)
}

#[cfg(unix)]
async fn unused(path: &Path) -> bool {
    use tokio::process::Command;

    let program = if cfg!(target_os = "macos") {
        "/usr/sbin/lsof"
    } else {
        "lsof"
    };
    // Missing inspector, timeout or a diagnostic means ownership is unknown.
    matches!(tokio::time::timeout(
        Duration::from_secs(2),
        Command::new(program).args(["-t", "--"]).arg(path).kill_on_drop(true).output(),
    ).await, Ok(Ok(output)) if output.status.code() == Some(1) && output.stdout.is_empty() && output.stderr.is_empty())
}

#[cfg(windows)]
async fn unused(path: &Path) -> bool {
    use std::os::windows::fs::OpenOptionsExt;
    fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(path)
        .is_ok()
}

fn unchanged(first: &Metadata, last: &Metadata) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if (first.dev(), first.ino()) != (last.dev(), last.ino()) {
            return false;
        }
    }
    first.modified().ok() == last.modified().ok() && first.created().ok() == last.created().ok()
}

pub(super) async fn clear_stale_lock(root: &Path) -> bool {
    let git = root.join(".git");
    if !git.symlink_metadata().is_ok_and(|info| info.is_dir()) {
        return false;
    }
    let path = git.join("index.lock");
    let Some(first) = old_lock(&path) else {
        return false;
    };
    tokio::time::sleep(Duration::from_millis(100)).await;
    if !unused(&path).await || !old_lock(&path).is_some_and(|last| unchanged(&first, &last)) {
        return false;
    }
    // Never unlink index.lock directly. A writer may create a fresh lock
    // immediately after the rename.
    let quarantine = git.join(format!("index.lock.mootool-stale-{}", uuid::Uuid::new_v4()));
    if fs::rename(&path, &quarantine).is_err() {
        return false;
    }
    if !old_lock(&quarantine).is_some_and(|last| unchanged(&first, &last)) {
        // Restore a changed file only if no new lock has taken its place.
        if fs::hard_link(&quarantine, &path).is_ok() {
            let _ = fs::remove_file(&quarantine);
        }
        return false;
    }
    fs::remove_file(quarantine).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs::File, time::SystemTime};

    #[tokio::test]
    async fn never_reclaims_a_recent_open_or_nonempty_lock() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let git = root.join(".git");
        fs::create_dir(&git).unwrap();
        let path = git.join("index.lock");
        let file = File::create(&path).unwrap();
        assert!(!clear_stale_lock(root).await);
        let old = SystemTime::now() - Duration::from_secs(600);
        file.set_modified(old).unwrap();
        assert!(!clear_stale_lock(root).await);
        drop(file);
        if unused(&path).await {
            assert!(clear_stale_lock(root).await);
            assert_eq!(fs::read_dir(&git).unwrap().count(), 0);
        }
        fs::write(&path, b"recover").unwrap();
        File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(old)
            .unwrap();
        assert!(!clear_stale_lock(root).await);
        assert_eq!(fs::read(path).unwrap(), b"recover");
    }
}
