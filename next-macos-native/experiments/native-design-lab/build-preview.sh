#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
out="${MOOTOOL_DESIGN_LAB_OUTPUT:-$PWD/dist}"
mkdir -p "$out"
app="$out/MooTool Native Design Lab.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
swiftc -swift-version 6 -parse-as-library -O -target "$(uname -m)-apple-macos14.0" MooToolDesignLab.swift -o "$app/Contents/MacOS/MooToolNativeDesignLab"
cp ../../Sources/MooToolNextApp/Resources/AppIcon.icns "$app/Contents/Resources/AppIcon.icns"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.rememberber.mootool.native.design-lab</string>
<key>CFBundleName</key><string>MooTool Native Design Lab</string>
<key>CFBundleDisplayName</key><string>MooTool Native Design Lab</string>
<key>CFBundleExecutable</key><string>MooToolNativeDesignLab</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.1.0</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>CFBundleIconFile</key><string>AppIcon</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
codesign --force --sign - "$app"
codesign --verify --strict "$app"
echo "$app"
