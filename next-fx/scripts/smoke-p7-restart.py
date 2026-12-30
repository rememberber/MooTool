#!/usr/bin/env python3
"""Exercise actual native old->new and failure rollback with fixture-only keys/classes and independent temporary profiles."""
import hashlib, json, os, pathlib, plistlib, shutil, sqlite3, subprocess, sys, tempfile, time, zipfile
import platform as native_platform
from contextlib import closing
from fixture_process import await_file_release

root=pathlib.Path(__file__).resolve().parent.parent
fixture=root/"scripts/fixtures/update"
system=native_platform.system();arch=native_platform.machine().lower()
if system=="Darwin":
    platform="macos-arm64" if arch in ("arm64","aarch64") else "macos-x64"
    app=(root/"dist/MooTool Next FX.app").resolve()
    java=app/"Contents/runtime/Contents/Home/bin/java"
    jarpath=pathlib.Path("Contents/app/mootool-next-fx.jar");cfgpath=pathlib.Path("Contents/app/MooTool Next FX.cfg")
    launcherpath=pathlib.Path("Contents/MacOS/MooTool Next FX")
elif system=="Linux" and arch=="x86_64":
    platform="linux-x64";app=(root/"dist/MooTool Next FX").resolve();java=app/"lib/runtime/bin/java"
    jarpath=pathlib.Path("lib/app/mootool-next-fx.jar");cfgpath=pathlib.Path("lib/app/MooTool Next FX.cfg");launcherpath=pathlib.Path("bin/MooTool Next FX")
elif system=="Windows" and arch in ("amd64","x86_64"):
    platform="windows-x64";app=(root/"dist/MooTool Next FX").resolve();java=app/"runtime/bin/java.exe"
    jarpath=pathlib.Path("app/mootool-next-fx.jar");cfgpath=pathlib.Path("app/MooTool Next FX.cfg");launcherpath=pathlib.Path("MooTool Next FX.exe")
else:raise SystemExit("Unsupported test platform")
javac=pathlib.Path(os.environ["JAVA_HOME"])/"bin"/("javac.exe" if system=="Windows" else "javac")
def run(*args,timeout=180):subprocess.run([str(x) for x in args],check=True,timeout=timeout)
def hash_file(p,algorithm):
    h=hashlib.new(algorithm)
    with p.open("rb") as f:
        for c in iter(lambda:f.read(1024*1024),b""):h.update(c)
    return h.hexdigest()
def compile_fixture(tmp):
    classes=tmp/"classes";classes.mkdir()
    run(javac,"-encoding","UTF-8","-cp",str(app/jarpath)+os.pathsep+str((app/jarpath).parent/"lib/*"),"-d",classes,fixture/"FixtureLauncher.java",fixture/"FailureLauncher.java")
    run(java,fixture/"FixtureSigner.java","generate",tmp)
    return classes
def copy_app(tmp,base,version,classes,failure=False):
    path=base/app.name;base.mkdir(parents=True)
    if system=="Darwin":run("/usr/bin/ditto",app,path)
    else:shutil.copytree(app,path)
    jar=path/jarpath;new=jar.with_name("fixture.jar")
    with zipfile.ZipFile(jar) as inp,zipfile.ZipFile(new,"w",compression=zipfile.ZIP_DEFLATED) as out:
        for info in inp.infolist():
            if info.filename=="next-fx-update-public-key.txt":continue
            data=inp.read(info)
            if info.filename=="version.properties":
                text=data.decode();data="\n".join(("version="+version if l.startswith("version=") else l) for l in text.splitlines()).encode()+b"\n"
            out.writestr(info,data)
        for f in classes.rglob("*.class"):out.write(f,f.relative_to(classes).as_posix())
        out.writestr("next-fx-update-public-key.txt",(tmp/"fixture-public.txt").read_bytes())
    new.replace(jar)
    cfg=path/cfgpath
    configuration=cfg.read_text().replace("app.mainclass=com.rememberber.mootool.nextfx.Launcher","app.mainclass=com.rememberber.mootool.nextfx.infrastructure.update."+("FailureLauncher" if failure else "FixtureLauncher"))
    # Hosted Intel macOS exposes a virtual display without a matching CGL pixel
    # format. Test actual native JavaFX windows with software Prism in that fixture
    # only; the production app still uses the normal JavaFX renderer selection.
    if platform=="macos-x64" and os.environ.get("GITHUB_ACTIONS")=="true":
        assert "[JavaOptions]" in configuration
        configuration=configuration.replace("[JavaOptions]","[JavaOptions]\njava-options=-Dprism.order=sw\njava-options=-Dprism.verbose=true",1)
    cfg.write_text(configuration)
    if system=="Darwin":
        info=path/"Contents/Info.plist";data=plistlib.loads(info.read_bytes());data["CFBundleShortVersionString"]=version;data["CFBundleVersion"]=version
        info.write_bytes(plistlib.dumps(data))
        run("/usr/bin/codesign","--force","--deep","--sign","-",path)
        run("/usr/bin/codesign","--verify","--deep","--strict",path)
    return path
def prepare_archive(tmp,new,version,directory):
    directory.mkdir()
    collector=tmp/("collector-"+directory.parent.name)/"scripts";collector.mkdir(parents=True)
    shutil.copy(root/"scripts/make-update-archive.py",collector/"make-update-archive.py")
    (collector.parent/"pom.xml").write_text('<project xmlns="http://maven.apache.org/POM/4.0.0"><version>'+version+'</version></project>')
    file=directory/f"MooTool-Next-FX-{version}-{platform}-update.zip"
    run(sys.executable,collector/"make-update-archive.py",new,platform,file)
    proof=directory/"next-fx-update-manifest.txt"
    lines=["repository=rememberber/MooTool","product=next-fx","tag=next-fx-v"+version,"commit="+"a"*40,"keyId=mootool-next-fx-ota-v1","dataSchema=4"]
    # Other rows are explicit dummy synthetic fixture metadata, not distributed artifacts.
    for target in ("linux-x64","macos-arm64","macos-x64","windows-x64"):
        name=f"MooTool-Next-FX-{version}-{target}-update.zip"
        row=[target,name,str(file.stat().st_size),hash_file(file,"sha256"),hash_file(file,"sha512")] if target==platform else [target,name,"1","0"*64,"0"*128]
        lines.append("\t".join(row))
    proof.write_bytes(("\n".join(lines)+"\n").encode("ascii"))
    run(java,fixture/"FixtureSigner.java","sign",tmp,proof)
    return file
def stop_owned(pid,start,launcher):
    # Stop only the exact PID/start instant and actual path recorded by this fixture.
    run(java,fixture/"FixtureStop.java",pid,start,launcher,timeout=25)
def wait_path(path,seconds=180):
    deadline=time.monotonic()+seconds
    while time.monotonic()<deadline:
        if path.exists():return
        time.sleep(.2)
    raise TimeoutError(str(path))
def case(tmp,classes,fail):
    name="rollback" if fail else "success";case=tmp/name;case.mkdir()
    original=copy_app(tmp,case/"installed","1.0.0",classes)
    candidate=copy_app(tmp,case/"candidate","1.0.1",classes,failure=fail)
    archive=prepare_archive(tmp,candidate,"1.0.1",case/"proof")
    profile=case/"profile";(profile/"config").mkdir(parents=True)
    (profile/"config/settings.json").write_text(json.dumps({"productId":"next-fx","updates":{"autoCheck":False,"autoDownload":False}}))
    env={k:v for k,v in os.environ.items() if k.upper() not in {"JAVA_TOOL_OPTIONS","_JAVA_OPTIONS","JDK_JAVA_OPTIONS","CLASSPATH","DYLD_INSERT_LIBRARIES","DYLD_LIBRARY_PATH"}}
    log=case/"parent.log"
    target=original/launcherpath
    process=None;stage=None
    try:
        with log.open("wb") as stream:
            process=subprocess.Popen([str(target),f"--data-root={profile}",f"--fixture-install={archive}"],env=env,stdout=stream,stderr=subprocess.STDOUT)
            deadline=time.monotonic()+180
            while time.monotonic()<deadline:
                stages=list(original.parent.glob(".next-fx-update-*"))
                if stages:stage=stages[0];break
                if process.poll() is not None:raise RuntimeError("Parent failed before staging")
                time.sleep(.25)
            if stage is None:raise RuntimeError("No updater stage")
            expected=stage/("rolled-back" if fail else "success")
            deadline=time.monotonic()+180
            while time.monotonic()<deadline and not expected.exists():
                process.poll() # Reap the exited fixture parent; a POSIX zombie still has a PID.
                if not fail and (stage/"rolled-back").exists():raise RuntimeError("Candidate unexpectedly rolled back")
                time.sleep(.25)
            if not expected.exists():raise RuntimeError("No verified outcome")
            receipt=stage/("rollback-child" if fail else "ready")
            wait_path(receipt,30)
            lines=receipt.read_text().splitlines()
            pid=int(lines[0 if fail else 1]);start=lines[1 if fail else 2]
            time.sleep(2)
            with zipfile.ZipFile(original/jarpath) as z:
                version=dict(line.split("=",1) for line in z.read("version.properties").decode().splitlines() if "=" in line)["version"]
            assert version==("1.0.0" if fail else "1.0.1")
            marker=json.loads((profile/"data/product.json").read_text());assert marker["appVersion"]==version,marker
            with closing(sqlite3.connect((profile/"data/MooToolNextFX.db").resolve().as_uri()+"?mode=ro",uri=True)) as db:
                assert db.execute("pragma integrity_check").fetchone()==("ok",)
                assert db.execute("select payload from tool_draft where tool_id='quickNote'").fetchone()==("signed restart fixture retained",)
            if fail:assert not (stage/"success").exists()
            else:assert (stage/"previous"/app.name).is_dir() and (profile/"state/fx-update-version-floor").read_text()=="next-fx\n1.0.1\n"
            print(f"Actual native signed fixture {name} PASS: candidate version {version}, retained profile draft, SQLite integrity",flush=True)
            stop_owned(pid,start,target)
    except Exception:
        if log.exists():print(log.read_text(errors="replace")[-4000:])
        if stage:
            for n in ("update.log","candidate.log","rollback.log"):
                p=stage/n
                if p.exists():print(n,p.read_text(errors="replace")[-4000:])
        raise
    finally:
        if process and process.poll() is None:process.terminate();process.wait(timeout=20)
        if stage:
            for n,i in [("ready",1),("rollback-child",0)]:
                p=stage/n
                if p.exists():
                    try:
                        lines=p.read_text().splitlines();stop_owned(int(lines[i]),lines[i+1],target)
                    except (ValueError,IndexError):pass
        db=profile/"data/MooToolNextFX.db"
        if db.is_file():await_file_release(db)
def main():
    # Keep only synthetic failure evidence on failure; successful fixture directories and ephemeral key removed.
    with tempfile.TemporaryDirectory(prefix="next-fx-update-fixture-") as directory:
        tmp=pathlib.Path(directory).resolve();classes=compile_fixture(tmp)
        case(tmp,classes,False);case(tmp,classes,True)
if __name__=="__main__":main()
