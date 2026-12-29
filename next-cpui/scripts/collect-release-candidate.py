#!/usr/bin/env python3
"""Collect one exact CPUI four-platform successful CI run, never publish/sign."""
import argparse, hashlib, json, os, pathlib, re, stat, subprocess, tempfile, zipfile, selectors, time

REPO='rememberber/MooTool'
WORKFLOW='.github/workflows/next-cpui-ci.yml'
RUNNERS=('macos-15','macos-15-intel','windows-latest','ubuntu-latest')
MAX=256*1024*1024
OUTER_MAX=512*1024*1024

def names(version,runner):
    if not re.fullmatch(r'(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)',version) or len(version)>32 or any(int(x)>4294967295 for x in version.split('.')):
        raise ValueError('Invalid canonical version')
    suffixes={'macos-15':['macos-arm64.zip','macos-arm64.dmg'],'macos-15-intel':['macos-x64.zip','macos-x64.dmg'],'windows-latest':['windows-x64-portable.zip'],'ubuntu-latest':['linux-x64.deb']}[runner]
    return ['mootool-next-cpui-'+version+'-'+suffix for suffix in suffixes]

def require_run(run,jobs,commit):
    if run.get('head_sha')!=commit or run.get('conclusion')!='success' or run.get('status')!='completed' or run.get('path')!=WORKFLOW or run.get('head_repository',{}).get('full_name')!=REPO:
        raise ValueError('Not an exact successful CPUI source workflow')
    selected={}
    for runner in RUNNERS:
        matching=[j for j in jobs if j.get('name')==f'check ({runner})']
        if len(matching)!=1 or matching[0].get('conclusion')!='success' or matching[0].get('head_sha')!=commit:
            raise ValueError('Missing exact successful job: '+runner)
        steps={step['name']:step.get('conclusion') for step in matching[0].get('steps',[])}
        mandatory={'Run cargo clippy --release --locked --all-targets -- -D warnings','Run cargo test --release --locked','Upload CI candidate (not a release)'}
        if runner.startswith('macos-'):
            mandatory.update({'Build and verify sealed macOS ZIP candidate','Build and verify drag-to-Applications DMG from the sealed app','Hosted macOS actual sealed native process','Hosted macOS real workbench and large note paint','Local macOS Vision synthetic recognition','Local macOS QR synthetic recognition'})
        elif runner=='windows-latest':
            mandatory.update({'Prepare Windows x64 portable CI candidate','Hosted Windows actual portable package process','Hosted Windows actual CPUI workbench and 20k note paint'})
        else: mandatory.update({'Build and verify Linux x64 Debian candidate','Hosted Linux actual DEB installation and native process','Hosted Linux actual CPUI workbench and 20k note paint'})
        if any(steps.get(step)!='success' for step in mandatory):
            raise ValueError('Missing successful package/runtime step: '+runner)
        selected[runner]=matching[0]['id']
    return selected

def gh_json(path):
    return json.loads(subprocess.run(['gh','api',path],check=True,capture_output=True,timeout=30).stdout)

def download(artifact_id,destination,expected_digest):
    hasher=hashlib.sha256();total=0
    with open(destination,'xb') as output:
        child=subprocess.Popen(['gh','api',f'repos/{REPO}/actions/artifacts/{artifact_id}/zip'],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
        try:
            deadline=time.monotonic()+180
            with selectors.DefaultSelector() as selector:
                selector.register(child.stdout,selectors.EVENT_READ)
                while True:
                    remaining=deadline-time.monotonic()
                    if remaining<=0 or not selector.select(remaining):raise ValueError('CI artifact download timed out')
                    block=os.read(child.stdout.fileno(),1024*1024)
                    if not block:break
                    total+=len(block)
                    if total>OUTER_MAX: raise ValueError('CI artifact archive exceeds limit')
                    hasher.update(block); output.write(block)
            if child.wait(timeout=15)!=0: raise ValueError('Artifact download failed')
        finally:
            if child.poll() is None:child.kill();child.wait()
            child.stdout.close()
    if hasher.hexdigest()!=expected_digest:raise ValueError('GitHub artifact digest mismatch')

def harvest(archive,out,version,runner):
    wanted=[]
    for filename in names(version,runner):wanted.extend((filename,filename+'.sha256',filename+'.sha512'))
    with zipfile.ZipFile(archive) as z:
        items={}
        total=0
        for item in z.infolist():
            filename=item.filename
            mode=(item.external_attr>>16)&0xffff
            if len(items)>=64 or filename in items or '/' in filename or '\\' in filename or filename in ('.','..') or item.is_dir() or item.flag_bits&1 or (mode and stat.S_IFMT(mode) not in (0,stat.S_IFREG)):
                raise ValueError('Unsafe CI artifact archive layout')
            if item.file_size>MAX:raise ValueError('Oversized entry')
            total+=item.file_size
            if total>OUTER_MAX:raise ValueError('Oversized CI artifact archive')
            items[filename]=item
        for filename in wanted:
            if filename not in items:raise ValueError('Missing exact signed candidate asset: '+filename)
            item=items[filename];limit=1024 if filename.endswith(('.sha256','.sha512')) else MAX
            if item.file_size<1 or item.file_size>limit:raise ValueError('Invalid asset length')
            with z.open(item) as source, open(out/filename,'xb') as target:
                total=0
                for block in iter(lambda:source.read(1024*1024),b''):
                    total+=len(block)
                    if total>limit or total>item.file_size:raise ValueError('Decompression exceeds bounds')
                    target.write(block)
                if total!=item.file_size:raise ValueError('Asset length mismatch')

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--run',type=int,required=True);parser.add_argument('--commit',required=True);parser.add_argument('--version',required=True);parser.add_argument('--output',type=pathlib.Path,required=True)
    args=parser.parse_args()
    if args.run<1 or not re.fullmatch(r'[0-9a-f]{40}',args.commit):raise ValueError('Invalid run/commit')
    for runner in RUNNERS:names(args.version,runner)
    prefix=f'repos/{REPO}/actions/runs/{args.run}'
    run=gh_json(prefix);jobs=gh_json(prefix+'/jobs?filter=latest&per_page=100')['jobs']
    require_run(run,jobs,args.commit)
    artifacts=gh_json(prefix+'/artifacts?per_page=100')['artifacts']
    out=args.output.resolve();out.mkdir(mode=0o700,exist_ok=False)
    evidence={'repository':REPO,'product':'next-cpui','version':args.version,'commit':args.commit,'platforms':[]}
    with tempfile.TemporaryDirectory(prefix='cpui-exact-artifacts-') as tmp:
        for runner in RUNNERS:
            matches=[item for item in artifacts if item.get('name')==f'cpui-{runner}-{args.commit}' and not item.get('expired')]
            if len(matches)!=1:raise ValueError('Missing or ambiguous exact CI artifact: '+runner)
            item=matches[0];digest=item.get('digest','')
            if not re.fullmatch(r'sha256:[0-9a-f]{64}',digest) or not 0<item.get('size_in_bytes',0)<=OUTER_MAX:
                raise ValueError('Missing bounded GitHub artifact digest')
            artifact_id=item['id'];archive=pathlib.Path(tmp)/f'{artifact_id}.zip'
            download(artifact_id,archive,digest[7:]);harvest(archive,out,args.version,runner)
            evidence['platforms'].append({'runner':runner,'commit':args.commit,'conclusion':'success','run_id':args.run,'artifact_id':artifact_id,'artifact_digest':digest})
    (out/'candidate-evidence.json').write_text(json.dumps(evidence,separators=(',',':'))+'\n',encoding='utf8')
    print('Collected six exact CI candidate assets and checksums; not signed or published.')

if __name__=='__main__':main()
