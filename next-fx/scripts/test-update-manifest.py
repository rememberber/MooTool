#!/usr/bin/env python3
"""Synthetic metadata/collector tests. No release assets, secrets, or real provider calls."""
import importlib.util,json,tempfile,pathlib
spec=importlib.util.spec_from_file_location("collector",pathlib.Path(__file__).with_name("collect-update-manifest.py"));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
with tempfile.TemporaryDirectory(prefix="nextfx-manifest-fixture-") as t:
    root=pathlib.Path(t);dirs=[];version="1.0.0";commit="a"*40
    for platform in m.PLATFORMS:
        d=root/platform;d.mkdir();dirs.append(d);prefix=f"MooTool-Next-FX-{version}-{platform}"
        files=[d/(prefix+"-update.zip"),d/(prefix+(".dmg" if platform.startswith("macos") else ".zip" if platform=="windows-x64" else ".tar.gz"))]
        for file in files:file.write_bytes(("fixture:"+file.name).encode())
        (d/"candidate-provenance.json").write_text(json.dumps({"product":"next-fx","version":version,"commit":commit,"platform":platform,"files":[{"name":f.name,"bytes":f.stat().st_size,"sha256":m.digest(f,"sha256"),"sha512":m.digest(f,"sha512")}for f in files]}))
    good=m.collect(version,commit,dirs);assert good.startswith(b"repository=rememberber/MooTool\nproduct=next-fx\ntag=next-fx-v1.0.0\n")
    assert b"dataSchema=4\n" in good and len(good.splitlines())==10
    def fail(fn):
        try:fn()
        except ValueError:return
        raise AssertionError("Expected rejection")
    fail(lambda:m.collect("1.0.0-SNAPSHOT",commit,dirs));fail(lambda:m.collect(version,"b"*40,dirs))
    fail(lambda:m.collect(version,commit,dirs[:3]));fail(lambda:m.collect(version,commit,dirs[:3]+dirs[:1]))
    corrupted=dirs[0]/f"MooTool-Next-FX-{version}-{m.PLATFORMS[0]}-update.zip";corrupted.write_bytes(b"x"*corrupted.stat().st_size)
    fail(lambda:m.collect(version,commit,dirs))
    print("Unsigned next-fx manifest collector: exact metadata, bytes, platform set, stable tag; tamper and wrong source rejected.")
