#!/usr/bin/env python3
"""Build a verified portable ZIP with native pathlib paths (no MSYS interpolation)."""
import argparse,pathlib,stat,zipfile
REQUIRED=("MooToolNextFlutter.exe","mootool-flutter-pdf-helper.exe","pdf-helper-licenses/TRANSITIVE-NOTICES.txt")
def package(source,out):
    root=source.resolve(strict=True);out=out.resolve()
    assert root.is_dir() and not source.is_symlink()
    assert not out.exists() and out.parent.is_dir()
    for name in REQUIRED:assert (root/name).is_file(),f"missing portable entry: {name}"
    names=set()
    with zipfile.ZipFile(out,"x",zipfile.ZIP_DEFLATED) as z:
        for path in sorted(root.rglob("*")):
            if path.is_symlink():raise ValueError("linked package entry")
            meta=path.lstat()
            if stat.S_ISDIR(meta.st_mode):continue
            if not stat.S_ISREG(meta.st_mode):raise ValueError("non-regular package entry")
            name=(pathlib.PurePosixPath("MooToolNextFlutter")/path.relative_to(root).as_posix()).as_posix()
            if name.casefold() in names:raise ValueError("case-colliding entry")
            names.add(name.casefold());z.write(path,name)
    with zipfile.ZipFile(out,"r") as z:
        assert all("MooToolNextFlutter/"+n in z.namelist() for n in REQUIRED)
        assert z.testzip() is None,"portable archive CRC failure"
    print("wrote and verified",out)
if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("source",type=pathlib.Path);p.add_argument("out",type=pathlib.Path);a=p.parse_args();package(a.source,a.out)
