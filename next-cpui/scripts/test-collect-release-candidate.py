#!/usr/bin/env python3
import importlib.util, pathlib, tempfile, unittest, zipfile
spec=importlib.util.spec_from_file_location("collector",pathlib.Path(__file__).with_name("collect-release-candidate.py"))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class CollectorTests(unittest.TestCase):
    def test_exact_asset_flat_archive_and_traversal_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            path=pathlib.Path(tmp);out=path/'out';out.mkdir()
            assets=m.names('1.0.0','macos-15')
            archive=path/'candidate.zip'
            with zipfile.ZipFile(archive,'w') as z:
                for asset in assets:
                    for name in (asset,asset+'.sha256',asset+'.sha512'):z.writestr(name,'synthetic only')
            m.harvest(archive,out,'1.0.0','macos-15')
            self.assertEqual(len(list(out.iterdir())),6)
            bad=path/'bad.zip';reject=path/'reject';reject.mkdir()
            with zipfile.ZipFile(bad,'w') as z:
                z.writestr('../escape','synthetic')
                for asset in assets:
                    for name in (asset,asset+'.sha256',asset+'.sha512'):z.writestr(name,'synthetic only')
            with self.assertRaises(ValueError):m.harvest(bad,reject,'1.0.0','macos-15')
            self.assertFalse((path/'escape').exists());self.assertEqual(list(reject.iterdir()),[])
    def test_run_rejects_cancelled_or_skipped_critical_steps(self):
        sha='a'*40
        run={'head_sha':sha,'conclusion':'success','status':'completed','path':m.WORKFLOW,'head_repository':{'full_name':m.REPO}}
        common=['Run cargo clippy --release --locked --all-targets -- -D warnings','Run cargo test --release --locked','Upload CI candidate (not a release)']
        jobs=[]
        for runner in m.RUNNERS:
            steps=list(common)
            if runner.startswith('macos-'):steps+=['Build and verify sealed macOS ZIP candidate','Build and verify drag-to-Applications DMG from the sealed app','Hosted macOS actual sealed native process','Hosted macOS real workbench and large note paint','Local macOS Vision synthetic recognition','Local macOS QR synthetic recognition']
            elif runner=='windows-latest':steps+=['Prepare Windows x64 portable CI candidate','Hosted Windows actual portable package process','Hosted Windows actual CPUI workbench and 20k note paint']
            else:steps+=['Build and verify Linux x64 Debian candidate','Hosted Linux actual DEB installation and native process','Hosted Linux actual CPUI workbench and 20k note paint']
            jobs.append({'id':len(jobs)+1,'name':f'check ({runner})','head_sha':sha,'conclusion':'success','steps':[{'name':x,'conclusion':'success'} for x in steps]})
        self.assertEqual(len(m.require_run(run,jobs,sha)),4)
        jobs[0]['steps'][-1]['conclusion']='skipped'
        with self.assertRaises(ValueError):m.require_run(run,jobs,sha)
        jobs[0]['steps'][-1]['conclusion']='success';jobs[0]['conclusion']='cancelled'
        with self.assertRaises(ValueError):m.require_run(run,jobs,sha)

if __name__=='__main__':unittest.main()
