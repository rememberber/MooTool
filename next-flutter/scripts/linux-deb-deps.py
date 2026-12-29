#!/usr/bin/env python3
"""Find Debian runtime package dependencies for our built Linux bundle.
Runs only on the Linux packaging host. Bundled libraries stay bundled;
missing/unowned external ELF dependencies fail instead of producing an
apparently installable but broken package.
"""
from __future__ import annotations
import os, pathlib, re, subprocess, sys, tempfile

bundle=pathlib.Path(sys.argv[1]).resolve(strict=True)
if sys.platform!="linux":
    raise SystemExit("Linux packaging host required")
def run(args,**kwargs):
    return subprocess.run(args,text=True,capture_output=True,check=True,**kwargs).stdout
elfs=[]
for path in bundle.rglob("*"):
    if not path.is_file() or path.is_symlink():continue
    with path.open("rb") as stream:
        if stream.read(4)!=b"\x7fELF":continue
    dynamic=run(["readelf","-d",str(path)])
    if "(NEEDED)" in dynamic:elfs.append(path.resolve())
assert elfs,"no dynamically linked ELF files in bundle"
owners=set()
def owner(path):
    possibilities={str(path),str(path.resolve())}
    for item in tuple(possibilities):
        if item.startswith("/usr/lib/"):possibilities.add(item[4:])
        elif item.startswith("/lib/"):possibilities.add("/usr"+item)
        if item.startswith("/usr/lib64/"):possibilities.add(item[4:])
        elif item.startswith("/lib64/"):possibilities.add("/usr"+item)
    for item in possibilities:
        answer=subprocess.run(["dpkg-query","-S",item],capture_output=True,text=True)
        if answer.returncode==0:
            for line in answer.stdout.splitlines():
                if ": " not in line:continue
                for package in line.split(": ",1)[0].split(", "):
                    package=package.split(":",1)[0]
                    if re.fullmatch(r"[a-z0-9][a-z0-9+.-]+",package):owners.add(package)
            return
    raise SystemExit(f"Unowned external library: {path}")
for elf in elfs:
    # The binaries are this exact trusted source build; ldd is not used on
    # arbitrary user-provided executables.
    env=dict(os.environ);env.pop("LD_LIBRARY_PATH",None);env.pop("LD_PRELOAD",None);env.pop("LD_AUDIT",None)
    output=run(["ldd",str(elf)],env=env)
    for line in output.splitlines():
        if "not found" in line:
            raise SystemExit(f"Unresolved dependency for {elf.name}: {line.strip()}")
        resolved=line.split("=>",1)[-1].strip().split(" (0x",1)[0].strip()
        if not resolved.startswith("/"):continue
        lib=pathlib.Path(resolved)
        if lib.resolve().is_relative_to(bundle):continue
        owner(lib)
with tempfile.TemporaryDirectory(prefix="mootool-flutter-shlibs-") as folder:
    work=pathlib.Path(folder);(work/"debian").mkdir()
    (work/"debian/control").write_text(
        "Source: mootool-next-flutter\nSection: utils\nPriority: optional\n"
        "Maintainer: MooTool Project <noreply@rememberber.com>\n\n"
        "Package: mootool-next-flutter\nArchitecture: amd64\nDescription: Local developer toolbox\n",encoding="utf-8")
    # Bundled Flutter/plugin libraries do not have system shlibs metadata.
    # We independently checked every resolved external library's dpkg owner;
    # shlibdeps yields ABI version constraints for system libraries.
    result=subprocess.run(["dpkg-shlibdeps","-O","--ignore-missing-info",
      "-l"+str(bundle/"lib"),*["-e"+str(p) for p in elfs]],
      cwd=work,text=True,capture_output=True,env=env)
    if result.returncode:
        raise SystemExit(result.stderr)
    deps=next((line.removeprefix("shlibs:Depends=") for line in result.stdout.splitlines()
               if line.startswith("shlibs:Depends=")), "")
    if not deps:raise SystemExit("Missing actual ELF dependency information")
    # Add package owners that may not appear in shlibs output (e.g. plugins
    # with local metadata), without duplicating existing version constraints.
    declared=set(re.findall(r"(?<![\w.])[a-z0-9][a-z0-9+.-]+(?=\s*(?:\(|,|\||$))",deps))
    extra=sorted(owners-declared)
    print(", ".join([deps,*extra]))
