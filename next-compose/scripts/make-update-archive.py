#!/usr/bin/env python3
"""Canonical, bounded next-compose archive from a verified app-image; no symlinks, no install or signing."""
import argparse, hashlib, os, pathlib, re, stat, zipfile

PORTABLE=re.compile(r"[A-Za-z0-9_.,+@() {}=\[\]$!%#&~-]+")
PLATFORMS=("macos-arm64","windows-x64","linux-x64")

def safe(relative):
    for component in relative.split("/"):
        if not PORTABLE.fullmatch(component) or component in (".","..") or component[-1] in " .":
            raise ValueError(f"Unsafe path: {relative!r}")
        if component.split(".")[0].upper() in {"CON","PRN","AUX","NUL",*[f"COM{i}" for i in range(1,10)],*[f"LPT{i}" for i in range(1,10)]}:
            raise ValueError(f"Reserved path: {relative!r}")
    return relative

def digest(path):
    hash=hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda:source.read(1024*1024),b""):hash.update(chunk)
    return hash.hexdigest()

def main():
    p=argparse.ArgumentParser();p.add_argument("app",type=pathlib.Path);p.add_argument("platform",choices=PLATFORMS);p.add_argument("output",type=pathlib.Path);p.add_argument("--version",required=True);args=p.parse_args()
    app=args.app.resolve(strict=True)
    version=args.version
    appdir=app/("Contents/app" if args.platform.startswith("macos") else "app" if args.platform=="windows-x64" else "lib/app")
    cfg=appdir/"MooTool Next Compose.cfg"
    lines=cfg.read_text(encoding="utf-8").splitlines()
    if lines.count("app.mainclass=com.rememberber.mootool.next.compose.MainKt")!=1:raise ValueError("Wrong Compose launcher")
    jars=[l.removeprefix("app.classpath=$APPDIR/") for l in lines if re.fullmatch(r"app[.]classpath=\$APPDIR/composeApp-desktop-[a-f0-9]{24,64}[.]jar",l)]
    if len(jars)!=1:raise ValueError("Ambiguous main JAR")
    with zipfile.ZipFile(appdir/jars[0]) as jar:
        metadata=jar.read("next-compose-product.properties").decode("ascii")
    expected=f"productId=next-compose\nbundleId=com.rememberber.mootool.next.compose\nversion={version}\ndataSchema=1\ndatabaseMigration=2\n"
    if metadata!=expected:raise ValueError("Wrong compiled Compose version")
    if not re.fullmatch(r"(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})(?:-SNAPSHOT)?",version):raise ValueError("Unknown compiled version")
    records=[];seen=set();total=0
    for f in sorted(app.rglob("*"),key=lambda f:f.relative_to(app).as_posix()):
        rel=safe(f.relative_to(app).as_posix())
        fold=rel.lower()
        if f.is_symlink() or fold in seen:raise ValueError(f"Unsafe alias: {rel}")
        seen.add(fold)
        if f.is_dir():continue
        if not f.is_file():raise ValueError("Not a regular file")
        size=f.stat().st_size;total+=size
        if total>2*1024**3 or size>512*1024**2 or len(records)>=10000:raise ValueError("Archive limits")
        mode="755" if f.stat().st_mode & 0o111 or f.suffix.lower() in (".exe",".dll") and args.platform=="windows-x64" else "644"
        records.append((rel,size,digest(f),mode,f))
    manifest=("product=next-compose\nversion="+version+"\nplatform="+args.platform+"\ndataSchema=1\ndatabaseMigration=2\n"+"".join(f"{rel}\t{size}\t{sha}\t{mode}\n" for rel,size,sha,mode,_ in records)).encode("ascii")
    if len(manifest)>2*1024*1024:raise ValueError("Manifest too large")
    # A candidate archive is not a release. Exclusive create; caller supplies an isolated artifact path.
    created=False
    try:
        with args.output.open("xb") as output:
            created=True
            with zipfile.ZipFile(output,"w",compression=zipfile.ZIP_DEFLATED,compresslevel=3,allowZip64=False) as z:
                z.writestr("package.tsv",manifest)
                for rel,size,sha,mode,f in records:
                    if f.stat().st_size!=size or digest(f)!=sha:raise ValueError("Image changed during packaging")
                    z.write(f,"files/"+rel)
            output.flush();os.fsync(output.fileno())
        if args.output.stat().st_size>512*1024**2:raise ValueError("Compressed archive limit")
    except Exception:
        if created:args.output.unlink(missing_ok=True)
        raise
    print(f"Created candidate archive: {len(records)} files, {total} uncompressed bytes, {args.output.stat().st_size} archive bytes")
if __name__=="__main__":main()
