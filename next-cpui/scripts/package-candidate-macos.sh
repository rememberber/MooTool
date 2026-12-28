#!/usr/bin/env bash
# Locally sealed candidate only. This never creates release tags, manifests or signing keys.
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/package-macos.sh
version="$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml | head -1)"
case "$(uname -m)" in arm64) arch=arm64;; x86_64) arch=x64;; *) exit 1;; esac
out="$PWD/dist/candidate"
mkdir -p "$out"
archive="$out/mootool-next-cpui-$version-macos-$arch.zip"
rm -f "$archive"
/usr/bin/ditto -c -k --norsrc --keepParent "$PWD/dist/MooTool Next CPUI.app" "$archive"
MOOTOOL_CPUI_PACKAGE_FIXTURE="$archive" cargo test --release --locked services::update_package::tests::exact_macos_candidate_zip -- --ignored --exact
(cd "$out"; /usr/bin/shasum -a 256 "$(basename "$archive")" > "$(basename "$archive").sha256"; /usr/bin/shasum -a 512 "$(basename "$archive")" > "$(basename "$archive").sha512")
