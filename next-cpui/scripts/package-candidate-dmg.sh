#!/usr/bin/env bash
# Assemble from the exact sealed app produced by the ZIP candidate step.
# No rebuild, signing root, installation into Applications or publication.
set -euo pipefail
cd "$(dirname "$0")/.."
test "$(uname -s)" = Darwin
version="$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml | head -1)"
case "$(uname -m)" in arm64) arch=arm64; macho=arm64;; x86_64) arch=x64; macho=x86_64;; *) exit 1;; esac
app="${1:-$PWD/dist/MooTool Next CPUI.app}"
test "$(basename "$app")" = 'MooTool Next CPUI.app'
test ! -L "$app"
test "$(plutil -extract CFBundleIdentifier raw "$app/Contents/Info.plist")" = com.rememberber.mootool.next.cpui
test "$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")" = "$version"
test "$(lipo -archs "$app/Contents/MacOS/MooToolNextCPUI")" = "$macho"
test "$(lipo -archs "$app/Contents/MacOS/MooToolCPUIOCR")" = "$macho"
codesign --verify --deep --strict "$app"
out="$PWD/dist/candidate"
mkdir -p "$out"
name="mootool-next-cpui-$version-macos-$arch.dmg"
stage="$(mktemp -d /tmp/mootool-cpui-dmg.XXXXXX)"
mount="$stage/mounted"; mkdir "$mount"
mounted=0
cleanup(){
  if [[ "$mounted" = 1 ]]; then
    if ! hdiutil detach "$mount" >/dev/null; then echo "Retaining mounted candidate at $mount" >&2; return; fi
  fi
  rm -rf "$stage"
}
trap cleanup EXIT
mkdir "$stage/content"
ditto "$app" "$stage/content/MooTool Next CPUI.app"
ln -s /Applications "$stage/content/Applications"
hdiutil create -volname 'MooTool Next CPUI' -srcfolder "$stage/content" -format UDZO -ov "$stage/$name"
hdiutil verify "$stage/$name"
hdiutil attach -readonly -nobrowse -mountpoint "$mount" "$stage/$name"
mounted=1
test "$(readlink "$mount/Applications")" = /Applications
codesign --verify --deep --strict "$mount/MooTool Next CPUI.app"
python3 - "$app" "$mount/MooTool Next CPUI.app" <<'PY'
import hashlib, pathlib, stat, sys
def tree(root):
    result={}
    for item in root.rglob('*'):
        rel=item.relative_to(root).as_posix()
        metadata=item.lstat()
        if stat.S_ISLNK(metadata.st_mode): raise SystemExit(f'Unexpected symlink: {rel}')
        if stat.S_ISDIR(metadata.st_mode): continue
        if not stat.S_ISREG(metadata.st_mode): raise SystemExit(f'Unexpected file type: {rel}')
        h=hashlib.sha256()
        with item.open('rb') as f:
            for block in iter(lambda:f.read(1024*1024),b''): h.update(block)
        digest=h.hexdigest()
        result[rel]=(metadata.st_size,metadata.st_mode & 0o111,digest)
    return result
assert tree(pathlib.Path(sys.argv[1])) == tree(pathlib.Path(sys.argv[2])), 'Mounted DMG and sealed source differ'
print('PASS: mounted DMG and sealed app exact file hashes, executable bits and paths')
PY
hdiutil detach "$mount"
mounted=0
test ! -e "$out/$name"
mv "$stage/$name" "$out/$name"
(cd "$out"; shasum -a 256 "$name" > "$name.sha256"; shasum -a 512 "$name" > "$name.sha512")
echo "PASS: independent drag-to-Applications DMG candidate ($arch, $version)"
