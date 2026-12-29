//! Strict installer package validation. An archive is never unpacked by a
//! system shell or into an existing application. Extraction is only into a
//! new private staging directory controlled by the updater.
use super::{files, task::Cancel};
use sha2::{Digest, Sha512};
use std::os::unix::fs::{MetadataExt, PermissionsExt, symlink};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, File, OpenOptions},
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
};
use unicode_normalization::UnicodeNormalization;
use zip::{CompressionMethod, ZipArchive};

const MAX_ENTRIES: usize = 4096;
const MAX_EXPANDED: u64 = 512 * 1024 * 1024;
const MAX_ENTRY: u64 = 256 * 1024 * 1024;
const APP: &str = "MooTool Next Flutter.app";
const EXEC: &str = "MooTool Next Flutter";
const BUNDLE_ID: &str = "com.rememberber.mootool.next.flutter";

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

fn approved_link(name: &str) -> Option<String> {
    for framework in ["App", "FlutterMacOS"] {
        let base = format!("{APP}/Contents/Frameworks/{framework}.framework");
        if name == format!("{base}/Versions/Current") {
            return Some("A".into());
        }
        if name == format!("{base}/Resources") {
            return Some("Versions/Current/Resources".into());
        }
        if name == format!("{base}/{framework}") {
            return Some(format!("Versions/Current/{framework}"));
        }
    }
    None
}
fn executable(name: &str) -> bool {
    name == format!("{APP}/Contents/MacOS/{EXEC}")
        || name == format!("{APP}/Contents/MacOS/mootool-flutter-pdf-helper")
        || ["App", "FlutterMacOS"]
            .iter()
            .any(|f| name == format!("{APP}/Contents/Frameworks/{f}.framework/Versions/A/{f}"))
}
fn unzip(mut file: File, root: &Path, c: &Cancel) -> Result<PathBuf, String> {
    file.seek(SeekFrom::Start(0))
        .map_err(|_| "Cannot rewind signed ZIP")?;
    let mut zip = ZipArchive::new(file).map_err(|_| "Invalid ZIP archive")?;
    if zip.is_empty() || zip.len() > MAX_ENTRIES {
        return Err("Archive entry count exceeds limits".into());
    }
    // Require full local/central header consistency and reject overlaps,
    // duplicate or unlisted local entries before any extraction. The parser's
    // default by_index methods do not enforce this automatically.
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
        let link = entry.is_symlink();
        if entry.encrypted()
            || link
                && (dir || approved_link(&name).is_none() || entry.size() > 128 || ty != 0o120000)
            || !matches!(
                entry.compression(),
                CompressionMethod::Stored | CompressionMethod::Deflated
            )
            || !matches!(ty, 0 | 0o040000 | 0o100000 | 0o120000)
            || (!link && ty == 0o120000)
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
        let exec = mode & 0o111 != 0;
        let known_exec = executable(&name);
        let aot_library = name == format!("{APP}/Contents/Frameworks/App.framework/Versions/A/App");
        if !dir && !link && (exec && !known_exec || known_exec && !exec && !aot_library) {
            return Err("Unexpected executable file or missing executable mode".into());
        }
        plan.push((name, dir, exec, link, entry.size()));
    }
    let mut links = Vec::new();
    for (i, (name, dir, exec, link, size)) in plan.into_iter().enumerate() {
        c.check()?;
        let out = root.join(&name);
        if link {
            let mut entry = zip.by_index(i).map_err(|_| "Cannot read framework link")?;
            let mut target = Vec::new();
            (&mut entry)
                .take(129)
                .read_to_end(&mut target)
                .map_err(|_| "Invalid framework link")?;
            let expected = approved_link(&name).ok_or("Unexpected framework link")?;
            if target != expected.as_bytes() || target.len() as u64 != size {
                return Err("Framework link target not permitted".into());
            }
            links.push((out, expected));
            continue;
        }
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
    // Never extract through a link. All six known links are created after
    // regular files; directory collision checks excluded their descendants.
    if links.len() != 6 {
        return Err("Required Flutter framework links missing".into());
    }
    for (out, target) in &links {
        c.check()?;
        let parent = out.parent().ok_or("Missing framework parent")?;
        if !parent.is_dir() {
            return Err("Missing framework directory".into());
        }
        symlink(target, out).map_err(|_| "Cannot create validated framework link")?;
    }
    let app = root.join(APP);
    let canonical_frameworks = fs::canonicalize(app.join("Contents/Frameworks"))
        .map_err(|_| "Cannot resolve framework root")?;
    for (out, _) in links {
        let real = fs::canonicalize(out).map_err(|_| "Broken framework link")?;
        if !real.starts_with(&canonical_frameworks) {
            return Err("Framework link escaped app".into());
        }
    }
    c.check()?;
    Ok(app)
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
pub fn verify_app(app: &Path, version: &str) -> Result<(), String> {
    let p = app.join("Contents/Info.plist");
    if super::files::fingerprint(&p)?.size > 64 * 1024 {
        return Err("Application metadata exceeds bound".into());
    }
    for (key, expected) in [
        ("CFBundleIdentifier", BUNDLE_ID),
        ("CFBundleExecutable", EXEC),
        ("CFBundleShortVersionString", version),
        ("CFBundlePackageType", "APPL"),
    ] {
        if plist(&p, key)? != expected {
            return Err("Application bundle identity or version mismatch".into());
        }
    }
    let build = plist(&p, "CFBundleVersion")?;
    if build.is_empty()
        || build.len() > 10
        || !build.bytes().all(|b| b.is_ascii_digit())
        || build.starts_with('0')
    {
        return Err("Invalid application build number".into());
    }
    for leaf in [
        format!("Contents/MacOS/{EXEC}"),
        "Contents/MacOS/mootool-flutter-pdf-helper".into(),
        "Contents/Frameworks/FlutterMacOS.framework/Versions/A/FlutterMacOS".into(),
        "Contents/Frameworks/App.framework/Versions/A/App".into(),
    ] {
        verify_macho(&app.join(leaf))?;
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
fn verify_macho(path: &Path) -> Result<(), String> {
    let mut f = files::open_regular(path)?;
    let len = files::identity(&f)?.size;
    let cpu = if cfg!(target_arch = "aarch64") {
        0x0100000cu32
    } else {
        0x01000007
    };
    let mut header = [0u8; 8];
    f.read_exact(&mut header).map_err(|_| "Invalid Mach-O")?;
    if u32::from_be_bytes(header[..4].try_into().unwrap()) == 0xcafebabe {
        let n = u32::from_be_bytes(header[4..].try_into().unwrap());
        if !(1..=2).contains(&n) {
            return Err("Unexpected universal architecture count".into());
        }
        let mut slices = Vec::new();
        let mut types = BTreeSet::new();
        for _ in 0..n {
            let mut arch = [0u8; 20];
            f.read_exact(&mut arch).map_err(|_| "Invalid fat Mach-O")?;
            let arch_cpu = u32::from_be_bytes(arch[..4].try_into().unwrap());
            let offset = u32::from_be_bytes(arch[8..12].try_into().unwrap()) as u64;
            let size = u32::from_be_bytes(arch[12..16].try_into().unwrap()) as u64;
            if !matches!(arch_cpu, 0x0100000c | 0x01000007)
                || !types.insert(arch_cpu)
                || offset < 8 + 20 * u64::from(n)
                || size < 8
                || offset.checked_add(size).is_none_or(|end| end > len)
            {
                return Err("Invalid fat architecture bounds".into());
            }
            slices.push((offset, size, arch_cpu));
        }
        if !types.contains(&cpu) {
            return Err("Host architecture missing".into());
        }
        slices.sort_by_key(|s| s.0);
        if slices.windows(2).any(|w| w[0].0 + w[0].1 > w[1].0) {
            return Err("Overlapping Mach-O slices".into());
        }
        for (offset, _, arch_cpu) in slices {
            f.seek(SeekFrom::Start(offset))
                .and_then(|_| f.read_exact(&mut header))
                .map_err(|_| "Invalid fat Mach-O slice")?;
            if u32::from_le_bytes(header[..4].try_into().unwrap()) != 0xfeedfacf
                || u32::from_le_bytes(header[4..].try_into().unwrap()) != arch_cpu
            {
                return Err("Fat Mach-O slice identity mismatch".into());
            }
        }
    } else if u32::from_le_bytes(header[..4].try_into().unwrap()) != 0xfeedfacf
        || u32::from_le_bytes(header[4..].try_into().unwrap()) != cpu
    {
        return Err("Unexpected executable architecture".into());
    }
    Ok(())
}
/// Accept the exact size and SHA-512 only from the independently reverified
/// signed manifest. This does not itself authorize any app installation.
pub struct Candidate {
    pub stage: tempfile::TempDir,
    pub app: PathBuf,
}
pub fn preflight(
    archive: &Path,
    expected_size: u64,
    expected_sha: &str,
    version: &str,
    parent: &Path,
    c: &Cancel,
) -> Result<Candidate, String> {
    if expected_size == 0
        || expected_size > 256 * 1024 * 1024
        || expected_sha.len() != 128
        || !expected_sha
            .bytes()
            .all(|x| x.is_ascii_hexdigit() && !x.is_ascii_uppercase())
    {
        return Err("Invalid signed archive identity".into());
    }
    let stage = tempfile::Builder::new()
        .prefix(".mootool-flutter-candidate-")
        .permissions(fs::Permissions::from_mode(0o700))
        .tempdir_in(parent)
        .map_err(|_| "Cannot create private staging")?;
    let mut input = files::open_regular(archive)?;
    let md = input.metadata().map_err(|_| "Cannot inspect archive")?;
    if md.nlink() != 1 || md.uid() != unsafe { libc::geteuid() } {
        return Err("Unsafe cached package".into());
    }
    let id = files::identity(&input)?;
    if id.size != expected_size {
        return Err("Archive size mismatch".into());
    }
    let mut frozen = tempfile::tempfile_in(stage.path()).map_err(|_| "Cannot freeze archive")?;
    let mut digest = Sha512::new();
    let mut buf = [0u8; 65536];
    let mut count = 0u64;
    loop {
        c.check()?;
        let n = input.read(&mut buf).map_err(|_| "Cannot read archive")?;
        if n == 0 {
            break;
        }
        count += n as u64;
        if count > id.size {
            return Err("Archive grew".into());
        }
        digest.update(&buf[..n]);
        frozen
            .write_all(&buf[..n])
            .map_err(|_| "Cannot freeze archive")?;
    }
    if count != id.size
        || hex::encode(digest.finalize()) != expected_sha
        || files::identity(&input)? != id
        || files::fingerprint(archive)? != id
    {
        return Err("Archive identity or SHA-512 mismatch".into());
    }
    frozen.sync_all().map_err(|_| "Cannot flush archive")?;
    let app = unzip(frozen, stage.path(), c)?;
    verify_app(&app, version)?;
    c.check()?;
    Ok(Candidate { stage, app })
}
#[cfg(test)]
mod tests {
    use super::*;
    use zip::write::SimpleFileOptions;
    #[test]
    fn rejects_escape_and_unapproved_framework_links() {
        assert!(normalized(b"../escape").is_err());
        assert!(normalized(b"MooTool Next Flutter.app/Contents/../escape").is_err());
        assert!(
            approved_link(
                "MooTool Next Flutter.app/Contents/Frameworks/App.framework/Versions/Current"
            )
            .is_some()
        );
        assert!(approved_link("MooTool Next Flutter.app/Contents/MacOS/not-allowed").is_none());
        let temp = tempfile::tempdir().unwrap();
        let archive = temp.path().join("bad.zip");
        let mut writer = zip::ZipWriter::new(File::create(&archive).unwrap());
        writer
            .add_symlink(
                format!("{APP}/Contents/Frameworks/App.framework/Versions/Current"),
                "../../../../escape",
                SimpleFileOptions::default(),
            )
            .unwrap();
        writer.finish().unwrap();
        let out = tempfile::tempdir().unwrap();
        assert!(
            unzip(
                File::open(&archive).unwrap(),
                out.path(),
                &Cancel::default()
            )
            .is_err()
        );
        assert!(
            !out.path()
                .join(APP)
                .join("Contents/Frameworks/App.framework/Versions/Current")
                .exists()
        );
    }
    #[test]
    fn rejects_local_central_header_differential() {
        let input = tempfile::tempdir().unwrap();
        let archive = input.path().join("fixture.zip");
        let name = format!("{APP}/Contents/Resources/safe.txt");
        let mut writer = zip::ZipWriter::new(File::create(&archive).unwrap());
        writer
            .start_file(&name, SimpleFileOptions::default().unix_permissions(0o644))
            .unwrap();
        writer.write_all(b"synthetic").unwrap();
        writer.finish().unwrap();
        let mut bytes = fs::read(&archive).unwrap();
        let at = bytes
            .windows(name.len())
            .position(|b| b == name.as_bytes())
            .unwrap();
        bytes[at + name.len() - 8] = b'x';
        fs::write(&archive, bytes).unwrap();
        let out = tempfile::tempdir().unwrap();
        assert!(unzip(File::open(archive).unwrap(), out.path(), &Cancel::default()).is_err());
        assert_eq!(fs::read_dir(out.path()).unwrap().count(), 0);
    }
    #[test]
    #[ignore = "Uses actual isolated ARM/X64 Flutter release zip fixture"]
    fn real_flutter_package() {
        let path = PathBuf::from(std::env::var_os("FLUTTER_TEST_SIGNED_ZIP").unwrap());
        assert!(
            fs::canonicalize(&path)
                .unwrap()
                .starts_with(fs::canonicalize("/tmp").unwrap())
        );
        let data = fs::read(&path).unwrap();
        let sha = hex::encode(Sha512::digest(&data));
        let out = tempfile::tempdir().unwrap();
        let expected =
            std::env::var("FLUTTER_TEST_SIGNED_VERSION").unwrap_or_else(|_| "0.5.0".into());
        let wrong = if expected == "0.6.0" {
            "0.7.0"
        } else {
            "0.6.0"
        };
        let candidate = preflight(
            &path,
            data.len() as u64,
            &sha,
            &expected,
            out.path(),
            &Cancel::default(),
        )
        .unwrap();
        assert!(
            candidate
                .app
                .join("Contents/Frameworks/App.framework/App")
                .exists()
        );
        assert!(
            preflight(
                &path,
                data.len() as u64,
                &sha,
                wrong,
                out.path(),
                &Cancel::default()
            )
            .is_err()
        );
        assert!(
            preflight(
                &path,
                data.len() as u64,
                &"0".repeat(128),
                &expected,
                out.path(),
                &Cancel::default()
            )
            .is_err()
        );
    }
}
