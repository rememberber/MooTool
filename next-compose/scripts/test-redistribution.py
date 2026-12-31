import hashlib,json,tempfile,unittest,zipfile
from pathlib import Path
from unittest.mock import patch
from types import SimpleNamespace
from verify_packaged_redistribution import verify_redistribution

def sha(b):return hashlib.sha256(b).hexdigest()
def write_json(path,value):path.write_text(json.dumps(value))
def jar(path,entries):
    with zipfile.ZipFile(path,"w") as z:
        for n,b in entries.items():z.writestr(n,b)

class RedistributionTest(unittest.TestCase):
    def test_mapping_notice_helper_and_version_fail_closed(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);tracked=root/"resources/common/redistribution";tracked.mkdir(parents=True)
            image=root/"image";app=image/"lib/app";legal=app/"resources/redistribution";legal.mkdir(parents=True)
            dep=app/"dep-abc.jar";raw=b"original notice";jar(dep,{"META-INF/LICENSE":raw})
            aid="fixture:dep:1";h=sha(raw);(legal/"embedded").mkdir();(legal/"embedded"/(h+".txt")).write_bytes(raw)
            inventory=root/"inventory.json"
            write_json(inventory,{"artifacts":[{"id":aid,"name":"dep.jar","bytes":12,"sha256":"a"*64}]})
            write_json(legal/"source-artifacts.json",[{"id":aid,"sourceName":"dep.jar","sourceBytes":12,"sourceSha256":"a"*64,
               "packagedNameHint":dep.name,"notices":[{"entry":"META-INF/LICENSE","bytes":len(raw),"sha256":h,"file":"embedded/"+h+".txt"}]}])
            write_json(legal/"runtime-license-declarations.json",[{"coordinate":aid,"declaredLicenses":[{"name":"MIT"}]}])
            write_json(legal/"upstream-source-notices.json",[])
            write_json(legal/"source-notice-coverage.json",{})
            helpers=[{"entry":"helpers/protoc-"+p,"bytes":1,"sha256":sha(b"x")} for p in
               ("osx-x86_64","osx-aarch_64","linux-x86_64","linux-aarch_64","windows-x86_64")]
            write_json(legal/"native-helpers.json",helpers)
            main=app/"composeApp-desktop-fixture.jar";jar(main,{x["entry"]:b"x" for x in helpers})
            runtime=image/"lib/runtime";jdklegal=runtime/"legal/java.base";jdklegal.mkdir(parents=True)
            (runtime/"release").write_text('MODULES="java.base"\n')
            for name in ("LICENSE","ADDITIONAL_LICENSE_INFO"):(jdklegal/name).write_text("test")
            write_json(legal/"jdk-source.json",{"semanticVersion":"21.0.13.1+2"})
            with patch("verify_packaged_redistribution.subprocess.run",return_value=SimpleNamespace(stderr="Temurin-21.0.13.1+2")):
                proof=verify_redistribution(image,"linux-x64",inventory,root)
                self.assertEqual(1,len(proof["mappedArtifacts"]))
                jar(dep,{"META-INF/LICENSE":b"changed"})
                with self.assertRaises(ValueError):verify_redistribution(image,"linux-x64",inventory,root)
                jar(dep,{"META-INF/LICENSE":raw})
                (legal/"embedded"/(h+".txt")).write_bytes(b"changed")
                with self.assertRaises(ValueError):verify_redistribution(image,"linux-x64",inventory,root)
                (legal/"embedded"/(h+".txt")).write_bytes(raw)
                jar(main,{x["entry"]:b"y" for x in helpers})
                with self.assertRaises(ValueError):verify_redistribution(image,"linux-x64",inventory,root)
                jar(main,{x["entry"]:b"x" for x in helpers})
            with patch("verify_packaged_redistribution.subprocess.run",return_value=SimpleNamespace(stderr="Temurin-21.0.12+1")):
                with self.assertRaises(ValueError):verify_redistribution(image,"linux-x64",inventory,root)

if __name__=="__main__":unittest.main()
