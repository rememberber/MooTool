"""Verify current-platform unsigned installer metadata and extracted app payload, never install."""
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import xml.etree.ElementTree as ET
import stat
import shutil
import subprocess
import struct
import tempfile
import zipfile
from fixture_cleanup import capture_root,remove_owned_fixture

PACKAGE_NAME="MooTool Next Compose"
BUNDLE_ID="com.rememberber.mootool.next.compose"
UPGRADE_CODE="D6574BAD-FF7C-4038-8D17-B9C7988787BA"
LINUX_PACKAGE="mootool-next-compose"
LINUX_ROOT="/opt/"+LINUX_PACKAGE
LINUX_ICON_PATH="lib/MooTool_Next_Compose.png"
LINUX_DESKTOP_PATH="lib/mootool-next-compose-MooTool_Next_Compose.desktop"
LINUX_COPYRIGHT_PATH="share/doc/copyright"
LINUX_ICON_SOURCE=Path(__file__).resolve().parents[1]/"resources/linux/AppIcon.png"
LINUX_DESKTOP_CONTENT=(
    "[Desktop Entry]\nName=MooTool Next Compose\n"
    "Comment=MooTool Next Compose developer toolbox\n"
    f'Exec="{LINUX_ROOT}/bin/MooTool Next Compose"\n'
    f"Icon={LINUX_ROOT}/{LINUX_ICON_PATH}\n"
    "Terminal=false\nType=Application\nCategories=Development\nMimeType=\n"
).encode("utf-8")
# Default OpenJDK21 Debian copyright template for engineering candidates. Actual
# distribution license obligations are separately audited before stable release.
LINUX_COPYRIGHT_CONTENT=(
    "Format: https://www.debian.org/doc/packaging-manuals/copyright-format/1.0/\n\n"
    "Files: *\nCopyright: Copyright (c) 2017 MooTool\nLicense: Unknown\n"
).encode("utf-8")
EXT={"macos-arm64":".dmg","macos-x64":".dmg","linux-x64":".deb","windows-x64":".msi"}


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


def app_directory(root,platform):
    return root/("Contents/app" if platform.startswith("macos") else "app" if platform=="windows-x64" else "lib/app")


def launcher_references(root,platform,require_files=True):
    appdir=app_directory(root,platform)
    cfg=appdir/(PACKAGE_NAME+".cfg")
    require(cfg.is_file() and not cfg.is_symlink() and cfg.stat().st_size<=1024*1024,"Invalid launcher config")
    lines=cfg.read_text(encoding="utf-8").splitlines()
    prefix="app.classpath=$APPDIR"
    refs=[]
    for line in lines:
        if not line.startswith("app.classpath="):continue
        separator=line[len(prefix):len(prefix)+1]
        require(line.startswith(prefix) and (separator=="/" or platform=="windows-x64" and separator=="\\"),
                "Noncanonical launcher classpath")
        leaf=line[len(prefix)+1:]
        require(re.fullmatch(r"[A-Za-z0-9_.+@() {}=\[\]$!%#&~-]+[.]jar",leaf) and leaf.lower() not in {x.lower() for x in refs},
                "Noncanonical or duplicate launcher reference")
        refs.append(leaf)
        if require_files:
            require((appdir/leaf).is_file() and not (appdir/leaf).is_symlink(),"Launcher references missing dependency: "+leaf)
    require(bool(refs),"Launcher classpath empty")
    return cfg,lines,refs


def verify_jpackage_marker(path,version,platform):
    # OpenJDK21 LinuxPackageBundler PathGroup and Windows WixAppImageFragmentBuilder
    # explicitly exclude exactly AppImageFile from installed applications.
    raw=path.read_bytes()
    require(len(raw)<=65536 and b"<!DOCTYPE" not in raw and b"<!ENTITY" not in raw,"Unsafe jpackage state metadata")
    doc=ET.fromstring(raw)
    platform_label={"linux-x64":"linux","windows-x64":"windows"}[platform]
    require(doc.tag=="jpackage-state" and set(doc.attrib)=={"version","platform"} and doc.attrib.get("platform")==platform_label and
            re.fullmatch(r"21(?:[.]\d+){1,4}(?:[+][A-Za-z0-9.]+)?",doc.attrib.get("version","")),
            "Wrong jpackage state platform/JDK")
    require(all(not child.attrib and len(child)==0 for child in doc),"Unexpected jpackage state metadata shape")
    fields={child.tag:child.text for child in doc}
    require(set(fields)=={"app-version","main-launcher","main-class","signed","app-store"} and len(fields)==len(list(doc)) and fields.get("app-version")==native_version(version) and
            fields.get("main-launcher")==PACKAGE_NAME and fields.get("main-class")=="com.rememberber.mootool.next.compose.MainKt" and
            fields.get("signed")=="false" and fields.get("app-store")=="false",
            "Wrong jpackage app-image state")
    return {"path":"lib/app/.jpackage.xml" if platform=="linux-x64" else "app/.jpackage.xml",
            "sha256":hashlib.sha256(raw).hexdigest(),"reason":"OpenJDK native installer explicitly excludes validated source-only AppImageFile state"}


def resolve_identical_skiko_rename(image,installed,expected,actual,missing,extras,platform):
    # Never waive a missing runtime. Permit only an exact identical target-native
    # Skiko runtime jar whose sole path rename is reflected in the launcher config.
    if platform not in ("linux-x64","windows-x64") or len(missing)!=1:return None
    old=missing[0]
    app_prefix="lib/app/" if platform=="linux-x64" else "app/"
    pattern=app_prefix+rf"(skiko-awt-runtime-{platform}-[0-9.]+)-[a-f0-9]{{24,64}}[.]jar"
    old_match=re.fullmatch(pattern,old)
    if old_match is None:return None
    matches=[name for name in extras if (m:=re.fullmatch(pattern,name)) is not None and
             m[1]==old_match[1] and actual[name]==expected[old]]
    if len(matches)!=1:return None
    new=matches[0]
    old_cfg,old_lines,old_refs=launcher_references(image,platform)
    new_cfg,new_lines,new_refs=launcher_references(installed,platform)
    old_leaf,new_leaf=Path(old).name,Path(new).name
    require(old_refs.count(old_leaf)==1 and new_refs.count(new_leaf)==1 and old_leaf not in new_refs,
            "Renamed Skiko runtime must be referenced exactly once")
    possible_prefixes=["app.classpath=$APPDIR/"]+["app.classpath=$APPDIR\\"] if platform=="windows-x64" else ["app.classpath=$APPDIR/"]
    old_line=next((prefix+old_leaf for prefix in possible_prefixes if prefix+old_leaf in old_lines),None)
    new_line=next((prefix+new_leaf for prefix in possible_prefixes if prefix+new_leaf in new_lines),None)
    require(old_line is not None and new_line is not None and old_lines.count(old_line)==1 and
            [new_line if line==old_line else line for line in old_lines]==new_lines,
            "Launcher config must reflect only the proven identical Skiko runtime rename")
    return {"from":old,"to":new,"bytes":expected[old][0],"sha256":expected[old][1],
            "sourceCfgSha256":digest(old_cfg),"installedCfgSha256":digest(new_cfg)}


def comparable_payload(image, installed, platform, mac_resealed=False, version=None):
    """Compare every image member, allowing only independently verified macOS signature resealing."""
    expected=image_inventory(image)
    actual=image_inventory(installed)
    missing=sorted(set(expected)-set(actual))
    changed=sorted(name for name in expected.keys()&actual.keys() if expected[name]!=actual[name])
    extras=sorted(set(actual)-set(expected))
    removed_metadata=[]
    source_marker={"linux-x64":"lib/app/.jpackage.xml","windows-x64":"app/.jpackage.xml"}.get(platform)
    if source_marker in missing:
        require(version is not None,"Expected compiled version required to verify jpackage state removal")
        removed_metadata.append(verify_jpackage_marker(image/source_marker,version,platform))
        missing.remove(source_marker)
    if missing or changed or extras:
        print("Installer payload comparison diagnostic:",json.dumps({
            "platform":platform,"missing":[{"path":name,"bytes":expected[name][0],"sha256":expected[name][1]} for name in missing],
            "extra":[{"path":name,"bytes":actual[name][0],"sha256":actual[name][1]} for name in extras],
            "changed":changed,"sourceSkikoRefs":[x for x in launcher_references(image,platform,False)[2] if "skiko" in x],
            "installedSkikoRefs":[x for x in launcher_references(installed,platform,False)[2] if "skiko" in x],
        },separators=(",",":")),flush=True)
    renamed=[]
    rename_cfg_checked=False
    if missing:
        resolved=resolve_identical_skiko_rename(image,installed,expected,actual,missing,extras,platform)
        if resolved is not None:
            renamed.append(resolved)
            missing.remove(resolved["from"]);extras.remove(resolved["to"])
            changed.remove(("lib/app/" if platform=="linux-x64" else "app/")+PACKAGE_NAME+".cfg")
            rename_cfg_checked=True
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
    # Only exact JDK-generated installer metadata is allowed. On Linux both
    # menu files are required, the desktop entry cannot add commands or point
    # outside the verified launcher, and the icon bytes are source-brand exact.
    verified_metadata=[]
    if platform=="linux-x64":
        expected_menu={LINUX_ICON_PATH,LINUX_DESKTOP_PATH,LINUX_COPYRIGHT_PATH}
        require(expected_menu.issubset(extras),"Missing generated Linux menu/icon/copyright metadata")
        require((image/"bin"/PACKAGE_NAME).is_file(),"Missing exact source launcher for Linux desktop entry")
    for name in extras:
        f=installed/name
        marker={"macos-arm64":"Contents/app/.package","macos-x64":"Contents/app/.package","windows-x64":"app/.package","linux-x64":"lib/app/.package"}[platform]
        if name==marker:
            allowed={PACKAGE_NAME.encode()} if platform!="linux-x64" else {LINUX_PACKAGE.encode(),PACKAGE_NAME.encode()}
            valid=f.stat().st_size<=128 and f.read_bytes() in allowed
        elif platform=="linux-x64" and name==LINUX_ICON_PATH:
            valid=(f.stat().st_size,digest(f))==(LINUX_ICON_SOURCE.stat().st_size,digest(LINUX_ICON_SOURCE))
        elif platform=="linux-x64" and name==LINUX_DESKTOP_PATH:
            valid=f.stat().st_size==len(LINUX_DESKTOP_CONTENT) and f.read_bytes()==LINUX_DESKTOP_CONTENT
        elif platform=="linux-x64" and name==LINUX_COPYRIGHT_PATH:
            valid=f.stat().st_size==len(LINUX_COPYRIGHT_CONTENT) and f.read_bytes()==LINUX_COPYRIGHT_CONTENT
        else:valid=False
        require(valid,"Unexpected or changed installer-added metadata: "+name)
        verified_metadata.append({"path":name,"bytes":actual[name][0],"sha256":actual[name][1]})
    # The actual installer must still reference every original or proven identical renamed JAR.
    launcher_references(image,platform)
    launcher_references(installed,platform)
    return {"verifiedPayloadFiles":len(expected)-len(removed_metadata),"verifiedSourceMembers":len(expected),
            "byteIdenticalPayloadFiles":len(expected)-len(resealed)-len(removed_metadata)-int(rename_cfg_checked),
            "verifiedSignatureResealedFiles":resealed,"removedEntitlements":entitlement_removals,
            "verifiedRemovedInstallerMetadata":removed_metadata,"verifiedIdenticalRenames":renamed,"installerMetadataFiles":extras,"verifiedInstallerMetadata":verified_metadata}

def main_identity(installed,platform,version):
    appdir=installed/("Contents/app" if platform.startswith("macos") else "app" if platform=="windows-x64" else "lib/app")
    jars=list(appdir.glob("composeApp-desktop-*.jar"))
    require(len(jars)==1 and jars[0].is_file(),"Missing exact installer main JAR")
    with zipfile.ZipFile(jars[0]) as z:
        expected=f"productId=next-compose\nbundleId={BUNDLE_ID}\nversion={version}\ndataSchema=1\ndatabaseMigration=2\n"
        require(z.read("next-compose-product.properties").decode("ascii")==expected,"Wrong compiled installer identity")
        require("next-compose-update-public-key.txt" not in z.namelist(),"Unsigned engineering candidate contains production trust key")


def mac_architecture(root,platform):
    require(platform in ("macos-arm64","macos-x64"),"Unknown macOS architecture")
    cpu={"macos-arm64":0x0100000c,"macos-x64":0x01000007}[platform]
    name=platform.removeprefix("macos-")
    result={}
    paths=["Contents/MacOS/"+PACKAGE_NAME,"Contents/runtime/Contents/Home/bin/java",
           "Contents/app/libskiko-macos-"+name+".dylib"]
    for path in paths:
        f=root/path
        require(f.is_file() and not f.is_symlink(),"Missing expected native macOS architecture file: "+path)
        with f.open("rb") as stream:header=stream.read(8)
        require(len(header)==8 and struct.unpack("<II",header)==(0xfeedfacf,cpu),"Wrong native macOS architecture: "+path)
        result[path]={"cpuType":hex(cpu),"sha256":digest(f)}
    return result


def verify_exact_mac_payload(image,mount):
    installed=mount/(PACKAGE_NAME+".app")
    require((mount/"Applications").is_symlink() and os.readlink(mount/"Applications")=="/Applications","Missing exact Applications installation link")
    require(image_inventory(image)==image_inventory(installed),"DMG does not contain byte-identical sealed app-image")
    return installed


def verify_installer(installer,image,platform,version):
    installer=Path(installer).resolve(strict=True)
    image=Path(image).resolve(strict=True)
    require(installer.is_file() and installer.suffix.lower()==EXT[platform],"Wrong installer extension")
    native=native_version(version)
    root=Path(tempfile.mkdtemp(prefix="compose-installer-inspect-")).resolve(strict=True)
    identity=capture_root(root)
    try:
        if platform.startswith("macos"):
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
                metadata={"nativeVersion":native,"bundleId":BUNDLE_ID,"signature":"ad-hoc or native signature verified; no notarization claim",
                          "sourceArchitecture":mac_architecture(image,platform),"installedArchitecture":mac_architecture(installed,platform)}
                main_identity(installed,platform,version)
                verify_exact_mac_payload(image,mount)
                result=comparable_payload(image,installed,platform,mac_resealed=False,version=version)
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
            require(installed.relative_to(root).as_posix()==LINUX_ROOT.lstrip("/"),"Wrong extracted Linux install path")
            # Inspect the directory boundary without hashing the large payload twice.
            for path in root.rglob("*"):
                if path==installed or installed in path.parents:continue
                require(path in installed.parents and path.is_dir() and not path.is_symlink(),
                        "Unexpected DEB entry outside verified application root: "+str(path.relative_to(root)))
            metadata=fields
            main_identity(installed,platform,version)
            result=comparable_payload(image,installed,platform,version=version)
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
            result=comparable_payload(image,installed,platform,version=version)
        else:raise ValueError("Unsupported audited candidate platform")
    finally:
        remove_owned_fixture(root,identity)
    result["metadata"]=metadata
    return result
