#!/usr/bin/env python3
"""Native synthetic Markdown split preview plus optional 30-minute idle soak."""
import ctypes, pathlib, sys, subprocess, json, time, os, signal, hashlib
app=pathlib.Path(sys.argv[1]).resolve()
assert app.name=='Preview.app' and str(app).startswith('/private/tmp/mootool-flutter-preview-scale.')
root=app.parent/'profile';root.mkdir(mode=0o700)
(root/'fixture-marker').write_text('synthetic preview only')
language=next((a.split('=',1)[1] for a in sys.argv[2:] if a.startswith('--language=')),'enUS')
assert language in ('zhCN','enUS','jaJP')
theme='light' if '--light' in sys.argv else 'dark'
(root/'settings.json').write_text(json.dumps({'autoCheckUpdates':False,'autoDownloadUpdates':False,'trayEnabled':False,'startMaximized':False,'language':language,'theme':theme}))
exe=(app/'Contents/MacOS/MooTool Next Flutter').resolve()
lib=ctypes.CDLL('/usr/lib/libproc.dylib')
def proc_path(pid):
    b=ctypes.create_string_buffer(4096); n=lib.proc_pidpath(pid,b,len(b)); return pathlib.Path(os.fsdecode(b.value)).resolve() if n>0 else None
r=None
try:
    subprocess.check_call(['/usr/bin/open','-g','-n',str(app),'--args',f'--data-dir={root}'])
    deadline=time.monotonic()+60;report=root/'preview-result.json'
    while time.monotonic()<deadline:
        if report.exists():
            try:r=json.loads(report.read_text());break
            except ValueError:pass
        time.sleep(.1)
    assert r and proc_path(r['pid'])==exe, r
    print(json.dumps(r),flush=True);assert r['phase']=='passed',r
    def text_hashes():
        d=json.loads((root/'workspace.json').read_text())
        return {k:hashlib.sha256(d[k]['text'].encode()).hexdigest() for k in ('note','json')}
    expected=text_hashes()
    clean={**r};del clean['pid'];clean['persisted_sha256']=expected;clean['language']=language;clean['theme']=theme
    (root/'summary.json').write_text(json.dumps(clean,indent=2))
    if '--soak' in sys.argv:
        start=time.monotonic();rows=[]
        for minute in range(31):
            if minute:time.sleep(max(0,start+60*minute-time.monotonic()))
            assert proc_path(r['pid'])==exe
            assert text_hashes()==expected, 'Persisted synthetic text changed'
            mem,cpu=subprocess.check_output(['/bin/ps','-p',str(r['pid']),'-o','rss=,pcpu='],text=True).split()
            row={'minute':minute,'elapsed_s':round(time.monotonic()-start,2),'rss_mib':round(float(mem)/1024,2),'cpu_percent':float(cpu),'data_intact':True}
            rows.append(row);print(json.dumps(row),flush=True)
            (root/'soak.json').write_text(json.dumps(rows,indent=2))
        print('PASS 30-minute isolated Markdown split + resident JSON idle soak',flush=True)
finally:
    pids=[r['pid']] if r else [int(row.strip().split(maxsplit=1)[0]) for row in subprocess.check_output(['/bin/ps','-axo','pid=,comm='],text=True).splitlines() if row.strip().split(maxsplit=1)[0].isdigit()]
    for pid in pids:
        if proc_path(pid)!=exe:continue
        os.kill(pid,signal.SIGTERM)
        for _ in range(80):
            if proc_path(pid)!=exe:break
            time.sleep(.05)
        if proc_path(pid)==exe:os.kill(pid,signal.SIGKILL)
