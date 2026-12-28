//! Installer entrypoint preparation, not an installation entrypoint.
//! Only the running, correctly sealed CPUI bundle may supply a helper.
//! The actual restart transaction remains disabled until every gate is wired.
#![allow(dead_code)]
use super::{files, task::Cancel, update_package};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
};
pub(super) const EXEC: &str = "MooToolNextCPUI";
pub(super) const HELPER: &str = "cpui-installer-helper";
const MAX_EXEC: u64 = 64 * 1024 * 1024;
pub struct Installed {
    pub app: PathBuf,
    pub executable: PathBuf,
    pub parent: PathBuf,
    version: String,
}
pub(super) fn owned_dir(path: &Path) -> Result<(), String> {
    let m = fs::symlink_metadata(path).map_err(|_| "Cannot inspect installation folder")?;
    if !m.is_dir()
        || m.file_type().is_symlink()
        || m.uid() != unsafe { libc::geteuid() }
        || m.mode() & 0o022 != 0
        || fs::canonicalize(path).map_err(|_| "Cannot resolve installation folder")? != path
    {
        return Err("Protected or unsafe installation folder; use manual installation".into());
    }
    Ok(())
}
impl Installed {
    pub fn current() -> Result<Self, String> {
        let exe = std::env::current_exe().map_err(|_| "Cannot identify running application")?;
        let home = directories::BaseDirs::new().ok_or("Missing home directory")?;
        let home =
            fs::canonicalize(home.home_dir()).map_err(|_| "Cannot resolve home directory")?;
        let install = Self::identify(&exe, env!("CARGO_PKG_VERSION"))?;
        if !install.app.starts_with(&home) || install.app == home {
            return Err("Automatic updates require a user-owned installation in your home directory; use manual installation".into());
        }
        Ok(install)
    }
    pub(super) fn identify(exe: &Path, version: &str) -> Result<Self, String> {
        super::update::Version::parse(version)?;
        if !exe.is_absolute()
            || fs::canonicalize(exe).map_err(|_| "Cannot resolve running executable")? != exe
            || exe.file_name().and_then(|s| s.to_str()) != Some(EXEC)
        {
            return Err("Running executable is not the canonical CPUI bundle executable".into());
        }
        let mac = exe.parent().ok_or("Missing executable directory")?;
        let contents = mac.parent().ok_or("Missing bundle Contents")?;
        let app = contents.parent().ok_or("Missing application bundle")?;
        if mac.file_name().and_then(|s| s.to_str()) != Some("MacOS")
            || contents.file_name().and_then(|s| s.to_str()) != Some("Contents")
            || app.extension().and_then(|s| s.to_str()) != Some("app")
        {
            return Err("Not an installed CPUI application; use manual installation".into());
        }
        let parent = app.parent().ok_or("Missing application parent")?;
        for dir in [parent, app, contents, mac] {
            owned_dir(dir)?;
        }
        let m = fs::symlink_metadata(exe).map_err(|_| "Cannot inspect running executable")?;
        if !m.is_file()
            || m.file_type().is_symlink()
            || m.nlink() != 1
            || m.uid() != unsafe { libc::geteuid() }
            || m.mode() & 0o022 != 0
        {
            return Err("Unsafe running executable".into());
        }
        update_package::verify_app(app, version)?;
        Ok(Self {
            app: app.to_owned(),
            executable: exe.to_owned(),
            parent: parent.to_owned(),
            version: version.into(),
        })
    }
    /// Freeze the OLD running executable into the private stage. This is not
    /// a new updater provided by the downloaded release. Execution must await
    /// validated private plan, confirmed restart and exact old-process exit.
    pub fn copy_helper(&self, stage: &Path, c: &Cancel) -> Result<(PathBuf, String), String> {
        update_package::verify_app(&self.app, &self.version)?;
        owned_dir(stage)?;
        if stage.parent() != Some(self.parent.as_path())
            || !stage
                .file_name()
                .and_then(|x| x.to_str())
                .is_some_and(|x| x.starts_with(".mootool-cpui-candidate-"))
            || fs::symlink_metadata(stage)
                .map_err(|_| "Cannot inspect helper staging")?
                .mode()
                & 0o077
                != 0
        {
            return Err("Invalid private helper stage".into());
        }
        let mut source = files::open_regular(&self.executable)?;
        let id = files::identity(&source)?;
        if id.size == 0 || id.size > MAX_EXEC {
            return Err("Invalid old executable size".into());
        }
        let path = stage.join(HELPER);
        let mut dest = OpenOptions::new()
            .create_new(true)
            .write(true)
            .mode(0o500)
            .custom_flags(libc::O_NOFOLLOW)
            .open(&path)
            .map_err(|_| "Cannot create private helper")?;
        let mut hash = Sha256::new();
        let mut buf = [0u8; 65536];
        let mut count = 0u64;
        loop {
            c.check()?;
            let n = source
                .read(&mut buf)
                .map_err(|_| "Cannot read old executable")?;
            if n == 0 {
                break;
            }
            count += n as u64;
            if count > id.size {
                return Err("Old executable grew".into());
            }
            hash.update(&buf[..n]);
            dest.write_all(&buf[..n])
                .map_err(|_| "Cannot copy private helper")?;
        }
        if count != id.size
            || files::identity(&source)? != id
            || files::fingerprint(&self.executable)? != id
        {
            return Err("Old executable changed during staging".into());
        }
        dest.sync_all().map_err(|_| "Cannot flush private helper")?;
        File::open(stage)
            .and_then(|f| f.sync_all())
            .map_err(|_| "Cannot flush helper stage")?;
        let expected = hex::encode(hash.finalize());
        verify_helper(&path, &expected, c)?;
        // The old code seal must still verify after the helper is copied.
        update_package::verify_app(&self.app, &self.version)?;
        Ok((path, expected))
    }
}
pub(super) fn old_exec_sha(path: &Path, c: &Cancel) -> Result<String, String> {
    let mut f = files::open_regular(path)?;
    let id = files::identity(&f)?;
    if id.size == 0 || id.size > MAX_EXEC {
        return Err("Invalid original executable".into());
    }
    let mut hash = Sha256::new();
    let mut b = [0u8; 65536];
    let mut count = 0u64;
    loop {
        c.check()?;
        let n = f
            .read(&mut b)
            .map_err(|_| "Cannot read original executable")?;
        if n == 0 {
            break;
        }
        count += n as u64;
        if count > id.size {
            return Err("Original executable grew".into());
        }
        hash.update(&b[..n]);
    }
    if count != id.size || files::identity(&f)? != id || files::fingerprint(path)? != id {
        return Err("Original executable changed".into());
    }
    Ok(hex::encode(hash.finalize()))
}
pub(super) fn verify_helper(path: &Path, expected: &str, c: &Cancel) -> Result<(), String> {
    let m = fs::symlink_metadata(path).map_err(|_| "Cannot inspect helper")?;
    if !m.is_file()
        || m.file_type().is_symlink()
        || m.nlink() != 1
        || m.uid() != unsafe { libc::geteuid() }
        || m.mode() & 0o777 != 0o500
    {
        return Err("Helper is not a protected owned executable".into());
    }
    let mut f = files::open_regular(path)?;
    let id = files::identity(&f)?;
    if id.size == 0 || id.size > MAX_EXEC {
        return Err("Invalid helper size".into());
    }
    let mut hash = Sha256::new();
    let mut b = [0u8; 65536];
    let mut total = 0u64;
    loop {
        c.check()?;
        let n = f.read(&mut b).map_err(|_| "Cannot read helper")?;
        if n == 0 {
            break;
        }
        total += n as u64;
        if total > id.size {
            return Err("Helper changed".into());
        }
        hash.update(&b[..n]);
    }
    if total != id.size
        || hex::encode(hash.finalize()) != expected
        || files::identity(&f)? != id
        || files::fingerprint(path)? != id
    {
        return Err("Helper bytes changed".into());
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    #[test]
    fn arbitrary_or_unbundled_executable_rejected() {
        assert!(Installed::identify(&std::env::current_exe().unwrap(), "0.7.0").is_err());
        assert!(Installed::identify(Path::new("/usr/bin/true"), "0.7.0").is_err());
    }
    #[test]
    #[ignore = "Requires an isolated, actual, sealed CPUI fixture, never the user's installed app"]
    fn actual_old_bundle_identity_and_private_helper() {
        let app = fs::canonicalize(std::env::var_os("CPUI_TEST_OLD_APP").unwrap()).unwrap();
        assert!(app.starts_with(fs::canonicalize(std::env::temp_dir()).unwrap()));
        let exe = app.join("Contents/MacOS").join(EXEC);
        let installed = Installed::identify(&exe, "0.7.0").unwrap();
        assert!(Installed::identify(&exe, "0.8.0").is_err());
        let stage = tempfile::Builder::new()
            .prefix(".mootool-cpui-candidate-")
            .permissions(fs::Permissions::from_mode(0o700))
            .tempdir_in(&installed.parent)
            .unwrap();
        let (helper, sha) = installed
            .copy_helper(stage.path(), &Cancel::default())
            .unwrap();
        assert!(verify_helper(&helper, &sha, &Cancel::default()).is_ok());
        assert!(verify_helper(&helper, &"0".repeat(64), &Cancel::default()).is_err());
        assert!(
            installed
                .copy_helper(stage.path(), &Cancel::default())
                .is_err()
        );
        assert!(Installed::identify(&exe, "0.7.0").is_ok());
    }
}
