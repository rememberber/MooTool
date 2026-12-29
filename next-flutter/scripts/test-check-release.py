#!/usr/bin/env python3
"""Regression: release notes/pubspec are UTF-8 even on Windows cp1252."""
import os,pathlib,subprocess,sys,tempfile,unittest
class ReleaseCheckTests(unittest.TestCase):
    def test_multilingual_inputs_with_utf8_mode_disabled(self):
        with tempfile.TemporaryDirectory(prefix='mootool-release-fixture-') as tmp:
            root=pathlib.Path(tmp);(root/'release-notes').mkdir()
            (root/'pubspec.yaml').write_text('# 测试・日本語\nversion: 0.6.0+6\n',encoding='utf-8')
            (root/'release-notes'/'0.6.0.md').write_text('# MooTool Next Flutter 0.6.0 中文说明・日本語\n',encoding='utf-8')
            dart=root/'lib/core/update/signed_update_service.dart';dart.parent.mkdir(parents=True)
            rust=root/'native/pdf-helper/src/update_manifest.rs';rust.parent.mkdir(parents=True)
            value='01'*32
            dart.write_text(f"const flutterUpdateRootHex = '{value}';\n",encoding='utf-8')
            rust.write_text(f'const ROOT_HEX: &str = "{value}";\n',encoding='utf-8')
            env=dict(os.environ,LC_ALL='C',PYTHONUTF8='0',PYTHONCOERCECLOCALE='0')
            command=[sys.executable,'-X','utf8=0',str(pathlib.Path(__file__).with_name('check-release.py')),'--root',tmp]
            self.assertEqual(subprocess.run(command+['--tag','next-flutter-v0.6.0'],env=env,capture_output=True).returncode,0)
            self.assertNotEqual(subprocess.run(command+['--tag','next-flutter-v0.6.1'],env=env,capture_output=True).returncode,0)
            rust.write_text('const ROOT_HEX: &str = "'+'02'*32+'";\n',encoding='utf-8')
            self.assertNotEqual(subprocess.run(command,env=env,capture_output=True).returncode,0)
            dart.write_text("const flutterUpdateRootHex = '';\n",encoding='utf-8')
            rust.write_text('const ROOT_HEX: &str = "";\n',encoding='utf-8')
            self.assertEqual(subprocess.run(command,env=env,capture_output=True).returncode,0)
            self.assertNotEqual(subprocess.run(command+['--tag','next-flutter-v0.6.0'],env=env,capture_output=True).returncode,0)
if __name__=='__main__':unittest.main()
