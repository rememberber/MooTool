#!/usr/bin/env python3
"""Collect only exact successful hosted Native candidates. No signing or publishing."""
import argparse, hashlib, json, os, pathlib, re, selectors, stat, subprocess, tempfile, time, zipfile

REPO='rememberber/MooTool'
WORKFLOW='.github/workflows/next-macos-native-build.yml'
ARCHES=('arm64','x86_64')
MAX=256*1024*1024
MAX_OUTER=512*1024*1024

def canonical_version(v):
    return len(v)<=32 and re.fullmatch(r'(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)',v) and all(int(p)<=4294967295 for p in v.split('.'))

def names(v,arch):
    if not canonical_version(v) or arch not in ARCHES: raise ValueError('Invalid Native version/architecture')
    prefix=f'MooTool-Next-macOS-Native-{v}-mac-{arch}'
    return [prefix+'.dmg',prefix+'.zip']

def gh(path):
    return json.loads(subprocess.run(['gh','api',path],check=True,capture_output=True,timeout=40).stdout)

def download(id,path,expected):
    if not re.fullmatch('[0-9a-f]{64}',expected):raise ValueError('Invalid artifact digest')
    digest=hashlib.sha256(); total=0
    with path.open('xb') as out:
        child=subprocess.Popen(['gh','api',f'repos/{REPO}/actions/artifacts/{id}/zip'],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
        try:
            with selectors.DefaultSelector() as sel:
                sel.register(child.stdout,selectors.EVENT_READ); deadline=time.monotonic()+240
                while True:
                    left=deadline-time.monotonic()
                    if left<=0 or not sel.select(left):raise ValueError('Artifact timed out')
                    data=os.read(child.stdout.fileno(),1024*1024)
                    if not data:break
                    total+=len(data)
                    if total>MAX_OUTER:raise ValueError('Outer artifact too large')
                    digest.update(data);out.write(data)
            if child.wait(timeout=15)!=0:raise ValueError('Artifact download failed')
        finally:
            if child.poll() is None:child.kill();child.wait()
            child.stdout.close()
    if digest.hexdigest()!=expected:raise ValueError('GitHub artifact digest mismatch')

def valid_jobs(run,jobs,commit):
    if run.get('head_sha')!=commit or run.get('conclusion')!='success' or run.get('status')!='completed' or run.get('path')!=WORKFLOW or run.get('head_repository',{}).get('full_name')!=REPO:
        raise ValueError('Not exact successful Native candidate run')
    mandatory={'Validate native product version','Locked runtime inventory and license verification','Independent release contract (synthetic)','Core checks','Strict XCTest','Build exact per-architecture sealed app, DMG and ZIP','Independent mounted candidate verification','Exact ZIP extraction, identity, architecture and code seal','Collect exact checked files','Run actions/upload-artifact@v4'}
    selected={}
    for arch in ARCHES:
        found=[j for j in jobs if j['name']==f'Native checks and candidate ({arch})']
        if len(found)!=1 or found[0].get('head_sha')!=commit or found[0].get('conclusion')!='success':raise ValueError('Missing validated job '+arch)
        steps={s['name']:s.get('conclusion') for s in found[0]['steps']}
        if any(steps.get(k)!='success' for k in mandatory):raise ValueError('Required CI check missing '+arch)
        selected[arch]=found[0]['id']
    return selected

def harvest(archive,out,version,arch,commit):
    files=names(version,arch)
    log=f'verify-package-{version}-{arch}.log'
    exact=set(files+['build-info.json',log])
    content={}
    with zipfile.ZipFile(archive) as z:
        entries=z.infolist()
        if len(entries)!=len(exact) or {i.filename for i in entries}!=exact:raise ValueError('Wrong candidate member set')
        for i in entries:
            mode=(i.external_attr>>16)&0xffff
            if i.is_dir() or i.flag_bits&1 or (mode and stat.S_IFMT(mode) not in (0,stat.S_IFREG)) or not 0<i.file_size<=MAX:raise ValueError('Unsafe candidate member')
            if i.filename in ('build-info.json',log) and i.file_size>1024*1024:raise ValueError('Metadata too large')
            if i.filename not in files:content[i.filename]=z.read(i)
        info=json.loads(content['build-info.json'])
        if info.get('product')!='next-macos-native' or info.get('bundleID')!='com.rememberber.mootool.next.macos-native' or info.get('version')!=version or info.get('sourceCommit')!=commit or info.get('sourceClean') is not True or info.get('configuration')!='release' or info.get('architectures')!=[arch]:
            raise ValueError('Candidate provenance mismatch')
        verification=content[log].decode()
        if not all(marker in verification for marker in ('Candidate app and helper architectures','exact packaged resource copies','native SM2 secure random and verified signature')):
            raise ValueError('Candidate verification log incomplete')
        records={a['path']:a for a in info['artifacts']}
        verified=[]
        for filename in files:
            p=out/filename
            with z.open(filename) as src,p.open('xb') as dest:
                h=hashlib.sha256();h512=hashlib.sha512();size=0
                while chunk:=src.read(1024*1024):
                    size+=len(chunk);h.update(chunk);h512.update(chunk);dest.write(chunk)
            record=records[filename]
            if size!=record['bytes'] or h.hexdigest()!=record['sha256'] or (filename.endswith('.zip') and h512.hexdigest()!=record['sha512']):raise ValueError('Checked asset digest mismatch')
            verified.append(dict(arch=arch,name=filename,bytes=size,sha256=h.hexdigest(),sha512=h512.hexdigest()))
        (out/f'build-info-{arch}.json').write_bytes(content['build-info.json'])
        (out/log).write_bytes(content[log])
    return verified

def main():
    p=argparse.ArgumentParser();p.add_argument('--run',required=True,type=int);p.add_argument('--commit',required=True);p.add_argument('--version',required=True);p.add_argument('--out',required=True,type=pathlib.Path);args=p.parse_args()
    if not re.fullmatch(r'[0-9a-f]{40}',args.commit) or not canonical_version(args.version):raise ValueError('Invalid candidate identity')
    run=gh(f'repos/{REPO}/actions/runs/{args.run}')
    jobs=gh(f'repos/{REPO}/actions/runs/{args.run}/jobs?per_page=100')['jobs']
    checked=valid_jobs(run,jobs,args.commit)
    artifact_list=gh(f'repos/{REPO}/actions/runs/{args.run}/artifacts?per_page=100')['artifacts']
    out=args.out.resolve()
    if out.exists():raise ValueError('Output must be a new directory')
    with tempfile.TemporaryDirectory(dir=out.parent,prefix='.native-candidate-') as tmp:
        stage=pathlib.Path(tmp)/'checked';stage.mkdir(mode=0o700)
        records=[]; evidence={}
        for arch in ARCHES:
            expected=f'MooTool-Next-macOS-Native-{arch}-{args.commit}'
            found=[a for a in artifact_list if a['name']==expected and not a['expired']]
            if len(found)!=1:raise ValueError('Missing unique candidate artifact '+arch)
            artifact=found[0];digest=artifact['digest']
            if not digest.startswith('sha256:'):raise ValueError('Missing GitHub digest')
            archive=pathlib.Path(tmp)/(arch+'.zip');download(artifact['id'],archive,digest[7:])
            records+=harvest(archive,stage,args.version,arch,args.commit)
            evidence[arch]=dict(jobId=checked[arch],artifactId=artifact['id'],artifactDigest=digest)
        (stage/'candidate-evidence.json').write_text(json.dumps({'product':'next-macos-native','commit':args.commit,'version':args.version,'runId':args.run,'architectures':evidence,'assets':records},indent=2)+'\n')
        stage.rename(out)
    print('Verified exact two-architecture hosted Native candidates, no publication.')

if __name__=='__main__':main()
