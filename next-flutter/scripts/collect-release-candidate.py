#!/usr/bin/env python3
"""Collect exact successful Flutter hosted candidate artifacts; never sign/publish."""
import argparse, hashlib, json, os, pathlib, re, stat, subprocess, tempfile, zipfile, selectors, time

REPO='rememberber/MooTool'
WORKFLOW='.github/workflows/next-flutter-build.yml'
RUNNERS=('macos-15','macos-15-intel','windows-latest','ubuntu-latest')
MAX=256*1024*1024
OUTER_MAX=512*1024*1024

def names(version,runner):
    if not re.fullmatch(r'(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)',version) or len(version)>32 or any(int(x)>4294967295 for x in version.split('.')):
        raise ValueError('Invalid canonical Flutter version')
    suffixes={'macos-15':['mac-arm64.zip','mac-arm64.dmg'],'macos-15-intel':['mac-x64.zip','mac-x64.dmg'],'windows-latest':['win-x64-portable.zip','win-x64-setup.exe'],'ubuntu-latest':['linux-x64.deb']}[runner]
    return ['MooTool-Next-Flutter-'+version+'-'+suffix for suffix in suffixes]

def require_run(run,jobs,commit):
    if run.get('head_sha')!=commit or run.get('conclusion')!='success' or run.get('status')!='completed' or run.get('path')!=WORKFLOW or run.get('head_repository',{}).get('full_name')!=REPO:
        raise ValueError('Not an exact successful Flutter candidate workflow')
    selected={}
    for runner in RUNNERS:
        matching=[j for j in jobs if j.get('name')==f'Check and candidate ({runner})']
        if len(matching)!=1 or matching[0].get('conclusion')!='success' or matching[0].get('head_sha')!=commit:
            raise ValueError('Missing exact successful job: '+runner)
        steps={s['name']:s.get('conclusion') for s in matching[0].get('steps',[])}
        mandatory={'Build and verify isolated native helper','Flutter unit and widget suite','Independent signing contract (synthetic)','Candidate hashes','Run actions/upload-artifact@v4'}
        mandatory.add('macOS candidate and verified updater ZIP' if runner.startswith('macos-') else 'Windows portable candidate' if runner=='windows-latest' else 'Linux DEB candidate')
        if any(steps.get(s)!='success' for s in mandatory):raise ValueError('Missing successful Flutter package/runtime step: '+runner)
        selected[runner]=matching[0]['id']
    return selected

def gh_json(path):
    return json.loads(subprocess.run(['gh','api',path],check=True,capture_output=True,timeout=30).stdout)

def download(artifact_id,destination,expected_digest):
    h=hashlib.sha256();total=0
    with destination.open('xb') as out:
        child=subprocess.Popen(['gh','api',f'repos/{REPO}/actions/artifacts/{artifact_id}/zip'],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
        try:
            stop=time.monotonic()+240
            with selectors.DefaultSelector() as sel:
                sel.register(child.stdout,selectors.EVENT_READ)
                while True:
                    remaining=stop-time.monotonic()
                    if remaining<=0 or not sel.select(remaining):raise ValueError('CI artifact download timed out')
                    chunk=os.read(child.stdout.fileno(),1024*1024)
                    if not chunk:break
                    total+=len(chunk)
                    if total>OUTER_MAX:raise ValueError('Outer archive too large')
                    h.update(chunk);out.write(chunk)
            if child.wait(timeout=15)!=0:raise ValueError('CI artifact download failed')
        finally:
            if child.poll() is None:child.kill();child.wait()
            child.stdout.close()
    if h.hexdigest()!=expected_digest:raise ValueError('GitHub artifact digest mismatch')

def harvest(archive,out,version,runner):
    assets=names(version,runner)
    with zipfile.ZipFile(archive) as z:
        found={};total=0
        for item in z.infolist():
            n=item.filename;mode=(item.external_attr>>16)&0xffff
            if len(found)>=64 or n in found or '/' in n or '\\' in n or n in ('.','..') or item.is_dir() or item.flag_bits&1 or (mode and stat.S_IFMT(mode) not in (0,stat.S_IFREG)):
                raise ValueError('Unsafe Flutter artifact archive layout')
            if not 0<item.file_size<=MAX:raise ValueError('Invalid artifact entry size')
            total+=item.file_size
            if total>OUTER_MAX:raise ValueError('Oversized archive')
            found[n]=item
        optional='MooTool-Next-Flutter-'+version+'-linux-x64.AppImage'
        if runner=='ubuntu-latest' and optional in found:assets.append(optional)
        required={name+suffix for name in assets for suffix in ('','.sha256','.sha512')}
        if set(found)!=required:raise ValueError('Missing/unexpected Flutter candidate files')
        for n in sorted(required):
            item=found[n];limit=1024 if n.endswith(('.sha256','.sha512')) else MAX
            if item.file_size>limit:raise ValueError('Oversized sidecar or asset')
            with z.open(item) as src,(out/n).open('xb') as dst:
                total=0
                for chunk in iter(lambda:src.read(1024*1024),b''):
                    total+=len(chunk)
                    if total>limit or total>item.file_size:raise ValueError('Decompression exceeds bounds')
                    dst.write(chunk)
                if total!=item.file_size:raise ValueError('Asset length mismatch')
        for name in assets:
            path=out/name;sha256=hashlib.sha256();sha512=hashlib.sha512()
            with path.open('rb') as f:
                for chunk in iter(lambda:f.read(1024*1024),b''):sha256.update(chunk);sha512.update(chunk)
            for algorithm,hash_ in [('sha256',sha256),('sha512',sha512)]:
                if (out/(name+'.'+algorithm)).read_text(encoding='ascii').strip()!=hash_.hexdigest()+'  '+name:raise ValueError('CI inner hash sidecar mismatch')
    return assets

def main():
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--run',type=int,required=True);ap.add_argument('--commit',required=True);ap.add_argument('--version',required=True);ap.add_argument('--output',type=pathlib.Path,required=True);args=ap.parse_args()
    if args.run<1 or not re.fullmatch(r'[0-9a-f]{40}',args.commit):raise ValueError('Invalid exact run/commit')
    for runner in RUNNERS:names(args.version,runner)
    prefix=f'repos/{REPO}/actions/runs/{args.run}';run=gh_json(prefix);jobs=gh_json(prefix+'/jobs?filter=latest&per_page=100')['jobs'];selected=require_run(run,jobs,args.commit)
    artifacts=gh_json(prefix+'/artifacts?per_page=100')['artifacts'];out=args.output.resolve();out.mkdir(mode=0o700,exist_ok=False)
    evidence={'repository':REPO,'product':'next-flutter','version':args.version,'commit':args.commit,'platforms':[]}
    with tempfile.TemporaryDirectory(prefix='flutter-exact-artifacts-') as temp:
        for runner in RUNNERS:
            matches=[a for a in artifacts if a.get('name')==f'next-flutter-{runner}-{args.commit}' and not a.get('expired')]
            if len(matches)!=1:raise ValueError('Missing exact Flutter artifact: '+runner)
            item=matches[0];digest=item.get('digest','')
            if not re.fullmatch(r'sha256:[0-9a-f]{64}',digest) or not 0<item.get('size_in_bytes',0)<=OUTER_MAX:raise ValueError('Missing bounded GitHub archive digest')
            aid=item['id'];archive=pathlib.Path(temp)/f'{aid}.zip';download(aid,archive,digest[7:]);assets=harvest(archive,out,args.version,runner)
            evidence['platforms'].append({'runner':runner,'commit':args.commit,'conclusion':'success','run_id':args.run,'job_id':selected[runner],'artifact_id':aid,'artifact_digest':digest,'assets':assets})
    (out/'candidate-evidence.json').write_text(json.dumps(evidence,separators=(',',':'))+'\n',encoding='utf-8')
    print('Collected exact Flutter four hosted candidate artifacts, verified archive and inner SHA256/SHA512. Not signed or published.')

if __name__=='__main__':main()
