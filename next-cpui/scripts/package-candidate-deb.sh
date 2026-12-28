#!/usr/bin/env bash
# Native Debian candidate only; no system installation or production signing.
set -euo pipefail
cd "$(dirname "$0")/.."
test "$(uname -s)" = Linux
test "$(dpkg --print-architecture)" = amd64
version="$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml | head -1)"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
binary="$(realpath "${CARGO_TARGET_DIR:-target}/release/mootool-next-cpui")"
test -x "$binary"
mkdir -p dist/candidate
out="$(realpath dist/candidate)"
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
name=mootool-next-cpui
root="$stage/package"
docs="$root/usr/share/doc/$name"
install -d "$root/DEBIAN" "$root/usr/bin" "$root/usr/share/applications" "$root/usr/share/pixmaps" "$docs"
install -m755 "$binary" "$root/usr/bin/$name"
install -m644 ../assets/linux/MooTool.png "$root/usr/share/pixmaps/$name.png"
install -m644 LICENSE.txt THIRD_PARTY_NOTICES.md "$docs/"
cp -R licenses "$docs/"
python3 scripts/dependency-inventory.py --target x86_64-unknown-linux-gnu \
  --output "$docs/licenses/dependency-inventory.json" --notices "$docs/licenses/TRANSITIVE-NOTICES.txt"
cat > "$root/usr/share/applications/$name.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=MooTool Next CPUI
Comment=Independent local developer toolbox
Exec=$name
Icon=$name
Terminal=false
Categories=Development;Utility;
StartupNotify=true
DESKTOP
chmod 644 "$root/usr/share/applications/$name.desktop"
# Ask Debian's own shlibs resolver for the exact ELF ABI dependencies, not a
# guessed static list. Package inherits the builder's minimum library versions.
mkdir "$stage/debian"
cat > "$stage/debian/control" <<CONTROL
Source: $name
Section: utils
Priority: optional
Maintainer: MooTool Project <maintainers@example.invalid>
Standards-Version: 4.6.2

Package: $name
Architecture: amd64
Description: Experimental local developer toolbox
CONTROL
depends="$(cd "$stage" && dpkg-shlibdeps -O -e "$binary" | sed -n 's/^shlibs:Depends=//p')"
test -n "$depends"
# X11/Wayland and Secret Service libraries can be dynamically loaded. Include
# known runtime components as well as ELF dependencies; no automatic services.
cat > "$root/DEBIAN/control" <<CONTROL
Package: $name
Version: $version
Architecture: amd64
Section: utils
Priority: optional
Maintainer: MooTool Project <maintainers@example.invalid>
Depends: $depends, libxkbcommon0, libxkbcommon-x11-0, libwayland-client0, libfontconfig1, libdbus-1-3
Recommends: fonts-dejavu-core
Description: MooTool Next CPUI experimental local developer toolbox
 Native CPU-rendered application; no embedded browser. CI candidate only.
CONTROL
# No maintainer scripts, privileges, or write into existing user profiles.
chmod 755 "$root/DEBIAN"
chmod 644 "$root/DEBIAN/control"
file="$out/MooTool-CPUI-Linux-x64-$version-ci.deb"
dpkg-deb --root-owner-group --build "$root" "$file"
test "$(dpkg-deb -f "$file" Package)" = "$name"
test "$(dpkg-deb -f "$file" Version)" = "$version"
test "$(dpkg-deb -f "$file" Architecture)" = amd64
dpkg-deb --info "$file"
dpkg-deb --extract "$file" "$stage/extracted"
cmp "$binary" "$stage/extracted/usr/bin/$name"
test -s "$stage/extracted/usr/share/doc/$name/licenses/TRANSITIVE-NOTICES.txt"
test -s "$stage/extracted/usr/share/doc/$name/licenses/dependency-inventory.json"
desktop-file-validate "$stage/extracted/usr/share/applications/$name.desktop"
(cd "$out"; sha256sum "$(basename "$file")" > "$(basename "$file").sha256"; sha512sum "$(basename "$file")" > "$(basename "$file").sha512")
