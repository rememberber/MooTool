// Import the exact production service sources so these tests exercise the
// complete parent protocol against Cargo's separately built desktop binary.
// Test-only inclusion avoids publishing an additional application library.
#[allow(dead_code)]
#[path = "../src/services/files.rs"]
mod files;
#[allow(dead_code)]
#[path = "../src/services/pdf.rs"]
mod pdf;
#[allow(dead_code)]
#[path = "../src/services/pdf_worker.rs"]
mod pdf_worker;
#[allow(dead_code)]
#[path = "../src/services/task.rs"]
mod task;

#[path = "../src/services/pdf_organize.rs"]
mod pdf_organize;
#[path = "../src/services/pdf_placement.rs"]
mod pdf_placement;
use std::{path::Path, time::Duration};
use task::{Cancel, Progress};

#[test]
fn packaged_binary_worker_roundtrip_and_limits() {
    let executable = Path::new(env!("CARGO_BIN_EXE_mootool-next-cpui"));
    let source = pdf::tests::fixture();
    let result = pdf_worker::run(
        executable,
        &source,
        pdf_worker::Request {
            quality: 80,
            dpi: None,
            target: Some(source.len() / 2),
        },
        Cancel::default(),
        Progress::default(),
        Duration::from_secs(30),
    )
    .unwrap();
    assert!(result.reached_target());
    assert_eq!(result.pages, 1);
    assert_eq!(result.optimized_images, 1);
    assert!(result.data.starts_with(b"%PDF-"));
    assert!(result.data.len() < source.len() / 2);
    let invalid = pdf_worker::run(
        executable,
        b"not PDF",
        pdf_worker::Request {
            quality: 80,
            dpi: None,
            target: None,
        },
        Cancel::default(),
        Progress::default(),
        Duration::from_secs(5),
    );
    assert!(invalid.is_err());
    let c = Cancel::default();
    c.request();
    assert!(
        matches!(pdf_worker::run(executable,&source,pdf_worker::Request{quality:80,dpi:None,target:None},
        c,Progress::default(),Duration::from_secs(5)),Err(e) if e=="Cancelled")
    );
    assert!(
        matches!(pdf_worker::run(executable,&source,pdf_worker::Request{quality:80,dpi:None,target:Some(1)},
        Cancel::default(),Progress::default(),Duration::from_millis(1)),Err(e) if e.contains("timed out"))
    );
}

#[test]
fn actual_helper_organizes_selected_pages() {
    let executable = Path::new(env!("CARGO_BIN_EXE_mootool-next-cpui"));
    let first = pdf_organize::tests::fixture(&["A-one", "A-two"], 612);
    let second = pdf_organize::tests::fixture(&["B-one", "B-two"], 420);
    let mut body = first.clone();
    body.extend_from_slice(&second);
    let result = pdf_worker::organize_for_test(
        executable,
        &body,
        vec![
            pdf_organize::Selection {
                bytes: first.len(),
                ranges: "2,1".into(),
            },
            pdf_organize::Selection {
                bytes: second.len(),
                ranges: "2".into(),
            },
        ],
    )
    .unwrap();
    assert_eq!(result.pages, 3);
    pdf_organize::tests::verify(&result.data, &["A-two", "A-one", "B-two"], &[612, 612, 420]);
}
