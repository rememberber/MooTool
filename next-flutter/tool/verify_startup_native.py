#!/usr/bin/env python3
"""Local-only Apple Silicon/Intel benchmark of the dedicated isolated Flutter target.

Five fresh profiles and five second/repeat launches of one saved profile; OS
filesystem and executable caches are not flushed. No user screen recording.
"""
import ctypes
import json
import math
import os
import pathlib
import re
import signal
import statistics
import subprocess
import sys
import time

root = pathlib.Path(sys.argv[1]).resolve()
assert str(root).startswith('/private/tmp/mootool-flutter-startup.')
app = root/'Benchmark.app'
exe = (app/'Contents/MacOS/MooTool Next Flutter').resolve()
assert exe.is_file()
libproc=ctypes.CDLL('/usr/lib/libproc.dylib')
def proc_path(pid):
    buf=ctypes.create_string_buffer(4096)
    n=libproc.proc_pidpath(int(pid),buf,len(buf))
    return pathlib.Path(os.fsdecode(buf.value)).resolve() if n>0 else None

def stop(pid):
    if proc_path(pid)!=exe: return
    os.kill(pid,signal.SIGTERM)
    for _ in range(60):
        if proc_path(pid)!=exe:return
        time.sleep(.05)
    if proc_path(pid)==exe: os.kill(pid,signal.SIGKILL)

def create_profile(profile):
    profile.mkdir(mode=0o700)
    (profile/'fixture-marker').write_text('synthetic benchmark only')
    (profile/'settings.json').write_text(json.dumps({'autoCheckUpdates':False,'autoDownloadUpdates':False,'trayEnabled':False,'startMaximized':False,'language':'enUS','theme':'dark'}))

rows=[]
for index in range(10):
    kind='fresh' if index<5 else 'repeat'
    profile=root/(f'fresh-{index+1}' if kind=='fresh' else 'fresh-5')
    if kind=='fresh':create_profile(profile)
    report=profile/'ready.json'
    report.unlink(missing_ok=True)
    started=time.monotonic_ns()
    subprocess.check_call(['/usr/bin/open','-g','-n',str(app),'--args',f'--data-dir={profile}'])
    result=None
    end=time.monotonic()+20
    try:
        while time.monotonic()<end:
            if report.exists():
                try: result=json.loads(report.read_text());break
                except (OSError,ValueError):pass
            time.sleep(.01)
        if not result: raise RuntimeError(f'{kind} launch {index} did not report actual first workbench window')
        elapsed=(time.monotonic_ns()-started)/1e6
        pid=int(result['pid']);assert proc_path(pid)==exe
        time.sleep(.75)
        rss=float(subprocess.check_output(['/bin/ps','-o','rss=','-p',str(pid)],text=True).strip())/1024
        # CPU over a one-second idle interval; sample only this exact fixture PID.
        top=subprocess.check_output(['/usr/bin/top','-l','2','-s','1','-pid',str(pid),'-stats','pid,cpu'],text=True)
        cpus=re.findall(r'^\s*'+str(pid)+r'\s+([\d.]+)',top,re.M)
        cpu=float(cpus[-1]) if cpus else None
        row=dict(kind=kind,launch=index+1,externalReadyMs=round(elapsed,1),dartPaintMs=round(result['dartPaintUs']/1000,1),nativeVisibleMs=round(result['nativeVisibleUs']/1000,1),rssMiB=round(rss,1),idleCpuPercent=cpu)
        rows.append(row);print(json.dumps(row),flush=True)
    finally:
        if result: stop(int(result['pid']))
        else:
            for line in subprocess.check_output(['/bin/ps','-axo','pid=,comm='],text=True).splitlines():
                fields=line.strip().split(maxsplit=1)
                if len(fields)==2 and fields[0].isdigit() and proc_path(int(fields[0]))==exe: stop(int(fields[0]))
    time.sleep(.15)
summary={}
for kind in ('fresh','repeat'):
    values=[r['externalReadyMs'] for r in rows if r['kind']==kind]
    summary[kind]={'n':len(values),'p50Ms':statistics.median(values),'p95Ms':sorted(values)[math.ceil(.95*len(values))-1]}
summary['all']={'rssMiBMedian':statistics.median(r['rssMiB'] for r in rows),'idleCpuMedian':statistics.median(r['idleCpuPercent'] for r in rows if r['idleCpuPercent'] is not None)}
(root/'benchmark.json').write_text(json.dumps({'rows':rows,'summary':summary},indent=2)+'\n')
print(json.dumps(summary),flush=True)
