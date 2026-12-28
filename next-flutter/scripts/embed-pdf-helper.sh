#!/usr/bin/env bash
# Build the independent local PDF tool once and embed it in the selected
# Flutter bundle. No external PDF executables or runtime downloads.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${1:?executable destination required}"
LICENSE_DEST="${2:?license destination required}"
[[ -d "$DEST" ]] || { echo "Application destination missing: $DEST" >&2; exit 1; }
command -v cargo >/dev/null
export CARGO_TARGET_DIR="${MOOTOOL_PDF_CARGO_TARGET_DIR:-$ROOT/native/pdf-helper/target}"
cargo build --manifest-path "$ROOT/native/pdf-helper/Cargo.toml" --release --locked
NAME=mootool-flutter-pdf-helper
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) NAME="$NAME.exe" ;; esac
install -m 0755 "$CARGO_TARGET_DIR/release/$NAME" "$DEST/$NAME"
mkdir -p "$LICENSE_DEST"
cp "$ROOT/native/pdf-helper/LICENSE.txt" "$LICENSE_DEST/MooTool-MIT.txt"
cp "$ROOT/native/pdf-helper/licenses/"* "$LICENSE_DEST/"
if [[ "$(uname -s)" == Darwin ]]; then
    codesign --force --sign - "$DEST/$NAME"
    codesign --verify --strict "$DEST/$NAME"
    lipo -verify_arch "$(uname -m)" "$DEST/$NAME"
fi
