#!/usr/bin/env python3
"""Launch dedicated isolated benchmark app without stealing focus; only its own PID is sampled."""
import ctypes,json,pathlib,subprocess,time,os,sys,signal
root=pathlib.Path(sys.argv[1]).resolve();assert str(root).startswith('/private/tmp/mootool-flutter-editor-scale.')
app=root/'Scale.app';exe=(app/'Contents/MacOS/MooTool Next Flutter').resolve();lib=ctypes.CDLL('/usr/lib/libproc.dylib')
def proc_path(pid):
 b=ctypes.create_string_buffer(4096);n=lib.proc_pidpath(int(pid),b,len(b));return pathlib.Path(os.fsdecode(b.value)).resolve() if n>0 else None
def stop(pid):
 if proc_path(pid)!=exe:return
 os.kill(pid,signal.SIGTERM)
 for _ in range(80):
  if proc_path(pid)!=exe:return
  time.sleep(.05)
 if proc_path(pid)==exe:os.kill(pid,signal.SIGKILL)
rows=[]
for lines,nowrap in [(2000,False),(5000,False),(20000,False),(20000,True)]:
 profile=root/f'p-{lines}-{nowrap}';profile.mkdir(mode=0o700);(profile/'fixture-marker').write_text('synthetic only');(profile/'settings.json').write_text(json.dumps({'autoCheckUpdates':False,'autoDownloadUpdates':False,'trayEnabled':False,'startMaximized':False,'language':'enUS','theme':'dark'}));report=profile/'scale.json';r=None
 try:
  args=['/usr/bin/open','-g','-n',str(app),'--args',f'--data-dir={profile}',f'--lines={lines}']+(['--nowrap'] if nowrap else [])
  subprocess.check_call(args);end=time.monotonic()+100
  while time.monotonic()<end:
   if report.exists():
    try:r=json.loads(report.read_text());break
    except ValueError:pass
   time.sleep(.05)
  if not r:raise RuntimeError('Benchmark timeout')
  assert proc_path(r['pid'])==exe
  print(json.dumps(r,ensure_ascii=False),flush=True);assert r['phase']=='passed',r
  row=dict(r);row.pop('pid');rows.append(row)
  (root/'summary.json').write_text(json.dumps(rows,ensure_ascii=False,indent=2)+'\n')
 finally:
  if r:stop(r['pid'])
  else:
   for l in subprocess.check_output(['/bin/ps','-axo','pid=,comm='],text=True).splitlines():
    f=l.strip().split(maxsplit=1)
    if len(f)==2 and f[0].isdigit() and proc_path(int(f[0]))==exe:stop(int(f[0]))
