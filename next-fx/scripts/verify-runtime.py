#!/usr/bin/env python3
"""Validate the byte-identical resolved runtime, app JAR product and compiled version."""
import argparse
import hashlib
import json
import platform
from pathlib import Path
import xml.etree.ElementTree as ET
from zipfile import ZipFile

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("app_dir",type=Path)
    parser.add_argument("--pom",type=Path,default=Path(__file__).resolve().parent.parent/"pom.xml")
    args=parser.parse_args()
    app=args.app_dir
    manifest=json.loads((app/"runtime-inventory.json").read_text(encoding="utf-8"))
    names=[row["filename"] for row in manifest]
    if len(set(names))!=len(names) or set(names)!={p.name for p in (app/"lib").glob("*.jar")}:
        raise SystemExit("Packaged runtime JAR set differs from inventory")
    for row in manifest:
        p=app/"lib"/row["filename"]
        if p.parent.resolve()!=(app/"lib").resolve() or p.stat().st_size!=row["size"] or hashlib.sha256(p.read_bytes()).hexdigest()!=row["sha256"]:
            raise SystemExit("Runtime digest/size mismatch")
    ver=ET.parse(args.pom).getroot().findtext("{http://maven.apache.org/POM/4.0.0}version")
    with ZipFile(app/"mootool-next-fx.jar") as jar:
        system,machine=platform.system(),platform.machine().lower()
        classifier={("Darwin","arm64"):"osx-aarch_64",("Darwin","aarch64"):"osx-aarch_64",
                    ("Darwin","x86_64"):"osx-x86_64",("Linux","x86_64"):"linux-x86_64",
                    ("Windows","amd64"):"windows-x86_64",("Windows","x86_64"):"windows-x86_64"}.get((system,machine))
        hashes={"osx-aarch_64":"bdc43e54153911f625a50baf7d4f6bc05008712964141baedd5a61122f93a016",
                "osx-x86_64":"461e34e09b392b7f5ce6696b1b5387112ac56ccc44088c599dc430905fa35e47",
                "linux-x86_64":"5ae94ad986e83f0b52bd8139e036cbf94ddbba3ad348be8e4baf44447d7e19a4",
                "windows-x86_64":"daea6bfd3d3304665835c694ceeab304e4e0c3ee52d653428fdcde3b6e4d19e1"}
        expected=f"helpers/protoc-{classifier}.exe"
        actual=[entry for entry in jar.namelist() if entry.startswith("helpers/protoc-")]
        if actual!=[expected] or hashlib.sha256(jar.read(expected)).hexdigest()!=hashes.get(classifier):
            raise SystemExit("Packaged protoc helper platform or digest mismatch")
        props=dict(line.split("=",1) for line in jar.read("version.properties").decode("utf-8").splitlines() if "=" in line)
    if props.get("productId")!="next-fx" or props.get("bundleId")!="com.rememberber.mootool.next.fx" or props.get("version")!=ver:
        raise SystemExit("Packaged compiled product or version mismatch")
    print(f"Verified packaged runtime {len(manifest)} JARs and compiled next-fx {ver}")

if __name__=="__main__":
    main()
