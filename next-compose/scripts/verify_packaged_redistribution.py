"""Check actual app redistribution files and source→shipped JAR identity, never claim legal certification."""
import hashlib,json,re,subprocess,zipfile
from pathlib import Path
from candidate_installer import app_directory, require, digest

def verify_redistribution(image,platform,inventory,root):
    app=app_directory(image,platform)
    legal=app/"resources/redistribution"
    require(legal.is_dir(),"Missing packaged redistribution directory")
    tracked=root/"resources/common/redistribution"
    for path in tracked.rglob("*"):
        if path.is_file():
            packaged=legal/path.relative_to(tracked)
            require(packaged.is_file() and digest(path)==digest(packaged),"Missing or changed tracked license: "+str(path.relative_to(tracked)))
    records=json.loads((legal/"source-artifacts.json").read_text())
    locked=json.loads(inventory.read_text())["artifacts"]
    expected={(x["id"],x["name"],x["bytes"],x["sha256"]) for x in locked}
    require(len(records)==len(expected) and {(x["id"],x["sourceName"],x["sourceBytes"],x["sourceSha256"]) for x in records}==expected,
            "Packaged source-artifact inventory differs from resolved runtime lock")
    declarations={x["coordinate"]:x for x in json.loads((legal/"runtime-license-declarations.json").read_text())}
    coverage=json.loads((legal/"source-notice-coverage.json").read_text())
    upstream=json.loads((legal/"upstream-source-notices.json").read_text())
    families={x["family"] for x in upstream}
    jar_names={p.name:p for p in app.glob("*.jar")}
    matched=set();rows=[];notice_files=set()
    for rec in records:
        aid=rec["id"];hint=rec["packagedNameHint"];name=hint
        require(aid in declarations and declarations[aid]["declaredLicenses"],"Missing exact dependency license declaration: "+aid)
        if name not in jar_names:
            # Compose preprocesses the current native Skiko runtime to move
            # its platform library outside the JAR. Do not infer matches for
            # unrelated artifacts or waive the bundled license notices.
            require(aid.startswith("org.jetbrains.skiko:skiko-awt-runtime-"+platform+":"),"Missing exact packaged artifact: "+aid)
            prefix=rec["sourceName"][:-4]+"-"
            candidates=[n for n in jar_names if n.startswith(prefix) and re.fullmatch(re.escape(prefix)+r"[a-f0-9]{16,32}\.jar",n)]
            require(len(candidates)==1,"Ambiguous transformed Skiko packaged JAR")
            name=candidates[0]
        require(name not in matched and name in jar_names,"Duplicate or missing packaged JAR")
        matched.add(name)
        if not rec["notices"]:
            require(coverage.get(aid) in families,"No embedded or verified source notice coverage: "+aid)
        packaged=jar_names[name]
        with zipfile.ZipFile(packaged) as jar:
            entries=jar.namelist();require(len(entries)==len(set(entries)),"Duplicate packaged JAR entry")
            if aid.startswith(("org.jetbrains.kotlin:kotlin-stdlib-jdk7:","org.jetbrains.kotlin:kotlin-stdlib-jdk8:","com.google.guava:listenablefuture:")):
                require(all(not n.endswith(".class") or n.endswith("/module-info.class") for n in entries),
                        "Transition compatibility artifact unexpectedly contains executable classes")
            for notice in rec["notices"]:
                sha=notice["sha256"];expected_path="embedded/"+sha+".txt"
                require(re.fullmatch(r"[0-9a-f]{64}",sha) and notice["file"]==expected_path,"Invalid embedded notice manifest")
                notice_files.add(expected_path)
                file=legal/expected_path
                require(file.is_file() and file.stat().st_size==notice["bytes"] and digest(file)==sha,"Generated notice file changed")
                data=jar.read(notice["entry"])
                require(len(data)==notice["bytes"] and hashlib.sha256(data).hexdigest()==sha,
                        "Packaged JAR notice differs from resolved source: "+aid+" "+notice["entry"])
        rows.append({"id":aid,"sourceSha256":rec["sourceSha256"],"packagedName":name,"packagedSha256":digest(packaged),
                     "packagedBytes":packaged.stat().st_size,"noticeCount":len(rec["notices"]),"transformedNativeSkiko":name!=hint})
    remaining=set(jar_names)-matched
    require(len(remaining)==1 and next(iter(remaining)).startswith("composeApp-desktop-"),"Unmapped actual packaged JARs: "+str(remaining))
    helpers=json.loads((legal/"native-helpers.json").read_text())
    require(len(helpers)==5 and {x["entry"] for x in helpers}=={"helpers/protoc-"+p for p in ("osx-x86_64","osx-aarch_64","linux-x86_64","linux-aarch_64","windows-x86_64")},"Missing native protoc artifact inventory")
    with zipfile.ZipFile(jar_names[next(iter(remaining))]) as jar:
        entries={n for n in jar.namelist() if n.startswith("helpers/protoc-") and not n.endswith("/")}
        require(entries=={x["entry"] for x in helpers},"Actual bundled native helpers differ from declared inventory")
        for h in helpers:
            raw=jar.read(h["entry"]); require(len(raw)==h["bytes"] and hashlib.sha256(raw).hexdigest()==h["sha256"],"Native helper changed: "+h["entry"])
    require({p.relative_to(legal).as_posix() for p in (legal/"embedded").glob("*.txt")}==notice_files,"Unmapped embedded notice files")
    for text in upstream:
        path=legal/"upstream"/text["file"]
        require(path.is_file() and digest(path)==text["sha256"],"Upstream license file changed: "+text["file"]+" expected="+text["sha256"]+" actual="+(digest(path) if path.is_file() else "missing"))
    runtime=image/("Contents/runtime/Contents/Home" if platform.startswith("macos") else "runtime" if platform=="windows-x64" else "lib/runtime")
    modules=re.search(r'^MODULES="([^"]+)"', (runtime/"release").read_text(), re.M)
    require(modules is not None,"Missing bundled JDK module identity")
    legal_files=[]
    for module in modules[1].split():
        folder=runtime/"legal"/module
        require((folder/"LICENSE").is_file() and (folder/"ADDITIONAL_LICENSE_INFO").is_file(),"Missing JDK module license: "+module)
        for file in sorted(folder.rglob("*")):
            if file.is_file():legal_files.append({"path":file.relative_to(runtime).as_posix(),"sha256":digest(file)})
    source=json.loads((legal/"jdk-source.json").read_text())
    java=runtime/"bin"/("java.exe" if platform=="windows-x64" else "java")
    version=subprocess.run([str(java),"-version"],capture_output=True,text=True,check=True,timeout=20).stderr
    require(source["semanticVersion"] in version,"Bundled runtime version does not match exact official corresponding-source archive")
    return {"scope":"Verified bundled files and source mapping; no legal certification","mappedArtifacts":rows,
            "embeddedNoticeEntries":sum(x["noticeCount"] for x in rows),"embeddedNoticeFiles":len(notice_files),
            "upstreamNoticeFiles":len(upstream),"nativeProtocHelpers":helpers,"jdkVersion":version.splitlines(),"jdkLegalFiles":legal_files,
            "jdkSource":source,"remainingReleaseReview":True}
