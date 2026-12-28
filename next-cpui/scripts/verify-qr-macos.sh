#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "$(uname -s)" == Darwin ]] || { echo "Requires macOS Vision" >&2; exit 2; }
fixture=$(mktemp -d /tmp/mootool-cpui-qr.XXXXXX)
trap 'rm -rf "$fixture"' EXIT
MOOTOOL_CPUI_QR_FIXTURE_DIR="$fixture" cargo test --locked --release core::developer::tests::qr_model_and_fixture
swift scripts/verify-qr-macos.swift "$fixture"
