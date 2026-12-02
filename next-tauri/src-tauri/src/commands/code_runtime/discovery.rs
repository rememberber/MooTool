use std::{
    collections::BTreeMap,
    ffi::{OsStr, OsString},
    path::{Path, PathBuf},
    process::{ExitStatus, Stdio},
    time::Duration,
};

use tokio::{
    io::{AsyncRead, AsyncReadExt},
    process::Command,
    sync::Mutex,
};

use crate::contracts::{
    code_runtime::{CodeRuntimeId, CodeRuntimeStatus},
    settings::{RuntimeSettings, is_runtime_command_name},
};

const PROBE_TIMEOUT: Duration = Duration::from_secs(3);
const MAX_PROBE_OUTPUT: u64 = 1024 * 1024;
static RUNTIME_ENVIRONMENT: Mutex<Option<RuntimeEnvironment>> = Mutex::const_new(None);

#[derive(Clone)]
pub(crate) struct RuntimeEnvironment {
    overrides: BTreeMap<OsString, OsString>,
    paths: Vec<PathBuf>,
}

pub(crate) async fn runtime_environment(refresh: bool) -> RuntimeEnvironment {
    let mut cached = RUNTIME_ENVIRONMENT.lock().await;
    if !refresh && let Some(environment) = cached.as_ref() {
        return environment.clone();
    }
    let environment = RuntimeEnvironment::load().await;
    *cached = Some(environment.clone());
    environment
}

impl RuntimeEnvironment {
    async fn load() -> Self {
        let mut overrides = login_shell_environment().await;
        let lookup = |key: &str| {
            overrides
                .get(OsStr::new(key))
                .cloned()
                .or_else(|| std::env::var_os(key))
        };
        let path = lookup("PATH").unwrap_or_default();
        let process_path = std::env::var_os("PATH").unwrap_or_default();
        let mut paths: Vec<_> = std::env::split_paths(&path)
            .chain(std::env::split_paths(&process_path))
            .collect();
        for name in ["JAVA_HOME", "GROOVY_HOME"] {
            if let Some(home) = lookup(name) {
                paths.push(PathBuf::from(home).join("bin"));
            }
        }
        #[cfg(windows)]
        for (key, location) in [
            ("ProgramFiles", "nodejs"),
            ("LOCALAPPDATA", "Programs/nodejs"),
        ] {
            if let Some(value) = lookup(key) {
                paths.push(PathBuf::from(value).join(location));
            }
        }
        #[cfg(not(windows))]
        {
            paths.extend(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
            if let Some(home) = lookup("HOME").map(PathBuf::from) {
                paths.extend(
                    [
                        ".local/bin",
                        ".volta/bin",
                        ".asdf/shims",
                        ".local/share/mise/shims",
                    ]
                    .map(|name| home.join(name)),
                );
            }
            paths.extend(["/usr/bin", "/bin", "/usr/sbin", "/sbin"].map(PathBuf::from));
        }
        let mut unique = std::collections::HashSet::new();
        paths.retain(|path| path.is_absolute() && unique.insert(path.clone()));
        if let Ok(path) = std::env::join_paths(&paths) {
            overrides.insert("PATH".into(), path);
        }
        Self { overrides, paths }
    }

    pub(crate) fn command(&self, executable: &Path) -> Command {
        let mut command = Command::new(executable);
        command.envs(&self.overrides);
        command
    }

    fn find_command(&self, names: &[&str]) -> Option<PathBuf> {
        self.paths
            .iter()
            .find_map(|directory| find_in_directory(directory, names))
    }

    pub(crate) fn resolve(&self, settings: &RuntimeSettings, id: CodeRuntimeId) -> Option<PathBuf> {
        let configured = configured_runtime(settings, id);
        if configured.is_empty() {
            return self.find_command(default_commands(id));
        }
        let path = Path::new(configured);
        if path.is_absolute() {
            return is_executable(path).then(|| path.to_path_buf());
        }
        is_runtime_command_name(configured)
            .then(|| self.find_command(&[configured]))
            .flatten()
    }

    pub(super) fn java_compiler(&self, settings: &RuntimeSettings, java: &Path) -> Option<PathBuf> {
        java.parent()
            .and_then(|directory| find_in_directory(directory, &["javac"]))
            .or_else(|| {
                configured_runtime(settings, CodeRuntimeId::Java)
                    .is_empty()
                    .then(|| self.find_command(&["javac"]))
                    .flatten()
            })
    }

    pub(super) async fn detect(
        &self,
        settings: &RuntimeSettings,
        id: CodeRuntimeId,
    ) -> CodeRuntimeStatus {
        let mut result = CodeRuntimeStatus {
            id,
            available: false,
            command: configured_runtime(settings, id).to_string(),
            version: String::new(),
        };
        if result.command.is_empty() {
            result.command = default_commands(id)[0].into();
        }
        let Some(path) = self.resolve(settings, id) else {
            return result;
        };
        result.command = path.display().to_string();
        let mut command = self.command(&path);
        command.arg(if matches!(id, CodeRuntimeId::Java) {
            "-version"
        } else {
            "--version"
        });
        if let Some((status, stdout, stderr)) = capture_output(command).await
            && status.success()
        {
            result.available = true;
            result.version = [&stdout, &stderr]
                .into_iter()
                .find_map(|bytes| {
                    let output = String::from_utf8_lossy(bytes);
                    output.trim().lines().next().map(str::to_owned)
                })
                .unwrap_or_default();
        }
        result
    }
}

fn configured_runtime(settings: &RuntimeSettings, id: CodeRuntimeId) -> &str {
    match id {
        CodeRuntimeId::Java => &settings.java_path,
        CodeRuntimeId::Groovy => &settings.groovy_path,
        CodeRuntimeId::Python => &settings.python_path,
        CodeRuntimeId::Node => &settings.node_path,
    }
    .trim()
}

pub(super) fn default_commands(id: CodeRuntimeId) -> &'static [&'static str] {
    match id {
        CodeRuntimeId::Java => &["java"],
        CodeRuntimeId::Groovy => &["groovy"],
        CodeRuntimeId::Python if cfg!(windows) => &["python", "python3"],
        CodeRuntimeId::Python => &["python3", "python"],
        CodeRuntimeId::Node => &["node"],
    }
}

fn find_in_directory(directory: &Path, names: &[&str]) -> Option<PathBuf> {
    names.iter().find_map(|name| {
        #[cfg(windows)]
        if !name.to_ascii_lowercase().ends_with(".exe") {
            let executable = directory.join(format!("{name}.exe"));
            if is_executable(&executable) {
                return Some(executable);
            }
        }
        let candidate = directory.join(name);
        is_executable(&candidate).then_some(candidate)
    })
}

fn is_executable(path: &Path) -> bool {
    let Ok(metadata) = path.metadata() else {
        return false;
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o111 == 0 {
            return false;
        }
    }
    metadata.is_file()
}

#[cfg(unix)]
async fn login_shell_environment() -> BTreeMap<OsString, OsString> {
    use std::os::unix::ffi::OsStrExt;

    const KEYS: &[&str] = &[
        "PATH",
        "HOME",
        "USERPROFILE",
        "TMPDIR",
        "TMP",
        "TEMP",
        "LANG",
        "LC_ALL",
        "JAVA_HOME",
        "GROOVY_HOME",
    ];
    const MARKER: &[u8] = b"\0MOOTOOL_ENV\0";
    let fallback = if cfg!(target_os = "macos") {
        "/bin/zsh"
    } else {
        "/bin/bash"
    };
    let shell = std::env::var_os("SHELL")
        .filter(|shell| Path::new(shell).is_absolute())
        .unwrap_or_else(|| fallback.into());
    let mut command = Command::new(shell);
    command.args(["-ilc", "printf '\\000MOOTOOL_ENV\\000'; /usr/bin/env -0"]);
    if let Some(home) = std::env::var_os("HOME").filter(|home| Path::new(home).is_dir()) {
        command.current_dir(home);
    }
    let Some((status, stdout, _)) = capture_output(command).await else {
        return BTreeMap::new();
    };
    let Some(marker) = stdout
        .windows(MARKER.len())
        .position(|chunk| chunk == MARKER)
        .filter(|_| status.success())
    else {
        return BTreeMap::new();
    };
    stdout[marker + MARKER.len()..]
        .split(|byte| *byte == 0)
        .filter_map(|entry| {
            let delimiter = entry.iter().position(|byte| *byte == b'=')?;
            let key = std::str::from_utf8(&entry[..delimiter]).ok()?;
            KEYS.contains(&key).then(|| {
                (
                    key.into(),
                    OsStr::from_bytes(&entry[delimiter + 1..]).into(),
                )
            })
        })
        .collect()
}

#[cfg(not(unix))]
async fn login_shell_environment() -> BTreeMap<OsString, OsString> {
    BTreeMap::new()
}

async fn capture_output(mut command: Command) -> Option<(ExitStatus, Vec<u8>, Vec<u8>)> {
    async fn read(stream: impl AsyncRead + Unpin) -> std::io::Result<Vec<u8>> {
        let mut output = Vec::new();
        stream
            .take(MAX_PROBE_OUTPUT + 1)
            .read_to_end(&mut output)
            .await?;
        Ok(output)
    }

    #[cfg(windows)]
    command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .ok()?;
    let stdout = child.stdout.take()?;
    let stderr = child.stderr.take()?;
    let (status, stdout, stderr) = tokio::time::timeout(PROBE_TIMEOUT, async {
        tokio::try_join!(child.wait(), read(stdout), read(stderr))
    })
    .await
    .ok()?
    .ok()?;
    if stdout.len() as u64 > MAX_PROBE_OUTPUT || stderr.len() as u64 > MAX_PROBE_OUTPUT {
        return None;
    }
    Some((status, stdout, stderr))
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[tokio::test]
    async fn detects_executable_commands_using_the_version_exit_status() {
        let directory = tempfile::tempdir().unwrap();
        let unusable = directory.path().join("java");
        std::fs::write(&unusable, "#!/bin/sh\nexit 0\n").unwrap();
        let java = directory.path().join("custom-java");
        std::fs::write(&java, "#!/bin/sh\n[ \"$1\" = '-version' ] || exit 1\nprintf 'Fixture JDK\\nsecond line\\n' >&2\n").unwrap();
        std::fs::set_permissions(&java, std::fs::Permissions::from_mode(0o755)).unwrap();
        let environment = RuntimeEnvironment {
            overrides: BTreeMap::new(),
            paths: vec![directory.path().into()],
        };
        let mut settings = RuntimeSettings::default();
        let missing = environment.detect(&settings, CodeRuntimeId::Java).await;
        assert!(!missing.available);
        assert_eq!(missing.command, "java");

        settings.java_path = "custom-java".into();
        let detected = environment.detect(&settings, CodeRuntimeId::Java).await;
        assert!(detected.available);
        assert_eq!(detected.command, java.display().to_string());
        assert_eq!(detected.version, "Fixture JDK");

        std::fs::write(
            &java,
            "#!/bin/sh\nprintf 'unusable installation\\n' >&2\nexit 1\n",
        )
        .unwrap();
        settings.java_path = java.display().to_string();
        let failed = environment.detect(&settings, CodeRuntimeId::Java).await;
        assert!(!failed.available);
        assert!(failed.version.is_empty());
        assert_eq!(failed.command, settings.java_path);
    }
}
