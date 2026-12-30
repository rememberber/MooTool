#!/usr/bin/env python3
"""Exercise recovery using the candidate package's own runtime and launcher."""
import argparse, os, pathlib, subprocess, tempfile
from fixture_process import await_file_release

def main():
    p = argparse.ArgumentParser()
    p.add_argument("app", type=pathlib.Path)
    app = p.parse_args().app.resolve()
    if (app / "Contents").is_dir():
        java = app / "Contents/runtime/Contents/Home/bin/java"
        data = app / "Contents/app"
        launcher = app / "Contents/MacOS/MooTool Next FX"
    elif (app / "MooTool Next FX.exe").is_file():
        java = app / "runtime/bin/java.exe"
        data = app / "app"
        launcher = app / "MooTool Next FX.exe"
    else:
        java = app / "lib/runtime/bin/java"
        data = app / "lib/app"
        launcher = app / "bin/MooTool Next FX"
    assert java.is_file() and launcher.is_file() and (data / "mootool-next-fx.jar").is_file()
    cp = os.pathsep.join([str(data / "mootool-next-fx.jar"), str(data / "lib" / "*")])
    source = pathlib.Path(__file__).with_name("P6BackupProbe.java").resolve()
    env = {k:v for k,v in os.environ.items() if k.upper() not in {"JAVA_TOOL_OPTIONS","_JAVA_OPTIONS","JDK_JAVA_OPTIONS","CLASSPATH"}}
    with tempfile.TemporaryDirectory(prefix="mootool-fx-p6-") as root:
        subprocess.run([str(java), "--enable-native-access=ALL-UNNAMED", "-Djava.awt.headless=true", "-cp", cp, str(source), root, str(launcher)], env=env, check=True, timeout=90)
        for db in pathlib.Path(root).rglob("MooToolNextFX.db"):
            await_file_release(db)

if __name__ == "__main__":
    main()
