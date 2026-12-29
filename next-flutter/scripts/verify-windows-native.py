#!/usr/bin/env python3
"""Hosted only: launch exact portable ZIP in an isolated private profile."""
import ctypes,ctypes.wintypes as w,json,os,pathlib,subprocess,sys,tempfile,time,zipfile
if sys.platform!="win32" or os.environ.get("GITHUB_ACTIONS")!="true":
    raise SystemExit("Hosted Windows native acceptance required")
archive=pathlib.Path(sys.argv[1]).resolve(strict=True)
user32=ctypes.windll.user32
callback_type=ctypes.WINFUNCTYPE(w.BOOL,w.HWND,w.LPARAM)
user32.EnumWindows.argtypes=(callback_type,w.LPARAM)
user32.EnumWindows.restype=w.BOOL
user32.GetWindowThreadProcessId.argtypes=(w.HWND,ctypes.POINTER(w.DWORD))
user32.GetWindowThreadProcessId.restype=w.DWORD
user32.IsWindowVisible.argtypes=(w.HWND,)
user32.IsWindowVisible.restype=w.BOOL
user32.GetWindowTextLengthW.argtypes=(w.HWND,)
user32.GetWindowTextLengthW.restype=ctypes.c_int
def visible(pid):
    found=[]
    @callback_type
    def collect(hwnd,_):
        owner=w.DWORD()
        user32.GetWindowThreadProcessId(hwnd,ctypes.byref(owner))
        if owner.value==pid and user32.IsWindowVisible(hwnd) and user32.GetWindowTextLengthW(hwnd)>0:
            found.append(hwnd)
        return True
    user32.EnumWindows(collect,0)
    return bool(found)
with tempfile.TemporaryDirectory(prefix="mootool-flutter-win-") as scratch:
    root=pathlib.Path(scratch);stage=root/"extracted";stage.mkdir()
    with zipfile.ZipFile(archive) as z:
        for n in z.namelist():
            parts=pathlib.PurePosixPath(n).parts
            if not parts or parts[0]!="MooToolNextFlutter" or any(x in ("..",".") for x in parts) or "\\" in n or ":" in n:
                raise SystemExit("Unexpected portable ZIP path")
        assert z.testzip() is None
        z.extractall(stage)
    bundle=stage/"MooToolNextFlutter"
    profile=root/"profile"
    env=dict(os.environ,APPDATA=str(root/"appdata"),LOCALAPPDATA=str(root/"localappdata"))
    for k in list(env):
        if k.startswith("MOOTOOL_FLUTTER_UPDATE_"):env.pop(k,None)
    log=root/"startup.log"
    with log.open("wb") as output:
        process=subprocess.Popen([str(bundle/"MooToolNextFlutter.exe"),"--data-dir="+str(profile)],
            cwd=bundle,env=env,stdout=output,stderr=output)
        try:
            deadline=time.monotonic()+30
            while time.monotonic()<deadline:
                if process.poll() is not None:break
                if visible(process.pid) and (profile/"product.json").is_file():break
                time.sleep(.25)
            assert process.poll() is None and visible(process.pid),"No actual visible Windows native window"
            product=json.loads((profile/"product.json").read_text(encoding="utf-8"))
            assert product["productId"]=="next-flutter"
            time.sleep(2)
            assert process.poll() is None,"Candidate exited after window creation"
            print("PASS: exact extracted portable ZIP launched visible native Windows Flutter app with isolated product profile")
        finally:
            if process.poll() is None:
                process.terminate()
                try:process.wait(timeout=5)
                except subprocess.TimeoutExpired:process.kill();process.wait()
