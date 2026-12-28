//! Capture only through an explicitly opened macOS region selector. No
//! background capture, clipboard, automatic upload or persistent file paths.
use super::{
    images,
    task::{Cancel, Progress},
};
#[cfg(any(target_os = "macos", test))]
use std::path::Path;
pub fn supported() -> bool {
    cfg!(target_os = "macos")
}
#[cfg(any(target_os = "macos", test))]
pub fn prepare_region(
    path: &Path,
    cancel: Cancel,
    progress: Progress,
) -> Result<images::ResultImage, String> {
    images::transform(
        path,
        images::Options {
            format: images::OutputFormat::Png,
            max_side: 8192,
            jpeg_quality: 100,
            white_matte: false,
        },
        cancel,
        progress,
    )
}
#[cfg(not(target_os = "macos"))]
pub fn capture(_: Cancel, _: Progress) -> Result<images::ResultImage, String> {
    Err("Interactive screenshot capture is unavailable on this platform".into())
}
#[cfg(target_os = "macos")]
pub fn capture(cancel: Cancel, progress: Progress) -> Result<images::ResultImage, String> {
    use std::{
        process::{Command, Stdio},
        time::{Duration, Instant},
    };
    cancel.check()?;
    let stage = tempfile::tempdir().map_err(|_| "Cannot create private screenshot directory")?;
    let output = stage.path().join("selected-region.png");
    // -i is the OS interactive selector, not full-screen or unattended capture.
    // An explicit GUI click is required before this function may be called.
    let mut child = Command::new("/usr/sbin/screencapture")
        .args(["-i", "-x", "-t", "png"])
        .arg(&output)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "Cannot open the system region selector")?;
    let deadline = Instant::now() + Duration::from_secs(120);
    let completed = loop {
        if let Err(error) = cancel.check() {
            break Err(error);
        }
        if Instant::now() >= deadline {
            break Err("Region selection timed out".into());
        }
        if std::fs::symlink_metadata(&output)
            .is_ok_and(|m| !m.is_file() || m.file_type().is_symlink() || m.len() > 64 * 1024 * 1024)
        {
            break Err("Screenshot exceeded limits".into());
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                break if status.success() {
                    Ok(())
                } else {
                    Err(
                        "Screenshot cancelled or denied; check macOS Screen Recording permission"
                            .into(),
                    )
                };
            }
            Err(_) => break Err("Cannot observe the system selector".into()),
            Ok(None) => {}
        }
        std::thread::sleep(Duration::from_millis(50));
    };
    if completed.is_err() {
        let _ = child.kill();
        let _ = child.wait();
    }
    completed?;
    cancel.check()?;
    // The private directory remains alive throughout verification and is
    // removed when the prepared PNG and bounded preview have been returned.
    if !output.is_file() {
        return Err("No region selected".into());
    }
    prepare_region(&output, cancel, progress)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn synthetic_private_region_and_no_clobber() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("synthetic.png");
        image::RgbaImage::from_pixel(60, 40, image::Rgba([20, 80, 120, 255]))
            .save(&source)
            .unwrap();
        let result = prepare_region(&source, Cancel::default(), Progress::default()).unwrap();
        assert_eq!(result.output_dimensions, (60, 40));
        let target = dir.path().join("new.png");
        crate::services::files::export_new(&target, &result.bytes).unwrap();
        assert!(crate::services::files::export_new(&target, &result.bytes).is_err());
        let cancel = Cancel::default();
        cancel.request();
        assert!(prepare_region(&source, cancel, Progress::default()).is_err());
        #[cfg(not(target_os = "macos"))]
        assert!(capture(Cancel::default(), Progress::default()).is_err());
    }
}
