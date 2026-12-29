#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="${FLUTTER_SDK:-$HOME/sdk/flutter}/bin:$PATH"
cd "$ROOT"
if ! command -v flutter >/dev/null; then
  echo "flutter not found. Install the SDK or set FLUTTER_SDK." >&2
  exit 1
fi
flutter pub get
dart format --output=none --set-exit-if-changed lib test
flutter analyze
export CARGO_TARGET_DIR="${MOOTOOL_PDF_CARGO_TARGET_DIR:-$ROOT/native/pdf-helper/target}"
cargo fmt --manifest-path native/pdf-helper/Cargo.toml --check
cargo clippy --manifest-path native/pdf-helper/Cargo.toml --release --locked --all-targets -- -D warnings
cargo test --manifest-path native/pdf-helper/Cargo.toml --release --locked
cargo build --manifest-path native/pdf-helper/Cargo.toml --release --locked
HELPER=mootool-flutter-pdf-helper
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) HELPER="$HELPER.exe" ;; esac
MOOTOOL_FLUTTER_PDF_TEST_HELPER="$CARGO_TARGET_DIR/release/$HELPER" flutter test test/unit
