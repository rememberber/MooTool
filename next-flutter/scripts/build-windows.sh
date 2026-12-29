#!/usr/bin/env bash
# Windows packaging. Run from Git Bash or a Windows CI runner with Flutter.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="${FLUTTER_SDK:-$HOME/sdk/flutter}/bin:$PATH"
cd "$ROOT"

if ! command -v flutter >/dev/null; then
  echo "flutter not found." >&2
  exit 1
fi

VERSION="$(python3 - <<'PY'
import pathlib, re
text = pathlib.Path("pubspec.yaml").read_text(encoding="utf-8")
print(re.search(r"^version:\s*([0-9][^\s+]+)", text, re.M).group(1))
PY
)"

flutter pub get --enforce-lockfile
flutter build windows --release --no-pub

RELEASE_DIR=""
for candidate in \
  "build/windows/x64/runner/Release" \
  "build/windows/runner/Release"; do
  if [[ -d "$candidate" ]]; then
    RELEASE_DIR="$candidate"
    break
  fi
done
if [[ -z "$RELEASE_DIR" ]]; then
  echo "Windows Release directory not found. This script must run on Windows." >&2
  exit 1
fi
if [[ ! -f "$RELEASE_DIR/MooToolNextFlutter.exe" ]]; then
  echo "expected MooToolNextFlutter.exe in $RELEASE_DIR" >&2
  exit 1
fi

bash "$ROOT/scripts/embed-pdf-helper.sh" "$RELEASE_DIR" "$RELEASE_DIR/pdf-helper-licenses"

# Use relative paths or explicit native arguments, never interpolate a Git
# Bash /d/... string into Python source (Windows interprets it as \d\...).
DIST="dist"
mkdir -p "$DIST"
PORTABLE="$DIST/MooTool-Next-Flutter-${VERSION}-win-x64-portable.zip"
rm -f "$PORTABLE"
python3 scripts/package-windows-portable.py "$RELEASE_DIR" "$PORTABLE"
if [[ "${GITHUB_ACTIONS:-}" = true ]]; then
  python3 scripts/verify-windows-native.py "$PORTABLE"
fi

SETUP_OUT="$DIST/MooTool-Next-Flutter-${VERSION}-win-x64-setup.exe"
if ! command -v iscc >/dev/null && [[ -x "/c/Program Files (x86)/Inno Setup 6/ISCC.exe" ]]; then
  export PATH="/c/Program Files (x86)/Inno Setup 6:$PATH"
fi
if command -v iscc >/dev/null; then
  native_dist="$(cygpath -am "$DIST")"
  native_setup="$(cygpath -am "windows/packaging/setup.iss")"
  MSYS2_ARG_CONV_EXCL='*' iscc "/DMyAppVersion=$VERSION" "/O$native_dist" "$native_setup"
  test -f "$SETUP_OUT"
elif [[ "${GITHUB_ACTIONS:-}" = true ]]; then
  echo "Hosted Windows candidate must include its installer; Inno Setup unavailable." >&2
  exit 1
else
  echo "Inno Setup (iscc) not found; portable zip was written. setup.exe is skipped." >&2
fi

python3 scripts/verify-package.py --root . "$PORTABLE"
if [[ -f "$SETUP_OUT" ]]; then
  python3 scripts/verify-package.py --root . "$SETUP_OUT"
fi
echo "unsigned windows packages under $DIST"
