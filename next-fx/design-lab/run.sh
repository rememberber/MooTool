#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
: "${JAVA_HOME:?Set JAVA_HOME to a JDK 25 installation}"
if [[ ! -d target/app-input/lib || ! -d target/classes ]]; then
  echo 'First run ./mvnw clean verify (JDK 25).' >&2; exit 1
fi
LAB="$(mktemp -d "${TMPDIR:-/tmp}/mootool-fx-lab.XXXXXX")"
mkdir -p "$LAB/classes" "$LAB/profile"
cp design-lab/resources/precision.css "$LAB/classes/"
CP="$LAB/classes:target/classes:target/app-input/lib/*"
"$JAVA_HOME/bin/javac" -encoding UTF-8 -cp "$CP" -d "$LAB/classes" design-lab/src/*.java
echo "Isolated preview/captures directory: $LAB"
exec "$JAVA_HOME/bin/java" --enable-native-access=ALL-UNNAMED -Dprecision.home="$LAB" -Duser.home="$LAB/profile" -cp "$CP" RunLab "$@"
