"""Verify current-platform unsigned installer metadata and extracted app payload, never install."""
import hashlib
import json
import os
from pathlib import Path
import plistlib
import stat
import shutil
import subprocess
import tempfile
import zipfile
from fixture_cleanup import capture_root,remove_owned_fixture

PACKAGE_NAME="MooTool Next Compose"
BUNDLE_ID="com.rememberber.mootool.next.compose"
UPGRADE_CODE="D6574BAD-FF7C-4038-8D17-B9C7988787BA"
EXT={"macos-arm64":".dmg","linux-x64":".deb","windows-x64":".msi"}


def require(ok,message):
    if not ok:raise ValueError(message)


def run(*args,timeout=180):
    return subprocess.run([str(a) for a in args],check=True,timeout=timeout,capture_output=True).stdout


def digest(path):
    h=hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda:stream.read(1024*1024),b""):h.update(block)
    return h.hexdigest()


def native_version(version):
    return "1"+version[1:] if version.startswith("0.") else version


def image_inventory(root):
    """Strict regular canonical entries, same direct native image layout as updater."""
    require(root.is_dir() and not root.is_symlink(),"Missing native image directory")
    files={}
    aliases=set()
    for path in sorted(root.rglob("*")):
        relative=path.relative_to(root).as_posix()
        key=relative.lower()
        info=path.lstat()
        require(key not in aliases and not path.is_symlink() and
                not (getattr(info,"st_file_attributes",0)&stat.FILE_ATTRIBUTE_REPARSE_POINT),"Unsafe/duplicate payload path "+relative)
        aliases.add(key)
        if path.is_dir():continue
        require(path.is_file(),"Unexpected payload node "+relative)
        files[relative]=(path.stat().st_size,digest(path))
    require(bool(files),"Empty image")
    return files


def is_macho(path):
    with path.open("rb") as stream:
        return stream.read(4) in {
            b"\xfe\xed\xfa\xce",b"\xce\xfa\xed\xfe",b"\xfe\xed\xfa\xcf",b"\xcf\xfa\xed\xfe",
            b"\xca\xfe\xba\xbe",b"\xbe\xba\xfe\xca",b"\xca\xfe\xba\xbf",b"\xbf\xba\xfe\xca",
        }


def compare_resealed_macho(before,after):
    # jpackage DMG reseals the embedded app's ad-hoc code signatures. Compare
    # executable bytes only after stripping signatures from disposable copies,
    # never weakening the original app or installer code-signature verification.
    if not is_macho(before) or not is_macho(after):
        return None
    def entitlements(path):
        raw=run("/usr/bin/codesign","-d","--entitlements",":-",path,timeout=30)
        return plistlib.loads(raw) if raw.strip() else {}
    before_entitlements=entitlements(before)
    after_entitlements=entitlements(after)
    # Ad-hoc jpackage resealing strips build-time JIT/library-validation allowances.
    # Permit only removal, never a new/changed entitlement. Record every removal.
    if any(k not in before_entitlements or before_entitlements[k]!=v for k,v in after_entitlements.items()):
        return None
    removed=sorted(set(before_entitlements)-set(after_entitlements))
    with tempfile.TemporaryDirectory(prefix="compose-macho-compare-") as tmp:
        a,b=Path(tmp)/"before",Path(tmp)/"after"
        shutil.copyfile(before,a);shutil.copyfile(after,b)
        run("/usr/bin/codesign","--remove-signature",a,timeout=90)
        run("/usr/bin/codesign","--remove-signature",b,timeout=90)
        return removed if a.stat().st_size==b.stat().st_size and digest(a)==digest(b) else None


def comparable_payload(image, installed, platform, mac_resealed=False):
    """Compare every image member, allowing only independently verified macOS signature resealing."""
    expected=image_inventory(image)
    actual=image_inventory(installed)
    missing=sorted(set(expected)-set(actual))
    changed=sorted(name for name in expected.keys()&actual.keys() if expected[name]!=actual[name])
    require(not missing,"Installer payload is missing exact app members: "+str(missing[:12]))
    resealed=[]
    entitlement_removals={}
    unverified=[]
    for name in changed:
        path=Path(name)
        if mac_resealed and path.name=="CodeResources" and path.parent.name=="_CodeSignature":
            resealed.append(name)
        elif mac_resealed:
            removed=compare_resealed_macho(image/path,installed/path)
            if removed is None:unverified.append(name)
            else:
                resealed.append(name)
                if removed:entitlement_removals[name]=removed
        else:unverified.append(name)
    require(not unverified,"Installer payload differs from exact app image: "+str(unverified[:12]))
    extras=sorted(set(actual)-set(expected))
    # jpackage Linux may add menu/icon entries outside app/ or runtime/; retain their names
    # as evidence but never allow an additional executable/JAR/runtime component.
    def allowed_extra(name):
        # JDK PackageFile.save writes only the package name; MacBaseInstallerBundler
        # explicitly adds this marker and reseals an ad-hoc input image.
        marker={"macos-arm64":"Contents/app/.package","windows-x64":"app/.package","linux-x64":"lib/app/.package"}[platform]
        if name==marker:
            allowed={PACKAGE_NAME.encode()} if platform!="linux-x64" else {b"mootool-next-compose",PACKAGE_NAME.encode()}
            f=installed/name
            return f.stat().st_size <= 128 and f.read_bytes() in allowed
        path=Path(name)
        return (path.suffix.lower() in (".desktop",".png",".ico",".svg",".xml") and
                path.stem.lower() in ("mootool-next-compose",PACKAGE_NAME.lower()) and
                not any(part.lower() in ("app","runtime") for part in path.parts[:-1]))
    require(all(allowed_extra(name) for name in extras),"Unexpected installer-added app payload: "+str(extras[:12]))
    return {"verifiedPayloadFiles":len(expected),"byteIdenticalPayloadFiles":len(expected)-len(resealed),
            "verifiedSignatureResealedFiles":resealed,"removedEntitlements":entitlement_removals,"installerMetadataFiles":extras}

def main_identity(installed,platform,version):
    appdir=installed/("Contents/app" if platform.startswith("macos") else "app" if platform=="windows-x64" else "lib/app")
    jars=list(appdir.glob("composeApp-desktop-*.jar"))
    require(len(jars)==1 and jars[0].is_file(),"Missing exact installer main JAR")
    with zipfile.ZipFile(jars[0]) as z:
        expected=f"productId=next-compose\nbundleId={BUNDLE_ID}\nversion={version}\ndataSchema=1\ndatabaseMigration=2\n"
        require(z.read("next-compose-product.properties").decode("ascii")==expected,"Wrong compiled installer identity")
        require("next-compose-update-public-key.txt" not in z.namelist(),"Unsigned engineering candidate contains production trust key")


def verify_installer(installer,image,platform,version):
    installer=Path(installer).resolve(strict=True)
    image=Path(image).resolve(strict=True)
    require(installer.is_file() and installer.suffix.lower()==EXT[platform],"Wrong installer extension")
    native=native_version(version)
    root=Path(tempfile.mkdtemp(prefix="compose-installer-inspect-")).resolve(strict=True)
    identity=capture_root(root)
    try:
        if platform=="macos-arm64":
            # Mount only this built candidate, readonly, no Finder, never copy to Applications.
            mount=root/"mount";mount.mkdir()
            run("/usr/bin/hdiutil","verify",installer,timeout=120)
            run("/usr/bin/hdiutil","attach","-readonly","-nobrowse","-noautoopen","-mountpoint",mount,installer,timeout=120)
            try:
                installed=mount/(PACKAGE_NAME+".app")
                plist=plistlib.loads((installed/"Contents/Info.plist").read_bytes())
                require(plist.get("CFBundleIdentifier")==BUNDLE_ID,"Wrong DMG bundle identifier")
                require(plist.get("CFBundleShortVersionString")==native and plist.get("CFBundleVersion")==native,"Wrong DMG native version")
                run("/usr/bin/codesign","--verify","--deep","--strict",image,timeout=90)
                run("/usr/bin/codesign","--verify","--deep","--strict",installed,timeout=90)
                metadata={"nativeVersion":native,"bundleId":BUNDLE_ID,"signature":"ad-hoc or native signature verified; no notarization claim"}
                main_identity(installed,platform,version)
                result=comparable_payload(image,installed,platform,mac_resealed=True)
            finally:
                run("/usr/bin/hdiutil","detach",mount,timeout=90)
        elif platform=="linux-x64":
            fields={key:run("dpkg-deb","--field",installer,key).decode("utf-8").strip()
                    for key in ("Package","Version","Architecture")}
            require(fields["Package"]=="mootool-next-compose" and fields["Version"] in (native,native+"-1")
                    and fields["Architecture"]=="amd64","Wrong DEB metadata "+str(fields))
            run("dpkg-deb","--extract",installer,root)
            candidates=[f.parent.parent.parent for f in root.rglob(PACKAGE_NAME+".cfg")
                        if f.parent.name=="app" and f.parent.parent.name=="lib"]
            require(len(candidates)==1,"Ambiguous extracted Linux app")
            installed=candidates[0]
            metadata=fields
            main_identity(installed,platform,version)
            result=comparable_payload(image,installed,platform)
        elif platform=="windows-x64":
            inspect=Path(__file__).resolve().with_name("inspect-candidate-msi.ps1")
            metadata=json.loads(run("powershell.exe","-NoProfile","-NonInteractive","-ExecutionPolicy","Bypass","-File",inspect,"-MsiPath",installer).decode("utf-8-sig"))
            require(metadata.get("ProductName")==PACKAGE_NAME and metadata.get("ProductVersion")==native
                    and metadata.get("UpgradeCode","").strip("{}").upper()==UPGRADE_CODE,"Wrong MSI metadata "+str(metadata))
            # Administrative extraction only into this disposable path, no registration/install.
            log=root/"administrative-extract.log"
            try:
                run("msiexec.exe","/a",installer,"/qn","/norestart","TARGETDIR="+str(root),"/L*v",log,timeout=240)
            except subprocess.CalledProcessError:
                if log.exists():print(log.read_text(errors="replace")[-3000:])
                raise
            candidates=[f.parent.parent for f in root.rglob(PACKAGE_NAME+".cfg") if f.parent.name=="app"]
            require(len(candidates)==1,"Ambiguous extracted Windows app")
            installed=candidates[0]
            main_identity(installed,platform,version)
            result=comparable_payload(image,installed,platform)
        else:raise ValueError("Unsupported audited candidate platform")
    finally:
        remove_owned_fixture(root,identity)
    result["metadata"]=metadata
    return result
