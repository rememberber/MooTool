fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        build_ocr_helper();
    }
    println!("cargo:rerun-if-changed=../scripts/build-ai.mjs");
    println!("cargo:rerun-if-changed=../package-lock.json");
    let status = std::process::Command::new("node")
        .arg("../scripts/build-ai.mjs")
        .status()
        .expect("Launch Node.js to bundle MooTool AI integration");
    assert!(status.success(), "MooTool AI integration bundling failed");
    tauri_build::build()
}

fn build_ocr_helper() {
    use std::{env, fs, path::PathBuf, process::Command};

    let target = env::var("TARGET").expect("Cargo target");
    let swift_arch = match env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
        Ok("aarch64") => "arm64",
        Ok("x86_64") => "x86_64",
        other => panic!("Unsupported macOS OCR architecture: {other:?}"),
    };
    let source = "native/ocr.swift";
    let output =
        PathBuf::from(env::var_os("OUT_DIR").expect("Cargo output directory")).join("mootool-ocr");
    println!("cargo:rerun-if-changed={source}");
    let status = Command::new("xcrun")
        .args(["swiftc", "-O", source, "-target"])
        .arg(format!("{swift_arch}-apple-macosx13.0"))
        .arg("-o")
        .arg(&output)
        .status()
        .expect("Launch the Swift compiler for macOS OCR");
    assert!(status.success(), "Swift OCR helper compilation failed");
    fs::copy(output, format!("native/mootool-ocr-{target}"))
        .expect("Install the Tauri OCR sidecar for bundling");
}
