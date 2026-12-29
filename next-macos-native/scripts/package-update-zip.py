#!/usr/bin/env python3
"""Create deterministic canonical stored ZIP from an already sealed Native app."""
import argparse, hashlib, os, pathlib, stat, subprocess, tempfile, unicodedata, zipfile
p=argparse.ArgumentParser()
p.add_argument("app",type=pathlib.Path);p.add_argument("output",type=pathlib.Path);a=p.parse_args()
app=a.app
assert app.name=="MooTool Next Native.app" and app.is_dir() and not app.is_symlink()
subprocess.run(["/usr/bin/codesign","--verify","--deep","--strict",str(app)],check=True)
executables={"Contents/MacOS/MooToolNextNative","Contents/MacOS/MooToolJSONWorker"}
files=[]; seen=set(); folders={}; size=0
for parent,dirs,names in os.walk(app,followlinks=False):
    for name in dirs:
        x=pathlib.Path(parent)/name
        assert not x.is_symlink() and stat.S_ISDIR(x.lstat().st_mode)
    for name in names:
        x=pathlib.Path(parent)/name; st=x.lstat()
        assert stat.S_ISREG(st.st_mode) and st.st_nlink==1 and not x.is_symlink()
        rel=x.relative_to(app).as_posix(); key=app.name+"/"+rel
        assert rel.startswith("Contents/") and key==unicodedata.normalize("NFC",key)
        assert len(key.encode())<=512 and len(key.split("/"))<=16
        assert not any(c=="\\" or c==":" or ord(c)<32 or ord(c)==127 for c in key)
        assert all(y not in ("",".","..") and len(y.encode())<=200 for y in key.split("/"))
        assert key.casefold() not in seen and key.casefold() not in folders
        for i in range(1,len(key.split("/"))):
            prefix="/".join(key.split("/")[:i]);fold=prefix.casefold()
            assert fold not in seen and folders.get(fold,prefix)==prefix
            folders[fold]=prefix
        seen.add(key.casefold());size+=st.st_size
        assert size<=256*1024*1024
        mode=0o755 if rel in executables else 0o644
        assert bool(st.st_mode&0o111)==(rel in executables)
        files.append((key,x,st,mode))
assert 0<len(files)<=1024
assert executables|{"Contents/Info.plist","Contents/_CodeSignature/CodeResources"} <= {x.relative_to(app).as_posix() for _,x,_,_ in files}
assert not a.output.exists()
a.output.parent.mkdir(parents=True,exist_ok=True)
fd,temp=tempfile.mkstemp(prefix=".native-zip-",dir=a.output.parent);os.close(fd)
try:
    with zipfile.ZipFile(temp,"w",compression=zipfile.ZIP_STORED,allowZip64=False) as z:
        for key,x,st,mode in sorted(files):
            fd=os.open(x,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
            with os.fdopen(fd,"rb") as f:
                old=os.fstat(f.fileno());assert (old.st_dev,old.st_ino,old.st_size)==(st.st_dev,st.st_ino,st.st_size)
                data=f.read(st.st_size+1);new=os.fstat(f.fileno())
                assert len(data)==st.st_size and (old.st_size,old.st_mtime_ns,old.st_ctime_ns)==(new.st_size,new.st_mtime_ns,new.st_ctime_ns)
            i=zipfile.ZipInfo(key,date_time=(1980,1,1,0,0,0));i.create_system=3;i.external_attr=(stat.S_IFREG|mode)<<16
            z.writestr(i,data,compress_type=zipfile.ZIP_STORED)
    with zipfile.ZipFile(temp) as z:
        assert z.testzip() is None and len(z.infolist())==len(files)
    assert pathlib.Path(temp).stat().st_size<=256*1024*1024
    # create without overwrite, same directory
    os.link(temp,a.output)
finally:
    os.unlink(temp)
with a.output.open("rb") as f:
    sha256=hashlib.sha256();sha512=hashlib.sha512()
    while True:
        b=f.read(1<<20)
        if not b:break
        sha256.update(b);sha512.update(b)
print("Canonical Native ZIP:",len(files),"files",a.output.stat().st_size,"bytes",sha256.hexdigest(),sha512.hexdigest())
