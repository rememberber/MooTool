#!/usr/bin/env python3
"""Non-publishing Compose release-media preflight. No key generation or upload."""
import argparse, hashlib, io, json, pathlib, re, subprocess, tarfile, zipfile, xml.etree.ElementTree as ET

PLATFORMS={'macos-arm64':'.dmg','linux-x64':'.deb','windows-x64':'.msi'}
REPO='rememberber/MooTool'; DOMAIN=b'mootool-next-compose-update-v1\n'

def need(value,message):
    if not value:raise ValueError(message)

def digest(path):
    h=hashlib.sha256();j=hashlib.sha512();size=0
    with path.open('rb') as stream:
        while block:=stream.read(1024*1024):size+=len(block);h.update(block);j.update(block)
    return size,h.hexdigest(),j.hexdigest()

def gh(endpoint):return json.loads(subprocess.check_output(['gh','api',endpoint],timeout=120))

def plan(receipt,run,jobs,artifacts,expected_version,expected_commit,expected_fingerprint=None,capacity_annotations=None):
    need(re.fullmatch(r'[0-9a-f]{40}',expected_commit) and re.fullmatch(r'\d+\.\d+\.\d+',expected_version),'Invalid exact candidate identity')
    local=receipt.get('trustedLocalArm')
    need(receipt['sourceCommit']==expected_commit==run['head_sha'] and receipt['runId']==run['id'] and run['status']=='completed' and (run['conclusion']=='success' or (local and run['conclusion'] in ('failure','cancelled'))),'Wrong candidate source/run or incomplete workflow')
    need(run['head_repository']['full_name']==REPO and run['path']=='.github/workflows/next-compose-ci.yml','Wrong repository/workflow')
    need(set(receipt['hosted'])==(set(PLATFORMS)-({'macos-arm64'} if local else set())),'Incomplete or extra platform evidence')
    stable=int(expected_version.split('.')[0])>=1
    need((stable and expected_fingerprint is not None and re.fullmatch(r'[0-9a-f]{64}',expected_fingerprint)) or (not stable and expected_fingerprint is None),'Stable candidate requires separately verified public fingerprint')
    by_id={a['id']:a for a in artifacts}; jobs_by_id={j['id']:j for j in jobs}; rows=[]; media=[]; image_names=set()
    for platform,ext in sorted(PLATFORMS.items()):
        is_local=bool(local and platform=='macos-arm64')
        if is_local:
            entry=local;p=entry['proof'];job=jobs_by_id[entry['capacityJobId']]
            need(entry['sourceCommit']==expected_commit and entry['capacityRunId']==run['id'] and job['run_id']==run['id'] and job['name']=='Compose checks (macos-arm64)' and job['conclusion']=='cancelled' and job['steps']==[],'Not an authorized zero-step ARM fallback')
            messages=[a['message'] for a in capacity_annotations or []]; need(any('not acquired by Runner' in m for m in messages) and any('capacity constraints' in m and 'arm64' in m for m in messages),'Official ARM capacity annotations required')
            need(all(entry.get(k) is True for k in ('cleanSourceBefore','cleanSourceAfter','noBuildCache','freshFullTestTasks','actualNativeSignedFixture')),'Local native gate missing')
            need(p.get('runId') is None and p.get('mediaArtifact') is None,'Local fallback must not claim hosted CI')
        else:
            entry=receipt['hosted'][platform];p=entry['proof'];job=jobs_by_id[entry['jobId']]
            need(job['name']==f'Compose checks ({platform})' and job['conclusion']=='success' and job['run_id']==run['id'],'Wrong platform job')
            need(p['runId']==str(run['id']) and p['runAttempt']==str(run['run_attempt']),'Wrong hosted attempt')
        need(p['sourceCommit']==expected_commit and p['version']==expected_version and p['platform']==platform,'Wrong exact proof identity')
        need(p['nativeSignedRestartVerified'] is True and p['candidateOnly'] is True and p['tests']['failures']==p['tests']['errors']==0 and p['tests']['tests']>p['tests']['skipped'] and p['testSuites']==entry.get('suites',p['testSuites']),'Missing test/restart proof')
        need(p['redistribution']['upstreamNoticeFiles']>=(76 if stable else 74),'Missing required pinned source notices')
        if stable:
            need(p.get('releaseTrust')=={'product':'next-compose','version':expected_version,'keyId':'mootool-next-compose-ota-v1','publicKeySpkiSha256':expected_fingerprint,'mode':'approved-stable-candidate','published':False,'platforms':['linux-x64','macos-arm64','windows-x64']} and p.get('freshReleaseTestsConfigured') is True,'Wrong stable compiled pinned key or fresh test configuration')
        else:need(p.get('releaseTrust') is None,'Engineering candidate must not carry production trust')
        if platform.startswith('macos'):
            i=p['installer']; cpu='0x100000c'
            need(i['verifiedPayloadFiles']==i['byteIdenticalPayloadFiles'] and not i['verifiedSignatureResealedFiles'] and i['metadata']['sourceArchitecture']==i['metadata']['installedArchitecture'] and len(i['metadata']['sourceArchitecture'])==3 and all(x['cpuType']==cpu for x in i['metadata']['sourceArchitecture'].values()),'Wrong native sealed macOS proof')
        if not is_local:
            c=entry['compactArtifact']; official=by_id[c['id']]; need(not official['expired'] and official['name']==f'next-compose-checks-{platform}-{expected_commit}' and official['size_in_bytes']==c['bytes'] and official['digest']==c['digest'],'Wrong compact artifact identity')
            a=p['mediaArtifact']; official=by_id[a['id']]; need(not official['expired'] and a['name']==f'next-compose-media-{platform}-{expected_commit}-attempt-{run["run_attempt"]}' and all(a[k]==official[k] for k in ('id','name','digest')),'Wrong retained media identity')
        else:a=c=None
        names=[f'MooTool-Next-Compose-{expected_version}-{platform}-update.zip',f'MooTool-Next-Compose-{expected_version}-{platform}{ext}']
        for item,name in zip((p['nativeArchive'],p['installer']),names):
            need(item['name']==name and item['published'] is False and 0<item['bytes']<=512*1024**2 and re.fullmatch(r'[0-9a-f]{64}',item['sha256']) and re.fullmatch(r'[0-9a-f]{128}',item['sha512']) and name not in image_names,'Wrong media identity/hash');image_names.add(name)
        ota=p['nativeArchive'];rows.append(f'{platform}\t{ota["name"]}\t{ota["bytes"]}\t{ota["sha256"]}\t{ota["sha512"]}')
        media.append({'platform':platform,'artifact':a,'compactArtifact':c,'jobId':job['id'],'trustedLocalArm':is_local,'files':[p['nativeArchive'],p['installer']]})
    manifest=('repository='+REPO+'\nproduct=next-compose\ntag=next-compose-v'+expected_version+'\ncommit='+expected_commit+'\nkeyId=mootool-next-compose-ota-v1\ndataSchema=1\ndatabaseMigration=2\n'+'\n'.join(rows)+'\n').encode('ascii')
    return {'sourceCommit':expected_commit,'version':expected_version,'runId':run['id'],'runAttempt':run['run_attempt'],'media':media,'manifestSha256':hashlib.sha256(manifest).hexdigest(),'publishable':False,'productionPublicFingerprint':expected_fingerprint,'reason':'Exact stable candidate, not authorized for publication; require source/retained media stage and separate release approval.' if stable else 'Engineering media has no production trust root; do not relabel or publish. Exact stable source and independently approved pinned-key candidate required.'},manifest

def verify_compact(raw,entry):
    c=entry['compactArtifact'];proof=entry['proof']
    need(len(raw)==c['bytes'] and len(raw)<2*1024*1024 and 'sha256:'+hashlib.sha256(raw).hexdigest()==c['digest'],'Wrong compact report bytes')
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        need(z.testzip() is None and len(z.namelist())==len(set(z.namelist())),'Invalid compact report archive')
        def find(name):
            matches=[n for n in z.namelist() if n==name or n.endswith('/'+name)];need(len(matches)==1,'Missing/ambiguous compact report member '+name);return z.read(matches[0])
        need(json.loads(find('candidate-evidence.json'))==proof,'Compact candidate proof differs from receipt')
        need(find('source-commit.txt').decode().strip()==proof['sourceCommit'],'Wrong compact source marker')
        runtime=find('runtime-inventory.json');need(len(runtime)==proof['runtimeInventory']['bytes'] and hashlib.sha256(runtime).hexdigest()==proof['runtimeInventory']['sha256'],'Wrong runtime inventory')
        restart=find('signed-restart.txt').decode();need('ACTUAL Compose native signed success PASS '+proof['version'] in restart and 'ACTUAL Compose native signed rollback PASS ' in restart,'Missing actual restart receipt')
        names=[n for n in z.namelist() if n.endswith('.xml') and '/TEST-' in n];need(len(names)==len({pathlib.Path(n).name for n in names})==proof['testSuites'],'Wrong compact test suite inventory')
        stats={k:sum(int(ET.fromstring(z.read(n)).attrib[k]) for n in names) for k in ('tests','failures','errors','skipped')};need(stats==proof['tests'],'Wrong aggregate test proof')
    return {'artifact':c['id'],'bytes':len(raw),'digest':c['digest']}


def verify_staged_zip(path,entry,proof):
    need(path.is_file() and not path.is_symlink(),'Missing exact media ZIP')
    size,sha,_=digest(path);need('sha256:'+sha==entry['artifact']['digest'],'Retained artifact ZIP digest mismatch')
    with zipfile.ZipFile(path) as z:
        wanted={x['name'] for x in entry['files']}|{'candidate-provenance.json'}
        need(len(z.infolist())==len(wanted) and set(z.namelist())==wanted,'Unexpected media ZIP members')
        info=z.getinfo('candidate-provenance.json');need(info.file_size<=2*1024*1024,'Oversize provenance')
        expected=dict(proof);expected.pop('mediaArtifact');need(json.loads(z.read(info))==expected,'Media embedded provenance mismatch')
        for item in entry['files']:
            info=z.getinfo(item['name']);need(info.file_size==item['bytes'],'Wrong release media length');h=hashlib.sha256();j=hashlib.sha512();count=0
            with z.open(info) as stream:
                while block:=stream.read(1024*1024):count+=len(block);h.update(block);j.update(block);need(count<=item['bytes'],'Oversize media')
            need((count,h.hexdigest(),j.hexdigest())==(item['bytes'],item['sha256'],item['sha512']),'Changed retained media bytes')
    return {'artifact':entry['artifact']['id'],'bytes':size,'sha256':sha,'verifiedFiles':len(entry['files'])}

def verify_build_source(path,metadata):
    path=pathlib.Path(path);need(path.is_file() and not path.is_symlink() and path.name=='temurin-build-'+metadata['commit']+'.tar.gz','Wrong staged build source archive')
    size,sha,_=digest(path);need(size==metadata['bytes'] and sha==metadata['sha256'],'Wrong build source bytes')
    with tarfile.open(path,'r|gz') as source:
        count=0;required={'makejdk-any-platform.sh','LICENSE'}
        for member in source:
            count+=1;q=pathlib.PurePosixPath(member.name);need(q.parts and q.parts[0]==metadata['sourceRoot'] and '..' not in q.parts and count<=metadata['entries'],'Wrong build source structure')
            relative='/'.join(q.parts[1:])
            if relative in required:need(member.isfile() and member.size>0,'Invalid build source file');required.remove(relative)
        need(count==metadata['entries'] and not required,'Incomplete staged build source')
    return metadata


def main():
    p=argparse.ArgumentParser(__doc__);p.add_argument('--local-arm-media',type=pathlib.Path,help='Verified private local ARM media directory (capacity fallback only)');p.add_argument('--receipt',type=pathlib.Path,required=True);p.add_argument('--commit',required=True);p.add_argument('--version',required=True);p.add_argument('--output',type=pathlib.Path,required=True);p.add_argument('--media-dir',type=pathlib.Path,help='Optional already retained artifact ZIPs named <id>.zip; never downloads them');p.add_argument('--expected-public-fingerprint',help='Required for stable candidate; public SPKI SHA256 only');p.add_argument('--jdk-source',type=pathlib.Path,help='Optional privately staged exact source; required for any byte-stage dry run');p.add_argument('--jdk-build-source',type=pathlib.Path,help='Exact staged official Temurin build source snapshot');a=p.parse_args()
    receipt=json.loads(a.receipt.read_text()); rid=receipt['runId'];need(isinstance(rid,int) and rid>0,'Invalid run')
    result,manifest=plan(receipt,gh(f'repos/{REPO}/actions/runs/{rid}'),gh(f'repos/{REPO}/actions/runs/{rid}/jobs?per_page=100')['jobs'],gh(f'repos/{REPO}/actions/runs/{rid}/artifacts?per_page=100')['artifacts'],a.version,a.commit,a.expected_public_fingerprint,gh(f'repos/{REPO}/check-runs/{receipt["trustedLocalArm"]["capacityJobId"]}/annotations') if receipt.get('trustedLocalArm') else None)
    if a.expected_public_fingerprint:
        # Bind expected public SPKI to the exact approved tracked commit, not a local substitute.
        import base64
        key=gh(f'repos/{REPO}/contents/next-compose/composeApp/src/desktopMain/resources/next-compose-update-public-key.txt?ref={a.commit}')
        raw=base64.b64decode(key['content']);der=base64.b64decode(raw.strip(),validate=True)
        need(len(der)==44 and der.startswith(bytes.fromhex('302a300506032b6570032100')) and hashlib.sha256(der).hexdigest()==a.expected_public_fingerprint,'Exact source public key differs')
    result['verifiedCompact']=[verify_compact(subprocess.check_output(['gh','api',f'repos/{REPO}/actions/artifacts/{e["compactArtifact"]["id"]}/zip'],timeout=120),e) for e in receipt['hosted'].values()]
    if a.media_dir:
        need(a.jdk_source is not None and (not a.expected_public_fingerprint or a.jdk_build_source is not None),'Exact JDK and stable build source required before media stage');result['verifiedMedia']=[]
        for e in result['media']:
            if e['trustedLocalArm']:
                need(a.local_arm_media is not None,'Local ARM media required at byte-stage');root=a.local_arm_media;proof=receipt['trustedLocalArm']['proof'];need(root.is_dir() and not root.is_symlink() and json.loads((root/'candidate-provenance.json').read_text())==proof,'Wrong local ARM provenance');need(set(p.name for p in root.iterdir())=={x['name'] for x in e['files']}|{'candidate-provenance.json'},'Unexpected local media files')
                for item in e['files']:
                    f=root/item['name'];need(f.is_file() and not f.is_symlink() and digest(f)==(item['bytes'],item['sha256'],item['sha512']),'Changed local ARM media')
                result['verifiedMedia'].append({'platform':'macos-arm64','trustedLocalArm':True,'verifiedFiles':2})
            else:result['verifiedMedia'].append(verify_staged_zip(a.media_dir/(str(e['artifact']['id'])+'.zip'),e,receipt['hosted'][e['platform']]['proof']))
    if a.jdk_source:
        script=pathlib.Path(__file__).resolve().parents[3]/'scripts/verify-corresponding-jdk-source.py'; result['jdkSource']=json.loads(subprocess.check_output(['python3',str(script),str(a.jdk_source)],timeout=120))
    if a.jdk_build_source:
        meta=json.loads((pathlib.Path(__file__).resolve().parents[1]/'evidence/p7/temurin-build-source-proof.json').read_text());result['jdkBuildSource']=verify_build_source(a.jdk_build_source,meta)
    a.output.mkdir(parents=True,exist_ok=False)
    (a.output/'release-dry-run.json').write_text(json.dumps(result,indent=2)+'\n');(a.output/'UNSIGNED-DO-NOT-PUBLISH-manifest.txt').write_bytes(manifest);print(json.dumps(result,indent=2))

if __name__=='__main__':main()
