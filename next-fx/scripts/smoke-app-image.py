#!/usr/bin/env python3
"""Launch only the provided candidate app-image with fresh synthetic data. No installation."""
import argparse
from contextlib import closing
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import time
import xml.etree.ElementTree as ET
from fixture_process import await_file_release

def stop(process):
    if process.poll() is None:
        if os.name == "nt":
            # Popen owns this exact fixture launcher. Windows TerminateProcess only
            # targets that process; terminate its launched child tree as well.
            result = subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"],
                                    capture_output=True, text=True, timeout=20)
            if result.returncode and process.poll() is None:
                raise RuntimeError(f"Owned fixture termination failed: {result.stderr}")
            process.wait(timeout=15)
        else:
            process.terminate()
            try: process.wait(timeout=8)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("app",type=Path)
    args=parser.parse_args()
    app=args.app.resolve()
    exe=app/"Contents/MacOS/MooTool Next FX" if (app/"Contents").is_dir() else app/"MooTool Next FX.exe" if (app/"MooTool Next FX.exe").is_file() else app/"bin/MooTool Next FX"
    assert exe.is_file(), exe
    with tempfile.TemporaryDirectory(prefix="mootool-fx-smoke-") as directory:
        root=Path(directory); profile=root/"profile"; marker=profile/"data/product.json"; db=profile/"data/MooToolNextFX.db"
        with (root/"first.log").open("wb") as log:
            first=subprocess.Popen([str(exe),"--data-root="+str(profile)],stdout=log,stderr=subprocess.STDOUT)
            try:
                deadline=time.monotonic()+30
                while time.monotonic()<deadline and first.poll() is None:
                    if marker.is_file() and db.is_file():break
                    time.sleep(.25)
                assert first.poll() is None and marker.is_file() and db.is_file(),"Candidate did not start"
                time.sleep(2)
                info=json.loads(marker.read_text())
                assert info["productId"]=="next-fx" and info["profile"]=="release" and info["schema"]==4
                version=ET.parse(Path(__file__).resolve().parent.parent/"pom.xml").getroot().findtext("{http://maven.apache.org/POM/4.0.0}version")
                assert info["appVersion"]==version
                with closing(sqlite3.connect(db.resolve().as_uri()+"?mode=ro",uri=True)) as c:
                    assert c.execute("pragma integrity_check").fetchone()==("ok",)
                # The second process must reject the same profile before modifying the DB.
                with (root/"second.log").open("wb") as competing:
                    second=subprocess.Popen([str(exe),"--data-root="+str(profile)],stdout=competing,stderr=subprocess.STDOUT)
                    try:
                        code=second.wait(timeout=15)
                        assert code==3 and "already in use" in (root/"second.log").read_text(errors="replace"),"Competing profile not rejected"
                    finally:stop(second)
                assert first.poll() is None,"Original candidate unexpectedly stopped"
                assert json.loads(marker.read_text())==info
                print("Isolated app-image launch, SQLite integrity and cross-process profile lock PASS")
            except Exception:
                # Synthetic files only; preserve useful diagnostics before TemporaryDirectory cleanup.
                for name in ("first.log", "second.log"):
                    path = root/name
                    if path.is_file():
                        print(f"{name}: {path.read_text(errors='replace')[-8192:]}")
                raise
            finally: stop(first)
        if db.is_file(): await_file_release(db)

if __name__=="__main__":
    main()
