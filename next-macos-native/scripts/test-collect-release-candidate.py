import hashlib, importlib.util, json, pathlib, tempfile, unittest, zipfile
path=pathlib.Path(__file__).with_name('collect-release-candidate.py')
spec=importlib.util.spec_from_file_location('collector',path)
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class CandidateTests(unittest.TestCase):
 def test_provenance_and_unsafe_members(self):
  with tempfile.TemporaryDirectory() as t:
   root=pathlib.Path(t); out=root/'out';out.mkdir()
   v='1.0.0';arch='arm64';commit='b'*40
   data={n:('synthetic '+n).encode() for n in m.names(v,arch)}
   artifacts=[dict(path=n,bytes=len(b),sha256=hashlib.sha256(b).hexdigest(),sha512=hashlib.sha512(b).hexdigest()) for n,b in data.items()]
   info={'product':'next-macos-native','bundleID':'com.rememberber.mootool.next.macos-native','version':v,'sourceCommit':commit,'sourceClean':True,'configuration':'release','architectures':[arch],'artifacts':artifacts}
   data['build-info.json']=json.dumps(info).encode()
   data[f'verify-package-{v}-{arch}.log']=b'Candidate app and helper architectures\nexact packaged resource copies\nnative SM2 secure random and verified signature'
   def archive(name,files):
    zpath=root/name
    with zipfile.ZipFile(zpath,'w') as z:
     for n,b in files.items():z.writestr(n,b)
    return zpath
   self.assertEqual(len(m.harvest(archive('good.zip',data),out,v,arch,commit)),2)
   other=root/'other';other.mkdir()
   with self.assertRaises(ValueError):m.harvest(archive('traversal.zip',{**data,'../evil':b'x'}),other,v,arch,commit)
   with self.assertRaises(ValueError):m.harvest(archive('wrong.zip',data),other,v,arch,'c'*40)
   with self.assertRaises(ValueError):m.harvest(archive('tamper.zip',{**data,m.names(v,arch)[0]:b'changed'}),other,v,arch,commit)
if __name__=='__main__':unittest.main()
