#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
test "$(uname -s)" = Darwin || { echo 'macOS only' >&2; exit 1; }
cargo build --locked --release
version="$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml | head -1)"
mkdir -p dist
stage="$(mktemp -d "$PWD/dist/.package.XXXXXX")"
trap 'rm -rf "$stage"' EXIT
app="$stage/MooTool Next CPUI.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp "${CARGO_TARGET_DIR:-target}/release/mootool-next-cpui" "$app/Contents/MacOS/MooToolNextCPUI"
swiftc -O -target "$(uname -m)-apple-macos13.0" native/OCRHelper.swift -o "$app/Contents/MacOS/MooToolCPUIOCR"
codesign --force --sign - "$app/Contents/MacOS/MooToolCPUIOCR"
cp ../assets/mac/MooTool.icns "$app/Contents/Resources/MooTool.icns"
cp LICENSE.txt "$app/Contents/Resources/LICENSE.txt"
cp THIRD_PARTY_NOTICES.md "$app/Contents/Resources/THIRD_PARTY_NOTICES.md"
cp -R licenses "$app/Contents/Resources/licenses"
case "$(uname -m)" in
  arm64) triple=aarch64-apple-darwin ;;
  x86_64) triple=x86_64-apple-darwin ;;
  *) exit 1 ;;
esac
python3 scripts/dependency-inventory.py --target "$triple" \
    --output "$app/Contents/Resources/licenses/dependency-inventory.json" \
    --notices "$app/Contents/Resources/licenses/TRANSITIVE-NOTICES.txt"
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>MooTool Next CPUI</string>
<key>CFBundleDisplayName</key><string>MooTool Next CPUI</string>
<key>CFBundleIdentifier</key><string>com.rememberber.mootool.next.cpui</string>
<key>CFBundleExecutable</key><string>MooToolNextCPUI</string>
<key>CFBundleIconFile</key><string>MooTool.icns</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>$version</string>
<key>CFBundleShortVersionString</key><string>$version</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
plutil -lint "$app/Contents/Info.plist"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
dest="$PWD/dist/MooTool Next CPUI.app"
if [[ -e "$dest" ]]; then
    test "$(plutil -extract CFBundleIdentifier raw "$dest/Contents/Info.plist")" = com.rememberber.mootool.next.cpui
    rm -rf "$dest"
fi
mv "$app" "$dest"
echo "$dest"
