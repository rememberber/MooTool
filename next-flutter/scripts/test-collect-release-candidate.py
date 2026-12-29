import hashlib,importlib.util,pathlib,tempfile,unittest,zipfile
spec=importlib.util.spec_from_file_location('collector',pathlib.Path(__file__).with_name('collect-release-candidate.py'));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class CollectionTests(unittest.TestCase):
 def test_exact_flat_files_hashes_and_traversal(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=pathlib.Path(tmp);out=root/'out';out.mkdir();archive=root/'fixture.zip';assets=m.names('0.6.0','windows-latest')
   with zipfile.ZipFile(archive,'w') as z:
    for n in assets:
     data=('synthetic '+n).encode();z.writestr(n,data)
     for a in ('sha256','sha512'):z.writestr(n+'.'+a,hashlib.new(a,data).hexdigest()+'  '+n+'\n')
   self.assertEqual(m.harvest(archive,out,'0.6.0','windows-latest'),assets)
   bad=root/'bad.zip';reject=root/'reject';reject.mkdir()
   with zipfile.ZipFile(bad,'w') as z:z.writestr('../escape','synthetic')
   with self.assertRaises(ValueError):m.harvest(bad,reject,'0.6.0','windows-latest')
   self.assertFalse((root/'escape').exists())
 def test_exact_four_hosted_success_no_skipped_contract(self):
  sha='a'*40;run={'head_sha':sha,'conclusion':'success','status':'completed','path':m.WORKFLOW,'head_repository':{'full_name':m.REPO}};jobs=[]
  common=['Build and verify isolated native helper','Flutter unit and widget suite','Independent signing contract (synthetic)','Candidate hashes','Run actions/upload-artifact@v4']
  for runner in m.RUNNERS:
   step='macOS candidate and verified updater ZIP' if runner.startswith('macos-') else 'Windows portable candidate' if runner=='windows-latest' else 'Linux DEB candidate'
   jobs.append({'id':len(jobs)+1,'name':f'Check and candidate ({runner})','head_sha':sha,'conclusion':'success','steps':[{'name':n,'conclusion':'success'} for n in common+[step]]})
  self.assertEqual(len(m.require_run(run,jobs,sha)),4);jobs[0]['steps'][2]['conclusion']='skipped'
  with self.assertRaises(ValueError):m.require_run(run,jobs,sha)
  jobs[0]['steps'][2]['conclusion']='success';jobs[0]['conclusion']='cancelled'
  with self.assertRaises(ValueError):m.require_run(run,jobs,sha)
if __name__=='__main__':unittest.main()
