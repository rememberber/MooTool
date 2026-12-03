use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering},
    },
    time::{Duration, Instant},
};

use tauri::ipc::Channel;
use tokio::{
    io::{AsyncRead, AsyncReadExt},
    process::Command,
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

const MAX_OUTPUT_BYTES: usize = 2 * 1024 * 1024;

#[derive(Default)]
pub struct CodeExecutionManager {
    active: Mutex<HashMap<String, Arc<ProcessControl>>>,
}

#[derive(Default)]
struct ProcessControl {
    pid: AtomicU32,
    cancelled: AtomicBool,
}

impl CodeExecutionManager {
    fn register(&self, id: &str) -> Result<Arc<ProcessControl>, String> {
        if id.is_empty() || id.len() > 128 {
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
            control.cancelled.store(true, Ordering::SeqCst);
            let pid = control.pid.load(Ordering::SeqCst);
            if pid > 0 {
                kill_process(pid, false);
            }
            true
        } else {
            false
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
    let started = Instant::now();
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
    arguments.extend(spec.arguments);
    let working = if spec.working_directory.trim().is_empty() {
        directory.path().to_path_buf()
    } else {
        PathBuf::from(spec.working_directory.trim())
    };
    let mut result = execute_child(
        environment.command(&program),
        &arguments,
        &working,
        Duration::from_millis(spec.timeout_ms),
        control,
        output,
        &runtime_settings.environment,
    )
    .await?;
    result.duration_ms = started.elapsed().as_millis();
    Ok(result)
}

async fn prepare_source(
    directory: &Path,
    runtime: CodeRuntimeId,
    code: &str,
) -> Result<Vec<String>, String> {
    let filename = match runtime {
        CodeRuntimeId::Java => "Main.java",
        CodeRuntimeId::Groovy => "main.groovy",
        CodeRuntimeId::Python => "main.py",
        CodeRuntimeId::Node => "main.mjs",
    };
    let path = directory.join(filename);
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
    timeout: Duration,
    control: Arc<ProcessControl>,
    output: Channel<CodeOutputEvent>,
    environment: &std::collections::BTreeMap<String, String>,
) -> Result<CodeRunResult, String> {
    let command_text = format!(
        "{} {}",
        command.as_std().get_program().to_string_lossy(),
        arguments.join(" ")
    );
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
    let mut child = command
        .spawn()
        .map_err(|error| format!("failed to start runtime: {error}"))?;
    control
        .pid
        .store(child.id().unwrap_or_default(), Ordering::SeqCst);
    if control.cancelled.load(Ordering::SeqCst) {
        kill_process(control.pid.load(Ordering::SeqCst), true);
    }
    let budget = Arc::new(OutputBudget {
        received: AtomicUsize::new(0),
        truncated: AtomicBool::new(false),
        control: control.clone(),
    });
    let stdout_task = tokio::spawn(read_stream(
        child.stdout.take().ok_or("runtime stdout unavailable")?,
        "stdout",
        output.clone(),
        budget.clone(),
    ));
    let stderr_task = tokio::spawn(read_stream(
        child.stderr.take().ok_or("runtime stderr unavailable")?,
        "stderr",
        output,
        budget.clone(),
    ));
    let mut timed_out = false;
    let status = match tokio::time::timeout(timeout, child.wait()).await {
        Ok(status) => status.map_err(|error| format!("failed to wait for runtime: {error}"))?,
        Err(_) => {
            timed_out = true;
            let pid = control.pid.load(Ordering::SeqCst);
            if pid > 0 {
                kill_process(pid, true);
            }
            let _ = child.start_kill();
            child
                .wait()
                .await
                .map_err(|error| format!("failed to stop timed-out runtime: {error}"))?
        }
    };
    control.pid.store(0, Ordering::SeqCst);
    let stdout = stdout_task
        .await
        .map_err(|error| format!("stdout reader failed: {error}"))??;
    let stderr = stderr_task
        .await
        .map_err(|error| format!("stderr reader failed: {error}"))??;
    Ok(CodeRunResult {
        exit_code: status.code(),
        stdout,
        stderr,
        duration_ms: 0,
        command: command_text,
        timed_out,
        cancelled: control.cancelled.load(Ordering::SeqCst),
        truncated: budget.truncated.load(Ordering::SeqCst),
    })
}

struct OutputBudget {
    received: AtomicUsize,
    truncated: AtomicBool,
    control: Arc<ProcessControl>,
}

impl OutputBudget {
    fn claim(&self, count: usize) -> usize {
        let received = self.received.fetch_add(count, Ordering::Relaxed);
        let remaining = MAX_OUTPUT_BYTES.saturating_sub(received);
        let allowed = remaining.min(count);
        if allowed < count && !self.truncated.swap(true, Ordering::SeqCst) {
            kill_process(self.control.pid.load(Ordering::SeqCst), true);
        }
        allowed
    }
}

async fn read_stream(
    mut reader: impl AsyncRead + Unpin,
    stream: &str,
    output: Channel<CodeOutputEvent>,
    budget: Arc<OutputBudget>,
) -> Result<String, String> {
    let mut collected = Vec::new();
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
        let _ = output.send(CodeOutputEvent {
            stream: stream.into(),
            text: String::from_utf8_lossy(&buffer[..take]).into_owned(),
        });
    }
    Ok(String::from_utf8_lossy(&collected).into_owned())
}

fn validate_spec(spec: &CodeRunSpec) -> Result<(), String> {
    if spec.code.len() > 2 * 1024 * 1024
        || spec.arguments.len() > 40
        || spec.arguments.iter().any(|argument| argument.len() > 1000)
    {
        return Err("code run exceeds local input limits".into());
    }
    if !(1_000..=120_000).contains(&spec.timeout_ms) {
        return Err("runtime timeout must be between 1 and 120 seconds".into());
    }
    if !spec.working_directory.trim().is_empty() {
        let path = Path::new(spec.working_directory.trim());
        if !path.is_absolute() || !path.is_dir() {
            return Err("runtime working directory must be an existing absolute directory".into());
        }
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
    #[test]
    fn validates_runtime_limits() {
        let spec = CodeRunSpec {
            request_id: "one".into(),
            runtime: CodeRuntimeId::Node,
            code: "console.log(1)".into(),
            timeout_ms: 30_000,
            arguments: vec![],
            working_directory: String::new(),
        };
        assert!(validate_spec(&spec).is_ok());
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
            Duration::from_secs(5),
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
