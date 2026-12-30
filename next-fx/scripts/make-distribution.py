#!/usr/bin/env python3
"""Create standard manual install media from the exact verified app-image; never rebuild/sign/publish."""
import argparse, hashlib, os, pathlib, shutil, subprocess, tarfile, tempfile, zipfile
from xml.etree import ElementTree as E

def run(*args):subprocess.run([str(x) for x in args],check=True,timeout=180)
def digest(p):
    h=hashlib.sha256()
    with p.open("rb") as f:
        for chunk in iter(lambda:f.read(1024*1024),b""):h.update(chunk)
    return h.hexdigest()
def main():
    p=argparse.ArgumentParser();p.add_argument("app",type=pathlib.Path);p.add_argument("platform",choices=["macos-arm64","macos-x64","windows-x64","linux-x64"]);p.add_argument("output",type=pathlib.Path)
    a=p.parse_args();app=a.app.resolve(strict=True);out=a.output.resolve()
    if out.exists():raise ValueError("Output exists")
    out.parent.mkdir(parents=True,exist_ok=True)
    version=E.parse(pathlib.Path(__file__).resolve().parent.parent/"pom.xml").getroot().findtext("{http://maven.apache.org/POM/4.0.0}version")
    name=f"MooTool-Next-FX-{version}-{a.platform}"
    with tempfile.TemporaryDirectory(prefix="nextfx-distribution-") as tmp:
        root=pathlib.Path(tmp);media=root/(name+(".dmg" if a.platform.startswith("macos") else ".zip" if a.platform=="windows-x64" else ".tar.gz"))
        if a.platform.startswith("macos"):
            source=root/"source";source.mkdir();mount=root/"mount";mount.mkdir()
            run("/usr/bin/codesign","--verify","--deep","--strict",app)
            run("/usr/bin/ditto",app,source/"MooTool Next FX.app")
            (source/"Applications").symlink_to("/Applications",target_is_directory=True)
            run("/usr/bin/hdiutil","create","-srcfolder",source,"-volname","MooTool Next FX","-format","UDZO","-ov",media)
            run("/usr/bin/hdiutil","verify",media)
            attached=False
            try:
                run("/usr/bin/hdiutil","attach","-readonly","-nobrowse","-mountpoint",mount,media);attached=True
                assert (mount/"Applications").is_symlink() and os.readlink(mount/"Applications")=="/Applications"
                copy=mount/"MooTool Next FX.app"
                run("/usr/bin/codesign","--verify","--deep","--strict",copy)
                assert digest(copy/"Contents/app/mootool-next-fx.jar")==digest(app/"Contents/app/mootool-next-fx.jar")
                print("Read-only DMG mount verified exact app JAR, codesign and Applications shortcut")
            finally:
                if attached:run("/usr/bin/hdiutil","detach",mount)
        elif a.platform=="windows-x64":
            with zipfile.ZipFile(media,"w",compression=zipfile.ZIP_DEFLATED,compresslevel=3,allowZip64=False) as z:
                for f in sorted(app.rglob("*")):
                    if f.is_symlink():raise ValueError("Unexpected symlink")
                    if f.is_file():z.write(f,"MooTool Next FX/"+f.relative_to(app).as_posix())
            with zipfile.ZipFile(media) as z:
                assert z.testzip() is None
                assert hashlib.sha256(z.read("MooTool Next FX/app/mootool-next-fx.jar")).hexdigest()==digest(app/"app/mootool-next-fx.jar")
        else:
            with tarfile.open(media,"w:gz",compresslevel=3) as z:
                for f in sorted(app.rglob("*")):
                    if f.is_symlink():raise ValueError("Unexpected symlink")
                    if f.is_file():z.add(f,arcname="MooTool Next FX/"+f.relative_to(app).as_posix(),recursive=False)
            with tarfile.open(media,"r:gz") as z:
                assert all(m.isfile() for m in z.getmembers())
                assert hashlib.sha256(z.extractfile("MooTool Next FX/lib/app/mootool-next-fx.jar").read()).hexdigest()==digest(app/"lib/app/mootool-next-fx.jar")
        # Destination must be a fresh file; no external installation.
        with out.open("xb") as w,media.open("rb") as r:shutil.copyfileobj(r,w,1024*1024)
    print(f"Verified manual install media: {out.name} {out.stat().st_size} bytes SHA256={digest(out)}")
if __name__=="__main__":main()
