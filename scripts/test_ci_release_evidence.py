import argparse
import copy
import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

from scripts import ci_release_evidence as ev

COMMIT = '1'*40
VERSION = '1.2.3'


class EvidenceTests(unittest.TestCase):
    def fixture(self, product='flutter', platform='windows-latest'):
        names = ['MooTool-Next-Flutter-1.2.3-win-x64-portable.zip',
                 'MooTool-Next-Flutter-1.2.3-win-x64-setup.exe']
        rows=[dict(name=n,bytes=5,sha256='a'*64,sha512='b'*128) for n in names + [n+s for n in names for s in ('.sha256','.sha512')]]
        args=argparse.Namespace(product=product,platform=platform,version=VERSION,commit=COMMIT,run=321)
        report=dict(schema=1,repository=ev.REPO,product=product,platform=platform,version=VERSION,commit=COMMIT,runId=321,attempt=2,assets=rows,candidateArtifactId=456,candidateArtifactDigest='sha256:'+'c'*64)
        jobname,steps=ev.expected_steps(product,platform)
        jobs=[dict(name=jobname,head_sha=COMMIT,conclusion='success',steps=[dict(name=s,conclusion='success') for s in steps|{'Record compact CI evidence','Upload compact CI evidence'}])]
        artifacts=[dict(id=456,name=f'next-flutter-{platform}-{COMMIT}',digest='sha256:'+'c'*64,expired=False)]
        return report,args,{'run_attempt':2},jobs,artifacts

    def test_exact_candidate(self):
        ev.validate_report(*self.fixture())

    def test_candidate_identity_mutations(self):
        for field,value in [('version','2.0.0'),('commit','2'*40),('runId',123),('attempt',1),('platform','ubuntu-latest'),('product','cpui'),('repository','fork/MooTool'),('candidateArtifactId',999),('candidateArtifactDigest','sha256:'+'d'*64)]:
            with self.subTest(field=field):
                report,*rest=self.fixture()
                report[field]=value
                with self.assertRaises(ValueError):ev.validate_report(report,*rest)

    def test_missing_assets_or_verification(self):
        report,args,run,jobs,artifacts=self.fixture()
        report['assets'].pop(0)
        with self.assertRaises(ValueError):ev.validate_report(report,args,run,jobs,artifacts)
        report,args,run,jobs,artifacts=self.fixture()
        jobs[0]['steps'][0]['conclusion']='skipped'
        with self.assertRaises(ValueError):ev.validate_report(report,args,run,jobs,artifacts)

    def test_cpui_exact_hosted_receipt_inventory(self):
        import runpy
        project=Path(__file__).resolve().parent.parent/'next-cpui'
        shipping_names=runpy.run_path(str(project/'scripts/collect-release-candidate.py'))['names']
        for platform in ('macos-15','macos-15-intel','windows-latest','ubuntu-latest'):
            with self.subTest(platform=platform):
                names=shipping_names(VERSION,platform)
                if platform=='ubuntu-latest':
                    names.append('MooTool-CPUI-Linux-x64-ci.tar.gz')
                with tempfile.TemporaryDirectory() as tmp:
                    root=Path(tmp)
                    for n in names:
                        data=n.encode();(root/n).write_bytes(data)
                        for alg in ('sha256','sha512'):
                            (root/(n+'.'+alg)).write_text(hashlib.new(alg,data).hexdigest()+'  '+n+'\n')
                    for name in ('dependency-inventory.json','hosted-package.json','hosted-benchmark.json'):
                        (root/name).write_text('{"execution":"hosted-ci"}')
                    rows=ev.records(root,'cpui')
                    ev.require_candidate_assets('cpui',platform,VERSION,rows)
                    for required in ('hosted-package.json','hosted-benchmark.json','dependency-inventory.json',names[0]+'.sha512'):
                        with self.assertRaisesRegex(ValueError,'missing='):
                            ev.require_candidate_assets('cpui',platform,VERSION,[row for row in rows if row['name']!=required])
                    with self.assertRaisesRegex(ValueError,'unexpected='):
                        ev.require_candidate_assets('cpui',platform,VERSION,rows+[dict(name='local-arm-package.json')])

    def test_public_inventory(self):
        row=dict(name='test.zip',bytes=10,sha256='a'*64,sha512='b'*128)
        item=dict(name='test.zip',size=10,digest='sha256:'+'a'*64,state='uploaded',id=222)
        release=dict(id=9,tag_name='v1.2.3',draft=False,published_at='now',assets=[item])
        self.assertEqual(ev.release_records([row],release,'v1.2.3'),9)
        for field,value in [('digest','sha256:'+'0'*64),('digest',None),('size',11),('state','new'),('name','other.zip')]:
            changed=copy.deepcopy(release);changed['assets'][0][field]=value
            with self.assertRaises(ValueError):ev.release_records([row],changed,'v1.2.3')

    def test_digest_sidecar(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);f=root/'note.zip';f.write_bytes(b'abc')
            (root/'note.zip.sha256').write_text(hashlib.sha256(b'abc').hexdigest()+'  note.zip\n')
            (root/'note.zip.sha512').write_text(hashlib.sha512(b'abc').hexdigest()+'  note.zip\n')
            self.assertEqual(len(ev.records(root,'cpui')),3)
            f.write_bytes(b'bad')
            with self.assertRaises(ValueError):ev.records(root,'cpui')

    def test_evidence_archive(self):
        data=io.BytesIO()
        with zipfile.ZipFile(data,'w') as z:z.writestr('evidence.json','{"schema":1}')
        raw=data.getvalue();artifact=dict(id=12,expired=False,size_in_bytes=len(raw),digest='sha256:'+hashlib.sha256(raw).hexdigest())
        with patch('subprocess.run',return_value=argparse.Namespace(stdout=raw)):
            self.assertEqual(ev.fetch_report(artifact),{'schema':1})
        with patch('subprocess.run',return_value=argparse.Namespace(stdout=raw+b'x')):
            with self.assertRaises(ValueError):ev.fetch_report(artifact)

    def test_trust_gate(self):
        args=self.fixture()[1]
        run=dict(id=321,path='.github/workflows/next-flutter-build.yml',status='completed',head_sha=COMMIT,head_repository=dict(full_name=ev.REPO),conclusion='cancelled')
        with patch.object(ev,'gh',return_value=run),patch.object(ev,'fetch_report') as fetch:
            with self.assertRaises(ValueError):ev.check(args)
            fetch.assert_not_called()


if __name__=='__main__':unittest.main()
