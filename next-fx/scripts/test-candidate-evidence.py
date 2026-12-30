#!/usr/bin/env python3
import importlib.util,json,pathlib,tempfile
spec=importlib.util.spec_from_file_location("evidence",pathlib.Path(__file__).with_name("candidate-evidence.py"))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
commit="a"*40;v="1.0.0";platform="linux-x64";runner="ubuntu-latest";name=f"next-fx-media-{runner}-{commit}"
with tempfile.TemporaryDirectory() as td:
    d=pathlib.Path(td);media=d/"media";media.mkdir()
    files=[]
    for ext in ("-update.zip",".tar.gz"):
        f=media/("MooTool-Next-FX-1.0.0-linux-x64"+ext);f.write_bytes(b"synthetic media"+ext.encode());a,b=m.hashes(f)
        files.append({"name":f.name,"bytes":f.stat().st_size,"sha256":a,"sha512":b})
    p={"product":"next-fx","commit":commit,"version":v,"platform":platform,"files":files}
    (media/"candidate-provenance.json").write_text(json.dumps(p));report=d/"report.json"
    (d/"surefire-reports").mkdir()
    (d/"surefire-reports/TEST-fixture.xml").write_text('<testsuite tests="1" failures="0" errors="0" skipped="0"/>')
    (d/"packaged-p5-workers.txt").write_text("private staging cleanup PASS")
    (d/"packaged-p6-backup.txt").write_text("source writable PASS")
    (d/"packaged-p7-restart.txt").write_text("Actual native signed fixture success PASS\nActual native signed fixture rollback PASS")
    (d/"runtime-inventory.json").write_text(json.dumps([{"sha256":"c"*64,"size":1}]))
    (d/"source-commit.txt").write_text(commit)
    def create():m.create(media,report,runner,9,"b"*64,11,1,commit,m.REPO,"Linux","X64")
    create();r=json.loads(report.read_text())
    run={"id":11,"run_attempt":1,"head_sha":commit,"status":"completed","conclusion":"failure","repository":{"full_name":m.REPO},"path":m.WORKFLOW}
    steps=[{"name":x,"conclusion":"success"} for x in ("Build verified candidate install and update media","Upload exact candidate install and update media (not a release)","Verify compact candidate evidence","Upload candidate evidence (not a release)")]
    jobs=[{"name":"JavaFX checks (ubuntu-latest)","status":"completed","conclusion":"success","steps":steps}]
    arts=[{"id":9,"name":name,"expired":False,"digest":"sha256:"+"b"*64}]
    assert m.validate(r,run,jobs,arts,commit,v,runner)==p
    def reject(call):
        try:call()
        except ValueError:return
        raise AssertionError("Expected rejection")
    reject(lambda:m.validate(r,run,jobs,[dict(arts[0],digest="sha256:"+"c"*64)],commit,v,runner))
    reject(lambda:m.validate(r,run,[dict(jobs[0],conclusion="failure")],arts,commit,v,runner))
    reject(lambda:m.validate(r,dict(run,head_sha="c"*40),jobs,arts,commit,v,runner))
    reject(lambda:m.validate(dict(r,runAttempt=2),run,jobs,arts,commit,v,runner))
    reject(lambda:m.validate(r,run,jobs,[dict(arts[0],expired=True)],commit,v,runner))
    reject(lambda:m.validate(r,run,jobs,arts,commit,"1.0.1",runner))
    reject(lambda:m.validate(dict(r,runnerArch="ARM64"),run,jobs,arts,commit,v,runner))
    reject(lambda:m.validate(dict(r,testRecords={"tests":1,"skipped":1,"failures":0,"errors":0}),run,jobs,arts,commit,v,runner))
    f=media/files[0]["name"];f.write_bytes(b"x"*f.stat().st_size);reject(create)
print("Compact evidence: valid exact source and trusted job; altered bytes, digest, run, version, failed job and expired artifact rejected.")
