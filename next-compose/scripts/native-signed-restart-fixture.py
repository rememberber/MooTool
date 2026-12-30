import pathlib,sys,os,subprocess,zipfile,hashlib,shutil,time,json,platform,tempfile,argparse,re
from fixture_cleanup import capture_root, remove_owned_fixture
from fixture_profile import verify_preserved_sqlite
from fixture_environment import launch_environment, stop_owned_parent
project=pathlib.Path(__file__).resolve().parents[1]
fixtures=project/'scripts/fixtures/signed-restart'
parser=argparse.ArgumentParser(description="Actual signed restart/rollback in a fresh temporary source copy and profile. Never uses production signing keys.")
parser.add_argument("--work-dir",type=pathlib.Path,help="New directory for retained isolated test evidence")
parser.add_argument("--gradle",help="Gradle executable, defaults to the copied wrapper")
parser.add_argument("--offline",action="store_true")
parser.add_argument("--from-version",help="Explicit lower synthetic predecessor version; never loads old user data")
parser.add_argument("--linux-virtual-display",action="store_true",help="Use Skiko software raster rendering for this isolated Linux X11 fixture")
args=parser.parse_args()
root=(args.work_dir.absolute() if args.work_dir else pathlib.Path(tempfile.mkdtemp(prefix="compose-restart-test-")))
if args.work_dir: root.mkdir()
root=root.resolve(strict=True)
root_identity=capture_root(root)
if platform.system()=="Darwin" and platform.machine() in ("arm64","x86_64"):
    current_platform="macos-arm64" if platform.machine()=="arm64" else "macos-x64"; app="MooTool Next Compose.app"; launcher=pathlib.Path("Contents/MacOS/MooTool Next Compose"); app_dir="Contents/app"
elif platform.system()=="Windows" and platform.machine().lower() in ("amd64","x86_64"):
    current_platform="windows-x64"; app="MooTool Next Compose"; launcher=pathlib.Path("MooTool Next Compose.exe"); app_dir="app"
elif platform.system()=="Linux" and platform.machine()=="x86_64":
    current_platform="linux-x64"; app="MooTool Next Compose"; launcher=pathlib.Path("bin/MooTool Next Compose"); app_dir="lib/app"
else: raise RuntimeError("Unsupported native fixture platform")
native_env=launch_environment(current_platform,args.linux_virtual_display,os.environ)
if args.linux_virtual_display:
    print("Native Linux virtual-display fixture renderer:",native_env["SKIKO_RENDER_API"],flush=True)

jdk=pathlib.Path(os.environ["JAVA_HOME"])/"bin"
new_version=re.search(r"(?m)^appVersion=(\d+\.\d+\.\d+)$",(project/"gradle.properties").read_text())[1]
major,minor,patch=map(int,new_version.split("."))
old_version=args.from_version or ("0.99.0" if new_version=="1.0.0" else "0.8.0" if new_version=="0.99.0" else
    f"{major}.{minor}.{patch-1}" if patch else f"{major}.{minor-1}.0" if minor else f"{major-1}.0.0")
if not re.fullmatch(r"\d+\.\d+\.\d+",old_version) or tuple(map(int,old_version.split(".")))>=tuple(map(int,new_version.split("."))):
    raise ValueError("Fixture predecessor must be a valid lower SemVer")
def run(*a): subprocess.run([str(x) for x in a],check=True,timeout=900)
def digest(p,alg):
    h=hashlib.new(alg)
    with p.open('rb') as f:
        for b in iter(lambda:f.read(1024*1024),b''):h.update(b)
    return h.hexdigest()
def prepare_failure(target):
    src=root/'failure-source';src.mkdir(exist_ok=True)
    (src/'MainKt.java').write_text('package com.rememberber.mootool.next.compose; public class MainKt {public static void main(String[] args){System.exit(71);}}')
    run(jdk/'javac','-d',src,src/'MainKt.java')
    appdir=target/app_dir
    jar=next(appdir.glob('composeApp-desktop-*.jar'))
    replacement=jar.with_name('temporary.jar')
    filename='com/rememberber/mootool/next/compose/MainKt.class'
    with zipfile.ZipFile(jar) as inp,zipfile.ZipFile(replacement,'w',compression=zipfile.ZIP_DEFLATED) as out:
        for info in inp.infolist():out.writestr(info,(src/filename).read_bytes() if info.filename==filename else inp.read(info))
    replacement.replace(jar)
    if current_platform.startswith('macos'): run('/usr/bin/codesign','--force','--deep','--sign','-',target)
def case(fail):
    name='rollback' if fail else 'success'
    work=root/name;work.mkdir()
    install=work/'installed';install.mkdir();old=install/app
    copy_app(root/'old'/app,old)
    cand=work/'candidate';cand.mkdir();new=cand/app
    copy_app(root/'candidate'/app,new)
    if fail:prepare_failure(new)
    proof=work/'proof';proof.mkdir()
    archive=proof/f'MooTool-Next-Compose-{new_version}-{current_platform}-update.zip'
    run(sys.executable,project/'scripts/make-update-archive.py',new,current_platform,archive,'--version',new_version)
    lines=['repository=rememberber/MooTool','product=next-compose',f'tag=next-compose-v{new_version}','commit='+'a'*40,'keyId=mootool-next-compose-ota-v1','dataSchema=1','databaseMigration=2']
    for target in ['linux-x64','macos-arm64','macos-x64','windows-x64']:
        filename=f'MooTool-Next-Compose-{new_version}-{target}-update.zip'
        row=[target,filename,str(archive.stat().st_size),digest(archive,'sha256'),digest(archive,'sha512')] if target==current_platform else [target,filename,'1','0'*64,'0'*128]
        lines.append('\t'.join(row))
    manifest=proof/'next-compose-update-manifest.txt';manifest.write_bytes(('\n'.join(lines)+'\n').encode('ascii'))
    run(jdk/'java',fixtures/'FixtureSigner.java','sign',root/'keys',manifest)
    profile=work/'profile';(profile/'config').mkdir(parents=True)
    synthetic={"general":{"autoCheckUpdates":False,"autoDownloadUpdates":False,"trayEnabled":False},"appearance":{"interfaceStyle":"precision","theme":"dark","accentColor":"yellow"},"workspace":{"activeToolId":"mootool"}}
    (profile/'config/settings.json').write_text(json.dumps(synthetic))
    env=native_env.copy()
    log=work/'parent.log';p=None;stage=None
    def stop(pid,start,require_live=False):
        run(jdk/'java',fixtures/'FixtureStop.java',pid,start,old/launcher,
            'require-live' if require_live else 'cleanup')
    try:
        with log.open('wb') as out:
            p=subprocess.Popen([str(old/launcher),'--compose-profile-dir='+str(profile),'--fixture-install='+str(archive)],stdout=out,stderr=subprocess.STDOUT,env=env)
            until=time.monotonic()+180
            while time.monotonic()<until:
                stages=list(install.glob('.next-compose-update-*'))
                if stages:stage=stages[0];break
                if p.poll() is not None:raise RuntimeError('Parent stopped before staging')
                time.sleep(.25)
            if not stage:raise RuntimeError('No private stage')
            outcome=stage/('rolled-back' if fail else 'success');until=time.monotonic()+180
            while time.monotonic()<until and not outcome.exists():
                p.poll()
                if not fail and (stage/'rolled-back').exists():raise RuntimeError('Unexpected rollback')
                helper_log=stage/'update.log'
                if helper_log.is_file() and 'Restart update failed:' in helper_log.read_text(errors='replace'):
                    # An expected rollback writes its receipt before the helper reports failure.
                    # Recheck the outcome to avoid racing that final write.
                    if not outcome.exists():raise RuntimeError('Native helper failed before verified outcome')
                    break
                time.sleep(.25)
            if not outcome.exists():raise RuntimeError('No verified outcome')
            receipt=stage/('rollback-child' if fail else 'ready')
            lines=receipt.read_text().splitlines();i=0 if fail else 1
            pid,start=lines[i:i+2]
            time.sleep(4)
            marker=json.loads((profile/'data/product.json').read_text())
            version=old_version if fail else new_version
            assert marker['appVersion']==version,marker
            verify_preserved_sqlite(profile/'data/mootool-compose.sqlite')
            assert (profile/'data/vaults/quick-note/fixture.md').read_text()=='synthetic restart note retained'
            if not fail:
                assert (stage/'previous'/app).is_dir()
                assert (profile/'update-state/compose-update-version-floor').read_text()==f'next-compose\n{new_version}\n'
            else: assert not (stage/'success').exists()
            stop(pid,start,require_live=True)
            print('ACTUAL Compose native signed',name,'PASS',version,'profile draft, vault, SQLite',flush=True)
    except:
        print(log.read_text(errors='replace')[-6000:])
        if stage:
            for n in ('update.log','candidate.log','rollback.log','launch-services.log'):
                f=stage/n
                if f.exists():print(n,f.read_text(errors='replace')[-6000:])
        raise
    finally:
        original_failure=sys.exc_info()[1]
        try:
            if p is not None:stop_owned_parent(p)
            if stage:
                for n,i in [('ready',1),('rollback-child',0)]:
                    f=stage/n
                    if f.exists():
                        lines=f.read_text().splitlines()
                        if len(lines)>i+1:stop(lines[i],lines[i+1])
        except Exception as cleanup_failure:
            print("Native fixture cleanup failed:",repr(cleanup_failure),flush=True)
            if original_failure is not None:
                raise original_failure from cleanup_failure
            raise
def copy_app(source,dest):
    if current_platform.startswith("macos"):run("/usr/bin/ditto",source,dest)
    else:shutil.copytree(source,dest)

def build_pair():
    source=root/'source'
    # Copy only known build sources, never .git, local caches, existing artifacts or keys.
    source.mkdir()
    for name in ('gradle','composeApp','gradle.properties','build.gradle.kts','settings.gradle.kts','settings-gradle.lockfile','gradlew','gradlew.bat','resources','scripts'):
        src=project/name
        if not src.exists():continue
        if src.is_dir(): shutil.copytree(src,source/name,ignore=shutil.ignore_patterns('build','.gradle','.kotlin','next-compose-update-public-key.txt'))
        else: shutil.copy2(src,source/name)
    (root/'keys').mkdir(mode=0o700)
    run(jdk/'java',fixtures/'FixtureSigner.java','generate',root/'keys')
    resource=source/'composeApp/src/desktopMain/resources/next-compose-update-public-key.txt'
    resource.parent.mkdir(parents=True,exist_ok=True)
    shutil.copy2(root/'keys/public.txt',resource)
    gradle=args.gradle or str(source/('gradlew.bat' if os.name=='nt' else 'gradlew'))
    command=[gradle,'--no-daemon','--console=plain','--max-workers=4']+(['--offline'] if args.offline else [])+[':composeApp:createDistributable']
    def build_version(name):
        subprocess.run(command,cwd=source,check=True,timeout=1200, shell=os.name=="nt" and gradle.lower().endswith(".bat"))
        dest=root/name;dest.mkdir()
        copy_app(source/'composeApp/build/compose/binaries/main/app'/app,dest/app)
    build_version('candidate')
    props=source/'gradle.properties'
    props.write_text(props.read_text().replace(f'appVersion={new_version}',f'appVersion={old_version}'))
    main=source/'composeApp/src/desktopMain/kotlin/com/rememberber/mootool/next/compose/Main.kt'
    hook='                LaunchedEffect(window) {\n'
    original=main.read_text()
    if original.count(hook)!=1:raise RuntimeError("Fixture insertion boundary changed")
    main.write_text(original.replace(hook,hook+(fixtures/'window-hook.txt').read_text()))
    (main.parent/'update').mkdir(exist_ok=True)
    shutil.copy2(fixtures/'FixtureInstall.kt',main.parent/'update/FixtureInstall.kt')
    build_version('old')

completed=False
try:
    build_pair()
    case(False);case(True)
    completed=True
finally:
    # A generated fixture private key never persists in evidence.
    (root/'keys/private.pkcs8').unlink(missing_ok=True)
    print("Fixture logs:",root)
    if completed and args.work_dir is None:
        remove_owned_fixture(root,root_identity)
