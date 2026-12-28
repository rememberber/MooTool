#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
./scripts/check-toolchain.sh
swift build
native_bin=$(swift build --show-bin-path)
native_objects=()
native_imports=()
if [[ -f "$native_bin/MooToolNextCore.o" && -f "$native_bin/Yams.o" && -f "$native_bin/CYaml.o" ]]; then
  native_objects=("$native_bin/MooToolNextCore.o" "$native_bin/Yams.o" "$native_bin/CYaml.o")
  native_imports=(-I "$native_bin")
else
  while IFS= read -r -d '' native_object; do native_objects+=("$native_object"); done < <(find "$native_bin/MooToolNextCore.build" "$native_bin/Yams.build" "$native_bin/CYaml.build" -name '*.o' -print0)
  native_imports=(-I "$native_bin/Modules")
fi
if [[ ${#native_objects[@]} -eq 0 ]]; then echo 'Core build objects not found' >&2; exit 1; fi
swiftc -parse-as-library -D STANDALONE_CHECK \
  "${native_imports[@]}" -I .build/checkouts/Yams/Sources/CYaml/include \
  Tests/MooToolNextCoreTests/CoreTests.swift scripts/StandaloneTests.swift \
  "${native_objects[@]}" -lsqlite3 -o "$native_bin/MooToolNativeCoreChecks"
"$native_bin/MooToolNativeCoreChecks"
