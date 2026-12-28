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
# Preserve exact runtime/build attribution for this host; do not copy cached
# absolute paths or depend on an unreviewed online notice generator.
case "$(uname -s):$(uname -m)" in
    Darwin:arm64) TARGET=aarch64-apple-darwin ;;
    Darwin:x86_64) TARGET=x86_64-apple-darwin ;;
    Linux:x86_64) TARGET=x86_64-unknown-linux-gnu ;;
    MINGW*:x86_64|MSYS*:x86_64|CYGWIN*:x86_64) TARGET=x86_64-pc-windows-msvc ;;
    *) echo "Unsupported packaging architecture" >&2; exit 1 ;;
esac
python3 "$ROOT/scripts/rust-dependency-inventory.py" --target "$TARGET" \
    --output "$LICENSE_DEST/dependency-inventory.json" \
    --notices "$LICENSE_DEST/TRANSITIVE-NOTICES.txt"
if [[ "$(uname -s)" == Darwin ]]; then
    codesign --force --sign - "$DEST/$NAME"
    codesign --verify --strict "$DEST/$NAME"
    lipo -verify_arch "$(uname -m)" "$DEST/$NAME"
fi
