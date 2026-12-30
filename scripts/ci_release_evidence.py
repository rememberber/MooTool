#!/usr/bin/env python3
"""Compact CI evidence, not a production signature or permission to publish.

The read-only verifier fetches only the report ZIP and GitHub API metadata.
Existing product-specific package/signature verification must run first.
"""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import zipfile

REPO = 'rememberber/MooTool'
WORKFLOWS = {
    'classic': 'build-installers.yml',
    'electron': 'next-build-installers.yml',
    'tauri': 'next-tauri-release.yml',
    'cpui': 'next-cpui-ci.yml',
    'flutter': 'next-flutter-build.yml',
    'native': 'next-macos-native-build.yml',
}
PREFIX = {'classic':'v', 'electron':'next-electron-v', 'tauri':'next-tauri-v'}
MAX_REPORT = 256 * 1024
HEX = re.compile(r'[0-9a-f]{64}')
SHA = re.compile(r'[0-9a-f]{40}')


def require(test, reason):
    if not test:
        raise ValueError(reason)


def gh(path):
    return json.loads(subprocess.run(['gh', 'api', path], check=True,
                                     capture_output=True, timeout=45).stdout)


def digest_file(path):
    require(path.is_file() and not path.is_symlink(), 'Not a regular asset: '+str(path))
    h, h512 = hashlib.sha256(), hashlib.sha512()
    size = 0
    with path.open('rb') as stream:
        while block := stream.read(1024 * 1024):
            size += len(block)
            h.update(block)
            h512.update(block)
    require(size > 0, 'Empty asset: '+str(path))
    return dict(name=path.name, bytes=size, sha256=h.hexdigest(), sha512=h512.hexdigest())


def records(directory, product):
    files = [p for p in directory.rglob('*') if not p.is_dir()]
    if product == 'flutter':
        files = [p for p in files if p.parent == directory and p.name.endswith(
            ('.dmg','.zip','.exe','.deb','.AppImage','.sha256','.sha512'))]
    require(0 < len(files) <= 100, 'Missing or excessive artifacts')
    result = sorted((digest_file(p) for p in files), key=lambda row: row['name'])
    require(len({r['name'] for r in result}) == len(result), 'Duplicate asset names')
    for r in result:
        if r['name'].endswith(('.sha256','.sha512')):
            base, alg = r['name'].rsplit('.', 1)
            matching = [a for a in result if a['name'] == base]
            require(len(matching)==1, 'Hash sidecar has no asset')
            text = next(p for p in files if p.name == r['name']).read_text(encoding='utf-8-sig').strip().split()
            require(len(text)==2 and text[0]==matching[0][alg] and text[1]==base,
                    'Asset digest sidecar mismatch: '+base)
    return result


def release_records(rows, release, tag):
    require(release.get('tag_name')==tag and release.get('draft') is False
            and release.get('published_at'), 'Release not public')
    remote = release.get('assets', [])
    require(len(remote)==len(rows) and len({a['name'] for a in remote})==len(remote), 'Unexpected release inventory')
    for row in rows:
        matches = [a for a in remote if a.get('name')==row['name']]
        require(len(matches)==1, 'Missing release asset '+row['name'])
        a=matches[0]
        require(a.get('state')=='uploaded' and a.get('size')==row['bytes']
                and a.get('digest')=='sha256:'+row['sha256'], 'Unverified public asset '+row['name'])
        row['assetId']=a['id']
    return release['id']


def tag_commit(tag):
    ref = gh(f'repos/{REPO}/git/ref/tags/{tag}')['object']
    for _ in range(5):
        if ref['type']=='commit': return ref['sha']
        require(ref['type']=='tag', 'Invalid tag object')
        ref=gh(f'repos/{REPO}/git/tags/{ref["sha"]}')['object']
    raise ValueError('Excessive tag indirection')


def name(product, platform, attempt):
    return f'ci-evidence-{product}-{platform}-attempt-{attempt}'


def expected_steps(product, platform):
    if product == 'classic':
        return 'Publish GitHub Release', {'Sign all four exact Classic OTA assets','Publish release assets'}
    if product == 'electron':
        return 'Publish MooTool Next Electron Release', {'Validate complete release assets','Verify signed release metadata and exact assets before publication','Publish release and assets'}
    if product == 'tauri':
        return 'Verify and publish independent release', {'Revalidate all bundle receipts before signing release metadata','Verify package hashes and signatures before publication','Stage assets then publish without changing repository Latest'}
    if product == 'native':
        return f'Native checks and candidate ({platform})', {'Validate native product version','Strict XCTest','Independent mounted candidate verification','Exact ZIP extraction, identity, architecture and code seal','Run actions/upload-artifact@v4'}
    if product == 'flutter':
        package='macOS candidate and verified updater ZIP' if platform.startswith('macos-') else 'Windows portable candidate' if platform=='windows-latest' else 'Linux DEB candidate'
        return f'Check and candidate ({platform})', {'Flutter unit and widget suite','Independent signing contract (synthetic)',package,'Candidate hashes','Run actions/upload-artifact@v4'}
    package='Hosted macOS actual sealed native process' if platform.startswith('macos-') else 'Hosted Windows actual portable package process' if platform=='windows-latest' else 'Hosted Linux actual DEB installation and native process'
    paint='Hosted macOS real workbench and large note paint' if platform.startswith('macos-') else 'Hosted Windows actual CPUI workbench and 20k note paint' if platform=='windows-latest' else 'Hosted Linux actual CPUI workbench and 20k note paint'
    return f'check ({platform})', {'Run cargo test --release --locked',package,paint,'Upload CI candidate (not a release)'}


def require_candidate_assets(product, platform, version, rows):
    # Use the existing shipping collectors' exact product/architecture names.
    import runpy
    root=Path(__file__).resolve().parent.parent
    project={'cpui':'next-cpui','flutter':'next-flutter','native':'next-macos-native'}[product]
    module=runpy.run_path(str(root/project/'scripts/collect-release-candidate.py'))
    names=module['names'](version,platform)
    found={r['name'] for r in rows}
    require(set(names)<=found,'Missing required candidate asset')
    if product in ('cpui','flutter'):
        if product=='cpui' and platform=='ubuntu-latest':
            names.append('MooTool-CPUI-Linux-x64-ci.tar.gz')
        elif product=='flutter' and platform=='ubuntu-latest':
            optional=f'MooTool-Next-Flutter-{version}-linux-x64.AppImage'
            if optional in found: names.append(optional)
        expected={n+s for n in names for s in ('','.sha256','.sha512')}
        if product=='cpui':
            # The verified package launch and real 20k-note paint write their
            # separate hosted receipts into dist/candidate on every platform.
            expected.update(('dependency-inventory.json','hosted-package.json','hosted-benchmark.json'))
        require(found==expected, 'Candidate inventory mismatch: missing='+str(sorted(expected-found))+' unexpected='+str(sorted(found-expected)))
    else:
        require(found==set(names+['build-info.json',f'verify-package-{version}-{platform}.log']),'Incorrect Native candidate inventory')


def record(args):
    source=subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip()
    require(os.environ.get('GITHUB_REPOSITORY')==REPO and source==os.environ.get('GITHUB_SHA'), 'Not exact repository CI source')
    require(os.environ.get('GITHUB_WORKFLOW_REF','').startswith(REPO+'/.github/workflows/'+WORKFLOWS[args.product]+'@'), 'Wrong workflow')
    run=int(os.environ['GITHUB_RUN_ID']); attempt=int(os.environ['GITHUB_RUN_ATTEMPT'])
    evidence=dict(schema=1,repository=REPO,product=args.product,version=args.version,commit=source,
                  runId=run,attempt=attempt,platform=args.platform,assets=records(args.directory,args.product))
    if args.product in PREFIX:
        tag=PREFIX[args.product]+args.version
        require(tag_commit(tag)==source, 'Tag does not point at exact source')
        evidence['tag']=tag
        # Release digest metadata can lag the upload API. Retry only metadata,
        # never publish or modify assets from this evidence step.
        for attempt_number in range(4):
            try:
                evidence['releaseId']=release_records(evidence['assets'],gh(f'repos/{REPO}/releases/tags/{tag}'),tag)
                break
            except (ValueError, subprocess.SubprocessError):
                if attempt_number==3: raise
                time.sleep(2**attempt_number)
        if args.product=='tauri':
            evidence['sourceRunId']=int(os.environ.get('CANDIDATE_SOURCE_RUN',str(run)))
    else:
        require(args.artifact_id and re.fullmatch(r'sha256:[0-9a-f]{64}',args.artifact_digest), 'Missing candidate archive identity')
        require_candidate_assets(args.product,args.platform,args.version,evidence['assets'])
        evidence.update(candidateArtifactId=int(args.artifact_id),candidateArtifactDigest=args.artifact_digest)
    args.output.parent.mkdir(parents=True,exist_ok=True)
    args.output.write_text(json.dumps(evidence, indent=2)+'\n',encoding='utf-8')


def find_one(items, predicate, reason):
    matches=[x for x in items if predicate(x)]
    require(len(matches)==1,reason)
    return matches[0]


def fetch_report(artifact):
    require(not artifact.get('expired') and 0<artifact.get('size_in_bytes',0)<=MAX_REPORT,'Evidence unavailable or oversized')
    expected=artifact.get('digest','')
    require(re.fullmatch(r'sha256:[0-9a-f]{64}',expected),'Missing evidence ZIP digest')
    data=subprocess.run(['gh','api',f'repos/{REPO}/actions/artifacts/{artifact["id"]}/zip'],check=True,capture_output=True,timeout=45).stdout
    require(len(data)<=MAX_REPORT and 'sha256:'+hashlib.sha256(data).hexdigest()==expected,'Evidence archive digest mismatch')
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        entries=z.infolist()
        require(len(entries)==1 and entries[0].filename=='evidence.json' and 0<entries[0].file_size<=MAX_REPORT,'Unsafe evidence contents')
        return json.loads(z.read(entries[0]))


def validate_report(report,args,run,jobs,artifacts):
    for key,value in dict(schema=1,repository=REPO,product=args.product,version=args.version,commit=args.commit,runId=args.run,attempt=run['run_attempt'],platform=args.platform).items():
        require(report.get(key)==value,'Evidence identity mismatch: '+key)
    job_name,steps=expected_steps(args.product,args.platform)
    job=find_one(jobs,lambda j:j.get('name')==job_name,'Missing exact platform job')
    require(job.get('head_sha')==args.commit and job.get('conclusion')=='success','Platform job not successful')
    outcomes={s['name']:s.get('conclusion') for s in job['steps']}
    require(all(outcomes.get(s)=='success' for s in steps|{'Record compact CI evidence','Upload compact CI evidence'}),'Missing successful verification steps')
    rows=report['assets']
    require(0<len(rows)<=100 and len({r['name'] for r in rows})==len(rows),'Invalid evidence asset set')
    for row in rows:
        require(re.fullmatch(r'[A-Za-z0-9._+ -]+',row['name']) and row['name'] not in ('.','..') and isinstance(row['bytes'],int) and row['bytes']>0 and HEX.fullmatch(row['sha256']) and re.fullmatch(r'[0-9a-f]{128}',row['sha512']),'Invalid evidence asset')
    if args.product in PREFIX:
        tag=PREFIX[args.product]+args.version
        require(report.get('tag')==tag and tag_commit(tag)==args.commit,'Release tag mismatch')
        expected_ids={r['name']:r['assetId'] for r in rows}
        require(release_records(rows,gh(f'repos/{REPO}/releases/tags/{tag}'),tag)==report['releaseId'],'Release ID mismatch')
        require(expected_ids=={r['name']:r['assetId'] for r in rows},'Release asset ID mismatch')
        if args.product=='tauri':
            source_id=report.get('sourceRunId')
            require(isinstance(source_id,int) and source_id>0,'Missing Tauri candidate source run')
            if source_id!=args.run:
                source=gh(f'repos/{REPO}/actions/runs/{source_id}')
                require(source.get('id')==source_id and source.get('head_sha')==args.commit and source.get('head_repository',{}).get('full_name')==REPO and source.get('path')=='.github/workflows/'+WORKFLOWS['tauri'] and source.get('status')=='completed' and source.get('conclusion')=='success','Untrusted Tauri source candidate')
                source_jobs=gh(f'repos/{REPO}/actions/runs/{source_id}/attempts/{source["run_attempt"]}/jobs?per_page=100')['jobs']
                source_job=find_one(source_jobs,lambda j:j.get('name')=='Release candidate ready','Missing Tauri source acceptance job')
                require(source_job.get('conclusion')=='success','Tauri source acceptance failed')
    else:
        require_candidate_assets(args.product,args.platform,args.version,rows)
        archive_name={'cpui':f'cpui-{args.platform}-{args.commit}','flutter':f'next-flutter-{args.platform}-{args.commit}','native':f'MooTool-Next-macOS-Native-{args.platform}-{args.commit}'}[args.product]
        artifact=find_one(artifacts,lambda a:a.get('name')==archive_name,'Missing candidate artifact')
        require(not artifact.get('expired') and artifact['id']==report['candidateArtifactId'] and artifact['digest']==report['candidateArtifactDigest'] and re.fullmatch(r'sha256:[0-9a-f]{64}',artifact['digest']),'Candidate archive identity changed')
    return report


def check(args):
    require(SHA.fullmatch(args.commit) and args.run>0,'Invalid input identity')
    if getattr(args,'inside_release_promotion',False):
        require(args.product in ('classic','electron') and args.platform=='all' and os.environ.get('GITHUB_REPOSITORY')==REPO and int(os.environ.get('GITHUB_RUN_ID','0'))==args.run and os.environ.get('GITHUB_SHA')==args.commit and os.environ.get('GITHUB_REF')=='refs/tags/'+PREFIX[args.product]+args.version,'Promotion must run only in the exact release workflow')
    base=f'repos/{REPO}/actions/runs/{args.run}'
    run=gh(base)
    require(run.get('id')==args.run and run.get('path')=='.github/workflows/'+WORKFLOWS[args.product] and (run.get('status')=='completed' and run.get('conclusion')=='success' or getattr(args,'inside_release_promotion',False) and run.get('status')=='in_progress') and run.get('head_sha')==args.commit and run.get('head_repository',{}).get('full_name')==REPO ,'Not exact successful trusted workflow')
    jobs=gh(base+f'/attempts/{run["run_attempt"]}/jobs?per_page=100')['jobs']
    artifacts=gh(base+'/artifacts?per_page=100')['artifacts']
    artifact=find_one(artifacts,lambda a:a.get('name')==name(args.product,args.platform,run['run_attempt']),'Missing report for current attempt')
    return validate_report(fetch_report(artifact),args,run,jobs,artifacts)


def main():
    p=argparse.ArgumentParser(description=__doc__)
    sub=p.add_subparsers(dest='action',required=True)
    for action in ('record','check'):
        q=sub.add_parser(action)
        q.add_argument('--product',choices=WORKFLOWS,required=True)
        q.add_argument('--version',required=True)
        q.add_argument('--platform',required=True)
        if action=='record':
            q.add_argument('--directory',type=Path,required=True)
            q.add_argument('--output',type=Path,required=True)
            q.add_argument('--artifact-id')
            q.add_argument('--artifact-digest')
        else:
            q.add_argument('--run',type=int,required=True)
            q.add_argument('--commit',required=True)
            q.add_argument('--inside-release-promotion',action='store_true')
            q.add_argument('--download-links',type=Path)
    args=p.parse_args()
    require(len(args.version)<=64 and re.fullmatch(r'(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)(?:-[A-Za-z0-9.-]+)?',args.version),'Invalid version')
    require(args.platform== 'all' if args.product in PREFIX else args.platform in (('arm64','x86_64') if args.product=='native' else ('macos-15','macos-15-intel','windows-latest','ubuntu-latest')),'Invalid platform')
    if args.action=='record': record(args)
    else:
        evidence=check(args)
        if args.download_links:
            require(args.inside_release_promotion and args.product=='classic','Download link promotion requires same-run CI verification')
            from generate_download_links import match_asset_names, load_existing_links, release_asset_url, write_links, PLATFORM_RULES
            matches=match_asset_names([Path(row['name']) for row in evidence['assets']],args.version)
            require({match.platform_key for match in matches}==set(PLATFORM_RULES),'Missing official Classic installer platform')
            links=load_existing_links(args.download_links)
            for match in matches:
                links[match.platform_key]=release_asset_url(REPO,evidence['tag'],match.file_name)
            write_links(args.download_links,links)
        else: print(json.dumps(evidence,indent=2))


if __name__=='__main__':
    try: main()
    except (ValueError,KeyError,TypeError,OSError,subprocess.SubprocessError) as exc:
        sys.exit('CI evidence refused: '+str(exc))
