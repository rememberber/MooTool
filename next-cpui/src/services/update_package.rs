//! Strict installer package validation. An archive is never unpacked by a
//! system shell or into an existing application. Extraction is only into a
//! new private staging directory controlled by the updater.
use super::{
    task::Cancel,
    update::{self, Kind, Prepared},
};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, File, OpenOptions},
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
};
use unicode_normalization::UnicodeNormalization;
use zip::{CompressionMethod, ZipArchive};

const MAX_ENTRIES: usize = 512;
const MAX_EXPANDED: u64 = 512 * 1024 * 1024;
const MAX_ENTRY: u64 = 256 * 1024 * 1024;
const APP: &str = "MooTool Next CPUI.app";
const EXEC: &str = "MooToolNextCPUI";
const BUNDLE_ID: &str = "com.rememberber.mootool.next.cpui";

fn normalized(raw: &[u8]) -> Result<(String, bool), String> {
    let s = std::str::from_utf8(raw).map_err(|_| "Non-UTF8 archive name")?;
    let dir = s.ends_with('/');
    let s = s.strip_suffix('/').unwrap_or(s);
    if s.is_empty() || s.len() > 300 || s.contains('\\') || s.contains(':') || s.starts_with('/') {
        return Err("Unsafe archive path".into());
    }
    let components: Vec<_> = s.split('/').collect();
    if components.len() > 12
        || components.iter().any(|p| {
            p.is_empty()
                || *p == "."
                || *p == ".."
                || p.len() > 120
                || p.ends_with([' ', '.'])
                || p.chars().any(|c| c.is_control())
                || matches!(
                    p.split('.')
                        .next()
                        .unwrap_or("")
                        .to_ascii_uppercase()
                        .as_str(),
                    "CON"
                        | "PRN"
                        | "AUX"
                        | "NUL"
                        | "COM1"
                        | "COM2"
                        | "COM3"
                        | "COM4"
                        | "COM5"
                        | "COM6"
                        | "COM7"
                        | "COM8"
                        | "COM9"
                        | "LPT1"
                        | "LPT2"
                        | "LPT3"
                        | "LPT4"
                        | "LPT5"
                        | "LPT6"
                        | "LPT7"
                        | "LPT8"
                        | "LPT9"
                )
        })
    {
        return Err("Unsafe archive path component".into());
    }
    if s.nfc().collect::<String>() != s {
        return Err("Noncanonical archive path".into());
    }
    // The release's own bundle has only the fixed application root.
    if components.first() != Some(&APP) || components.len() == 1 && !dir {
        return Err("Unexpected application package root".into());
    }
    Ok((s.to_owned(), dir))
}

fn permissions(path: &Path, executable: bool) -> Result<(), String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(
            path,
            fs::Permissions::from_mode(if executable { 0o755 } else { 0o644 }),
        )
        .map_err(|_| "Cannot set approved file mode")?;
    }
    #[cfg(not(unix))]
    let _ = (path, executable);
    Ok(())
}

fn unzip(mut file: File, root: &Path, c: &Cancel) -> Result<PathBuf, String> {
    file.seek(SeekFrom::Start(0))
        .map_err(|_| "Cannot rewind signed ZIP")?;
    let mut zip = ZipArchive::new(file).map_err(|_| "Invalid ZIP archive")?;
    if zip.is_empty() || zip.len() > MAX_ENTRIES {
        return Err("Archive entry count exceeds limits".into());
    }
    // Opt into the maintained ZIP parser's full local/central header, overlap,
    // duplicate and unlisted-key validation. Defaults are not strict enough.
    zip.validate_header_consistency()
        .map_err(|_| "Inconsistent ZIP headers")?;
    c.check()?;
    // First validate the entire directory, including implicit directories,
    // before creating files. Case-folded NFC collisions are rejected.
    let mut actual = BTreeSet::new();
    let mut nodes: BTreeMap<String, (String, bool)> = BTreeMap::new();
    let mut total = 0u64;
    let mut plan = vec![];
    for i in 0..zip.len() {
        c.check()?;
        let entry = zip
            .by_index_raw(i)
            .map_err(|_| "Cannot inspect ZIP entry")?;
        let (name, dir) = normalized(entry.name_raw())?;
        let mode = entry
            .unix_mode()
            .unwrap_or(if dir { 0o40555 } else { 0o100644 });
        let ty = mode & 0o170000;
        if entry.encrypted()
            || entry.is_symlink()
            || !matches!(
                entry.compression(),
                CompressionMethod::Stored | CompressionMethod::Deflated
            )
            || !matches!(ty, 0 | 0o040000 | 0o100000)
            || dir != entry.is_dir()
            || dir && ty == 0o100000
            || !dir && ty == 0o040000
            || mode & 0o7000 != 0
            || dir && entry.size() != 0
            || entry.size() > MAX_ENTRY
        {
            return Err("ZIP contains unsupported node, mode, compression, or size".into());
        }
        total = total
            .checked_add(entry.size())
            .ok_or("Expanded size overflow")?;
        if total > MAX_EXPANDED {
            return Err("Archive expanded size exceeds limit".into());
        }
        let key = name.to_lowercase().nfc().collect::<String>();
        if !actual.insert(key) {
            return Err("Duplicate archive entry".into());
        }
        let parts: Vec<_> = name.split('/').collect();
        for j in 1..=parts.len() {
            let node = parts[..j].join("/");
            let key = node.to_lowercase().nfc().collect::<String>();
            let directory = j < parts.len() || dir;
            match nodes.get(&key) {
                Some((existing, kind)) if existing != &node || *kind != directory => {
                    return Err("Archive paths conflict or differ only by case".into());
                }
                Some(_) => (),
                None => {
                    nodes.insert(key, (node, directory));
                }
            }
        }
        // Only the two known program files may have executable permissions.
        let exec = name == format!("{APP}/Contents/MacOS/{EXEC}")
            || name == format!("{APP}/Contents/MacOS/MooToolCPUIOCR");
        if !dir && (mode & 0o111 != 0) != exec {
            return Err("Unexpected executable file or missing executable mode".into());
        }
        plan.push((name, dir, exec, entry.size()));
    }
    for (i, (name, dir, exec, size)) in plan.into_iter().enumerate() {
        c.check()?;
        let out = root.join(&name);
        if dir {
            fs::create_dir_all(&out).map_err(|_| "Cannot create archive directory")?;
            continue;
        }
        fs::create_dir_all(out.parent().ok_or("Invalid archive path")?)
            .map_err(|_| "Cannot create archive parent")?;
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600).custom_flags(libc::O_NOFOLLOW);
        }
        let mut dest = options
            .open(&out)
            .map_err(|_| "Cannot create new archive file")?;
        let mut entry = zip.by_index(i).map_err(|_| "Cannot open ZIP entry")?;
        let mut bytes = 0u64;
        let mut buffer = [0u8; 64 * 1024];
        loop {
            c.check()?;
            let n = entry
                .read(&mut buffer)
                .map_err(|_| "ZIP entry integrity failed")?;
            if n == 0 {
                break;
            }
            bytes += n as u64;
            if bytes > size || bytes > MAX_ENTRY {
                return Err("ZIP entry exceeds declared size".into());
            }
            dest.write_all(&buffer[..n])
                .map_err(|_| "Cannot write extracted entry")?;
        }
        if bytes != size {
            return Err("ZIP entry size mismatch".into());
        }
        dest.sync_all()
            .map_err(|_| "Cannot flush extracted entry")?;
        permissions(&out, exec)?;
    }
    c.check()?;
    Ok(root.join(APP))
}
#[cfg(target_os = "macos")]
fn plist(path: &Path, key: &str) -> Result<String, String> {
    let output = std::process::Command::new("/usr/bin/plutil")
        .args(["-extract", key, "raw", "-o", "-"])
        .arg(path)
        .env_clear()
        .output()
        .map_err(|_| "Cannot inspect application identity")?;
    if !output.status.success() || output.stdout.len() > 512 {
        return Err("Application identity not readable".into());
    }
    String::from_utf8(output.stdout)
        .map(|v| v.trim_end_matches(['\r', '\n']).to_owned())
        .map_err(|_| "Invalid application identity".into())
}
#[cfg(target_os = "macos")]
pub(super) fn verify_app(app: &Path, version: &str) -> Result<(), String> {
    let p = app.join("Contents/Info.plist");
    if super::files::fingerprint(&p)?.size > 64 * 1024 {
        return Err("Application metadata exceeds bound".into());
    }
    for (key, expected) in [
        ("CFBundleIdentifier", BUNDLE_ID),
        ("CFBundleExecutable", EXEC),
        ("CFBundleShortVersionString", version),
        ("CFBundleVersion", version),
        ("CFBundlePackageType", "APPL"),
    ] {
        if plist(&p, key)? != expected {
            return Err("Application bundle identity or version mismatch".into());
        }
    }
    for leaf in [EXEC, "MooToolCPUIOCR"] {
        let mut f = super::files::open_regular(&app.join("Contents/MacOS").join(leaf))?;
        let mut header = [0u8; 8];
        f.read_exact(&mut header).map_err(|_| "Invalid Mach-O")?;
        let cpu = if cfg!(target_arch = "aarch64") {
            0x0100000cu32
        } else {
            0x01000007u32
        };
        if u32::from_le_bytes(header[..4].try_into().unwrap()) != 0xfeedfacf
            || u32::from_le_bytes(header[4..].try_into().unwrap()) != cpu
        {
            return Err("Application executable architecture mismatch".into());
        }
    }
    let status = std::process::Command::new("/usr/bin/codesign")
        .args(["--verify", "--deep", "--strict"])
        .arg(app)
        .env_clear()
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map_err(|_| "Cannot verify platform seal")?;
    if !status.success() {
        return Err("Application platform seal is invalid".into());
    }
    Ok(())
}
#[cfg(not(target_os = "macos"))]
pub(super) fn verify_app(_: &Path, _: &str) -> Result<(), String> {
    let _ = BUNDLE_ID;
    Err("Application package verification is macOS-only".into())
}

/// Staging owns all extracted files. Dropping rolls back preparation; the
/// transaction layer must explicitly adopt only a verified candidate.
pub struct Candidate {
    pub stage: tempfile::TempDir,
    pub app: PathBuf,
}
pub fn prepare(
    prepared: &Prepared,
    store: &crate::store::Store,
    parent: &Path,
    c: &Cancel,
) -> Result<Candidate, String> {
    if prepared.verified.kind() != Kind::AppZip || !cfg!(target_os = "macos") {
        return Err("This installation format requires manual installation".into());
    }
    let mut builder = tempfile::Builder::new();
    builder.prefix(".mootool-cpui-candidate-");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        builder.permissions(fs::Permissions::from_mode(0o700));
    }
    let stage = builder
        .tempdir_in(parent)
        .map_err(|_| "Cannot create same-volume candidate directory")?;
    let file = update::copy_verified_for_install(prepared, store, stage.path(), c)?;
    let app = validate_frozen(file, stage.path(), prepared.verified.version(), c)?;
    c.check()?;
    Ok(Candidate { stage, app })
}

pub(super) fn validate_frozen(
    file: File,
    stage: &Path,
    version: &str,
    c: &Cancel,
) -> Result<PathBuf, String> {
    let app = unzip(file, stage, c)?;
    verify_app(&app, version)?;
    Ok(app)
}

#[cfg(test)]
mod tests {
    use super::*;
    use zip::write::SimpleFileOptions;
    fn make(dir: &Path, entries: &[(&str, &[u8], u32)]) -> File {
        let p = dir.join("fixture.zip");
        let mut w = zip::ZipWriter::new(File::create(&p).unwrap());
        for (name, bytes, mode) in entries {
            w.start_file(
                *name,
                SimpleFileOptions::default()
                    .system(zip::System::Unix)
                    .unix_permissions(*mode),
            )
            .unwrap();
            w.write_all(bytes).unwrap();
        }
        w.finish().unwrap();
        File::open(p).unwrap()
    }
    #[test]
    fn strict_entries_and_copy() {
        let input = tempfile::tempdir().unwrap();
        let out = tempfile::tempdir().unwrap();
        let file = make(
            input.path(),
            &[
                (
                    "MooTool Next CPUI.app/Contents/MacOS/MooToolNextCPUI",
                    b"fake executable",
                    0o755,
                ),
                (
                    "MooTool Next CPUI.app/Contents/Resources/notice.txt",
                    b"notice",
                    0o644,
                ),
            ],
        );
        let app = unzip(file, out.path(), &Cancel::default()).unwrap();
        assert_eq!(
            fs::read(app.join("Contents/Resources/notice.txt")).unwrap(),
            b"notice"
        );
    }
    #[test]
    fn traversal_case_collision_and_unexpected_exec_rejected() {
        for names in [
            vec![("MooTool Next CPUI.app/../escape", 0o644)],
            vec![("/MooTool Next CPUI.app/Contents/x", 0o644)],
            vec![
                ("MooTool Next CPUI.app/Contents/x", 0o644),
                ("MooTool Next CPUI.app/contents/X", 0o644),
            ],
            vec![
                ("MooTool Next CPUI.app/Contents/a", 0o644),
                ("MooTool Next CPUI.app/Contents/a/b", 0o644),
            ],
            vec![("MooTool Next CPUI.app/Contents/random", 0o755)],
            vec![(
                "MooTool Next CPUI.app/Contents/MacOS/MooToolNextCPUI",
                0o644,
            )],
        ] {
            let input = tempfile::tempdir().unwrap();
            let out = tempfile::tempdir().unwrap();
            let entries: Vec<_> = names
                .iter()
                .map(|(n, m)| (*n, b"data".as_slice(), *m))
                .collect();
            let file = make(input.path(), &entries);
            assert!(unzip(file, out.path(), &Cancel::default()).is_err());
            assert_eq!(fs::read_dir(out.path()).unwrap().count(), 0);
        }
    }
    #[test]
    fn inconsistent_local_header_is_rejected() {
        let input = tempfile::tempdir().unwrap();
        let out = tempfile::tempdir().unwrap();
        let mut file = make(
            input.path(),
            &[(
                "MooTool Next CPUI.app/Contents/Resources/safe.txt",
                b"fixture",
                0o644,
            )],
        );
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes).unwrap();
        let path = b"MooTool Next CPUI.app/Contents/Resources/safe.txt";
        let offset = bytes.windows(path.len()).position(|b| b == path).unwrap();
        // The first path is in the local header; preserve the central directory.
        bytes[offset + path.len() - 8] = b'x';
        let broken = input.path().join("inconsistent.zip");
        fs::write(&broken, bytes).unwrap();
        assert!(unzip(File::open(broken).unwrap(), out.path(), &Cancel::default()).is_err());
    }
    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "Requires exact signed local candidate ZIP from packaging script"]
    fn exact_macos_candidate_zip() {
        let path = std::env::var_os("MOOTOOL_CPUI_PACKAGE_FIXTURE").expect("fixture ZIP");
        let out = tempfile::tempdir().unwrap();
        let file = File::open(&path).unwrap();
        let app = validate_frozen(
            file,
            out.path(),
            env!("CARGO_PKG_VERSION"),
            &Cancel::default(),
        )
        .unwrap();
        assert!(app.join("Contents/MacOS/MooToolNextCPUI").is_file());
        assert!(verify_app(&app, "99.0.0").is_err());
    }
    #[test]
    fn zip_symlink_and_cancel_rejected() {
        let input = tempfile::tempdir().unwrap();
        let out = tempfile::tempdir().unwrap();
        let p = input.path().join("link.zip");
        let mut w = zip::ZipWriter::new(File::create(&p).unwrap());
        w.add_symlink(
            "MooTool Next CPUI.app/Contents/link",
            "../../escape",
            SimpleFileOptions::default().system(zip::System::Unix),
        )
        .unwrap();
        w.finish().unwrap();
        assert!(unzip(File::open(&p).unwrap(), out.path(), &Cancel::default()).is_err());
        let c = Cancel::default();
        c.request();
        assert!(unzip(File::open(p).unwrap(), out.path(), &c).is_err());
    }
}
