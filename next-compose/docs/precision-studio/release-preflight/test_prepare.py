import copy, hashlib, importlib.util, json, pathlib, tempfile, unittest, zipfile
HERE=pathlib.Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('prepare',HERE/'prepare.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class TestPrepare(unittest.TestCase):
    def fixture(self):
        # Build synthetic three-platform proof from historical fixture, never production promotion.
        r=json.loads((HERE.parent/'evidence/p7/four-platform-gate-bcf18273.json').read_text()); r['hosted'].pop('macos-x64'); sha=r['sourceCommit']; rid=r['runId']; run=dict(id=rid,head_sha=sha,head_repository={'full_name':m.REPO},path='.github/workflows/next-compose-ci.yml',conclusion='success',status='completed',run_attempt=1)
        jobs=[];artifacts=[]
        for platform,e in r['hosted'].items():
            jobs.append(dict(id=e['jobId'],name=f'Compose checks ({platform})',conclusion='success',run_id=rid)); c=e['compactArtifact']; artifacts.append(dict(id=c['id'],name=f'next-compose-checks-{platform}-{sha}',digest=c['digest'],size_in_bytes=c['bytes'],expired=False)); artifacts.append(dict(e['proof']['mediaArtifact'],expired=False))
        return r,run,jobs,artifacts,'0.99.0',sha
    def test_exact_four_and_refuse_relabel(self):
        args=self.fixture(); result,manifest=m.plan(*args); self.assertFalse(result['publishable']);self.assertEqual(len(manifest.splitlines()),10);self.assertEqual(len(result['media']),3)
        for mod in ('missing','wrong-source','wrong-media','expired','failed','wrong-version','missing-restart','wrong-cpu'):
            r,run,jobs,artifacts,version,sha=copy.deepcopy(args)
            if mod=='missing':r['hosted'].pop('windows-x64')
            if mod=='wrong-source':run['head_sha']='f'*40
            if mod=='wrong-media':artifacts[1]['digest']='sha256:'+'f'*64
            if mod=='expired':artifacts[0]['expired']=True
            if mod=='failed':jobs[0]['conclusion']='failure'
            if mod=='wrong-version':version='1.0.0'
            if mod=='missing-restart':r['hosted']['linux-x64']['proof']['nativeSignedRestartVerified']=False
            if mod=='wrong-cpu':next(iter(r['hosted']['macos-arm64']['proof']['installer']['metadata']['sourceArchitecture'].values()))['cpuType']='0x1000007'
            with self.subTest(mod=mod),self.assertRaises(ValueError):m.plan(r,run,jobs,artifacts,version,sha)
    def test_stable_requires_expected_pinned_trust_and_fresh_tests(self):
        r,run,jobs,artifacts,version,sha=self.fixture(); version='1.0.0'; fingerprint='a'*64
        for e in r['hosted'].values():
            proof=e['proof'];proof['version']=version;proof['redistribution']['upstreamNoticeFiles']=76
            proof['releaseTrust']={'product':'next-compose','version':version,'keyId':'mootool-next-compose-ota-v1','publicKeySpkiSha256':fingerprint,'mode':'approved-stable-candidate','published':False,'platforms':['linux-x64','macos-arm64','windows-x64']};proof['freshReleaseTestsConfigured']=True
            for f in ('nativeArchive','installer'):proof[f]['name']=proof[f]['name'].replace('0.99.0',version)
        result,_=m.plan(r,run,jobs,artifacts,version,sha,fingerprint);self.assertFalse(result['publishable']);self.assertEqual(result['productionPublicFingerprint'],fingerprint)
        with self.assertRaises(ValueError):m.plan(r,run,jobs,artifacts,version,sha)
        with self.assertRaises(ValueError):m.plan(r,run,jobs,artifacts,version,sha,'b'*64)
        r['hosted']['macos-arm64']['proof']['freshReleaseTestsConfigured']=False
        with self.assertRaises(ValueError):m.plan(r,run,jobs,artifacts,version,sha,fingerprint)
    def test_local_arm_requires_capacity_and_exact_no_cache_proof(self):
        r,run,jobs,artifacts,version,sha=self.fixture();hosted=r['hosted'];arm=hosted.pop('macos-arm64');p=arm['proof'];p.pop('mediaArtifact');p['runId']=None;p['runAttempt']=None
        job=next(j for j in jobs if j['id']==arm['jobId']);job.update(conclusion='cancelled',steps=[]);run['conclusion']='failure'
        r['trustedLocalArm']={'sourceCommit':sha,'capacityRunId':run['id'],'capacityJobId':job['id'],'cleanSourceBefore':True,'cleanSourceAfter':True,'noBuildCache':True,'freshFullTestTasks':True,'actualNativeSignedFixture':True,'proof':p}
        annotations=[{'message':'The job was not acquired by Runner of type hosted even after multiple attempts'},{'message':'Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times.'}]
        result,_=m.plan(r,run,jobs,artifacts,version,sha,None,annotations);self.assertTrue(next(e for e in result['media'] if e['platform']=='macos-arm64')['trustedLocalArm'])
        with self.assertRaises(ValueError):m.plan(r,run,jobs,artifacts,version,sha,None,[])
        job['steps']=[{'name':'actual task'}]
        with self.assertRaises(ValueError):m.plan(r,run,jobs,artifacts,version,sha,None,annotations)
        job['steps']=[];r['trustedLocalArm']['noBuildCache']=False
        with self.assertRaises(ValueError):m.plan(r,run,jobs,artifacts,version,sha,None,annotations)
    def test_actual_zip_members_and_provenance(self):
        with tempfile.TemporaryDirectory() as tmp:
            f=pathlib.Path(tmp)/'test.zip'; body=b'synthetic media'; item={'name':'app.zip','bytes':len(body),'sha256':hashlib.sha256(body).hexdigest(),'sha512':hashlib.sha512(body).hexdigest()}; proof={'platform':'linux-x64','mediaArtifact':{},'nativeArchive':item}; embedded=dict(proof);embedded.pop('mediaArtifact')
            def create(contents,meta,extra=False):
                with zipfile.ZipFile(f,'w') as z:
                    z.writestr('app.zip',contents);z.writestr('candidate-provenance.json',json.dumps(meta));
                    if extra:z.writestr('../escape','x')
                return {'artifact':{'id':1,'digest':'sha256:'+hashlib.sha256(f.read_bytes()).hexdigest()},'files':[item]}
            self.assertEqual(m.verify_staged_zip(f,create(body,embedded),proof)['verifiedFiles'],1)
            for entry in (create(b'bad',embedded),create(body,dict(embedded,platform='wrong')),create(body,embedded,True)):
                with self.assertRaises(ValueError):m.verify_staged_zip(f,entry,proof)
            # Separate tamper with equal length and correct outer digest must still fail inner hash.
            with self.assertRaises(ValueError):m.verify_staged_zip(f,create(b'x'*len(body),embedded),proof)
if __name__=='__main__':unittest.main()
