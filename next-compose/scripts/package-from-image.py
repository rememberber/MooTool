#!/usr/bin/env python3
"""Build one native installer using the existing tested native app-image."""
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import subprocess
import tempfile
from fixture_cleanup import capture_root,remove_owned_fixture
from candidate_installer import image_inventory,launcher_references,main_identity,native_version,PACKAGE_NAME,UPGRADE_CODE,LINUX_ICON_SOURCE


def package_args(jpackage, image, out, version, target):
    common=[str(jpackage),"--app-image",str(image),"--dest",str(out),"--name",PACKAGE_NAME,
            "--app-version",native_version(version),"--description","MooTool Next Compose developer toolbox",
            "--vendor","RememBerBer","--copyright","Copyright (c) 2017 MooTool","--verbose"]
    if target=="linux-x64":
        return common+["--type","deb","--linux-package-name","mootool-next-compose",
                       "--linux-deb-maintainer","rememberber@users.noreply.github.com","--icon",str(LINUX_ICON_SOURCE),
                       "--linux-menu-group","Development","--linux-app-category","Development","--linux-shortcut"]
    if target=="windows-x64":
        return common+["--type","msi","--icon",str(Path(__file__).resolve().parents[1]/"resources/windows/AppIcon.ico"),"--win-menu","--win-menu-group",PACKAGE_NAME,
                       "--win-shortcut","--win-dir-chooser","--win-per-user-install",
                       "--win-upgrade-uuid",UPGRADE_CODE]
    raise ValueError("Unsupported audited installer host")


def main():
    if platform.system()=="Linux" and platform.machine()=="x86_64":
        target,ext="linux-x64","deb"
    elif platform.system()=="Windows" and platform.machine().lower() in ("amd64","x86_64"):
        target,ext="windows-x64","msi"
    elif platform.system()=="Darwin" and platform.machine() in ("arm64","x86_64"):
        target,ext=("macos-arm64" if platform.machine()=="arm64" else "macos-x64"),"dmg"
    else:raise RuntimeError("Unsupported native packaging host")
    project=Path(__file__).resolve().parents[1]
    version=re.search(r"(?m)^appVersion=(\d+\.\d+\.\d+)$",(project/"gradle.properties").read_text())[1]
    build=project/"composeApp/build"
    image=build/"compose/binaries/main/app"/(PACKAGE_NAME+".app" if target.startswith("macos") else PACKAGE_NAME)
    out=build/"compose/binaries/main"/ext
    out.mkdir(parents=True,exist_ok=True)
    if list(out.iterdir()):raise ValueError("Expected empty candidate installer directory")
    main_identity(image,target,version)
    launcher_references(image,target)
    before=image_inventory(image)
    snapshot=build/f"reports/native-provenance/{target}-prepackage-image.json"
    snapshot.parent.mkdir(parents=True,exist_ok=True)
    snapshot.write_text(json.dumps(before,sort_keys=True,separators=(",",":"))+"\n",encoding="utf-8")
    print("Exact tested app-image before installer:",target,len(before),"members, inventory SHA256",hashlib.sha256(snapshot.read_bytes()).hexdigest(),flush=True)
    if target.startswith("macos"):
        subprocess.run(["/usr/bin/codesign","--verify","--deep","--strict",str(image)],check=True,timeout=90)
        stage=Path(tempfile.mkdtemp(prefix="compose-dmg-stage-")).resolve(strict=True)
        identity=capture_root(stage)
        try:
            copied=stage/image.name
            subprocess.run(["/usr/bin/ditto",str(image),str(copied)],check=True,timeout=120)
            if image_inventory(copied)!=before:raise ValueError("DMG stage differs from exact sealed image")
            subprocess.run(["/usr/bin/codesign","--verify","--deep","--strict",str(copied)],check=True,timeout=90)
            (stage/"Applications").symlink_to("/Applications",target_is_directory=True)
            subprocess.run(["/usr/bin/hdiutil","create","-srcfolder",str(stage),"-volname",PACKAGE_NAME,
                            "-format","UDZO","-imagekey","zlib-level=3",str(out/(PACKAGE_NAME+".dmg"))],check=True,timeout=300)
        finally:
            # Remove only the exact staging symlink; never recurse into Applications.
            link=stage/"Applications"
            if link.is_symlink():link.unlink()
            remove_owned_fixture(stage,identity)
    else:
        jpackage=Path(os.environ["JAVA_HOME"])/"bin"/("jpackage.exe" if target=="windows-x64" else "jpackage")
        # JDK's supported existing-image path; no second Gradle app-image build.
        subprocess.run(package_args(jpackage,image,out,version,target),check=True,timeout=300)
    after=image_inventory(image)
    if before!=after:raise ValueError("Tested app-image changed during native installer creation")
    if len(list(out.glob("*."+ext)))!=1:raise ValueError("Expected exactly one native installer")
    print("Exact tested app-image unchanged after actual "+ext+" package creation",flush=True)


if __name__=="__main__":main()
