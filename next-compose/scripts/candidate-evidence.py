#!/usr/bin/env python3
"""Produce compact evidence from the actual native image; re-read every archived file."""
import argparse, hashlib, json, os, pathlib, re, shutil, subprocess, sys, tempfile, xml.etree.ElementTree as ET, zipfile
from contextlib import nullcontext
from candidate_installer import EXT,verify_installer,image_inventory,main_identity
from release_trust import source_identity
from verify_windows_icon import verify_pe_icon
from verify_packaged_redistribution import verify_redistribution

def hashes(stream):
    h=hashlib.sha256(); j=hashlib.sha512(); size=0
    with stream:
        for block in iter(lambda:stream.read(1024*1024),b""):
            h.update(block); j.update(block); size+=len(block)
    return size,h.hexdigest(),j.hexdigest()

def require(value,message):
    if not value:raise ValueError(message)

def main():
    p=argparse.ArgumentParser(); p.add_argument("--platform",required=True,choices=("macos-arm64","macos-x64","linux-x64","windows-x64"))
    p.add_argument("--commit",required=True); p.add_argument("--report",required=True,type=pathlib.Path); p.add_argument("--media-dir",type=pathlib.Path,help="Fresh directory retaining verified unsigned installer and OTA"); a=p.parse_args()
    root=pathlib.Path(__file__).resolve().parents[1]
    require(re.fullmatch(r"[0-9a-f]{40}",a.commit),"Invalid commit")
    version=re.search(r"(?m)^appVersion=(\d+\.\d+\.\d+)$",(root/"gradle.properties").read_text())[1]
    build=root/"composeApp/build"
    tests={k:0 for k in ("tests","errors","failures","skipped")}
    suites=list((build/"test-results/desktopTest").glob("TEST-*.xml"))
    isolated=list((build/"test-results/desktopPerformanceTest").glob("TEST-*.xml"))
    if os.getenv("GITHUB_ACTIONS")=="true":
        require(len(isolated)==1 and "P7DocumentPerformanceTest" in isolated[0].name,
                "Missing separate actual large-document performance gate")
    suites+=isolated
    require(len({x.name for x in suites})==len(suites),"Duplicate test suite proof")
    performance=[]
    for file in suites:
        suite=ET.parse(file).getroot()
        for k in tests:tests[k]+=int(suite.attrib[k])
        if "P7DocumentPerformanceTest" in file.name:
            require(int(suite.attrib["tests"])==1 and all(int(suite.attrib[k])==0 for k in ("skipped","errors","failures")),
                    "Actual full-size document performance gate did not pass")
            output=suite.findtext("system-out") or ""
            performance=[line for line in output.splitlines() if line.startswith(("P7_WORKLOAD ","P7_PERFORMANCE "))]
            require(len(performance)==3 and performance[-1].startswith("P7_PERFORMANCE "), "Missing actual editor workload observations")
    if os.getenv("GITHUB_ACTIONS")=="true":
        require(bool(performance),"No actual isolated editor benchmark evidence")
    require(tests["tests"]>tests["skipped"] and tests["errors"]==tests["failures"]==0,"Native suite missing or failed")
    image=build/"compose/binaries/main/app"/("MooTool Next Compose.app" if a.platform.startswith("macos") else "MooTool Next Compose")
    release_trust=source_identity(root)
    actual_key=main_identity(image,a.platform,version)
    require((release_trust is None and actual_key is None) or (release_trust is not None and actual_key==release_trust["publicKeySpkiSha256"]),"Stable candidate source/media public trust mismatch")
    if release_trust is not None:
        require(os.getenv("ORG_GRADLE_PROJECT_freshReleaseTests")=="true","Stable candidate requires fresh desktop and performance test configuration")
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
    if a.media_dir is not None:
        a.media_dir.mkdir(parents=True,exist_ok=False)
    media_context=nullcontext(a.media_dir) if a.media_dir is not None else tempfile.TemporaryDirectory(prefix="compose-ci-media-")
    with media_context as tmp:
        media=pathlib.Path(tmp)
        installer_report=None
        if a.media_dir is not None:
            ext=EXT[a.platform]
            sources=list((build/"compose/binaries/main"/ext[1:]).glob("*"+ext))
            require(len(sources)==1 and sources[0].is_file() and not sources[0].is_symlink(),"Expected one current-OS installer")
            source=sources[0]
            inspection=verify_installer(source,image,a.platform,version)
            installer=media/f"MooTool-Next-Compose-{version}-{a.platform}{ext}"
            size,sha,sha512=hashes(source.open("rb"))
            shutil.copyfile(source,installer)
            require(hashes(installer.open("rb"))==(size,sha,sha512),"Installer copy changed")
            installer_report={"name":installer.name,"bytes":size,"sha256":sha,"sha512":sha512,**inspection,"published":False}
        archive=media/f"MooTool-Next-Compose-{version}-{a.platform}-update.zip"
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
                "tests":tests,"testSuites":len(suites),"isolatedPerformance":{"suiteCount":len(isolated),"observations":performance},"nativeSignedRestartVerified":restart_verified,"runtimeInventory":{"bytes":inv_size,"sha256":inv_sha},"nativeArchive":{"name":archive.name,"bytes":size,"sha256":sha,"sha512":sha512,"verifiedFiles":len(rows),"published":False}}
        report["releaseTrust"]=release_trust
        report["freshReleaseTestsConfigured"]=os.getenv("ORG_GRADLE_PROJECT_freshReleaseTests")=="true"
        report["redistribution"]=verify_redistribution(image,a.platform,inventory,root)
        if a.platform=="windows-x64":
            report["windowsBrandIcon"]=verify_pe_icon(image/"MooTool Next Compose.exe",root)
        if installer_report is not None:
            if a.platform in ("linux-x64","windows-x64","macos-arm64","macos-x64"):
                snapshot=native/f"{a.platform}-prepackage-image.json"
                snapshot_bytes=snapshot.read_bytes()
                require(json.loads(snapshot_bytes)=={k:list(v) for k,v in image_inventory(image).items()},
                        "Current native image no longer matches exact direct-jpackage input snapshot")
                report["directNativePackaging"]={"source":"hdiutil exact sealed app-image" if a.platform.startswith("macos") else "JDK21 --app-image","inventorySha256":hashlib.sha256(snapshot_bytes).hexdigest(),
                                                "verifiedInputFiles":len(json.loads(snapshot_bytes))}
            report["installer"]=installer_report
            report["candidateOnly"]=True
            (media/"candidate-provenance.json").write_text(json.dumps(report,indent=2)+"\n",encoding="utf-8")
        a.report.parent.mkdir(parents=True,exist_ok=True)
        a.report.write_text(json.dumps(report,indent=2)+"\n",encoding="utf-8")
        print(json.dumps(report,separators=(",",":")))
if __name__=="__main__":main()
