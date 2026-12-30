#!/usr/bin/env python3
"""Compact report for an exact, already-verified candidate artifact.

Untrusted reports never substitute for trusted GitHub run/job/artifact metadata.
The release job must verify the downloaded media bytes again before signing.
"""
import argparse, hashlib, json, os, pathlib, re, xml.etree.ElementTree as ET

REPO="rememberber/MooTool"
WORKFLOW=".github/workflows/next-fx-ci.yml"
PLATFORMS={"ubuntu-latest":"linux-x64","windows-latest":"windows-x64","macos-15":"macos-arm64","macos-26-intel":"macos-x64"}
EXT={"linux-x64":".tar.gz","windows-x64":".zip","macos-arm64":".dmg","macos-x64":".dmg"}
HEX40=re.compile(r"[0-9a-f]{40}")
HEX64=re.compile(r"[0-9a-f]{64}")
HEX128=re.compile(r"[0-9a-f]{128}")
VERSION=re.compile(r"(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})(?:-SNAPSHOT)?")

def require(condition,message):
    if not condition:raise ValueError(message)

def hashes(file):
    require(file.is_file() and not file.is_symlink(),"Missing/unsafe candidate media")
    a,b=hashlib.sha256(),hashlib.sha512()
    with file.open("rb") as source:
        for data in iter(lambda:source.read(1024*1024),b""):a.update(data);b.update(data)
    return a.hexdigest(),b.hexdigest()

def bounded_json(path):
    require(path.is_file() and not path.is_symlink() and path.stat().st_size<=4*1024*1024,"Unsafe evidence JSON")
    return json.loads(path.read_text(encoding="utf-8"))

def shape(provenance,commit,platform,version=None):
    require(HEX40.fullmatch(commit) is not None and platform in EXT,"Invalid expected identity")
    require(provenance.get("product")=="next-fx" and provenance.get("commit")==commit and provenance.get("platform")==platform,"Candidate identity mismatch")
    v=provenance.get("version","")
    require(VERSION.fullmatch(v) is not None and (version is None or v==version),"Wrong candidate version")
    prefix=f"MooTool-Next-FX-{v}-{platform}"
    expected={prefix+"-update.zip",prefix+EXT[platform]}
    files=provenance.get("files",[])
    require(isinstance(files,list) and len(files)==2 and {x.get("name") for x in files}==expected,"Wrong candidate media set")
    for item in files:
        require(type(item.get("bytes")) is int and 0<item["bytes"]<=1024*1024*1024,"Invalid media size")
        require(HEX64.fullmatch(item.get("sha256","")) is not None and HEX128.fullmatch(item.get("sha512","")) is not None,"Missing media digest")
    return files

def create(media,report,os_label,artifact_id,artifact_digest,run_id,run_attempt,commit,repository,runner_os,runner_arch):
    require(repository==REPO and os_label in PLATFORMS,"Wrong repository/runner label")
    platform=PLATFORMS[os_label]
    expected_os="macOS" if platform.startswith("macos") else "Windows" if platform.startswith("windows") else "Linux"
    expected_arch="ARM64" if platform.endswith("arm64") else "X64"
    require(runner_os==expected_os and runner_arch.upper()==expected_arch,"Wrong runner architecture")
    artifact_digest=artifact_digest.removeprefix("sha256:")
    require(all(type(x) is int and x>0 for x in (artifact_id,run_id,run_attempt)) and HEX64.fullmatch(artifact_digest),"Invalid GitHub artifact provenance")
    p=bounded_json(media/"candidate-provenance.json")
    files=shape(p,commit,platform)
    require({x.name for x in media.iterdir()}=={f["name"] for f in files}|{"candidate-provenance.json"},"Unexpected candidate artifact contents")
    for f in files:
        path=media/f["name"]
        require(path.stat().st_size==f["bytes"] and hashes(path)==(f["sha256"],f["sha512"]),"Candidate changed after verification")
    reports=media.parent
    totals={k:0 for k in ("tests","failures","errors","skipped")}
    xmls=list((reports/"surefire-reports").glob("TEST-*.xml"))
    require(bool(xmls),"No actual test records")
    for file in xmls:
        x=ET.parse(file).getroot()
        for k in totals:totals[k]+=int(x.attrib[k])
    require(totals["tests"]>0 and totals["tests"]>totals["skipped"] and totals["failures"]==totals["errors"]==0,"Test execution incomplete or failed")
    for filename,markers in {
        "packaged-p5-workers.txt":("private staging cleanup PASS",),
        "packaged-p6-backup.txt":("source writable PASS",),
        "packaged-p7-restart.txt":("Actual native signed fixture success PASS","Actual native signed fixture rollback PASS")
    }.items():
        log=(reports/filename).read_text(encoding="utf-8-sig")
        require(all(marker in log for marker in markers),"Missing native test evidence: "+filename)
    inventory=bounded_json(reports/"runtime-inventory.json")
    require(isinstance(inventory,list) and bool(inventory) and all(HEX64.fullmatch(x.get("sha256","")) and x.get("size",0)>0 for x in inventory),"Invalid runtime inventory")
    require((reports/"source-commit.txt").read_text().strip()==commit,"Runtime source mismatch")
    report.write_text(json.dumps({"schema":1,"repository":repository,"workflow":WORKFLOW,"runId":run_id,"runAttempt":run_attempt,
        "runnerLabel":os_label,"runnerOS":runner_os,"runnerArch":runner_arch,"artifactId":artifact_id,
        "artifactName":f"next-fx-media-{os_label}-{commit}","artifactDigest":"sha256:"+artifact_digest,
        "verification":"native-package-and-dual-hash-verified","testRecords":totals,"testSuites":len(xmls),"runtimeInventorySha256":hashlib.sha256((reports/"runtime-inventory.json").read_bytes()).hexdigest(),"candidate":p},indent=2)+"\n",encoding="utf-8")
    print("Verified compact CI evidence for "+platform)

def validate(report,run,jobs,artifacts,commit,version,os_label):
    """Inputs come from authenticated GitHub API and the exact CI checks artifact.
    Do not infer hosted approval from a report alone; ensure the source job passed."""
    require(os_label in PLATFORMS,"Unsupported runner")
    require(run.get("head_sha")==commit and run.get("conclusion") in ("success","failure","cancelled"),"Wrong or unfinished run")
    require(run.get("status")=="completed" and run.get("path","").split("@")[0]==WORKFLOW and run.get("repository",{}).get("full_name")==REPO,"Wrong workflow/repository")
    require(report.get("schema")==1 and report.get("repository")==REPO and report.get("workflow")==WORKFLOW and report.get("runId")==run["id"] and report.get("runAttempt")==run.get("run_attempt"),"Wrong evidence run")
    require(report.get("runnerLabel")==os_label and report.get("verification")=="native-package-and-dual-hash-verified","Incomplete build evidence")
    platform=PLATFORMS[os_label];shape(report["candidate"],commit,platform,version)
    expected_os="macOS" if platform.startswith("macos") else "Windows" if platform.startswith("windows") else "Linux"
    expected_arch="ARM64" if platform.endswith("arm64") else "X64"
    require(report.get("runnerOS")==expected_os and str(report.get("runnerArch","")).upper()==expected_arch,"Wrong runner identity")
    totals=report.get("testRecords",{})
    require(all(type(totals.get(k)) is int and totals[k]>=0 for k in ("tests","failures","errors","skipped")) and totals["tests"]>totals["skipped"] and totals["failures"]==totals["errors"]==0 and report.get("testSuites",0)>0 and HEX64.fullmatch(report.get("runtimeInventorySha256","")),"Test/dependency evidence incomplete")
    expected_name=f"next-fx-media-{os_label}-{commit}"
    require(report.get("artifactName")==expected_name and isinstance(report.get("artifactId"),int) and re.fullmatch(r"sha256:[0-9a-f]{64}",report.get("artifactDigest","")),"Wrong artifact identity")
    matching_jobs=[j for j in jobs if j.get("name")==f"JavaFX checks ({os_label})"]
    require(len(matching_jobs)==1 and matching_jobs[0].get("conclusion")=="success" and matching_jobs[0].get("status")=="completed","Candidate job did not pass")
    steps={s.get("name"):s.get("conclusion") for s in matching_jobs[0].get("steps",[])}
    for step in ("Build verified candidate install and update media","Upload exact candidate install and update media (not a release)","Verify compact candidate evidence","Upload candidate evidence (not a release)"):
        require(steps.get(step)=="success",f"Required step not verified: {step}")
    matching=[a for a in artifacts if a.get("id")==report["artifactId"] or a.get("name")==expected_name]
    require(len(matching)==1,"Missing or ambiguous candidate artifact")
    a=matching[0]
    require(a.get("id")==report["artifactId"] and a.get("name")==expected_name and not a.get("expired") and a.get("digest")==report["artifactDigest"],"GitHub artifact digest mismatch or expired")
    return report["candidate"]

def main():
    p=argparse.ArgumentParser()
    sub=p.add_subparsers(dest="command",required=True)
    c=sub.add_parser("create");c.add_argument("--media",type=pathlib.Path,required=True);c.add_argument("--output",type=pathlib.Path,required=True)
    v=sub.add_parser("verify");v.add_argument("--report",type=pathlib.Path,required=True);v.add_argument("--run",type=pathlib.Path,required=True);v.add_argument("--jobs",type=pathlib.Path,required=True);v.add_argument("--artifacts",type=pathlib.Path,required=True);v.add_argument("--commit",required=True);v.add_argument("--version",required=True);v.add_argument("--runner",required=True)
    a=p.parse_args()
    if a.command=="create":
        create(a.media,a.output,os.environ["CANDIDATE_RUNNER"],int(os.environ["MEDIA_ARTIFACT_ID"]),os.environ["MEDIA_ARTIFACT_DIGEST"],int(os.environ["GITHUB_RUN_ID"]),int(os.environ["GITHUB_RUN_ATTEMPT"]),os.environ["GITHUB_SHA"],os.environ["GITHUB_REPOSITORY"],os.environ["RUNNER_OS"],os.environ["RUNNER_ARCH"])
    else:
        candidate=validate(bounded_json(a.report),bounded_json(a.run),bounded_json(a.jobs)["jobs"],bounded_json(a.artifacts)["artifacts"],a.commit,a.version,a.runner)
        print(json.dumps(candidate,indent=2))
if __name__=="__main__":main()
