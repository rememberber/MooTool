#!/usr/bin/env python3
"""Validate the byte-identical resolved runtime, app JAR product and compiled version."""
import argparse
import hashlib
import json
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
        props=dict(line.split("=",1) for line in jar.read("version.properties").decode("utf-8").splitlines() if "=" in line)
    if props.get("productId")!="next-fx" or props.get("bundleId")!="com.rememberber.mootool.next.fx" or props.get("version")!=ver:
        raise SystemExit("Packaged compiled product or version mismatch")
    print(f"Verified packaged runtime {len(manifest)} JARs and compiled next-fx {ver}")

if __name__=="__main__":
    main()
