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
    p.add_argument('--notices', type=pathlib.Path)
    args = p.parse_args()
    root = pathlib.Path(__file__).resolve().parent.parent
    inventory = {}
    notices = {}
    fallback=json.loads((root/'licenses/upstream-notice-sources.json').read_text())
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
            if key in notices or pkg['source'] is None:continue
            package_root=pathlib.Path(pkg['manifest_path']).parent
            prefixes=('LICENSE','COPYING','NOTICE','UNLICENSE','COPYRIGHT')
            files=[f for f in package_root.iterdir() if f.is_file() and f.name.upper().startswith(prefixes)]
            if pkg.get('license_file'):
                file=package_root/pkg['license_file']
                if file.is_file() and file not in files:files.append(file)
            source=fallback.get(key)
            if not files and source:files=[root/f for f in source['files']]
            notices[key]=[(f.name,f.read_text(encoding='utf-8',errors='strict')) for f in sorted(files)]
            if source:
                entry['noticeSource']={k:v for k,v in source.items() if k!='files'}
    result = {'schema':1,'cargo_lock_sha256':hashlib.sha256((root/'Cargo.lock').read_bytes()).hexdigest(),'targets':args.target or TARGETS,'components':list(sorted(inventory.values(),key=lambda v:(v['name'],v['version'])))}
    args.output.parent.mkdir(parents=True,exist_ok=True)
    args.output.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(f"{len(inventory)} packages across {len(result['targets'])} target(s)")
    print('No declared SPDX license:', [k for k,v in inventory.items() if not v['license']])
    missing=sorted(k for k,v in notices.items() if not v)
    print('No notice source:',missing)
    if args.notices:
        if missing:raise SystemExit('Missing upstream notice documents')
        parts=['MooTool Next CPUI • locked third-party notices','The active runtime/build components are listed by target. Upstream notices are preserved verbatim; fallback evidence is identified, and a notice is not a legal compliance certification.','option-ext 0.2.0 (MPL-2.0): corresponding source archive is included under licenses/source/option-ext-0.2.0.crate; the exact source is also available at https://crates.io/api/v1/crates/option-ext/0.2.0/download.']
        for key in sorted(notices):
            e=inventory[key];parts.append(f"\n{'='*64}\n{key} • {e['license']}\nSource: https://crates.io/crates/{e['name']}/{e['version']}\nRepository: {e['repository'] or '(not specified)'}\nTargets: {', '.join(e['targets'])}")
            source=e.get('noticeSource')
            if source:parts.append('Upstream notice provenance: '+json.dumps(source,ensure_ascii=False,sort_keys=True))
            for filename,text in notices[key]:parts.append(f'\n--- {filename} ---\n{text}')
        args.notices.parent.mkdir(parents=True,exist_ok=True)
        args.notices.write_text('\n'.join(parts)+'\n',encoding='utf-8')
if __name__ == '__main__': main()
