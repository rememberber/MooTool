#!/usr/bin/env python3
"""Fail-closed installer payload and compact media artifact binding regressions."""
import importlib.util
import json
from pathlib import Path
import shutil
import tempfile
import unittest
from candidate_installer import comparable_payload,PACKAGE_NAME

spec=importlib.util.spec_from_file_location("binding",Path(__file__).with_name("bind-candidate-artifact.py"))
binding=importlib.util.module_from_spec(spec);spec.loader.exec_module(binding)

class CandidateMediaTest(unittest.TestCase):
    def test_exact_payload_and_only_product_marker(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            image=root/"image"; (image/"app").mkdir(parents=True)
            (image/"app/fixture.jar").write_bytes(b"original bytes")
            installed=root/"installed";shutil.copytree(image,installed)
            (installed/"app/.package").write_text(PACKAGE_NAME)
            report=comparable_payload(image,installed,"windows-x64")
            self.assertEqual(1,report["verifiedPayloadFiles"])
            (installed/"app/.package").write_text("different")
            with self.assertRaises(ValueError):comparable_payload(image,installed,"windows-x64")
            (installed/"app/.package").write_text(PACKAGE_NAME)
            (installed/"app/fixture.jar").write_bytes(b"modified bytes")
            with self.assertRaises(ValueError):comparable_payload(image,installed,"windows-x64")
            (installed/"app/fixture.jar").write_bytes(b"original bytes")
            (installed/"untrusted.exe").write_bytes(b"extra")
            with self.assertRaises(ValueError):comparable_payload(image,installed,"windows-x64")

    def test_bind_only_exact_candidate_and_media_hashes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);media=root/"media";media.mkdir()
            items=[]
            for name in ("candidate.zip","candidate.msi"):
                path=media/name;path.write_bytes(name.encode());size,sha,sha512=binding.hashes(path)
                items.append({"name":name,"bytes":size,"sha256":sha,"sha512":sha512,"published":False})
            report={"candidateOnly":True,"nativeSignedRestartVerified":True,"nativeArchive":items[0],"installer":items[1],
                    "platform":"windows-x64","sourceCommit":"a"*40,"runAttempt":"1"}
            proof=root/"proof.json"
            def reset():
                proof.write_text(json.dumps(report));(media/"candidate-provenance.json").write_text(json.dumps(report))
            reset()
            name=f"next-compose-media-windows-x64-{'a'*40}-attempt-1"
            bound=binding.bind(proof,media,"123","b"*64,name)
            self.assertEqual(123,bound["mediaArtifact"]["id"])
            with self.assertRaises(ValueError):
                reset();binding.bind(proof,media,"123","b"*64,"wrong")
            reset();(media/"candidate.zip").write_bytes(b"tampered")
            with self.assertRaises(ValueError):binding.bind(proof,media,"123","b"*64,name)

if __name__=="__main__":unittest.main()
