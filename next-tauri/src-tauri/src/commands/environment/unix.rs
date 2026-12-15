use super::{Entries, Scope, valid_key};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

fn read_file(path: &Path) -> Result<String, String> {
    match fs::read_to_string(path) {
        Ok(content) => Ok(content),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(error) => Err(error.to_string()),
    }
}

pub(super) fn read(scope: Scope) -> Result<Entries, String> {
    Ok(environment_assignments(&read_file(
        &persistent_environment_path(scope)?,
    )?))
}

pub(super) fn update(scope: Scope, key: &str, value: Option<&str>) -> Result<(), String> {
    let path = persistent_environment_path(scope)?;
    let previous = read_file(&path)?;
    let user = matches!(scope, Scope::User);
    let content = update_content(&previous, key, value, user || cfg!(target_os = "macos"));
    if content.len() > 1024 * 1024 || content.contains('\0') {
        return Err("environment file is invalid".into());
    }
    if user {
        write_user_environment(&path, &content)?;
        ensure_user_environment_profile(&path)?;
        sync_user_launch_environment(key, value);
        Ok(())
    } else {
        write_system_environment(&path, &content)
    }
}

fn write_user_environment(path: &Path, content: &str) -> Result<(), String> {
    let destination = if path.is_symlink() {
        fs::canonicalize(path).map_err(|error| error.to_string())?
    } else {
        path.to_owned()
    };
    let parent = destination
        .parent()
        .ok_or("Missing user environment directory")?;
    fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    // Stage a private file alongside the destination so a failed write keeps the old values.
    let mut file = tempfile::NamedTempFile::new_in(parent).map_err(|error| error.to_string())?;
    file.write_all(content.as_bytes())
        .map_err(|error| error.to_string())?;
    file.persist(destination)
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn update_content(previous: &str, key: &str, value: Option<&str>, shell: bool) -> String {
    let replacement = value.map(|value| {
        if shell {
            format!("export {key}='{}'", value.replace('\'', "'\\''"))
        } else {
            format!(
                r#"{key}="{}""#,
                value.replace('\\', "\\\\").replace('"', "\\\"")
            )
        }
    });
    let mut pending = replacement.as_deref();
    let mut lines = Vec::new();
    for line in previous.lines() {
        if environment_assignment(line).is_some_and(|(name, _)| name == key) {
            if let Some(new_line) = pending.take() {
                lines.push(new_line);
            }
        } else {
            lines.push(line);
        }
    }
    while lines.last() == Some(&"") {
        lines.pop();
    }
    lines.extend(pending);
    if lines.is_empty() {
        String::new()
    } else {
        format!("{}\n", lines.join("\n"))
    }
}

fn write_system_environment(path: &Path, content: &str) -> Result<(), String> {
    match fs::write(path, content.as_bytes()) {
        Ok(()) => return Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::PermissionDenied => {}
        Err(error) => return Err(error.to_string()),
    }
    if !cfg!(target_os = "macos") {
        return Err("writing the system environment requires administrator permission".into());
    }
    let mut temporary = tempfile::NamedTempFile::new().map_err(|error| error.to_string())?;
    temporary
        .write_all(content.as_bytes())
        .map_err(|error| error.to_string())?;
    let copy = format!(
        "/bin/cp {} {} && /bin/chmod 644 {}",
        shell_quote(&temporary.path().to_string_lossy()),
        shell_quote(&path.to_string_lossy()),
        shell_quote(&path.to_string_lossy())
    );
    std::process::Command::new("/usr/bin/osascript")
        .args([
            "-e",
            &format!(
                "do shell script {} with administrator privileges",
                apple_script_string(&copy)
            ),
        ])
        .status()
        .map_err(|error| error.to_string())
        .and_then(|status| {
            if status.success() {
                Ok(())
            } else {
                Err(format!("administrator approval failed ({status})"))
            }
        })
}

fn sync_user_launch_environment(key: &str, value: Option<&str>) {
    if !cfg!(target_os = "macos") {
        return;
    }
    let mut command = std::process::Command::new("/bin/launchctl");
    match value {
        Some(value) => command.args(["setenv", key, value]),
        None => command.args(["unsetenv", key]),
    };
    let _ = command.status();
}

fn environment_assignments(content: &str) -> Entries {
    let mut values = Entries::new();
    for line in content.split(['\n', '\r']) {
        let Some((key, value)) = environment_assignment(line) else {
            continue;
        };
        values.insert(key, value);
    }
    values
}

fn environment_assignment(line: &str) -> Option<(String, String)> {
    let trimmed = line.trim();
    let trimmed = trimmed
        .strip_prefix("export")
        .filter(|rest| rest.starts_with(char::is_whitespace))
        .unwrap_or(trimmed);
    let (key, value) = trimmed.split_once('=')?;
    let key = key.trim();
    if !valid_key(key) {
        return None;
    }
    Some((key.to_string(), unquote_environment_value(value.trim())))
}

fn unquote_environment_value(value: &str) -> String {
    if value.len() >= 2 && value.starts_with('\'') && value.ends_with('\'') {
        return value[1..value.len() - 1].replace("'\\''", "'");
    }
    if value.len() >= 2 && value.starts_with('"') && value.ends_with('"') {
        return value[1..value.len() - 1]
            .replace("\\\"", "\"")
            .replace("\\\\", "\\");
    }
    value.to_string()
}

fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\"'\"'"))
}

fn apple_script_string(value: &str) -> String {
    format!("\"{}\"", value.replace('\\', "\\\\").replace('"', "\\\""))
}

fn persistent_environment_path(scope: Scope) -> Result<PathBuf, String> {
    match scope {
        Scope::User => Ok(PathBuf::from(
            std::env::var_os("HOME").ok_or("home directory is unavailable")?,
        )
        .join(".MooTool")
        .join("environment")),
        Scope::System if cfg!(target_os = "macos") => Ok(PathBuf::from("/etc/zshenv")),
        Scope::System => Ok(PathBuf::from("/etc/environment")),
    }
}

fn ensure_user_environment_profile(environment_path: &Path) -> Result<(), String> {
    let home = std::env::var("HOME").map_err(|_| "home directory is unavailable".to_string())?;
    let profile_name = if cfg!(target_os = "macos") {
        ".zshenv"
    } else {
        ".profile"
    };
    let profile = PathBuf::from(home).join(profile_name);
    append_profile_source(&profile, environment_path)
}

fn append_profile_source(profile: &Path, environment_path: &Path) -> Result<(), String> {
    let current = read_file(profile)?;
    const MARKER: &str = "# >>> MooTool environment >>>";
    if current.contains(MARKER) {
        return Ok(());
    }
    let separator = if current.is_empty() || current.ends_with('\n') {
        ""
    } else {
        "\n"
    };
    let quoted = environment_path.to_string_lossy().replace('\'', "'\\''");
    let block =
        format!("{MARKER}\n[ -f '{quoted}' ] && . '{quoted}'\n# <<< MooTool environment <<<\n");
    fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(profile)
        .and_then(|mut file| file.write_all(format!("{separator}{block}").as_bytes()))
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replaces_the_user_file_privately_without_touching_other_files() {
        use std::os::unix::fs::PermissionsExt;
        let home = tempfile::tempdir().unwrap();
        let path = home.path().join(".MooTool/environment");
        write_user_environment(&path, "export NAME='first'\n").unwrap();
        write_user_environment(&path, "export NAME='second'\n").unwrap();
        assert_eq!(read_file(&path).unwrap(), "export NAME='second'\n");
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o077, 0);
        assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 1);
    }

    #[test]
    fn preserves_symlinks_and_appends_a_single_profile_block() {
        let home = tempfile::tempdir().unwrap();
        let target = home.path().join("dotfile");
        let path = home.path().join("user's environment");
        let profile = home.path().join(".profile");
        fs::write(&target, "A=old").unwrap();
        std::os::unix::fs::symlink(&target, &path).unwrap();
        write_user_environment(&path, "A=new").unwrap();
        assert!(path.is_symlink());
        assert_eq!(read_file(&target).unwrap(), "A=new");

        fs::write(&profile, "# keep").unwrap();
        append_profile_source(&profile, &path).unwrap();
        append_profile_source(&profile, &path).unwrap();
        let content = read_file(&profile).unwrap();
        assert!(content.starts_with("# keep\n# >>> MooTool environment >>>\n"));
        assert_eq!(content.matches(">>> MooTool").count(), 1);
        assert!(content.contains(r"user'\''s environment"));
    }

    #[test]
    fn updates_only_the_requested_assignment() {
        let original =
            "# keep\r\nexport\tJAVA_HOME = '/old'\r\nOTHER=42\r\nJAVA_HOME=duplicate\r\n";
        let edited = update_content(original, "JAVA_HOME", Some("/opt/jdk's"), true);
        assert_eq!(
            edited,
            "# keep\nexport JAVA_HOME='/opt/jdk'\\''s'\nOTHER=42\n"
        );
        assert_eq!(environment_assignments(&edited)["JAVA_HOME"], "/opt/jdk's");
        assert_eq!(
            update_content(original, "JAVA_HOME", None, true),
            "# keep\nOTHER=42\n"
        );
    }

    #[test]
    fn round_trips_quotes_and_empty_assignments() {
        let edited = update_content("", "NAME", Some("a\\b\"c"), false);
        assert_eq!(edited, "NAME=\"a\\\\b\\\"c\"\n");
        assert_eq!(environment_assignments(&edited)["NAME"], "a\\b\"c");
        assert_eq!(
            update_content(&edited, "NAME", Some(""), false),
            "NAME=\"\"\n"
        );
    }
}
