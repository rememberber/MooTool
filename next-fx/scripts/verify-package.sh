#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "Usage: $0 <app-image-path>" >&2
  exit 2
fi

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TARGET="$1"
if [[ ! -e "$TARGET" ]]; then
  echo "Missing package path: $TARGET" >&2
  exit 1
fi

echo "Verifying $TARGET"
if [[ -d "$TARGET" && -d "$TARGET/Contents" ]]; then
  INFO="$TARGET/Contents/Info.plist"
  grep -q "com.rememberber.mootool.next.fx" "$INFO"
  grep -q "MooTool Next FX" "$INFO"
  BINARY="$TARGET/Contents/MacOS/MooTool Next FX"
  [[ -x "$BINARY" ]]
  RUNTIME_JAVA="$TARGET/Contents/runtime/Contents/Home/bin/java"
  [[ -x "$RUNTIME_JAVA" ]]
  CFG="$TARGET/Contents/app/MooTool Next FX.cfg"
  [[ -f "$CFG" ]]
  grep -q "jackson-databind" "$CFG"
  grep -q "sqlite-jdbc" "$CFG"
  grep -q "richtextfx" "$CFG"
  APP_DIR="$TARGET/Contents/app"
  [[ -f "$APP_DIR/mootool-next-fx.jar" ]]
  ls "$APP_DIR/lib"/jackson-databind-*.jar >/dev/null
  ls "$APP_DIR/lib"/sqlite-jdbc-*.jar >/dev/null
  ls "$APP_DIR/lib"/richtextfx-*.jar >/dev/null
  python3 "$ROOT/scripts/verify-runtime.py" "$APP_DIR"
  test "$(lipo -archs "$BINARY")" = "$(lipo -archs "$RUNTIME_JAVA")"
  "$RUNTIME_JAVA" -version
  echo "macOS app-image identity, launcher, bundled java, and classpath jars are present."
elif [[ -d "$TARGET" && -x "$TARGET/bin/MooTool Next FX" ]]; then
  # JDK 25 jpackage Linux image: bin/<launcher>, lib/app, lib/runtime.
  # See https://docs.oracle.com/en/java/javase/25/jpackage/packaging-overview.html
  BINARY="$TARGET/bin/MooTool Next FX"
  RUNTIME_JAVA="$TARGET/lib/runtime/bin/java"
  APP_DIR="$TARGET/lib/app"
  CFG="$APP_DIR/MooTool Next FX.cfg"
  [[ -x "$RUNTIME_JAVA" && -f "$CFG" ]]
  grep -q "jackson-databind" "$CFG"
  grep -q "sqlite-jdbc" "$CFG"
  grep -q "richtextfx" "$CFG"
  python3 "$ROOT/scripts/verify-runtime.py" "$APP_DIR"
  # package.sh supports Linux x86_64 only. Both native executables must match.
  file -b "$BINARY" | grep -q 'ELF 64-bit.*x86-64'
  file -b "$RUNTIME_JAVA" | grep -q 'ELF 64-bit.*x86-64'
  "$RUNTIME_JAVA" -version
  echo "Linux app-image launcher, architecture, bundled java and classpath verified."
else
  echo "Unrecognized app-image layout (expected macOS Contents or Linux bin/launcher)." >&2
  find "$TARGET" -maxdepth 2 -type f -print >&2
  exit 1
fi
