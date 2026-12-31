#!/usr/bin/env python3
"""Exercise target-native jpackage launcher configs without installing or building an app."""
import importlib.util, pathlib, tempfile, unittest

spec=importlib.util.spec_from_file_location("archive",pathlib.Path(__file__).with_name("make-update-archive.py"))
archive=importlib.util.module_from_spec(spec)
spec.loader.exec_module(archive)

class LauncherConfigTest(unittest.TestCase):
    def test_windows_separators_and_fail_closed(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory=pathlib.Path(tmp)
            cfg=directory/"MooTool Next Compose.cfg"
            leaf="composeApp-desktop-"+"a"*32+".jar"
            (directory/leaf).write_bytes(b"test-only")
            prefix="app.classpath=$APPDIR"
            main="app.mainclass=com.rememberber.mootool.next.compose.MainKt"
            def set_cfg(*entries):
                cfg.write_bytes(("\r\n".join(("[Application]",main,*entries))+"\r\n").encode("ascii"))
            set_cfg(prefix+"\\"+leaf,prefix+"\\dependency-a.jar")
            self.assertEqual(directory/leaf,archive.resolve_main_jar(directory,"windows-x64"))
            set_cfg(prefix+"/"+leaf,prefix+"/dependency-a.jar")
            self.assertEqual(directory/leaf,archive.resolve_main_jar(directory,"windows-x64"))
            self.assertEqual(directory/leaf,archive.resolve_main_jar(directory,"linux-x64"))
            for bad in (
                (prefix+"\\"+leaf,prefix+"/"+leaf),
                (prefix+"\\"+leaf,prefix+"\\"+leaf.upper()),
                (prefix+"\\"+leaf,prefix+"\\..\\"+leaf),
                (prefix+"\\"+leaf,prefix+"\\composeApp-desktop-"+"b"*32+".jar"),
                (prefix+"\\"+leaf,"app.mainclass=other.Main"),
                (prefix+"\\"+leaf,"app.mainjar=unexpected.jar"),
            ):
                set_cfg(*bad)
                with self.subTest(bad=bad),self.assertRaises(ValueError):
                    archive.resolve_main_jar(directory,"windows-x64")
            set_cfg(prefix+"\\"+leaf)
            with self.assertRaises(ValueError):archive.resolve_main_jar(directory,"linux-x64")
            with self.assertRaises(ValueError):archive.resolve_main_jar(directory,"macos-arm64")
            set_cfg(prefix+"/"+leaf)
            self.assertEqual(directory/leaf,archive.resolve_main_jar(directory,"macos-arm64"))

if __name__=="__main__":unittest.main()
