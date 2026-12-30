#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
TYPE=app-image
REUSE=false
REPO="${MAVEN_REPOSITORY:-$HOME/.m2/repository}"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --type) TYPE="$2"; shift 2 ;;
    --type=*) TYPE="${1#--type=}"; shift ;;
    --reuse-built) REUSE=true; shift ;;
    --repository) REPO="$2"; shift 2 ;;
    -h|--help) echo "Usage: $0 --type app-image [--reuse-built] [--repository PATH]"; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done
[[ "$TYPE" == app-image ]] || { echo "Only app-image is implemented in P0" >&2; exit 2; }
: "${JAVA_HOME:?Set JAVA_HOME to an installed JDK 25}"
JLINK="$JAVA_HOME/bin/jlink"
JPACKAGE="$JAVA_HOME/bin/jpackage"
[[ -x "$JLINK" && -x "$JPACKAGE" ]] || { echo "Missing jlink/jpackage" >&2; exit 1; }
case "$(uname -s):$(uname -m)" in
  Darwin:arm64) OS=mac; PLATFORM=mac-aarch64 ;;
  Darwin:x86_64) OS=mac; PLATFORM=mac ;;
  Linux:x86_64) OS=linux; PLATFORM=linux ;;
  *) echo "Unsupported app-image host" >&2; exit 1 ;;
esac
VERSION="$(python3 -c 'import xml.etree.ElementTree as E; print(E.parse("pom.xml").getroot().findtext("{http://maven.apache.org/POM/4.0.0}version"))')"
JAVAFX_VERSION="$(python3 -c 'import xml.etree.ElementTree as E; print(E.parse("pom.xml").getroot().findtext("{http://maven.apache.org/POM/4.0.0}properties/{http://maven.apache.org/POM/4.0.0}javafx.version"))')"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-SNAPSHOT)?$ ]] || exit 2
APP_VERSION="${VERSION%-SNAPSHOT}"
# Development app-images only: macOS jpackage requires a nonzero major number.
if [[ "$APP_VERSION" == 0.* ]]; then APP_VERSION="1.${APP_VERSION#0.}"; fi
if ! $REUSE; then "$ROOT/mvnw" -B --no-transfer-progress "-Dmaven.repo.local=$REPO" clean verify; fi
JAR="$ROOT/target/mootool-next-fx-$VERSION.jar"
LIBS="$ROOT/target/app-input/lib"
[[ -f "$JAR" && -d "$LIBS" ]] || { echo "No verified candidate build" >&2; exit 1; }
# Use the exact Maven-resolved, hashed platform JavaFX artifacts. No separate,
# unauthenticated jmods download; the JDK runtime supplies only JDK modules.
for component in base graphics controls; do
  [[ -f "$LIBS/javafx-$component-$JAVAFX_VERSION-$PLATFORM.jar" ]] || { echo "Wrong JavaFX classifier: $component" >&2; exit 1; }
done
python3 scripts/runtime-inventory.py --repository "$REPO" --lib "$LIBS" --output target/runtime-inventory.json
STAGE="$(mktemp -d "$ROOT/target/package-stage.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/input/lib" "$STAGE/out" "$ROOT/dist"
cp "$JAR" "$STAGE/input/mootool-next-fx.jar"
cp "$LIBS/"*.jar "$STAGE/input/lib/"
cp target/runtime-inventory.json "$STAGE/input/runtime-inventory.json"
MODULES="$(paste -sd, packaging/jlink-modules.txt)"
"$JLINK" --module-path "$JAVA_HOME/jmods" --add-modules "$MODULES" --strip-debug \
  --no-header-files --no-man-pages --compress zip-6 --output "$STAGE/runtime"
python3 scripts/flatten-runtime-legal.py "$STAGE/runtime"
APP_NAME="MooTool Next FX"
JPACKAGE_ARGS=(--type app-image --name "$APP_NAME" --app-version "$APP_VERSION" --vendor rememberber
  --description "$APP_NAME" --dest "$STAGE/out" --input "$STAGE/input" --main-jar mootool-next-fx.jar
  --main-class com.rememberber.mootool.nextfx.Launcher --runtime-image "$STAGE/runtime"
  --java-options "-Dmootool.profile=release" --java-options "--enable-native-access=ALL-UNNAMED")
if [[ "$OS" == mac ]]; then
  JPACKAGE_ARGS+=(--mac-package-identifier com.rememberber.mootool.next.fx)
  [[ ! -f "$ROOT/packaging/icon.icns" ]] || JPACKAGE_ARGS+=(--icon "$ROOT/packaging/icon.icns")
  NAME="$APP_NAME.app"
else
  NAME="$APP_NAME"
fi
"$JPACKAGE" "${JPACKAGE_ARGS[@]}"
[[ -d "$STAGE/out/$NAME" ]] || exit 1
"$ROOT/scripts/verify-package.sh" "$STAGE/out/$NAME"
# Replace only this worktree's generated app-image after verification.
if [[ -e "$ROOT/dist/$NAME" ]]; then mv "$ROOT/dist/$NAME" "$STAGE/previous"; fi
if ! mv "$STAGE/out/$NAME" "$ROOT/dist/$NAME"; then
  [[ ! -e "$STAGE/previous" ]] || mv "$STAGE/previous" "$ROOT/dist/$NAME"
  exit 1
fi
echo "Verified app-image: $ROOT/dist/$NAME (product $VERSION, native metadata $APP_VERSION)"
