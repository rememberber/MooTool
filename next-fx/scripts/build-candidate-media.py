#!/usr/bin/env python3
"""Collect exact candidate media from a verified native app-image, for CI artifact reuse only."""
import hashlib, json, pathlib, platform, subprocess, sys
from xml.etree import ElementTree as E

def run(*args):subprocess.run([str(a) for a in args],check=True,timeout=240)
def digest(file,alg):
    h=hashlib.new(alg)
    with file.open("rb") as f:
        for chunk in iter(lambda:f.read(1024*1024),b""):h.update(chunk)
    return h.hexdigest()
def main():
    root=pathlib.Path(__file__).resolve().parent.parent
    ver=E.parse(root/"pom.xml").getroot().findtext("{http://maven.apache.org/POM/4.0.0}version")
    sysname=platform.system();arch=platform.machine().lower()
    if sysname=="Darwin":
        target="macos-arm64" if arch in ("arm64","aarch64") else "macos-x64" if arch=="x86_64" else None
        app=root/"dist/MooTool Next FX.app";java=app/"Contents/runtime/Contents/Home/bin/java";jar=app/"Contents/app/mootool-next-fx.jar";extension=".dmg"
    elif sysname=="Windows" and arch in ("amd64","x86_64"):
        target="windows-x64";app=root/"dist/MooTool Next FX";java=app/"runtime/bin/java.exe";jar=app/"app/mootool-next-fx.jar";extension=".zip"
    elif sysname=="Linux" and arch=="x86_64":
        target="linux-x64";app=root/"dist/MooTool Next FX";java=app/"lib/runtime/bin/java";jar=app/"lib/app/mootool-next-fx.jar";extension=".tar.gz"
    else:target=None
    if not target:raise SystemExit("Unsupported native candidate target")
    destination=root/"target/candidate-media";destination.mkdir(exist_ok=False)
    prefix=f"MooTool-Next-FX-{ver}-{target}"
    update=destination/(prefix+"-update.zip");manual=destination/(prefix+extension)
    run(sys.executable,root/"scripts/make-update-archive.py",app,target,update)
    run(java,"-cp",jar,root/"scripts/FxArchiveProbe.java",update,ver,target)
    run(sys.executable,root/"scripts/make-distribution.py",app,target,manual)
    commit=subprocess.check_output(["git","rev-parse","HEAD"],cwd=root,text=True).strip()
    provenance={"product":"next-fx","version":ver,"platform":target,"commit":commit,"files":[{"name":f.name,"bytes":f.stat().st_size,"sha256":digest(f,"sha256"),"sha512":digest(f,"sha512")} for f in (update,manual)]}
    (destination/"candidate-provenance.json").write_text(json.dumps(provenance,indent=2)+"\n",encoding="utf-8")
    print("Verified candidate media and exact source provenance (not a signed release)")
if __name__=="__main__":main()
