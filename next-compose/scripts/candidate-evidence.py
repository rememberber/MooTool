#!/usr/bin/env python3
"""Produce compact evidence from the actual native image; re-read every archived file."""
import argparse, hashlib, json, os, pathlib, re, subprocess, sys, tempfile, xml.etree.ElementTree as ET, zipfile

def hashes(stream):
    h=hashlib.sha256(); j=hashlib.sha512(); size=0
    with stream:
        for block in iter(lambda:stream.read(1024*1024),b""):
            h.update(block); j.update(block); size+=len(block)
    return size,h.hexdigest(),j.hexdigest()

def require(value,message):
    if not value:raise ValueError(message)

def main():
    p=argparse.ArgumentParser(); p.add_argument("--platform",required=True,choices=("macos-arm64","linux-x64","windows-x64"))
    p.add_argument("--commit",required=True); p.add_argument("--report",required=True,type=pathlib.Path); a=p.parse_args()
    root=pathlib.Path(__file__).resolve().parents[1]
    require(re.fullmatch(r"[0-9a-f]{40}",a.commit),"Invalid commit")
    version=re.search(r"(?m)^appVersion=(\d+\.\d+\.\d+)$",(root/"gradle.properties").read_text())[1]
    build=root/"composeApp/build"
    tests={k:0 for k in ("tests","errors","failures","skipped")}
    for file in (build/"test-results/desktopTest").glob("TEST-*.xml"):
        suite=ET.parse(file).getroot()
        for k in tests:tests[k]+=int(suite.attrib[k])
    require(tests["tests"]>tests["skipped"] and tests["errors"]==tests["failures"]==0,"Native suite missing or failed")
    image=build/"compose/binaries/main/app"/("MooTool Next Compose.app" if a.platform.startswith("macos") else "MooTool Next Compose")
    native=build/"reports/native-provenance"
    inventory=native/"runtime-inventory.json"
    require(inventory.is_file(),"Runtime inventory not exported")
    inv_size,inv_sha,_=hashes(inventory.open("rb"))
    native_restart=native/"signed-restart.txt"
    restart_verified=False
    if native_restart.is_file():
        evidence=native_restart.read_text(encoding="utf-8",errors="strict")
        require("ACTUAL Compose native signed success PASS" in evidence and "ACTUAL Compose native signed rollback PASS" in evidence,"Native signed-restart evidence incomplete")
        restart_verified=True
    if os.getenv("GITHUB_ACTIONS")=="true": require(restart_verified,"Missing actual signed restart and rollback CI evidence")
    with tempfile.TemporaryDirectory(prefix="compose-ci-media-") as tmp:
        archive=pathlib.Path(tmp)/f"MooTool-Next-Compose-{version}-{a.platform}-update.zip"
        subprocess.run([sys.executable,str(root/"scripts/make-update-archive.py"),str(image),a.platform,str(archive),"--version",version],check=True)
        with zipfile.ZipFile(archive) as z:
            lines=z.read("package.tsv").decode("ascii").splitlines()
            require(lines[:5]==["product=next-compose","version="+version,"platform="+a.platform,"dataSchema=1","databaseMigration=2"],"Wrong compiled package identity")
            rows=[row.split("\t") for row in lines[5:]]
            require(len(rows)>0 and len(z.namelist())==len(rows)+1 and len(set(z.namelist()))==len(z.namelist()),"Wrong package inventory")
            for name,size,expected,mode in rows:
                n,h,_=hashes(z.open("files/"+name))
                require(n==int(size) and h==expected,"Archive file changed: "+name)
            require(set(z.namelist())=={"package.tsv"}|{"files/"+r[0] for r in rows},"Unlisted package files")
        size,sha,sha512=hashes(archive.open("rb"))
        report={"schema":1,"product":"next-compose","sourceCommit":a.commit,"version":version,"platform":a.platform,
                "runId":os.getenv("GITHUB_RUN_ID"),"runAttempt":os.getenv("GITHUB_RUN_ATTEMPT"),"job":os.getenv("GITHUB_JOB"),
                "runner":os.getenv("RUNNER_OS"),"architecture":os.getenv("RUNNER_ARCH"),
                "tests":tests,"nativeSignedRestartVerified":restart_verified,"runtimeInventory":{"bytes":inv_size,"sha256":inv_sha},"nativeArchive":{"name":archive.name,"bytes":size,"sha256":sha,"sha512":sha512,"verifiedFiles":len(rows),"published":False}}
        a.report.parent.mkdir(parents=True,exist_ok=True)
        a.report.write_text(json.dumps(report,indent=2)+"\n")
        print(json.dumps(report,separators=(",",":")))
if __name__=="__main__":main()
