//! Bounded, local file inspection and no-clobber publication.
//! Entry points accept only paths explicitly selected in a native file dialog.
use super::task::{Cancel, Progress};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, Metadata, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
};

const PREVIEW: usize = 128 * 1024;
const MAX_FILE: u64 = 512 * 1024 * 1024;
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Identity {
    pub device: u64,
    pub inode: u64,
    pub size: u64,
    pub modified: i128,
}
pub struct Preview {
    pub name: String,
    pub bytes: u64,
    pub sha256: String,
    pub content: String,
    pub truncated: bool,
    pub binary: bool,
}

pub fn selected_path(path: &Path) -> Result<PathBuf, String> {
    if !path.is_absolute() {
        return Err("Select an absolute local file".into());
    }
    let parent = fs::canonicalize(path.parent().ok_or("Missing parent directory")?)
        .map_err(|_| "Cannot resolve selected directory")?;
    let leaf = path.file_name().ok_or("Missing filename")?;
    let path = parent.join(leaf);
    let _ = open_regular(&path)?;
    Ok(path)
}

pub fn open_regular(path: &Path) -> Result<File, String> {
    let metadata = fs::symlink_metadata(path).map_err(|_| "Selected file unavailable")?;
    if !metadata.is_file() || metadata.file_type().is_symlink() {
        return Err("Only regular, non-symlink files are supported".into());
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.custom_flags(0x00200000); // FILE_FLAG_OPEN_REPARSE_POINT
        options.share_mode(1 | 2 | 4);
    }
    let file = options
        .open(path)
        .map_err(|_| "Cannot open selected regular file")?;
    let opened = file.metadata().map_err(|_| "Cannot verify opened file")?;
    if !opened.is_file() || opened.file_type().is_symlink() {
        return Err("Selected file is not regular".into());
    }
    Ok(file)
}
pub fn identity(file: &File) -> Result<Identity, String> {
    let metadata = file.metadata().map_err(|_| "Cannot read file identity")?;
    if !metadata.is_file() || metadata.file_type().is_symlink() {
        return Err("Nonregular file".into());
    }
    identity_metadata(file, &metadata)
}
#[cfg(unix)]
fn identity_metadata(_: &File, m: &Metadata) -> Result<Identity, String> {
    use std::os::unix::fs::MetadataExt;
    Ok(Identity {
        device: m.dev(),
        inode: m.ino(),
        size: m.size(),
        modified: i128::from(m.mtime()) * 1_000_000_000 + i128::from(m.mtime_nsec()),
    })
}
#[cfg(windows)]
fn identity_metadata(file: &File, m: &Metadata) -> Result<Identity, String> {
    use std::os::windows::fs::MetadataExt;
    use std::os::windows::io::AsRawHandle;
    #[repr(C)]
    struct Info {
        attrs: u32,
        created_lo: u32,
        created_hi: u32,
        accessed_lo: u32,
        accessed_hi: u32,
        written_lo: u32,
        written_hi: u32,
        volume: u32,
        size_hi: u32,
        size_lo: u32,
        links: u32,
        index_hi: u32,
        index_lo: u32,
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetFileInformationByHandle(file: *mut std::ffi::c_void, info: *mut Info) -> i32;
    }
    let mut info = std::mem::MaybeUninit::<Info>::zeroed();
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), info.as_mut_ptr()) } == 0 {
        return Err("Cannot identify Windows file".into());
    }
    let info = unsafe { info.assume_init() };
    if info.attrs & 0x400 != 0 {
        return Err("Windows reparse point is not supported".into());
    }
    Ok(Identity {
        device: u64::from(info.volume),
        inode: (u64::from(info.index_hi) << 32) | u64::from(info.index_lo),
        size: m.file_size(),
        modified: i128::from(m.last_write_time()),
    })
}
#[cfg(not(any(unix, windows)))]
fn identity_metadata(_: &File, _: &Metadata) -> Result<Identity, String> {
    Err("Platform file identity unavailable".into())
}

pub fn fingerprint(path: &Path) -> Result<Identity, String> {
    identity(&open_regular(path)?)
}

pub fn inspect(path: &Path, cancel: Cancel, progress: Progress) -> Result<Preview, String> {
    let path = selected_path(path)?;
    let mut file = open_regular(&path)?;
    let before = identity(&file)?;
    if before.size > MAX_FILE {
        return Err("File exceeds the 512 MiB inspection limit".into());
    }
    let mut hasher = Sha256::new();
    let mut head = Vec::new();
    let mut read: u64 = 0;
    let mut buf = [0u8; 64 * 1024];
    loop {
        cancel.check()?;
        let n = file.read(&mut buf).map_err(|_| "File read failed")?;
        if n == 0 {
            break;
        }
        read += n as u64;
        if read > before.size || read > MAX_FILE {
            return Err("File grew during inspection".into());
        }
        hasher.update(&buf[..n]);
        let count = n.min(PREVIEW.saturating_sub(head.len()));
        head.extend_from_slice(&buf[..count]);
        progress.set((read.saturating_mul(100) / before.size.max(1)) as usize);
    }
    cancel.check()?;
    if read != before.size || identity(&file)? != before {
        return Err("File changed during inspection".into());
    }
    let truncated = read > head.len() as u64;
    let text = std::str::from_utf8(&head);
    let binary = head.contains(&0)
        || text
            .as_ref()
            .is_err_and(|e| e.error_len().is_some() || !truncated);
    let content = if binary {
        head.chunks(16)
            .take(256)
            .enumerate()
            .map(|(i, line)| {
                format!(
                    "{:08X}  {}",
                    i * 16,
                    line.iter()
                        .map(|b| format!("{b:02X}"))
                        .collect::<Vec<_>>()
                        .join(" ")
                )
            })
            .collect::<Vec<_>>()
            .join("\n")
    } else {
        String::from_utf8_lossy(&head).into_owned()
    };
    progress.set(100);
    Ok(Preview {
        name: path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        bytes: read,
        sha256: hex::encode(hasher.finalize()),
        content,
        truncated: truncated || (binary && head.len() > 4096),
        binary,
    })
}
/// New outputs only. Never replace existing file or symlink; staging is on the
/// same destination filesystem and flushes data before publication.
pub fn export_new(path: &Path, data: &[u8]) -> Result<(), String> {
    if !path.is_absolute() || data.len() > MAX_FILE as usize {
        return Err("Invalid or oversized output".into());
    }
    let directory = fs::canonicalize(path.parent().ok_or("Missing destination parent")?)
        .map_err(|_| "Cannot open destination folder")?;
    let leaf = path.file_name().ok_or("Invalid destination filename")?;
    let target = directory.join(leaf);
    if fs::symlink_metadata(&target).is_ok() {
        return Err("Destination already exists; choose a new filename".into());
    }
    let mut staged = tempfile::NamedTempFile::new_in(&directory)
        .map_err(|_| "Cannot create private staged output")?;
    staged
        .write_all(data)
        .and_then(|_| staged.as_file().sync_all())
        .map_err(|_| "Cannot write staged output")?;
    staged
        .persist_noclobber(target)
        .map_err(|_| "Cannot publish new output without overwriting")?;
    Ok(())
}
/// Atomic no-replace rename for an explicitly selected image within the same
/// owned directory. Never uses a copy/delete sequence. SHA and identity are
/// checked before publication, and the moved file is verified after the call.
pub fn rename_media(
    source: &Path,
    destination: &Path,
    expected: &str,
    cancel: &Cancel,
) -> Result<(), String> {
    cancel.check()?;
    if expected.len() != 64
        || !expected.bytes().all(|c| c.is_ascii_hexdigit())
        || !source.is_absolute()
        || !destination.is_absolute()
        || source
            .extension()
            .and_then(|s| s.to_str())
            .map(str::to_ascii_lowercase)
            != destination
                .extension()
                .and_then(|s| s.to_str())
                .map(str::to_ascii_lowercase)
    {
        return Err("Invalid rename identity or format".into());
    }
    let root = fs::canonicalize(source.parent().ok_or("Missing selected directory")?)
        .map_err(|_| "Cannot resolve directory")?;
    if fs::canonicalize(
        destination
            .parent()
            .ok_or("Missing destination directory")?,
    )
    .map_err(|_| "Cannot resolve destination")?
        != root
    {
        return Err("Rename must stay within the image library".into());
    }
    let from = source.file_name().ok_or("Missing source name")?;
    let to = destination.file_name().ok_or("Missing target name")?;
    let source = root.join(from);
    let destination = root.join(to);
    if source == destination {
        return Ok(());
    }
    let mut file = open_regular(&source)?;
    let before = identity(&file)?;
    if before.size == 0 || before.size > crate::media::MAX_MEDIA as u64 {
        return Err("Image exceeds rename limit".into());
    }
    let mut hash = Sha256::new();
    let mut read = 0u64;
    let mut buf = [0u8; 65536];
    loop {
        cancel.check()?;
        let n = file.read(&mut buf).map_err(|_| "Image read failed")?;
        if n == 0 {
            break;
        }
        read += n as u64;
        if read > before.size {
            return Err("Image changed".into());
        }
        hash.update(&buf[..n]);
    }
    if read != before.size
        || identity(&file)? != before
        || fingerprint(&source)? != before
        || hex::encode(hash.finalize()) != expected
    {
        return Err("Image changed after review".into());
    }
    if fs::symlink_metadata(&destination).is_ok() {
        return Err("Destination already exists".into());
    }
    #[cfg(unix)]
    let anchor = {
        use std::os::unix::fs::OpenOptionsExt;
        OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_DIRECTORY | libc::O_CLOEXEC)
            .open(&root)
            .map_err(|_| "Cannot anchor library directory")?
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let a = anchor.metadata().map_err(|_| "Cannot inspect directory")?;
        let b = fs::symlink_metadata(&root).map_err(|_| "Directory changed")?;
        if a.dev() != b.dev() || a.ino() != b.ino() || !b.is_dir() {
            return Err("Directory changed".into());
        }
    }
    cancel.check()?;
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    let mv = |a: &Path, b: &Path| -> Result<(), String> {
        use std::{
            ffi::CString,
            os::{fd::AsRawFd, unix::ffi::OsStrExt},
        };
        let a = CString::new(a.file_name().ok_or("Missing name")?.as_bytes())
            .map_err(|_| "Invalid name")?;
        let b = CString::new(b.file_name().ok_or("Missing name")?.as_bytes())
            .map_err(|_| "Invalid name")?;
        let fd = anchor.as_raw_fd();
        #[cfg(target_os = "macos")]
        let result =
            unsafe { libc::renameatx_np(fd, a.as_ptr(), fd, b.as_ptr(), libc::RENAME_EXCL) };
        #[cfg(target_os = "linux")]
        let result =
            unsafe { libc::renameat2(fd, a.as_ptr(), fd, b.as_ptr(), libc::RENAME_NOREPLACE) };
        if result == 0 {
            Ok(())
        } else {
            Err("Atomic rename refused; source retained".into())
        }
    };
    #[cfg(windows)]
    let mv = |a: &Path, b: &Path| -> Result<(), String> {
        use std::os::windows::ffi::OsStrExt;
        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn MoveFileW(existing: *const u16, new: *const u16) -> i32;
        }
        let a: Vec<_> = a.as_os_str().encode_wide().chain(Some(0)).collect();
        let b: Vec<_> = b.as_os_str().encode_wide().chain(Some(0)).collect();
        if unsafe { MoveFileW(a.as_ptr(), b.as_ptr()) } != 0 {
            Ok(())
        } else {
            Err("Atomic rename refused; source retained".into())
        }
    };
    #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
    let mv = |_: &Path, _: &Path| -> Result<(), String> { Err("Atomic rename unavailable".into()) };
    mv(&source, &destination)?;
    if fingerprint(&destination).ok().as_ref() != Some(&before) {
        if fs::symlink_metadata(&source).is_err() {
            let _ = mv(&destination, &source);
        }
        return Err("Rename identity changed; inspect retained files".into());
    }
    #[cfg(unix)]
    anchor.sync_all().map_err(
        |_| "Rename completed, but directory sync could not be confirmed; refresh library",
    )?;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn inspection_is_bounded_and_exports_no_clobber() {
        let dir = tempfile::tempdir().unwrap();
        let text = dir.path().join("source.txt");
        fs::write(&text, "MooTool 合成").unwrap();
        let v = inspect(&text, Cancel::default(), Progress::default()).unwrap();
        assert_eq!(v.content, "MooTool 合成");
        assert_eq!(
            v.sha256,
            hex::encode(Sha256::digest("MooTool 合成".as_bytes()))
        );
        let binary = dir.path().join("source.bin");
        fs::write(&binary, [0, 1, 255]).unwrap();
        assert!(
            inspect(&binary, Cancel::default(), Progress::default())
                .unwrap()
                .binary
        );
        let large = dir.path().join("large.bin");
        File::create(&large).unwrap().set_len(MAX_FILE + 1).unwrap();
        assert!(inspect(&large, Cancel::default(), Progress::default()).is_err());
        let c = Cancel::default();
        c.request();
        assert!(inspect(&text, c, Progress::default()).is_err());
        let exported = dir.path().join("export.txt");
        export_new(&exported, b"new").unwrap();
        assert!(export_new(&exported, b"overwritten").is_err());
        assert_eq!(fs::read(&exported).unwrap(), b"new");
    }
    #[cfg(unix)]
    #[test]
    fn file_links_and_fifo_are_refused() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("file");
        fs::write(&source, b"fixture").unwrap();
        let link = dir.path().join("link");
        symlink(&source, &link).unwrap();
        assert!(inspect(&link, Cancel::default(), Progress::default()).is_err());
        assert!(export_new(&link, b"new").is_err());
        assert_eq!(fs::read(&source).unwrap(), b"fixture");
        let fifo = dir.path().join("pipe");
        use std::os::unix::ffi::OsStrExt;
        let name = std::ffi::CString::new(fifo.as_os_str().as_bytes()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(name.as_ptr(), 0o600) }, 0);
        assert!(open_regular(&fifo).is_err());
    }
}
