#!/usr/bin/env python3
"""Inventory the actual packaged runtime JARs against the resolved Maven cache, no network."""
import argparse
import hashlib
import json
from pathlib import Path

def digest(path):
    with path.open("rb") as stream:
        h = hashlib.sha256()
        while chunk := stream.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest()

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--repository", type=Path, default=Path.home()/".m2"/"repository")
    parser.add_argument("--lib", type=Path, default=Path("target/app-input/lib"))
    parser.add_argument("--output", type=Path, default=Path("target/runtime-inventory.json"))
    args = parser.parse_args()
    runtime = sorted(args.lib.glob("*.jar"))
    if not runtime:
        raise SystemExit("No packaged runtime JARs")
    rows = []
    for jar in runtime:
        sha = digest(jar)
        matches = [p for p in args.repository.rglob(jar.name) if p.is_file() and digest(p) == sha]
        if len(matches) != 1:
            raise SystemExit(f"Expected one Maven artifact for {jar.name}; found {len(matches)}")
        rel = matches[0].relative_to(args.repository)
        rows.append(dict(group=".".join(rel.parts[:-3]), artifact=rel.parts[-3],
                         version=rel.parts[-2], filename=jar.name, size=jar.stat().st_size, sha256=sha))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(rows, indent=2) + "\n", encoding="utf-8")
    print(f"Verified {len(rows)} runtime artifacts; {len({(r['group'], r['artifact'], r['version']) for r in rows})} Maven components")

if __name__ == "__main__":
    main()
