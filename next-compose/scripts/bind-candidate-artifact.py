#!/usr/bin/env python3
"""Bind the separate compact proof to the exact uploaded candidate media artifact."""
import argparse,hashlib,json,pathlib,re


def hashes(file):
    a,b=hashlib.sha256(),hashlib.sha512();size=0
    with file.open("rb") as stream:
        for block in iter(lambda:stream.read(1024*1024),b""):
            size+=len(block);a.update(block);b.update(block)
    return size,a.hexdigest(),b.hexdigest()


def bind(report_path,media,artifact_id,artifact_digest,artifact_name):
    report=json.loads(report_path.read_text(encoding="utf-8"))
    if report.get("candidateOnly") is not True or report.get("nativeSignedRestartVerified") is not True:
        raise ValueError("Unsigned candidate and actual native restart evidence required")
    if report["nativeArchive"].get("published") is not False or report["installer"].get("published") is not False:
        raise ValueError("Candidate media must not claim publication")
    expected=f"next-compose-media-{report['platform']}-{report['sourceCommit']}-attempt-{report['runAttempt']}"
    if artifact_name!=expected or not re.fullmatch(r"[0-9]+",artifact_id) or int(artifact_id)<=0:
        raise ValueError("Unexpected candidate artifact identity")
    digest=artifact_digest.removeprefix("sha256:")
    if not re.fullmatch(r"[0-9a-f]{64}",digest):raise ValueError("Missing artifact SHA256")
    if json.loads((media/"candidate-provenance.json").read_text(encoding="utf-8"))!=report:
        raise ValueError("Candidate provenance changed before upload")
    items=[report["nativeArchive"],report["installer"]]
    names={x["name"] for x in items}
    if len(names)!=2 or set(p.name for p in media.iterdir())!=names|{"candidate-provenance.json"}:
        raise ValueError("Unexpected candidate media set")
    for item in items:
        path=media/item["name"]
        if not path.is_file() or path.is_symlink() or hashes(path)!=(item["bytes"],item["sha256"],item["sha512"]):
            raise ValueError("Candidate media changed after validation")
    report["mediaArtifact"]={"id":int(artifact_id),"name":artifact_name,"digest":"sha256:"+digest}
    report_path.write_text(json.dumps(report,indent=2)+"\n",encoding="utf-8")
    return report


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--report",type=pathlib.Path,required=True);p.add_argument("--media-dir",type=pathlib.Path,required=True)
    p.add_argument("--artifact-id",required=True);p.add_argument("--artifact-digest",required=True);p.add_argument("--artifact-name",required=True)
    a=p.parse_args();print(json.dumps(bind(a.report,a.media_dir,a.artifact_id,a.artifact_digest,a.artifact_name),separators=(",",":")))

if __name__=="__main__":main()
