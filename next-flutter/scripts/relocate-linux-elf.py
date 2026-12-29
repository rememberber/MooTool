#!/usr/bin/env python3
"""Relocate only the trusted freshly built Linux Flutter bundle."""
import hashlib, os, pathlib, re, subprocess, sys

bundle=pathlib.Path(sys.argv[1]).resolve(strict=True)
project=pathlib.Path(sys.argv[2]).resolve(strict=True)
if sys.platform!='linux' or not bundle.is_relative_to(project/'build') or not (bundle/'lib').is_dir():
    raise SystemExit('Expected a local generated Linux Flutter bundle')

def run(args):
    return subprocess.run(args,text=True,capture_output=True,check=True,encoding='utf-8').stdout

def digest(path):
    h=hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda:f.read(1024*1024),b''):h.update(chunk)
    return h.hexdigest()

elfs={}
for path in bundle.rglob('*'):
    if path.is_symlink() or not path.is_file():continue
    with path.open('rb') as f:
        if f.read(4)!=b'\x7fELF':continue
    dynamic=run(['readelf','-d',str(path)])
    if '(NEEDED)' in dynamic:elfs[path]=dynamic
assert elfs
bundled={}
for path in elfs:
    if path.is_relative_to(bundle/'lib'):
        if path.name in bundled:raise SystemExit('Ambiguous bundled ELF basename: '+path.name)
        bundled[path.name]=(path,digest(path))
for path,dynamic in elfs.items():
    needed=re.findall(r'\(NEEDED\).*?\[([^\]]+)\]',dynamic)
    references_bundled=False
    for name in needed:
        if '/' in name:
            original=pathlib.Path(name)
            if not original.is_absolute() or original.name not in bundled:raise SystemExit('Unrelocatable absolute dependency: '+name)
            source=original.resolve(strict=True)
            if not source.is_relative_to(project) or digest(source)!=bundled[original.name][1]:
                raise SystemExit('Absolute dependency is not the identical generated bundled library: '+name)
            run(['patchelf','--replace-needed',name,original.name,str(path)])
            references_bundled=True
        elif name in bundled:references_bundled=True
    if references_bundled or '(RPATH)' in dynamic or '(RUNPATH)' in dynamic:
        relative=os.path.relpath(bundle/'lib',path.parent)
        rpath='$ORIGIN' if relative=='.' else '$ORIGIN/'+relative
        if path.is_relative_to(bundle/'lib') and relative!='.':rpath='$ORIGIN:'+rpath
        run(['patchelf','--set-rpath',rpath,str(path)])
        actual=run(['patchelf','--print-rpath',str(path)]).strip()
        if actual!=rpath:raise SystemExit('Relocation did not preserve expected relative RUNPATH')
    new=run(['readelf','-d',str(path)])
    if any('/' in x for x in re.findall(r'\(NEEDED\).*?\[([^\]]+)\]',new)):
        raise SystemExit('Absolute DT_NEEDED still present')
    for rpath in re.findall(r'\((?:RPATH|RUNPATH)\).*?\[([^\]]+)\]',new):
        for component in rpath.split(':'):
            if not component.startswith('$ORIGIN'):raise SystemExit('Nonrelocatable RUNPATH: '+component)
print(f'PASS: checked {len(elfs)} generated ELF files; only bundled-relative RUNPATH')
