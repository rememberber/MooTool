//! Bundled Apple Vision worker, frozen bytes via anonymous descriptors.
use super::task::Cancel;
use std::path::Path;
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum RecognitionLanguage {
    #[default]
    English,
    Simplified,
    Traditional,
    Japanese,
}
impl RecognitionLanguage {
    #[cfg(target_os = "macos")]
    fn code(self) -> &'static str {
        match self {
            Self::English => "en-US",
            Self::Simplified => "zh-Hans",
            Self::Traditional => "zh-Hant",
            Self::Japanese => "ja-JP",
        }
    }
}

#[cfg(target_os = "macos")]
use std::{
    io::{Read, Seek, SeekFrom, Write},
    process::{Command, Stdio},
    time::{Duration, Instant},
};
#[cfg(target_os = "macos")]
const MAX_IMAGE: usize = 16 * 1024 * 1024;
#[cfg(target_os = "macos")]
const MAX_OUTPUT: u64 = 512 * 1024;
#[cfg(target_os = "macos")]
fn executable() -> Result<std::path::PathBuf, String> {
    let current = std::env::current_exe().map_err(|_| "Application path unavailable")?;
    let helper = current
        .parent()
        .ok_or("Missing application directory")?
        .join("MooToolCPUIOCR");
    super::files::open_regular(&helper)?;
    Ok(helper)
}
pub fn available() -> bool {
    #[cfg(target_os = "macos")]
    {
        executable().is_ok()
    }
    #[cfg(not(target_os = "macos"))]
    {
        false
    }
}
#[cfg(not(target_os = "macos"))]
pub fn recognize(_: &Path, _: RecognitionLanguage, _: Cancel) -> Result<String, String> {
    Err("Local OCR helper is not available for this platform".into())
}
#[cfg(target_os = "macos")]
pub fn recognize(
    path: &Path,
    language: RecognitionLanguage,
    cancel: Cancel,
) -> Result<String, String> {
    cancel.check()?;
    let selected = super::files::selected_path(path)?;
    let mut file = super::files::open_regular(&selected)?;
    let before = super::files::identity(&file)?;
    if before.size > MAX_IMAGE as u64 || before.size == 0 {
        return Err("Select a PNG/JPEG up to 16 MiB".into());
    }
    let mut bytes = Vec::with_capacity(before.size as usize);
    (&mut file)
        .take((MAX_IMAGE + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| "Cannot read selected image")?;
    if super::files::identity(&file)? != before || bytes.len() as u64 != before.size {
        return Err("Image changed; select again".into());
    }
    run(
        &executable()?,
        &bytes,
        language,
        cancel,
        Duration::from_secs(70),
    )
}
#[cfg(target_os = "macos")]
pub(crate) fn run(
    executable: &Path,
    bytes: &[u8],
    language: RecognitionLanguage,
    cancel: Cancel,
    timeout: Duration,
) -> Result<String, String> {
    cancel.check()?;
    if bytes.is_empty() || bytes.len() > MAX_IMAGE {
        return Err("Image input exceeds bounds".into());
    }
    let mut input = tempfile::tempfile().map_err(|_| "Cannot create private OCR input")?;
    let mut output = tempfile::tempfile().map_err(|_| "Cannot create private OCR output")?;
    input
        .write_all(bytes)
        .and_then(|_| input.seek(SeekFrom::Start(0)))
        .map_err(|_| "Cannot prepare OCR input")?;
    let scratch = tempfile::tempdir().map_err(|_| "Cannot create private OCR scratch directory")?;
    let mut child = Command::new(executable)
        .arg("--cpui-ocr-v1")
        .arg(language.code())
        .env_clear()
        .env("MOOTOOL_CPUI_OCR", "1")
        .env("HOME", scratch.path())
        .env("CFFIXED_USER_HOME", scratch.path())
        .env("TMPDIR", scratch.path())
        .current_dir(scratch.path())
        .stdin(Stdio::from(input))
        .stdout(Stdio::from(
            output.try_clone().map_err(|_| "Cannot duplicate output")?,
        ))
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "Cannot launch bundled OCR helper")?;
    let deadline = Instant::now() + timeout;
    let mut missed = 0;
    let completed = loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                break if status.success() {
                    Ok(())
                } else {
                    Err("Local OCR rejected the image or failed".into())
                };
            }
            Err(_) => break Err("OCR worker status unavailable".into()),
            Ok(None) => {}
        }
        if let Err(error) = cancel.check() {
            break Err(error);
        }
        if Instant::now() >= deadline {
            break Err("OCR timed out".into());
        }
        if output
            .metadata()
            .map(|m| m.len() > MAX_OUTPUT)
            .unwrap_or(true)
        {
            break Err("OCR resource limit exceeded".into());
        }
        match super::pdf_worker::resident_bytes(&child) {
            Some(rss) if rss > 768 * 1024 * 1024 => break Err("OCR memory limit exceeded".into()),
            Some(_) => missed = 0,
            None => {
                missed += 1;
                if missed > 20 {
                    break Err("Cannot monitor OCR memory".into());
                }
            }
        }
        std::thread::sleep(Duration::from_millis(25));
    };
    if completed.is_err() {
        let _ = child.kill();
        let _ = child.wait();
    }
    completed?;
    cancel.check()?;
    output
        .seek(SeekFrom::Start(0))
        .map_err(|_| "Cannot rewind OCR result")?;
    let mut result = String::new();
    output
        .take(MAX_OUTPUT + 1)
        .read_to_string(&mut result)
        .map_err(|_| "Invalid OCR response")?;
    if result.len() as u64 > MAX_OUTPUT {
        return Err("OCR result exceeds limit".into());
    }
    Ok(result)
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    #[test]
    fn real_worker_when_explicitly_configured() {
        let (Ok(helper), Ok(root)) = (
            std::env::var("MOOTOOL_CPUI_OCR_TEST_HELPER"),
            std::env::var("MOOTOOL_CPUI_OCR_FIXTURES"),
        ) else {
            return;
        };
        for (name, lang, expected) in [
            ("en", RecognitionLanguage::English, "MooTool OCR 2026"),
            ("zh", RecognitionLanguage::Simplified, "本地文字识别"),
            ("tw", RecognitionLanguage::Traditional, "本機文字辨識"),
            ("ja", RecognitionLanguage::Japanese, "文字認識"),
        ] {
            let bytes = std::fs::read(Path::new(&root).join(format!("{name}.png"))).unwrap();
            let value = run(
                Path::new(&helper),
                &bytes,
                lang,
                Cancel::default(),
                Duration::from_secs(70),
            )
            .unwrap();
            assert!(
                value.replace(' ', "").contains(&expected.replace(' ', "")),
                "{name}: {value}"
            );
        }
        let bytes = std::fs::read(Path::new(&root).join("en.png")).unwrap();
        assert!(
            run(
                Path::new(&helper),
                b"invalid",
                RecognitionLanguage::English,
                Cancel::default(),
                Duration::from_secs(10)
            )
            .is_err()
        );
        assert!(
            run(
                Path::new(&helper),
                &bytes,
                RecognitionLanguage::English,
                Cancel::default(),
                Duration::from_millis(1)
            )
            .is_err()
        );
        let c = Cancel::default();
        c.request();
        assert!(
            run(
                Path::new(&helper),
                &bytes,
                RecognitionLanguage::English,
                c,
                Duration::from_secs(10)
            )
            .is_err()
        );
    }
}
