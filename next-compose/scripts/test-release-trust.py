#!/usr/bin/env python3
import io, json, os, tempfile, unittest, zipfile, base64
from pathlib import Path
from unittest.mock import patch
from release_trust import RESOURCE,PREFIX,fingerprint,source_identity,verify_jar
class TrustTest(unittest.TestCase):
    def test_key_opt_in_and_wrong_key(self):
        a=base64.b64encode(PREFIX+bytes(range(32)))+b'\n'; b=base64.b64encode(PREFIX+bytes(reversed(range(32))))+b'\n'; expected=fingerprint(a)
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp); self.assertIsNone(source_identity(root)); public=root/'composeApp/src/desktopMain/resources'/RESOURCE; public.parent.mkdir(parents=True);public.write_bytes(a)
            with self.assertRaises(ValueError):source_identity(root)
            (root/'gradle.properties').write_text('appVersion=1.0.0\n'); meta={'product':'next-compose','version':'1.0.0','keyId':'mootool-next-compose-ota-v1','publicKeySpkiSha256':expected,'mode':'approved-stable-candidate','published':False,'platforms':['linux-x64','macos-arm64','windows-x64']};(root/'release-candidate.json').write_text(json.dumps(meta));self.assertEqual(source_identity(root),meta)
            public.write_bytes(b);
            with self.assertRaises(ValueError):source_identity(root)
        for payload in (a,b,None):
            buffer=io.BytesIO()
            with zipfile.ZipFile(buffer,'w') as z:
                if payload is not None:z.writestr(RESOURCE,payload)
            with zipfile.ZipFile(buffer) as z,patch.dict(os.environ,{},clear=True):
                if payload is None:self.assertIsNone(verify_jar(z))
                else:
                    with self.assertRaises(ValueError):verify_jar(z)
                if payload==a:self.assertEqual(expected,verify_jar(z,expected))
                else:
                    with self.assertRaises(ValueError):verify_jar(z,expected)
        with self.assertRaises(ValueError):fingerprint(a.replace(b'\n',b'\r\n'))
if __name__=='__main__':unittest.main()
