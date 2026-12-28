#!/usr/bin/env python3
"""Generate per-target locked Cargo inventory; reports package metadata, not a vulnerability verdict."""
import argparse
import hashlib
import json
import pathlib
import re
import subprocess

TARGETS = ['aarch64-apple-darwin', 'x86_64-apple-darwin', 'x86_64-pc-windows-msvc', 'x86_64-unknown-linux-gnu']

def main():
    p = argparse.ArgumentParser()
    p.add_argument('--output', required=True, type=pathlib.Path)
    p.add_argument('--target', choices=TARGETS, action='append')
    args = p.parse_args()
    root = pathlib.Path(__file__).resolve().parent.parent
    inventory = {}
    for target in args.target or TARGETS:
        data = json.loads(subprocess.check_output(['cargo','metadata','--locked','--format-version','1','--filter-platform',target], cwd=root))
        packages = {i['id']: i for i in data['packages']}
        tree = subprocess.check_output(['cargo','tree','--locked','--target',target,'--edges','normal,build','--prefix','none','--format','{p}'], cwd=root, text=True)
        enabled = set(re.findall(r'^([^ \n]+) v([^ \n]+)(?: |$)', tree, re.MULTILINE))
        # Cargo metadata may include a union of optional features from other
        # targets; intersect it with the actual Cargo tree for this target.
        for pkg in packages.values():
            if (pkg['name'],pkg['version']) not in enabled: continue
            key = f"{pkg['name']}@{pkg['version']}"
            entry = inventory.setdefault(key, {'name':pkg['name'],'version':pkg['version'],'source':pkg['source'],'license':pkg['license'],'repository':pkg['repository'],'targets':[]})
            entry['targets'].append(target)
    result = {'schema':1,'cargo_lock_sha256':hashlib.sha256((root/'Cargo.lock').read_bytes()).hexdigest(),'targets':args.target or TARGETS,'components':list(sorted(inventory.values(),key=lambda v:(v['name'],v['version'])))}
    args.output.parent.mkdir(parents=True,exist_ok=True)
    args.output.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(f"{len(inventory)} packages across {len(result['targets'])} target(s)")
    print('No declared SPDX license:', [k for k,v in inventory.items() if not v['license']])
if __name__ == '__main__': main()
