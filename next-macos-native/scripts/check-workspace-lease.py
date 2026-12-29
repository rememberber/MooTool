#!/usr/bin/env python3
"""Run actual independent Native app instances without foreground activation."""
import fcntl,json,os,pathlib,subprocess,tempfile,sys
binary=pathlib.Path(sys.argv[1]).resolve(strict=True)
with tempfile.TemporaryDirectory(prefix='mootool-native-lease.',dir='/tmp') as tmp:
    parent=pathlib.Path(tmp).resolve();root=parent/'workspace';root.mkdir(mode=0o700)
    (parent/'fixture-marker').write_bytes(b'Native synthetic lease only')
    snapshot={'product':'next-macos-native','schema':1,'selectedTool':'json','recent':[],'pinned':['json','quickNote'],'customGroups':[],'showNavigationSeparators':True,'showRecent':False,'sidebarWidth':215.0,'hideNavigationTitles':False,'hiddenNavigationToolIds':[],'layoutPaneSizes':{},'drafts':{},'documents':[],'history':[]}
    content=json.dumps(snapshot).encode('utf-8')
    (root/'workspace.json').write_bytes(content)
    lock=parent/'.workspace.mootool-native.lock'
    fd=os.open(lock,os.O_CREAT|os.O_EXCL|os.O_RDWR,0o600)
    env=dict(os.environ,MOOTOOL_NATIVE_TEST_DATA=str(root))
    try:
        fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
        result=subprocess.run([str(binary),'--verify-lease-conflict'],env=env,cwd=parent,capture_output=True,text=True,timeout=15,check=False)
        assert result.returncode==0,(result.returncode,result.stderr[-2000:])
        assert 'PASS: real competing AppStore blocked' in result.stdout,result.stdout
        assert (root/'workspace.json').read_bytes()==content
        assert sorted(x.name for x in root.iterdir())==['workspace.json']
        print(result.stdout.strip())
    finally:
        fcntl.flock(fd,fcntl.LOCK_UN);os.close(fd)
    result=subprocess.run([str(binary),'--verify-lease-available'],env=env,cwd=parent,capture_output=True,text=True,timeout=15,check=False)
    assert result.returncode==0,(result.returncode,result.stderr[-2000:])
    assert 'PASS: real AppStore reopened original fixture' in result.stdout,result.stdout
    print(result.stdout.strip())

    (root/'unexported.txt').write_bytes(b'Original retained fixture')
    restore=subprocess.run([str(binary),'--verify-restore-workspace'],env=env,cwd=parent,capture_output=True,text=True,timeout=30,check=False)
    assert restore.returncode==0,(restore.returncode,restore.stderr[-2000:])
    assert 'PASS: real AppStore prepares and atomically commits restored fixture' in restore.stdout,restore.stdout
    old=[item for item in parent.iterdir() if item.is_dir() and '.workspace.restore-' in item.name]
    assert len(old)==1
    assert (old[0]/'unexported.txt').read_bytes()==b'Original retained fixture'
    assert json.loads((old[0]/'workspace.json').read_bytes())['selectedTool']=='json'
    assert json.loads((root/'workspace.json').read_bytes())['selectedTool']=='quickNote'
    reopen=subprocess.run([str(binary),'--verify-restore-reopened'],env=env,cwd=parent,capture_output=True,text=True,timeout=15,check=False)
    assert reopen.returncode==0,(reopen.returncode,reopen.stderr[-2000:])
    assert 'PASS: real fresh AppStore reopens restored document' in reopen.stdout,reopen.stdout
    print(restore.stdout.strip());print(reopen.stdout.strip())
