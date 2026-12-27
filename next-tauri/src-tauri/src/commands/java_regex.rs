use std::{process::Stdio, sync::Mutex, time::Duration};

use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use tauri::State;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    sync::oneshot,
};

use crate::{
    commands::code_runtime::runtime_environment,
    contracts::{code_runtime::CodeRuntimeId, error::AppResult, settings::RuntimeSettings},
    repositories::settings::SettingsRepository,
};

const JAVA_SOURCE: &str = include_str!("MooToolRegex.java");
const MAX_STDOUT_BYTES: usize = 2 * 1024 * 1024;

#[derive(Default)]
pub struct JavaRegexManager {
    active: Mutex<Option<(String, oneshot::Sender<()>)>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JavaRegexRequest {
    request_id: String,
    pattern: String,
    source: String,
    options: JavaRegexOptions,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct JavaRegexOptions {
    global: bool,
    ignore_case: bool,
    multiline: bool,
    dot_all: bool,
}

impl JavaRegexRequest {
    fn stdin(&self) -> Result<String, String> {
        if self.request_id.is_empty()
            || self.request_id.len() > 128
            || !self
                .request_id
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'-')
        {
            return Err("invalid Java regex request".into());
        }
        if self.pattern.encode_utf16().count() > 16_000
            || self.source.encode_utf16().count() > 1_000_000
        {
            return Err("REGEX_INPUT_LIMIT".into());
        }
        let flags = (u8::from(self.options.ignore_case) << 1)
            | (u8::from(self.options.multiline) << 3)
            | (u8::from(self.options.dot_all) << 5);
        let mut data = String::new();
        STANDARD.encode_string(&self.pattern, &mut data);
        data.push('\n');
        STANDARD.encode_string(&self.source, &mut data);
        data.push_str(&format!("\n{flags}\n{}\n", self.options.global));
        Ok(data)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JavaRegexRun {
    stdout: String,
    stderr: String,
    exit_code: Option<i32>,
    timed_out: bool,
    cancelled: bool,
}

#[tauri::command]
pub async fn match_java_regex(
    manager: State<'_, JavaRegexManager>,
    settings: State<'_, SettingsRepository>,
    request: JavaRegexRequest,
) -> AppResult<JavaRegexRun> {
    let stdin = request.stdin()?;
    let cancelled = manager.start(&request.request_id)?;
    let result = run_java(
        &settings.snapshot().runtime,
        &stdin,
        cancelled,
        Duration::from_secs(5),
    )
    .await;
    manager.finish(&request.request_id);
    Ok(result?)
}

#[tauri::command]
pub fn cancel_java_regex(manager: State<'_, JavaRegexManager>, request_id: String) -> bool {
    manager.cancel(&request_id)
}

async fn run_java(
    settings: &RuntimeSettings,
    stdin: &str,
    mut cancelled: oneshot::Receiver<()>,
    deadline: Duration,
) -> Result<JavaRegexRun, String> {
    let environment = runtime_environment(false).await;
    let java = environment
        .resolve(settings, CodeRuntimeId::Java)
        .ok_or_else(|| "JDK 11+ is required".to_string())?;
    let directory = tempfile::tempdir()
        .map_err(|error| format!("failed to create Java regex directory: {error}"))?;
    let file = directory.path().join("MooToolRegex.java");
    tokio::fs::write(&file, JAVA_SOURCE)
        .await
        .map_err(|error| format!("failed to write Java regex source: {error}"))?;
    if cancelled.try_recv() != Err(oneshot::error::TryRecvError::Empty) {
        return Ok(stopped_run(false));
    }
    let mut command = environment.command(&java);
    command
        .arg("-Xmx128m")
        // A one-shot source launcher spends most of its time compiling javac
        // itself. Keep the five-second deadline, including startup and stdin.
        .arg("-XX:+IgnoreUnrecognizedVMOptions")
        .arg("-XX:TieredStopAtLevel=1")
        .arg("MooToolRegex.java")
        .current_dir(directory.path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let mut child = command
        .spawn()
        .map_err(|error| format!("JDK 11+ is required: {error}"))?;
    let mut input = child.stdin.take().ok_or("Java regex stdin unavailable")?;
    let stdout = child.stdout.take().ok_or("Java regex stdout unavailable")?;
    let stderr = child.stderr.take().ok_or("Java regex stderr unavailable")?;
    // Drain both streams during input. A Java launcher that never reads stdin
    // must still obey the same cancellation and timeout as the matcher.
    let execute = async {
        let write = async move {
            // A launcher may close stdin early and explain the failure on stderr.
            let _ = input.write_all(stdin.as_bytes()).await;
            let _ = input.shutdown().await;
        };
        tokio::join!(
            child.wait(),
            write,
            read_limited(stdout, MAX_STDOUT_BYTES),
            read_limited(stderr, 4096)
        )
    };
    let timed_out = tokio::select! {
        _ = &mut cancelled => false,
        _ = tokio::time::sleep(deadline) => true,
        (status, (), stdout, stderr) = execute => {
            let (stdout, exceeded) = stdout?;
            if exceeded { return Err("REGEX_OUTPUT_LIMIT".into()); }
            return Ok(JavaRegexRun {
                stdout,
                stderr: stderr?.0,
                exit_code: status.map_err(|error| format!("failed to wait for Java regex: {error}"))?.code(),
                timed_out: false,
                cancelled: false,
            });
        }
    };
    let _ = child.kill().await;
    Ok(stopped_run(timed_out))
}

fn stopped_run(timed_out: bool) -> JavaRegexRun {
    JavaRegexRun {
        stdout: String::new(),
        stderr: String::new(),
        exit_code: None,
        timed_out,
        cancelled: !timed_out,
    }
}

async fn read_limited(
    mut reader: impl tokio::io::AsyncRead + Unpin,
    limit: usize,
) -> Result<(String, bool), String> {
    let mut collected = Vec::new();
    let mut buffer = [0u8; 4096];
    let mut exceeded = false;
    loop {
        let count = reader
            .read(&mut buffer)
            .await
            .map_err(|error| format!("failed to read Java regex output: {error}"))?;
        if count == 0 {
            break;
        }
        let take = count.min(limit.saturating_sub(collected.len()));
        exceeded |= take < count;
        collected.extend_from_slice(&buffer[..take]);
    }
    Ok((String::from_utf8_lossy(&collected).into_owned(), exceeded))
}

impl JavaRegexManager {
    fn start(&self, id: &str) -> Result<oneshot::Receiver<()>, String> {
        let mut active = self
            .active
            .lock()
            .map_err(|_| "Java regex state poisoned")?;
        let (send, receive) = oneshot::channel();
        // Dropping the previous sender wakes its running request.
        *active = Some((id.to_owned(), send));
        Ok(receive)
    }

    fn finish(&self, id: &str) {
        if let Ok(mut active) = self.active.lock()
            && active.as_ref().is_some_and(|(current, _)| current == id)
        {
            active.take();
        }
    }

    fn cancel(&self, id: &str) -> bool {
        if let Ok(mut active) = self.active.lock()
            && active
                .as_ref()
                .is_some_and(|(current, _)| id.is_empty() || current == id)
        {
            active.take();
            return true;
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request() -> JavaRegexRequest {
        serde_json::from_value(serde_json::json!({
            "requestId": "java-regex-test",
            "pattern": "(moo)$",
            "source": "中".repeat(999_997) + "MOO",
            "options": { "global": false, "ignoreCase": true, "multiline": true, "dotAll": true }
        }))
        .unwrap()
    }

    #[test]
    fn validates_utf16_before_encoding_and_passes_flags_to_java() {
        let mut req = request();
        let input = req.stdin().unwrap();
        assert!(input.len() > 2_000_000);
        assert!(input.ends_with("\n42\nfalse\n"));
        assert_eq!(
            STANDARD.decode(input.lines().nth(1).unwrap()).unwrap(),
            req.source.as_bytes()
        );
        req.source.push('x');
        assert_eq!(req.stdin().unwrap_err(), "REGEX_INPUT_LIMIT");
        req.source.clear();
        req.pattern = "😀".repeat(8_000);
        assert!(req.stdin().is_ok());
        req.pattern.push('x');
        assert!(req.stdin().is_err());
    }

    #[tokio::test]
    async fn replacing_a_match_only_cancels_its_own_request() {
        let manager = JavaRegexManager::default();
        let first = manager.start("old").unwrap();
        let second = manager.start("new").unwrap();
        assert!(first.await.is_err());
        manager.finish("old");
        assert!(!manager.cancel("old"));
        assert!(manager.cancel("new"));
        assert!(second.await.is_err());
        assert!(!manager.cancel("new"));
    }

    #[tokio::test]
    async fn detects_output_overflow_instead_of_decoding_partial_rows() {
        assert_eq!(
            read_limited("abc".as_bytes(), 3).await.unwrap(),
            ("abc".into(), false)
        );
        assert_eq!(
            read_limited("abcd".as_bytes(), 3).await.unwrap(),
            ("abc".into(), true)
        );
    }

    #[tokio::test]
    async fn runs_full_length_chinese_input_on_an_available_jdk() {
        let settings = RuntimeSettings::default();
        if runtime_environment(false)
            .await
            .resolve(&settings, CodeRuntimeId::Java)
            .is_none()
        {
            return;
        }
        let (_send, cancel) = oneshot::channel();
        // Verify the full input and capture offsets even on a cold CI JVM.
        // Only guard against a hung child here. The desktop command keeps its 5s limit.
        let result = run_java(
            &settings,
            &request().stdin().unwrap(),
            cancel,
            Duration::from_secs(60),
        )
        .await
        .unwrap();
        assert!(!result.timed_out, "Java regex process did not finish");
        assert!(!result.cancelled, "Java regex was unexpectedly cancelled");
        assert_eq!(result.exit_code, Some(0), "{}", result.stderr);
        assert_eq!(result.stdout.trim_end(), "M\t999997\tTU9P\tTU9P");
    }
}
