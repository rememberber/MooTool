#!/usr/bin/env python3
import hashlib
import io
import tarfile
import importlib.util
import os
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location('verify_source', Path(__file__).with_name('verify-corresponding-jdk-source.py'))
source = importlib.util.module_from_spec(spec); spec.loader.exec_module(source)

class SourceTest(unittest.TestCase):
    def test_exact_bytes_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'source.tar.gz'; data=b'exact source archive bytes'; path.write_bytes(data)
            meta=dict(archive=path.name, bytes=len(data), sha256=hashlib.sha256(data).hexdigest(), officialAssetId=1)
            self.assertEqual(source.verify(path, meta)['sha256'], meta['sha256'])
            for tampered in (b'x'+data[1:], data+b'x'):
                path.write_bytes(tampered)
                with self.assertRaises(ValueError): source.verify(path, meta)
            wrong=path.with_name('different.tar.gz');wrong.write_bytes(data)
            with self.assertRaises(ValueError):source.verify(wrong,meta)
    def test_required_root_and_members(self):
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/'source.tar.gz'
            def make(member):
                with tarfile.open(path,'w:gz') as tar:
                    info=tarfile.TarInfo(member); info.size=4; tar.addfile(info,io.BytesIO(b'data'))
                data=path.read_bytes()
                return dict(archive=path.name,bytes=len(data),sha256=hashlib.sha256(data).hexdigest(),officialAssetId=1,
                            sourceRoot='root',archiveEntries=1,requiredSourceFiles=['LICENSE'])
            self.assertEqual(source.verify(path,make('root/LICENSE'))['structure']['entries'],1)
            with self.assertRaises(ValueError):source.verify(path,make('other/LICENSE'))
            with self.assertRaises(ValueError):source.verify(path,make('root/README'))
            with self.assertRaises(ValueError):source.verify(path,make('root/../LICENSE'))

    @unittest.skipIf(os.name=='nt','Symlink permissions differ on Windows')
    def test_never_follow_symlink(self):
        with tempfile.TemporaryDirectory() as tmp:
            target=Path(tmp)/'actual'; target.write_bytes(b'data'); path=Path(tmp)/'source.tar.gz'; path.symlink_to(target)
            with self.assertRaises(ValueError):source.verify(path,dict(archive=path.name))

if __name__=='__main__':unittest.main()
