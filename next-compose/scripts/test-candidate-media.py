#!/usr/bin/env python3
"""Fail-closed installer payload and compact media artifact binding regressions."""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import tempfile
import unittest
from candidate_installer import (verify_exact_mac_payload,comparable_payload,PACKAGE_NAME,LINUX_DESKTOP_PATH,LINUX_ICON_PATH,
    LINUX_DESKTOP_CONTENT,LINUX_COPYRIGHT_CONTENT,LINUX_ICON_SOURCE)

spec=importlib.util.spec_from_file_location("binding",Path(__file__).with_name("bind-candidate-artifact.py"))
binding=importlib.util.module_from_spec(spec);spec.loader.exec_module(binding)
package_spec=importlib.util.spec_from_file_location("package_from_image",Path(__file__).with_name("package-from-image.py"))
packaging=importlib.util.module_from_spec(package_spec);package_spec.loader.exec_module(packaging)


class CandidateMediaTest(unittest.TestCase):
    @unittest.skipIf(os.name=="nt","DMG symlink semantics are verified on native macOS")
    def test_same_sealed_mac_payload_and_exact_applications_link(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);image=root/"image";image.mkdir()
            (image/"sealed").write_bytes(b"exact bytes")
            mount=root/"mount";mount.mkdir();installed=mount/(PACKAGE_NAME+".app")
            shutil.copytree(image,installed)
            link=mount/"Applications"
            with self.assertRaises(ValueError):verify_exact_mac_payload(image,mount)
            link.symlink_to("/Applications",target_is_directory=True)
            self.assertEqual(installed,verify_exact_mac_payload(image,mount))
            (installed/"sealed").write_bytes(b"tampered")
            with self.assertRaises(ValueError):verify_exact_mac_payload(image,mount)
            (installed/"sealed").write_bytes(b"exact bytes");link.unlink();link.symlink_to("/tmp")
            with self.assertRaises(ValueError):verify_exact_mac_payload(image,mount)

    def test_exact_payload_and_only_product_marker(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            image=root/"image"; (image/"app").mkdir(parents=True)
            (image/"app/fixture.jar").write_bytes(b"original bytes")
            (image/"app"/(PACKAGE_NAME+".cfg")).write_text("app.classpath=$APPDIR/fixture.jar\n")
            installed=root/"installed";shutil.copytree(image,installed)
            (installed/"app/.package").write_text(PACKAGE_NAME)
            report=comparable_payload(image,installed,"windows-x64")
            self.assertEqual(2,report["verifiedPayloadFiles"])
            (installed/"app/.package").write_text("different")
            with self.assertRaises(ValueError):comparable_payload(image,installed,"windows-x64")
            (installed/"app/.package").write_text(PACKAGE_NAME)
            (installed/"app/fixture.jar").write_bytes(b"modified bytes")
            with self.assertRaises(ValueError):comparable_payload(image,installed,"windows-x64")
            (installed/"app/fixture.jar").write_bytes(b"original bytes")
            (installed/"untrusted.exe").write_bytes(b"extra")
            with self.assertRaises(ValueError):comparable_payload(image,installed,"windows-x64")

    def test_windows_documented_jpackage_state_exclusion(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);image=root/"image";app=image/"app";app.mkdir(parents=True)
            (app/"main.jar").write_bytes(b"main fixture")
            (app/(PACKAGE_NAME+".cfg")).write_text("app.classpath=$APPDIR\\main.jar\n")
            (app/".jpackage.xml").write_text('<?xml version="1.0"?><jpackage-state version="21.0.13.1" platform="windows"><app-version>1.99.0</app-version><main-launcher>'+PACKAGE_NAME+'</main-launcher><main-class>com.rememberber.mootool.next.compose.MainKt</main-class><signed>false</signed><app-store>false</app-store></jpackage-state>')
            installed=root/"installed";shutil.copytree(image,installed)
            (installed/"app/.jpackage.xml").unlink()
            report=comparable_payload(image,installed,"windows-x64",version="0.99.0")
            self.assertEqual("app/.jpackage.xml",report["verifiedRemovedInstallerMetadata"][0]["path"])
            self.assertEqual(2,report["verifiedPayloadFiles"])
            (installed/"app/main.jar").unlink()
            with self.assertRaises(ValueError):comparable_payload(image,installed,"windows-x64",version="0.99.0")

    def test_linux_metadata_only_and_exact_identical_runtime_rename(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            image=root/"image"; app=image/"lib/app";app.mkdir(parents=True)
            old="skiko-awt-runtime-linux-x64-0.150.1-"+"a"*32+".jar"
            new="skiko-awt-runtime-linux-x64-0.150.1-"+"b"*32+".jar"
            cfg=PACKAGE_NAME+".cfg"
            (app/"main.jar").write_bytes(b"main fixture")
            (image/"bin").mkdir()
            (image/"bin"/PACKAGE_NAME).write_bytes(b"exact launcher")
            (app/old).write_bytes(b"exact runtime bytes")
            (app/cfg).write_text(f"app.mainclass=com.rememberber.mootool.next.compose.MainKt\napp.classpath=$APPDIR/main.jar\napp.classpath=$APPDIR/{old}\n")
            marker=(app/".jpackage.xml")
            marker.write_text('<?xml version="1.0"?><jpackage-state version="21.0.13.1" platform="linux"><app-version>1.99.0</app-version><main-launcher>'+PACKAGE_NAME+'</main-launcher><main-class>com.rememberber.mootool.next.compose.MainKt</main-class><signed>false</signed><app-store>false</app-store></jpackage-state>')
            valid_marker=marker.read_text()
            installed=root/"installed";shutil.copytree(image,installed)
            target=installed/"lib/app"
            (target/".jpackage.xml").unlink()
            docs=installed/"share/doc";docs.mkdir(parents=True)
            (docs/"copyright").write_bytes(LINUX_COPYRIGHT_CONTENT)
            icon=installed/LINUX_ICON_PATH;desktop=installed/LINUX_DESKTOP_PATH
            with self.assertRaises(ValueError):comparable_payload(image,installed,"linux-x64",version="0.99.0")
            icon.write_bytes(LINUX_ICON_SOURCE.read_bytes());desktop.write_bytes(LINUX_DESKTOP_CONTENT)
            desktop.write_bytes(LINUX_DESKTOP_CONTENT+b"Exec=sh -c unwanted\n")
            with self.assertRaises(ValueError):comparable_payload(image,installed,"linux-x64",version="0.99.0")
            desktop.write_bytes(LINUX_DESKTOP_CONTENT)
            icon.write_bytes(b"generic icon")
            with self.assertRaises(ValueError):comparable_payload(image,installed,"linux-x64",version="0.99.0")
            icon.write_bytes(LINUX_ICON_SOURCE.read_bytes())
            report=comparable_payload(image,installed,"linux-x64",version="0.99.0")
            self.assertEqual(4,report["verifiedPayloadFiles"])
            self.assertEqual(1,len(report["verifiedRemovedInstallerMetadata"]))
            (docs/"copyright").write_text("unexpected text")
            with self.assertRaises(ValueError):comparable_payload(image,installed,"linux-x64",version="0.99.0")
            (docs/"copyright").write_bytes(LINUX_COPYRIGHT_CONTENT)
            marker.write_text(valid_marker.replace("1.99.0","1.98.0"))
            with self.assertRaises(ValueError):comparable_payload(image,installed,"linux-x64",version="0.99.0")
            marker.write_text(valid_marker)
            (target/old).unlink()
            with self.assertRaises(ValueError):comparable_payload(image,installed,"linux-x64",version="0.99.0")
            (target/new).write_bytes(b"tampered runtime bytes")
            with self.assertRaises(ValueError):comparable_payload(image,installed,"linux-x64",version="0.99.0")
            (target/new).write_bytes(b"exact runtime bytes")
            # Even identical bytes cannot substitute a missing runtime unless the actual launcher follows it.
            with self.assertRaises(ValueError):comparable_payload(image,installed,"linux-x64",version="0.99.0")
            (target/cfg).write_text((app/cfg).read_text().replace(old,new)+"java-options=-Dunexpected=true\n")
            with self.assertRaises(ValueError):comparable_payload(image,installed,"linux-x64",version="0.99.0")
            (target/cfg).write_text((app/cfg).read_text().replace(old,new))
            report=comparable_payload(image,installed,"linux-x64",version="0.99.0")
            self.assertEqual(4,report["verifiedPayloadFiles"])
            self.assertEqual(old,Path(report["verifiedIdenticalRenames"][0]["from"]).name)
            self.assertEqual(new,Path(report["verifiedIdenticalRenames"][0]["to"]).name)

    def test_windows_identical_runtime_rename_with_native_separator(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);image=root/"image";app=image/"app";app.mkdir(parents=True)
            old="skiko-awt-runtime-windows-x64-0.150.1-"+"a"*32+".jar"
            new="skiko-awt-runtime-windows-x64-0.150.1-"+"b"*32+".jar"
            (app/old).write_bytes(b"identical native runtime")
            cfg=PACKAGE_NAME+".cfg"
            (app/cfg).write_bytes(("app.classpath=$APPDIR\\"+old+"\r\n").encode())
            installed=root/"installed";shutil.copytree(image,installed)
            target=installed/"app"
            (target/old).rename(target/new)
            with self.assertRaises(ValueError):comparable_payload(image,installed,"windows-x64")
            (target/cfg).write_bytes(("app.classpath=$APPDIR\\"+new+"\r\n").encode())
            report=comparable_payload(image,installed,"windows-x64")
            self.assertEqual(2,report["verifiedPayloadFiles"])
            self.assertEqual(old,Path(report["verifiedIdenticalRenames"][0]["from"]).name)

    def test_direct_native_installer_arguments_keep_tested_image(self):
        for target,extension in (("linux-x64","deb"),("windows-x64","msi")):
            args=packaging.package_args("jpackage","tested image","output","0.99.0",target)
            self.assertEqual(1,args.count("--app-image"))
            self.assertEqual("tested image",args[args.index("--app-image")+1])
            self.assertEqual("1.99.0",args[args.index("--app-version")+1])
            self.assertEqual(extension,args[args.index("--type")+1])
            for forbidden in ("--input","--main-jar","--runtime-image"):self.assertNotIn(forbidden,args)
            if target=="windows-x64":
                self.assertIn("--win-per-user-install",args)
                self.assertIn("--win-upgrade-uuid",args)
            else:
                self.assertEqual("mootool-next-compose",args[args.index("--linux-package-name")+1])
                self.assertEqual(str(LINUX_ICON_SOURCE),args[args.index("--icon")+1])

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
