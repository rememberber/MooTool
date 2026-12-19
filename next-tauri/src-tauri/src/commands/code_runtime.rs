use std::{
    collections::HashMap,
    path::Path,
    process::Stdio,
    sync::{
        Arc, LazyLock, Mutex,
        atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering},
    },
    time::{Duration, Instant},
};

use tauri::ipc::Channel;
use tokio::{
    io::{AsyncRead, AsyncReadExt},
    process::Command,
    sync::Notify,
};

use crate::contracts::{
    code_runtime::{CodeOutputEvent, CodeRunResult, CodeRunSpec, CodeRuntimeId, CodeRuntimeStatus},
    error::AppResult,
    settings::RuntimeSettings,
};
use crate::repositories::settings::SettingsRepository;

mod discovery;
use discovery::default_commands;
pub(crate) use discovery::runtime_environment;

const MAX_CODE_BYTES: usize = 1024 * 1024;
const STOP_GRACE: Duration = Duration::from_millis(1200);
const MAX_OUTPUT_BYTES: usize = 2 * 1024 * 1024;

#[derive(Default)]
pub struct CodeExecutionManager {
    active: Mutex<HashMap<String, Arc<ProcessControl>>>,
}

#[derive(Default)]
struct ProcessControl {
    pid: AtomicU32,
    cancelled: AtomicBool,
    stop: Notify,
}

impl CodeExecutionManager {
    fn register(&self, id: &str) -> Result<Arc<ProcessControl>, String> {
        if !(8..=80).contains(&id.len())
            || !id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
        {
            return Err("invalid code run ID".into());
        }
        let mut active = self
            .active
            .lock()
            .map_err(|_| "code execution state poisoned")?;
        if active.contains_key(id) {
            return Err("code run ID is already active".into());
        }
        let control = Arc::new(ProcessControl::default());
        active.insert(id.into(), control.clone());
        Ok(control)
    }
    fn finish(&self, id: &str) {
        if let Ok(mut active) = self.active.lock() {
            active.remove(id);
        }
    }
    fn cancel(&self, id: &str) -> bool {
        let control = self
            .active
            .lock()
            .ok()
            .and_then(|active| active.get(id).cloned());
        if let Some(control) = control {
            if !control.cancelled.swap(true, Ordering::SeqCst) {
                control.stop.notify_one();
            }
            true
        } else {
            false
        }
    }
    pub(crate) fn shutdown(&self) {
        if let Ok(active) = self.active.lock() {
            for control in active.values() {
                control.cancelled.store(true, Ordering::SeqCst);
                kill_process(control.pid.load(Ordering::SeqCst), true);
                control.stop.notify_one();
            }
        }
    }
}

#[tauri::command]
pub async fn detect_code_runtimes(
    settings: tauri::State<'_, SettingsRepository>,
) -> AppResult<Vec<CodeRuntimeStatus>> {
    let runtime_settings = settings.snapshot().runtime;
    let environment = runtime_environment(true).await;
    let (java, groovy, python, node) = tokio::join!(
        environment.detect(&runtime_settings, CodeRuntimeId::Java),
        environment.detect(&runtime_settings, CodeRuntimeId::Groovy),
        environment.detect(&runtime_settings, CodeRuntimeId::Python),
        environment.detect(&runtime_settings, CodeRuntimeId::Node),
    );
    Ok(vec![java, groovy, python, node])
}

#[tauri::command]
pub async fn run_code(
    manager: tauri::State<'_, CodeExecutionManager>,
    settings: tauri::State<'_, SettingsRepository>,
    spec: CodeRunSpec,
    output: Channel<CodeOutputEvent>,
) -> AppResult<CodeRunResult> {
    validate_spec(&spec)?;
    let control = manager.register(&spec.request_id)?;
    let request_id = spec.request_id.clone();
    let result = run_owned(spec, control, output, settings.snapshot().runtime).await;
    manager.finish(&request_id);
    Ok(result?)
}

#[tauri::command]
pub fn cancel_code_run(
    manager: tauri::State<'_, CodeExecutionManager>,
    request_id: String,
) -> bool {
    manager.cancel(&request_id)
}

async fn run_owned(
    spec: CodeRunSpec,
    control: Arc<ProcessControl>,
    output: Channel<CodeOutputEvent>,
    runtime_settings: RuntimeSettings,
) -> Result<CodeRunResult, String> {
    let directory = tempfile::tempdir()
        .map_err(|error| format!("failed to create runtime directory: {error}"))?;
    let environment = runtime_environment(false).await;
    let program = environment
        .resolve(&runtime_settings, spec.runtime)
        .ok_or_else(|| {
            let runtime = default_commands(spec.runtime)[0];
            format!("{runtime} runtime was not found")
        })?;
    let mut arguments = prepare_source(directory.path(), spec.runtime, &spec.code).await?;
    arguments.extend(spec.arguments.iter().cloned());
    let working = if spec.working_directory.trim().is_empty() {
        directory.path().to_path_buf()
    } else {
        let path = tokio::fs::canonicalize(spec.working_directory.trim())
            .await
            .map_err(|_| "runtime working directory does not exist")?;
        if !path.is_dir() {
            return Err("runtime working directory is not a directory".into());
        }
        path
    };
    execute_child(
        environment.command(&program),
        &arguments,
        &working,
        &spec,
        control,
        output,
        &runtime_settings.environment,
    )
    .await
}

fn java_source_name(code: &str) -> String {
    static PUBLIC_TYPE: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(r"\bpublic\s+(?:(?:abstract|final|sealed|non-sealed)\s+)*(?:class|record|interface|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)").unwrap()
    });
    let name = PUBLIC_TYPE
        .captures(code)
        .and_then(|captures| captures.get(1))
        .map_or("Main", |name| name.as_str());
    format!("{name}.java")
}

fn display_argument(value: &str) -> String {
    if value
        .chars()
        .any(|c| c.is_whitespace() || matches!(c, '"' | '\''))
    {
        serde_json::to_string(value).unwrap_or_default()
    } else {
        value.to_owned()
    }
}

async fn prepare_source(
    directory: &Path,
    runtime: CodeRuntimeId,
    code: &str,
) -> Result<Vec<String>, String> {
    let path = match runtime {
        CodeRuntimeId::Java => directory.join(java_source_name(code)),
        CodeRuntimeId::Groovy => directory.join("main.groovy"),
        CodeRuntimeId::Python => directory.join("main.py"),
        CodeRuntimeId::Node => directory.join("main.mjs"),
    };
    tokio::fs::write(&path, code)
        .await
        .map_err(|error| format!("failed to write runtime source: {error}"))?;
    let mut arguments = Vec::new();
    if matches!(runtime, CodeRuntimeId::Python) {
        arguments.push("-u".into());
    }
    arguments.push(path.display().to_string());
    Ok(arguments)
}

async fn execute_child(
    mut command: Command,
    arguments: &[String],
    working: &Path,
    spec: &CodeRunSpec,
    control: Arc<ProcessControl>,
    output: Channel<CodeOutputEvent>,
    environment: &std::collections::BTreeMap<String, String>,
) -> Result<CodeRunResult, String> {
    let timeout = Duration::from_millis(spec.timeout_ms.clamp(1000, 120_000));
    let program = command.as_std().get_program().to_string_lossy();
    let command_text = std::iter::once(program.as_ref())
        .chain(arguments.iter().map(String::as_str))
        .map(display_argument)
        .collect::<Vec<_>>()
        .join(" ");
    if control.cancelled.load(Ordering::SeqCst) {
        return Ok(CodeRunResult {
            request_id: spec.request_id.clone(),
            runtime: spec.runtime,
            command: command_text,
            exit_code: None,
            stdout: String::new(),
            stderr: String::new(),
            duration_ms: 0,
            cancelled: true,
            timed_out: false,
            truncated: false,
        });
    }
    command
        .args(arguments)
        .current_dir(working)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .envs(environment)
        .kill_on_drop(true);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.as_std_mut().process_group(0);
    }
    let started = Instant::now();
    let mut child = command
        .spawn()
        .map_err(|error| format!("failed to start runtime: {error}"))?;
    let pid = child.id().unwrap_or_default();
    control.pid.store(pid, Ordering::SeqCst);
    let budget = OutputBudget::default();
    let mut stdout = Vec::new();
    let mut stderr = Vec::new();
    let mut timed_out = false;
    let mut status = None;
    {
        let out = child.stdout.take().ok_or("runtime stdout unavailable")?;
        let err = child.stderr.take().ok_or("runtime stderr unavailable")?;
        // A descendant can inherit a pipe after the main process exits. Keep
        // cancellation and the deadline active until both streams reach EOF.
        let finish = async {
            let wait = async {
                let exit = child
                    .wait()
                    .await
                    .map_err(|error| format!("failed to wait for runtime: {error}"))?;
                status = Some(exit);
                Ok::<(), String>(())
            };
            tokio::try_join!(
                wait,
                read_stream(
                    out,
                    "stdout",
                    &spec.request_id,
                    &output,
                    &budget,
                    &mut stdout
                ),
                read_stream(
                    err,
                    "stderr",
                    &spec.request_id,
                    &output,
                    &budget,
                    &mut stderr
                ),
            )
            .map(|_| ())
        };
        tokio::pin!(finish);
        let completed = tokio::select! {
            result = &mut finish => { result?; true }
            _ = control.stop.notified() => false,
            _ = budget.overflow.notified() => false,
            _ = tokio::time::sleep(timeout) => { timed_out = true; false }
        };
        if !completed {
            kill_process(pid, false);
            match tokio::time::timeout(STOP_GRACE, &mut finish).await {
                Ok(result) => result?,
                Err(_) => {
                    kill_process(pid, true);
                    // Do not wait indefinitely on an inherited pipe after escalation.
                    if let Ok(result) =
                        tokio::time::timeout(Duration::from_millis(500), &mut finish).await
                    {
                        result?;
                    }
                }
            }
        }
    }
    control.pid.store(0, Ordering::SeqCst);
    if status.is_none() {
        let _ = child.kill().await;
    }
    Ok(CodeRunResult {
        request_id: spec.request_id.clone(),
        runtime: spec.runtime,
        exit_code: status.and_then(|exit| exit.code()),
        stdout: String::from_utf8_lossy(&stdout).into_owned(),
        stderr: String::from_utf8_lossy(&stderr).into_owned(),
        duration_ms: started.elapsed().as_millis(),
        command: command_text,
        timed_out,
        cancelled: control.cancelled.load(Ordering::SeqCst),
        truncated: budget.truncated.load(Ordering::SeqCst),
    })
}

#[derive(Default)]
struct OutputBudget {
    received: AtomicUsize,
    truncated: AtomicBool,
    overflow: Notify,
}

impl OutputBudget {
    fn claim(&self, count: usize) -> usize {
        let received = self.received.fetch_add(count, Ordering::Relaxed);
        let remaining = MAX_OUTPUT_BYTES.saturating_sub(received);
        let allowed = remaining.min(count);
        if allowed < count && !self.truncated.swap(true, Ordering::SeqCst) {
            self.overflow.notify_one();
        }
        allowed
    }
}

async fn read_stream(
    mut reader: impl AsyncRead + Unpin,
    stream: &str,
    request_id: &str,
    output: &Channel<CodeOutputEvent>,
    budget: &OutputBudget,
    collected: &mut Vec<u8>,
) -> Result<(), String> {
    let mut emitted = 0;
    let mut buffer = [0u8; 4096];
    loop {
        let count = reader
            .read(&mut buffer)
            .await
            .map_err(|error| format!("failed to read runtime {stream}: {error}"))?;
        if count == 0 {
            break;
        }
        let take = budget.claim(count);
        if take == 0 {
            break;
        }
        collected.extend_from_slice(&buffer[..take]);
        // Delay an incomplete UTF-8 suffix until the following read.
        let pending = &collected[emitted..];
        let end = complete_utf8_prefix(pending);
        if end > 0 {
            let _ = output.send(CodeOutputEvent {
                request_id: request_id.to_owned(),
                stream: stream.into(),
                text: String::from_utf8_lossy(&pending[..end]).into_owned(),
            });
            emitted += end;
        }
    }
    if emitted < collected.len() {
        let _ = output.send(CodeOutputEvent {
            request_id: request_id.to_owned(),
            stream: stream.into(),
            text: String::from_utf8_lossy(&collected[emitted..]).into_owned(),
        });
    }
    Ok(())
}

fn complete_utf8_prefix(bytes: &[u8]) -> usize {
    let mut rest = bytes;
    while let Err(error) = std::str::from_utf8(rest) {
        let Some(len) = error.error_len() else {
            return bytes.len() - rest.len() + error.valid_up_to();
        };
        rest = &rest[error.valid_up_to() + len..];
    }
    bytes.len()
}

fn validate_spec(spec: &CodeRunSpec) -> Result<(), String> {
    if spec.code.len() > MAX_CODE_BYTES {
        return Err("Code exceeds 1 MB limit".into());
    }
    if spec.arguments.len() > 40
        || spec
            .arguments
            .iter()
            .any(|argument| argument.encode_utf16().count() > 1000 || argument.contains('\0'))
    {
        return Err("Invalid runtime arguments".into());
    }
    if spec.working_directory.encode_utf16().count() > 1000 || spec.working_directory.contains('\0')
    {
        return Err("Invalid runtime working directory".into());
    }
    Ok(())
}

#[cfg(unix)]
fn kill_process(pid: u32, force: bool) {
    if pid > 0 {
        let _ = std::process::Command::new("/bin/kill")
            .args([
                if force { "-KILL" } else { "-TERM" },
                "--",
                &format!("-{pid}"),
            ])
            .stderr(Stdio::null())
            .status();
    }
}
#[cfg(windows)]
fn kill_process(pid: u32, _force: bool) {
    if pid > 0 {
        let _ = std::process::Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .status();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn spec() -> CodeRunSpec {
        CodeRunSpec {
            request_id: "runner-fixture".into(),
            runtime: CodeRuntimeId::Node,
            code: "console.log(1)".into(),
            timeout_ms: 30_000,
            arguments: vec![],
            working_directory: String::new(),
        }
    }

    #[test]
    fn validates_runtime_limits() {
        let mut spec = spec();
        spec.code = "中".repeat(MAX_CODE_BYTES / 3) + "a";
        spec.arguments.push("😀".repeat(500));
        assert!(validate_spec(&spec).is_ok());
        spec.code.push('b');
        assert!(validate_spec(&spec).is_err());
        spec.code.clear();
        spec.arguments[0].push('x');
        assert!(validate_spec(&spec).is_err());
        spec.arguments[0] = "before\0after".into();
        assert!(validate_spec(&spec).is_err());
        spec.arguments.clear();
        spec.working_directory = "😀".repeat(501);
        assert!(validate_spec(&spec).is_err());
        let defaults: CodeRunSpec = serde_json::from_value(serde_json::json!({
            "runtime": "node", "code": "1", "requestId": "test-123"
        }))
        .unwrap();
        assert_eq!(defaults.timeout_ms, 30_000);
        assert!(defaults.arguments.is_empty());
    }

    #[test]
    fn matches_public_java_types_and_quotes_displayed_arguments() {
        for (source, filename) in [
            ("class Example {}", "Main.java"),
            ("public final class Hello {}", "Hello.java"),
            ("public record Report(int a) {}", "Report.java"),
            ("public sealed interface Shape {}", "Shape.java"),
            ("public enum $Mode {A}", "$Mode.java"),
        ] {
            assert_eq!(java_source_name(source), filename);
        }
        assert_eq!(display_argument("one"), "one");
        assert_eq!(display_argument("a b"), r#""a b""#);
        assert_eq!(display_argument("a\"b"), r#""a\"b""#);
    }

    #[test]
    fn streaming_never_splits_unicode_characters() {
        let input = "a你😀".as_bytes();
        for (len, expected) in [0, 1, 1, 1, 4, 4, 4, 4, 8].into_iter().enumerate() {
            assert_eq!(complete_utf8_prefix(&input[..len]), expected);
        }
        assert_eq!(complete_utf8_prefix(&[0xff, 65, 0xe4]), 2);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn cancellation_escalates_when_term_is_ignored_and_preserves_output() {
        let directory = tempfile::tempdir().unwrap();
        let manager = Arc::new(CodeExecutionManager::default());
        let spec = spec();
        let control = manager.register(&spec.request_id).unwrap();
        assert!(manager.register(&spec.request_id).is_err());
        let cancel = manager.clone();
        let id = spec.request_id.clone();
        let channel = Channel::new(move |_| {
            assert!(cancel.cancel(&id));
            Ok(())
        });
        let result = tokio::time::timeout(
            Duration::from_secs(5),
            execute_child(
                Command::new("/bin/sh"),
                &[
                    "-c".into(),
                    "trap '' TERM; printf ready; exec /bin/sleep 12".into(),
                ],
                directory.path(),
                &spec,
                control,
                channel,
                &Default::default(),
            ),
        )
        .await
        .unwrap()
        .unwrap();
        manager.finish(&spec.request_id);
        assert!(!manager.cancel(&spec.request_id));
        assert_eq!(result.request_id, spec.request_id);
        assert!(result.cancelled && !result.timed_out);
        assert_eq!(result.stdout, "ready");
        assert!(result.duration_ms >= 1100);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn timeout_covers_inherited_output_after_parent_exits() {
        let directory = tempfile::tempdir().unwrap();
        let result = tokio::time::timeout(
            Duration::from_secs(5),
            execute_child(
                Command::new("/bin/sh"),
                &["-c".into(), "printf before; /bin/sleep 12 & exit 0".into()],
                directory.path(),
                &CodeRunSpec {
                    timeout_ms: 1000,
                    ..spec()
                },
                Arc::new(ProcessControl::default()),
                Channel::new(|_| Ok(())),
                &Default::default(),
            ),
        )
        .await
        .unwrap()
        .unwrap();
        assert!(result.timed_out && !result.cancelled);
        assert_eq!(result.stdout, "before");
        assert!(result.duration_ms >= 950);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn runs_source_with_the_configured_executable() {
        use std::os::unix::fs::PermissionsExt;

        let directory = tempfile::tempdir().unwrap();
        let executable = directory.path().join("fixture node");
        std::fs::write(&executable, "#!/bin/sh\n/bin/cat \"$1\"\n").unwrap();
        std::fs::set_permissions(&executable, std::fs::Permissions::from_mode(0o755)).unwrap();
        let settings = RuntimeSettings {
            node_path: executable.to_str().unwrap().into(),
            ..RuntimeSettings::default()
        };
        let result = run_owned(
            CodeRunSpec {
                request_id: "runtime-fixture".into(),
                runtime: CodeRuntimeId::Node,
                code: "MooTool runtime fixture output".into(),
                timeout_ms: 30_000,
                arguments: Vec::new(),
                working_directory: String::new(),
            },
            Arc::new(ProcessControl::default()),
            Channel::new(|_| Ok(())),
            settings,
        )
        .await
        .unwrap();
        assert_eq!(result.exit_code, Some(0));
        assert_eq!(result.stdout, "MooTool runtime fixture output");
        assert!(result.command.contains("main.mjs"));
        assert!(result.command.starts_with('"'));
        assert_eq!(result.request_id, "runtime-fixture");
        assert!(matches!(result.runtime, CodeRuntimeId::Node));
        assert!(!result.truncated);
    }

    #[tokio::test]
    async fn prepares_java_source_and_unbuffered_python() {
        let directory = tempfile::tempdir().unwrap();
        let java = prepare_source(directory.path(), CodeRuntimeId::Java, "class Example {}")
            .await
            .unwrap();
        assert_eq!(
            java,
            [directory.path().join("Main.java").display().to_string()]
        );
        assert_eq!(
            std::fs::read_to_string(&java[0]).unwrap(),
            "class Example {}"
        );

        let python = prepare_source(directory.path(), CodeRuntimeId::Python, "print('ok')")
            .await
            .unwrap();
        assert_eq!(
            python,
            [
                "-u".into(),
                directory.path().join("main.py").display().to_string()
            ]
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn stops_a_process_when_stdout_and_stderr_exceed_the_shared_limit() {
        let directory = tempfile::tempdir().unwrap();
        let script = format!(
            "printf 'diagnostic' >&2; head -c {MAX_OUTPUT_BYTES} /dev/zero | tr '\\000' x; exec sleep 15"
        );
        let result = execute_child(
            Command::new("/bin/sh"),
            &["-c".into(), script],
            directory.path(),
            &CodeRunSpec {
                timeout_ms: 5000,
                ..spec()
            },
            Arc::new(ProcessControl::default()),
            Channel::new(|_| Ok(())),
            &Default::default(),
        )
        .await
        .unwrap();
        assert_eq!(result.stdout.len() + result.stderr.len(), MAX_OUTPUT_BYTES);
        assert_eq!(result.stderr, "diagnostic");
        assert!(result.truncated);
        assert!(!result.timed_out);
    }
}
