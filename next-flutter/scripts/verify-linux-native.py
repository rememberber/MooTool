#!/usr/bin/env python3
"""Hosted only: launch the actual relocated extracted package with private data."""
import os,pathlib,subprocess,sys,tempfile,time
if os.environ.get('GITHUB_ACTIONS')!='true' or sys.platform!='linux' or not os.environ.get('DISPLAY'):
    raise SystemExit('Hosted Linux Xvfb acceptance required')
binary=pathlib.Path(sys.argv[1]).resolve(strict=True)
with tempfile.TemporaryDirectory(prefix='mootool-flutter-native-') as tmp:
    home=pathlib.Path(tmp)
    env=dict(os.environ,HOME=tmp,XDG_DATA_HOME=str(home/'data'),XDG_CONFIG_HOME=str(home/'config'),
        XDG_CACHE_HOME=str(home/'cache'),XDG_STATE_HOME=str(home/'state'),GDK_BACKEND='x11')
    for name in ('LD_LIBRARY_PATH','LD_PRELOAD','LD_AUDIT','WAYLAND_DISPLAY','DBUS_SESSION_BUS_ADDRESS'):
        env.pop(name,None)
    for leaf in ('data','config','cache','state'):(home/leaf).mkdir(mode=0o700)
    log=home/'native.log'
    with log.open('wb') as output:
        process=subprocess.Popen([str(binary)],cwd=home,env=env,stdout=output,stderr=output)
        try:
            deadline=time.monotonic()+25;visible=False
            while time.monotonic()<deadline:
                if process.poll() is not None:break
                result=subprocess.run(['xdotool','search','--onlyvisible','--pid',str(process.pid)],capture_output=True,text=True,timeout=3)
                if result.returncode==0 and result.stdout.strip():
                    visible=True;break
                time.sleep(.25)
            if not visible:
                output.flush();raise SystemExit('No visible native Flutter window: '+log.read_text(errors='replace')[-4000:])
            time.sleep(2)
            if process.poll() is not None:raise SystemExit('Flutter candidate exited after window creation')
            print('PASS: relocated extracted DEB launched actual visible GTK Flutter window with isolated profile')
        finally:
            if process.poll() is None:
                process.terminate()
                try:process.wait(timeout=5)
                except subprocess.TimeoutExpired:process.kill();process.wait()
