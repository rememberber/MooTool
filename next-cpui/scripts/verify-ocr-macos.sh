#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
swiftc -O -target "$(uname -m)-apple-macos13.0" native/OCRHelper.swift -o "$stage/MooToolCPUIOCR"
swift scripts/verify-ocr-macos.swift "$stage/en.png" "MooTool OCR 2026" Helvetica
swift scripts/verify-ocr-macos.swift "$stage/zh.png" "本地文字识别" "PingFang SC"
swift scripts/verify-ocr-macos.swift "$stage/tw.png" "本機文字辨識" "PingFang TC"
swift scripts/verify-ocr-macos.swift "$stage/ja.png" "文字認識" "Hiragino Sans"
MOOTOOL_CPUI_OCR_TEST_HELPER="$stage/MooToolCPUIOCR" MOOTOOL_CPUI_OCR_FIXTURES="$stage" cargo test --release --locked services::ocr::tests::real_worker_when_explicitly_configured -- --nocapture
if "$stage/MooToolCPUIOCR" --cpui-ocr-v1 en-US < "$stage/en.png" > /dev/null 2>&1; then echo 'Invalid invocation accepted' >&2;exit 1;fi
echo 'PASS: true parent-to-Vision four language synthetic text, invalid, timeout and cancel'
