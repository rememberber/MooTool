#!/usr/bin/env python3
"""Measure ten fresh processes of one exact sealed candidate, no real workspace."""
import argparse
import json
import os
import pathlib
import platform
import selectors
import statistics
import subprocess
import tempfile
import time

parser = argparse.ArgumentParser()
parser.add_argument("app", type=pathlib.Path)
parser.add_argument("--output", required=True, type=pathlib.Path)
args = parser.parse_args()
app = args.app.resolve(strict=True)
executable = app / "Contents/MacOS/MooToolNextNative"
subprocess.run(["codesign","--verify","--deep","--strict",str(app)],check=True)
rows = []
for i in range(10):
    with tempfile.TemporaryDirectory(prefix="mootool-native-startup-") as tmp:
        env = dict(os.environ, MOOTOOL_NATIVE_TEST_DATA=str(pathlib.Path(tmp)/"workspace"))
        start = time.monotonic()
        with subprocess.Popen([str(executable),"--benchmark-startup"],env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=False) as process:
            try:
                with selectors.DefaultSelector() as selector:
                    selector.register(process.stdout,selectors.EVENT_READ)
                    buffer = b""
                    deadline = start + 15
                    while b"NATIVE_FIRST_PAINT\n" not in buffer:
                        left = deadline-time.monotonic()
                        if left <= 0 or not selector.select(left):
                            raise RuntimeError("No real draw marker")
                        data = os.read(process.stdout.fileno(),4096)
                        if not data:
                            raise RuntimeError("Candidate exited before first paint")
                        buffer += data
                seconds = time.monotonic()-start
                time.sleep(2)
                rss, cpu = subprocess.check_output(["ps","-p",str(process.pid),"-o","rss=","-o","%cpu="],text=True).split()
                assert process.wait(timeout=9)==0
                row = dict(run=i+1,firstPaintSeconds=seconds,idleRSSMiB=int(rss)/1024,processCPUPercent=float(cpu))
                rows.append(row)
                print(json.dumps(row),flush=True)
            finally:
                if process.poll() is None:
                    process.kill();process.wait()
result = dict(machine=platform.machine(),os=platform.mac_ver()[0],system=platform.platform(),
              timing="fresh subprocess to actual ordered-window AppKit draw; filesystem cache not flushed; no foreground activation; sampled RSS and process %CPU at +2s; tray omitted for isolation",
              runs=rows,p50=statistics.median(r["firstPaintSeconds"] for r in rows),
              p95=sorted(r["firstPaintSeconds"] for r in rows)[-1],
              medianRSSMiB=statistics.median(r["idleRSSMiB"] for r in rows))
args.output.write_text(json.dumps(result,indent=2)+"\n")
