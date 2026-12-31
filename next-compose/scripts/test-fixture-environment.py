#!/usr/bin/env python3
"""Linux virtual display selection and exact direct-child cleanup regressions."""
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time
import unittest

from fixture_environment import launch_environment, stop_owned_parent


class FixtureEnvironmentTest(unittest.TestCase):
    def test_virtual_display_cpu_raster_only_for_explicit_linux_fixture(self):
        inherited={"DISPLAY":":87","XAUTHORITY":"/fixture/.Xauthority","SKIKO_RENDER_API":"OPENGL",
                   "JAVA_TOOL_OPTIONS":"inherited","LD_PRELOAD":"inherited","MOOTOOL_COMPOSE_DATA_DIR":"real-user"}
        env=launch_environment("linux-x64",True,inherited)
        self.assertEqual("SOFTWARE_COMPAT",env["SKIKO_RENDER_API"])
        self.assertEqual(":87",env["DISPLAY"])
        self.assertEqual("/fixture/.Xauthority",env["XAUTHORITY"])
        self.assertNotIn("JAVA_TOOL_OPTIONS",env)
        self.assertNotIn("LD_PRELOAD",env)
        self.assertNotIn("MOOTOOL_COMPOSE_DATA_DIR",env)
        self.assertEqual("OPENGL",inherited["SKIKO_RENDER_API"])
        for platform in ("linux-x64","macos-arm64","windows-x64"):
            self.assertEqual("OPENGL",launch_environment(platform,False,inherited)["SKIKO_RENDER_API"])
        with self.assertRaises(ValueError):launch_environment("linux-x64",True,{})
        with self.assertRaises(ValueError):launch_environment("macos-arm64",True,inherited)

    def test_persistent_child_timeout_is_not_suppressed(self):
        class StuckOwnedChild:
            terminated=0
            killed=0
            def poll(self):return None
            def terminate(self):self.terminated+=1
            def kill(self):self.killed+=1
            def wait(self,timeout):raise subprocess.TimeoutExpired("owned child",timeout)
        child=StuckOwnedChild()
        with self.assertRaises(subprocess.TimeoutExpired):
            stop_owned_parent(child,grace_seconds=.1,force_seconds=.1)
        self.assertEqual(1,child.terminated)
        self.assertEqual(1,child.killed)

    def test_stop_only_own_direct_child(self):
        with tempfile.TemporaryDirectory() as tmp:
            ready=Path(tmp)/"ready"
            # POSIX child deliberately ignores SIGTERM; the bounded direct-child fallback
            # must wait/reap it rather than leaving a wedged test process or killing a tree.
            code=("import pathlib,signal,sys,time;"
                  +("signal.signal(signal.SIGTERM,signal.SIG_IGN);" if os.name!="nt" else "")
                  +"pathlib.Path(sys.argv[1]).write_text('ready');time.sleep(60)")
            child=subprocess.Popen([sys.executable,"-c",code,str(ready)])
            try:
                deadline=time.monotonic()+10
                while not ready.exists() and child.poll() is None and time.monotonic()<deadline:
                    time.sleep(.05)
                self.assertTrue(ready.exists())
                self.assertIsNone(child.poll())
                stop_owned_parent(child,grace_seconds=.2,force_seconds=5)
                self.assertIsNotNone(child.poll())
                if os.name!="nt":
                    self.assertEqual(-signal.SIGKILL,child.returncode)
                # Idempotent after the direct child has been reaped.
                stop_owned_parent(child,grace_seconds=.1,force_seconds=.1)
            finally:
                stop_owned_parent(child,grace_seconds=.2,force_seconds=5)


if __name__=="__main__":unittest.main()
