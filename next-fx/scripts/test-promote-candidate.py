#!/usr/bin/env python3
"""Offline tests; mocked GitHub endpoints and synthetic media only."""
import base64, copy, importlib.util, json, pathlib, subprocess, tempfile, unittest, zipfile
from unittest.mock import patch
spec = importlib.util.spec_from_file_location("promotion", pathlib.Path(__file__).with_name("promote-candidate.py"))
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
SHA = "a"*40
def run():
    return dict(id=42, head_sha=SHA, head_repository={"full_name":m.REPO}, repository={"full_name":m.REPO},
                workflow_id=3, path=m.WORKFLOW, event="push", head_branch="master", status="completed", conclusion="success")
def artifact():
    return dict(id=8, name="candidate", expired=False, digest="sha256:"+"f"*64, size_in_bytes=120,
                workflow_run={"id":42, "head_sha":SHA})
class Promotion(unittest.TestCase):
    def test_run_identity_and_arm_fail_closed(self):
        r=run(); w={"id":3, "path":m.WORKFLOW}
        m.checked_run(r,w,SHA)
        for k,v in {"head_sha":"b"*40, "event":"pull_request", "head_branch":"untrusted", "conclusion":"cancelled",
                    "workflow_id":4,"head_repository":{"full_name":"fork/repo"}, "status":"in_progress"}.items():
            with self.subTest(k=k), self.assertRaises(ValueError): m.checked_run(dict(r,**{k:v}),w,SHA)
    def test_artifact_bound_to_run(self):
        a=artifact(); self.assertEqual(m.artifact([a],"candidate",run()),a)
        for k,v in {"expired":True,"digest":"sha256:bad","workflow_run":{"id":43,"head_sha":SHA},"size_in_bytes":0}.items():
            with self.subTest(k=k), self.assertRaises(ValueError):m.artifact([dict(a,**{k:v})],"candidate",run())
        with self.assertRaises(ValueError):m.artifact([a,a],"candidate",run())
    def test_zip_exact_provenance_and_contents(self):
        with tempfile.TemporaryDirectory() as t:
            root=pathlib.Path(t); z=root/"m.zip"
            candidate={"files":[{"name":"a.zip","bytes":4},{"name":"b.dmg","bytes":3}]}
            def write(c, extra=None):
                with zipfile.ZipFile(z,"w") as f:
                    f.writestr("candidate-provenance.json",json.dumps(c));f.writestr("a.zip",b"1234");f.writestr("b.dmg",b"567")
                    if extra:f.writestr(extra,b"!")
            write(candidate);m.extract_media(z,root/"ok",candidate)
            self.assertEqual((root/"ok/a.zip").read_bytes(),b"1234")
            for i,extra in enumerate(("evil","../evil","a.zip")):
                with self.subTest(extra=extra), self.assertRaises(ValueError):
                    write(candidate,extra);m.extract_media(z,root/f"bad{i}",candidate)
            c=copy.deepcopy(candidate);c["files"][0]["bytes"]=5
            write(c)
            with self.assertRaises(ValueError):m.extract_media(z,root/"wrong",candidate)
    def test_draft_refuses_wrong_or_existing_bad_asset(self):
        with tempfile.TemporaryDirectory() as t:
            p=pathlib.Path(t)/"asset";p.write_bytes(b"foo")
            d={"id":12,"draft":True,"tag_name":"next-fx-v1.0.0","target_commitish":SHA,"prerelease":False,
               "assets":[{"name":"asset","size":3,"state":"uploaded","digest":"sha256:"+m.collector.digest(p,"sha256")}]}
            with patch.object(m,"api",side_effect=lambda resource: [] if "matching-refs" in resource else d), patch.object(m.subprocess,"run") as command:
                m.stage(12,SHA,"1.0.0",[p]);command.assert_not_called()
                d["assets"][0]["digest"]="sha256:"+"a"*64
                with self.assertRaises(ValueError):m.stage(12,SHA,"1.0.0",[p])
                command.assert_not_called()
                d["draft"]=False
                with self.assertRaises(ValueError):m.stage(12,SHA,"1.0.0",[p])
                command.assert_not_called()
    def test_tag_exact_commit(self):
        with patch.object(m,"api",return_value=[]):
            m.verify_tag_target("next-fx-v1.0.0",SHA)
        ref={"ref":"refs/tags/next-fx-v1.0.0","object":{"type":"commit","sha":SHA}}
        with patch.object(m,"api",return_value=[ref]):
            m.verify_tag_target("next-fx-v1.0.0",SHA)
            with self.assertRaises(ValueError):m.verify_tag_target("next-fx-v1.0.0","b"*40)
        ref["object"]["type"]="tag"
        with patch.object(m,"api",side_effect=[[ref],{"object":{"type":"commit","sha":SHA}}]):
            m.verify_tag_target("next-fx-v1.0.0",SHA)
    def test_signature_actual_java(self):
        # Deliberately synthetic ephemeral fixture key, never production.
        with tempfile.TemporaryDirectory() as t:
            root=pathlib.Path(t)
            signer=root/"Synthetic.java"
            signer.write_text("""class Synthetic {
                public static void main(String[] args) throws Exception {
                    var pair=java.security.KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
                    var signer=java.security.Signature.getInstance("Ed25519");
                    signer.initSign(pair.getPrivate());
                    signer.update(("mootool-next-fx-update-v1"+(char)10+"fixture").getBytes(java.nio.charset.StandardCharsets.US_ASCII));
                    java.nio.file.Files.write(java.nio.file.Path.of(args[0]), pair.getPublic().getEncoded());
                    java.nio.file.Files.write(java.nio.file.Path.of(args[1]), signer.sign());
                }}""")
            subprocess.run(["java",str(signer),str(root/"fixture.pub"),str(root/"fixture.sig")],check=True)
            pin=base64.b64encode((root/"fixture.pub").read_bytes())
            sig=(root/"fixture.sig").read_bytes()
            m.verify_signature(b"fixture",sig,pin,root)
            with self.assertRaises(subprocess.CalledProcessError):m.verify_signature(b"tamper",sig,pin,root)
            with self.assertRaises(subprocess.CalledProcessError):m.verify_signature(b"fixture",bytes([sig[0]^1])+sig[1:],pin,root)
    def test_signature_rejects_wrong_size_or_pin(self):
        with tempfile.TemporaryDirectory() as t:
            with self.assertRaises(ValueError):m.verify_signature(b"body",b"x",b"short",pathlib.Path(t))
            with self.assertRaises(ValueError):m.verify_signature(b"body",b"x"*64,b"YWJj",pathlib.Path(t))
if __name__=="__main__":unittest.main()
