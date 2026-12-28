//! PDF helper protocol: trusted current executable, anonymous local file
//! handles, bounded binary frames, no path arguments or inherited secrets.
//! Parsing always happens in the child process, not the GUI.
use super::{
    pdf::{self, MAX_PDF, PdfResult},
    pdf_organize::{self, Selection},
    task::{Cancel, Progress},
};
use serde::{Deserialize, Serialize};
use std::{
    fs::File,
    io::{Read, Seek, SeekFrom, Write},
    path::Path,
    process::{Child, Command, Stdio},
    thread,
    time::{Duration, Instant},
};

pub const ARG: &str = "--flutter-pdf-worker-v1";
const MAX_HEADER: usize = 4096;
const MAX_FRAME: u64 = MAX_PDF as u64 + 8192;
const RSS_LIMIT: u64 = 768 * 1024 * 1024;

#[derive(Serialize, Deserialize, Clone, Copy)]
pub struct Request {
    pub quality: u8,
    pub dpi: Option<u16>,
    pub target: Option<usize>,
}
#[derive(Serialize, Deserialize)]
enum Operation {
    Compress(Request),
    Organize(Vec<Selection>),
}
impl Operation {
    fn target(&self) -> Option<usize> {
        match self {
            Self::Compress(r) => r.target,
            Self::Organize(_) => None,
        }
    }
}
#[derive(Serialize, Deserialize)]
struct Reply {
    original_size: usize,
    pages: usize,
    quality: Option<u8>,
    dpi: Option<u16>,
    resized_images: usize,
    attempts: usize,
    optimized_images: usize,
    target: Option<usize>,
    error: Option<String>,
}

fn write_frame<T: Serialize>(
    mut output: impl Write,
    metadata: &T,
    body: &[u8],
) -> Result<(), String> {
    let header = serde_json::to_vec(metadata).map_err(|_| "PDF metadata encoding failed")?;
    if header.is_empty() || header.len() > MAX_HEADER || body.len() > MAX_PDF {
        return Err("PDF worker frame exceeds limits".into());
    }
    output
        .write_all(&(header.len() as u32).to_be_bytes())
        .and_then(|_| output.write_all(&header))
        .and_then(|_| output.write_all(body))
        .and_then(|_| output.flush())
        .map_err(|_| "PDF worker write failed".into())
}
fn read_frame<T: for<'de> Deserialize<'de>>(mut input: impl Read) -> Result<(T, Vec<u8>), String> {
    let mut len = [0u8; 4];
    input
        .read_exact(&mut len)
        .map_err(|_| "Invalid PDF helper header")?;
    let len = u32::from_be_bytes(len) as usize;
    if len == 0 || len > MAX_HEADER {
        return Err("PDF helper header exceeds limit".into());
    }
    let mut header = vec![0; len];
    input
        .read_exact(&mut header)
        .map_err(|_| "Incomplete PDF helper header")?;
    let metadata = serde_json::from_slice(&header).map_err(|_| "Invalid PDF helper metadata")?;
    let mut body = vec![];
    input
        .take(MAX_PDF as u64 + 1)
        .read_to_end(&mut body)
        .map_err(|_| "PDF helper read failed")?;
    if body.len() > MAX_PDF {
        return Err("PDF helper body exceeds limit".into());
    }
    Ok((metadata, body))
}

#[cfg(unix)]
pub(crate) fn establish_limits() -> Result<(), String> {
    fn set(resource: libc::c_int, soft: u64, hard: u64) -> Result<(), String> {
        let limit = libc::rlimit {
            rlim_cur: soft as libc::rlim_t,
            rlim_max: hard as libc::rlim_t,
        };
        // SAFETY: local stack value points to a valid rlimit structure.
        if unsafe { libc::setrlimit(resource as _, &limit) } != 0 {
            Err("Cannot establish PDF helper limits".into())
        } else {
            Ok(())
        }
    }
    set(libc::RLIMIT_CPU as libc::c_int, 35, 40)?;
    set(libc::RLIMIT_FSIZE as libc::c_int, MAX_FRAME, MAX_FRAME)?;
    set(libc::RLIMIT_CORE as libc::c_int, 0, 0)?;
    #[cfg(target_os = "linux")]
    set(
        libc::RLIMIT_AS as libc::c_int,
        1024 * 1024 * 1024,
        1024 * 1024 * 1024,
    )?;
    // Independent deadline even if the parent stops unexpectedly.
    // SAFETY: alarm sets a process-local timer; no Rust callback installed.
    unsafe {
        libc::alarm(45);
    }
    Ok(())
}
#[cfg(not(unix))]
pub(crate) fn establish_limits() -> Result<(), String> {
    Ok(())
}

pub fn worker_main() -> Result<(), String> {
    if std::env::var("MOOTOOL_FLUTTER_PDF_WORKER").as_deref() != Ok("1") {
        return Err("Unexpected PDF helper launch".into());
    }
    establish_limits()?;
    let (request, body) = read_frame::<Operation>(std::io::stdin().lock())?;
    let result = match &request {
        Operation::Compress(r) => pdf::compress(
            &body,
            r.quality,
            r.dpi,
            r.target,
            Cancel::default(),
            Progress::default(),
        ),
        Operation::Organize(sources) => {
            pdf_organize::organize(&body, sources, Cancel::default(), Progress::default())
        }
    };
    match result {
        Ok(result) => {
            let reply = Reply {
                original_size: result.original_size,
                pages: result.pages,
                quality: result.quality,
                dpi: result.dpi,
                resized_images: result.resized_images,
                attempts: result.attempts,
                optimized_images: result.optimized_images,
                target: result.target,
                error: None,
            };
            write_frame(std::io::stdout().lock(), &reply, &result.data)
        }
        Err(error) => {
            let reply = Reply {
                original_size: body.len(),
                pages: 0,
                quality: None,
                dpi: None,
                resized_images: 0,
                attempts: 0,
                optimized_images: 0,
                target: request.target(),
                error: Some(error),
            };
            write_frame(std::io::stdout().lock(), &reply, &[])
        }
    }
}
#[cfg(target_os = "macos")]
pub(crate) fn resident_bytes(child: &Child) -> Option<u64> {
    let mut info = std::mem::MaybeUninit::<libc::rusage_info_v4>::zeroed();
    // SAFETY: libproc expects a pointer to a correctly sized rusage_info_v4;
    // the pid is the child this process just launched and monitors.
    let result = unsafe {
        libc::proc_pid_rusage(
            child.id() as libc::c_int,
            libc::RUSAGE_INFO_V4,
            info.as_mut_ptr().cast(),
        )
    };
    if result == 0 {
        Some(unsafe { info.assume_init() }.ri_resident_size)
    } else {
        None
    }
}
#[cfg(target_os = "linux")]
pub(crate) fn resident_bytes(child: &Child) -> Option<u64> {
    let value = std::fs::read_to_string(format!("/proc/{}/statm", child.id())).ok()?;
    let pages = value.split_whitespace().nth(1)?.parse::<u64>().ok()?;
    // SAFETY: sysconf requires no pointer argument.
    let page_size = unsafe { libc::sysconf(libc::_SC_PAGESIZE) };
    if page_size <= 0 {
        None
    } else {
        pages.checked_mul(page_size as u64)
    }
}
#[cfg(windows)]
pub(crate) fn resident_bytes(child: &Child) -> Option<u64> {
    use std::os::windows::io::AsRawHandle;
    #[repr(C)]
    struct Counters {
        cb: u32,
        page_fault_count: u32,
        peak_working_set: usize,
        working_set: usize,
        quota_peak_paged: usize,
        quota_paged: usize,
        quota_peak_nonpaged: usize,
        quota_nonpaged: usize,
        pagefile: usize,
        peak_pagefile: usize,
    }
    #[link(name = "psapi")]
    unsafe extern "system" {
        fn GetProcessMemoryInfo(
            process: *mut std::ffi::c_void,
            counters: *mut Counters,
            size: u32,
        ) -> i32;
    }
    let mut counters = std::mem::MaybeUninit::<Counters>::zeroed();
    let size = std::mem::size_of::<Counters>() as u32;
    // SAFETY: child owns a valid process handle; buffer has PROCESS_MEMORY_COUNTERS layout.
    let result = unsafe {
        (*counters.as_mut_ptr()).cb = size;
        GetProcessMemoryInfo(child.as_raw_handle(), counters.as_mut_ptr(), size)
    };
    if result != 0 {
        Some(unsafe { counters.assume_init() }.working_set as u64)
    } else {
        None
    }
}
#[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
pub(crate) fn resident_bytes(_: &Child) -> Option<u64> {
    None
}

struct Reap(Child);
impl Drop for Reap {
    fn drop(&mut self) {
        if self.0.try_wait().ok().flatten().is_none() {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
}
pub fn compress_selected(
    path: &Path,
    request: Request,
    cancel: Cancel,
    progress: Progress,
) -> Result<PdfResult, String> {
    let source = pdf::read_selected(path, &cancel)?;
    let executable = std::env::current_exe().map_err(|_| "Trusted PDF helper missing")?;
    run(
        &executable,
        &source,
        request,
        cancel,
        progress,
        Duration::from_secs(40),
    )
}
pub(crate) fn run(
    executable: &Path,
    source: &[u8],
    request: Request,
    cancel: Cancel,
    progress: Progress,
    timeout: Duration,
) -> Result<PdfResult, String> {
    run_operation(
        executable,
        source,
        Operation::Compress(request),
        cancel,
        progress,
        timeout,
    )
}
pub fn organize_selected(
    paths: &[(std::path::PathBuf, String)],
    cancel: Cancel,
    progress: Progress,
) -> Result<PdfResult, String> {
    if paths.is_empty() || paths.len() > 20 {
        return Err("Choose 1–20 PDFs".into());
    }
    let mut body = Vec::new();
    let mut selections = Vec::new();
    for (path, ranges) in paths {
        cancel.check()?;
        let bytes = pdf::read_selected(path, &cancel)?;
        if bytes.len() > MAX_PDF - body.len() {
            return Err("Combined PDF input exceeds 50 MiB".into());
        }
        selections.push(Selection {
            bytes: bytes.len(),
            ranges: ranges.clone(),
        });
        body.extend_from_slice(&bytes);
    }
    let executable = std::env::current_exe().map_err(|_| "Trusted PDF helper missing")?;
    run_operation(
        &executable,
        &body,
        Operation::Organize(selections),
        cancel,
        progress,
        Duration::from_secs(40),
    )
}
fn run_operation(
    executable: &Path,
    source: &[u8],
    request: Operation,
    cancel: Cancel,
    progress: Progress,
    timeout: Duration,
) -> Result<PdfResult, String> {
    cancel.check()?;
    let mut input = tempfile::tempfile().map_err(|_| "Cannot create private PDF input")?;
    let mut output = tempfile::tempfile().map_err(|_| "Cannot create private PDF output")?;
    write_frame(&mut input, &request, source)?;
    input
        .seek(SeekFrom::Start(0))
        .map_err(|_| "Cannot rewind PDF request")?;
    let input_fd = input
        .try_clone()
        .map_err(|_| "Cannot duplicate PDF input handle")?;
    let output_fd = output
        .try_clone()
        .map_err(|_| "Cannot duplicate PDF output handle")?;
    let mut child = Reap(
        Command::new(executable)
            .arg(ARG)
            .env_clear()
            .env("MOOTOOL_FLUTTER_PDF_WORKER", "1")
            .env("LANG", "C")
            .current_dir(std::env::temp_dir())
            .stdin(Stdio::from(input_fd))
            .stdout(Stdio::from(output_fd))
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "Cannot launch trusted PDF helper")?,
    );
    // No named PDF staging files exist; File handles are closed on return.
    progress.set(10);
    let started = Instant::now();
    let mut missing_ticks = 0;
    loop {
        cancel.check()?;
        if started.elapsed() >= timeout {
            return Err("PDF helper timed out".into());
        }
        if let Some(status) = child
            .0
            .try_wait()
            .map_err(|_| "Cannot observe PDF helper")?
        {
            if !status.success() {
                return Err("PDF helper stopped or exceeded its limits".into());
            }
            break;
        }
        if started.elapsed() >= timeout {
            return Err("PDF helper timed out".into());
        }
        if output
            .metadata()
            .map_err(|_| "Cannot inspect PDF output")?
            .len()
            > MAX_FRAME
        {
            return Err("PDF helper output limit exceeded".into());
        }
        if let Some(rss) = resident_bytes(&child.0) {
            missing_ticks = 0;
            if rss > RSS_LIMIT {
                return Err("PDF helper exceeded memory monitoring threshold".into());
            }
        } else {
            missing_ticks += 1;
            if missing_ticks > 20 {
                return Err("Cannot monitor PDF helper memory".into());
            }
        }
        progress.set(
            10 + ((started.elapsed().as_secs() * 80 / timeout.as_secs().max(1)) as usize).min(80),
        );
        thread::sleep(Duration::from_millis(25));
    }
    cancel.check()?;
    output
        .seek(SeekFrom::Start(0))
        .map_err(|_| "Cannot rewind PDF result")?;
    check_result(output, source, request, progress)
}
fn check_result(
    output: File,
    source: &[u8],
    request: Operation,
    progress: Progress,
) -> Result<PdfResult, String> {
    let (reply, data) = read_frame::<Reply>(output)?;
    if let Some(error) = reply.error {
        return Err(error);
    }
    if reply.original_size != source.len()
        || reply.target != request.target()
        || !(1..=500).contains(&reply.pages)
        || reply.attempts > 6
        || !data.starts_with(b"%PDF-")
        || match request {
            Operation::Compress(_) => {
                data.len() > source.len() || (data.len() == source.len() && data != source)
            }
            Operation::Organize(_) => {
                reply.attempts != 0 || reply.quality.is_some() || reply.dpi.is_some()
            }
        }
    {
        return Err("Invalid PDF helper result".into());
    }
    progress.set(100);
    Ok(PdfResult {
        data,
        original_size: reply.original_size,
        pages: reply.pages,
        quality: reply.quality,
        dpi: reply.dpi,
        resized_images: reply.resized_images,
        attempts: reply.attempts,
        optimized_images: reply.optimized_images,
        target: reply.target,
    })
}

#[cfg(test)]
#[allow(dead_code)]
pub(crate) fn organize_for_test(
    executable: &Path,
    source: &[u8],
    selections: Vec<Selection>,
) -> Result<PdfResult, String> {
    run_operation(
        executable,
        source,
        Operation::Organize(selections),
        Cancel::default(),
        Progress::default(),
        Duration::from_secs(20),
    )
}
