#!/usr/bin/env python3
"""Create unsigned canonical next-fx stable update manifest from four exact candidate provenance records.
This tool never signs, uploads, mutates tags, or decides acceptance of the CI evidence.
"""
import argparse,hashlib,json,pathlib,re
PLATFORMS=("linux-x64","macos-arm64","macos-x64","windows-x64")
MAX_ARCHIVE=512*1024*1024
def digest(path,algorithm):
    hash=hashlib.new(algorithm)
    with path.open("rb") as f:
        for chunk in iter(lambda:f.read(1024*1024),b""):hash.update(chunk)
    return hash.hexdigest()
def collect(version,commit,roots):
    if not re.fullmatch(r"(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})",version):
        raise ValueError("Must be exact stable version (not snapshot or RC)")
    if not re.fullmatch(r"[0-9a-f]{40}",commit):raise ValueError("Must be exact commit")
    rows={}
    for raw in roots:
        root=pathlib.Path(raw).resolve(strict=True)
        provenance=root/"candidate-provenance.json"
        if provenance.is_symlink() or not provenance.is_file() or provenance.stat().st_size>32768:raise ValueError("Unsafe candidate provenance")
        data=json.loads(provenance.read_text(encoding="utf8"))
        platform=data.get("platform")
        if data.get("product")!="next-fx" or data.get("version")!=version or data.get("commit")!=commit or platform not in PLATFORMS or platform in rows:
            raise ValueError("Wrong/duplicate candidate identity")
        name=f"MooTool-Next-FX-{version}-{platform}-update.zip"
        manual=f"MooTool-Next-FX-{version}-{platform}"+(".dmg" if platform.startswith("macos") else ".zip" if platform=="windows-x64" else ".tar.gz")
        items=data.get("files")
        if not isinstance(items,list) or len(items)!=2 or {x["name"] for x in items}!={name,manual}:raise ValueError("Missing update/manual media")
        for item in items:
            file=root/item["name"]
            if file.is_symlink() or not file.is_file() or file.parent!=root or file.stat().st_size!=item["bytes"] or item["bytes"]<=0 or item["bytes"]>MAX_ARCHIVE:
                raise ValueError("Unsafe or wrong media size")
            if digest(file,"sha256")!=item["sha256"] or digest(file,"sha512")!=item["sha512"]:raise ValueError("Media SHA mismatch")
            if item["name"]==name:rows[platform]="\t".join((platform,name,str(item["bytes"]),item["sha256"],item["sha512"]))
    if set(rows)!=set(PLATFORMS):raise ValueError("Incomplete four-platform set")
    return ("repository=rememberber/MooTool\nproduct=next-fx\ntag=next-fx-v"+version+"\ncommit="+commit+"\nkeyId=mootool-next-fx-ota-v1\ndataSchema=4\n"+"\n".join(rows[x] for x in PLATFORMS)+"\n").encode("ascii")
def main():
    p=argparse.ArgumentParser();p.add_argument("--version",required=True);p.add_argument("--commit",required=True);p.add_argument("--output",required=True,type=pathlib.Path);p.add_argument("candidates",nargs=4)
    a=p.parse_args();manifest=collect(a.version,a.commit,a.candidates)
    with a.output.open("xb") as f:f.write(manifest)
    print("Unsigned next-fx manifest verified against exact candidate bytes; signing requires separate approval.")
if __name__=="__main__":main()
