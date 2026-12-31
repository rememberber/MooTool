#!/usr/bin/env python3
"""Regressions for actual SQLite handle lifetime and exact native fixture child shutdown."""
from contextlib import closing
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

from fixture_cleanup import capture_root, remove_owned_fixture
import fixture_profile

class FixtureProfileTest(unittest.TestCase):
    def validate_and_remove(self, preserved):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp).resolve()/"fixture"; root.mkdir()
            database=root/"mootool-compose.sqlite"
            with closing(sqlite3.connect(database)) as conn:
                with closing(conn.cursor()) as cursor:
                    cursor.execute("create table tool_sessions(tool_id text primary key, state_json text)")
                    cursor.execute("insert into tool_sessions values (?,?)",
                                   ("p6-fixture", '{"draft":"signed restart retained"}' if preserved else '{"draft":"wrong"}'))
                conn.commit()
            opened=[]
            original=sqlite3.connect
            def connect(*args,**kwargs):
                self.assertTrue(kwargs.get("uri"))
                self.assertTrue(args[0].endswith("?mode=ro"))
                actual=original(*args,**kwargs)
                opened.append(actual)
                return actual
            # Retain Python references deliberately; GC must not be needed to close the database.
            with patch.object(fixture_profile.sqlite3,"connect",side_effect=connect):
                if preserved:
                    fixture_profile.verify_preserved_sqlite(database)
                else:
                    with self.assertRaises(AssertionError):
                        fixture_profile.verify_preserved_sqlite(database)
            self.assertEqual(1,len(opened))
            with self.assertRaises(sqlite3.ProgrammingError):
                opened[0].execute("select 1")
            # Windows must delete even with the Python Connection object still strongly referenced.
            remove_owned_fixture(root,capture_root(root))
            self.assertFalse(root.exists())

    def test_verified_readonly_connection_closed_and_deleted(self):
        self.validate_and_remove(True)

    def test_assertion_failure_also_closes_connection_and_deletes(self):
        self.validate_and_remove(False)

    @unittest.skipUnless(os.environ.get("JAVA_HOME"),"JDK required for real process identity regression")
    def test_only_authenticated_disposable_process_is_stopped(self):
        java=(Path(os.environ["JAVA_HOME"])/"bin"/("java.exe" if os.name=="nt" else "java")).resolve(strict=True)
        javac=(java.parent/("javac.exe" if os.name=="nt" else "javac")).resolve(strict=True)
        stopper=Path(__file__).resolve().parent/"fixtures/signed-restart/FixtureStop.java"
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp).resolve()
            source=root/"FixtureWait.java"
            source.write_text("""class FixtureWait {
                public static void main(String[] args)throws Exception {
                    var p=ProcessHandle.current();
                    System.out.println(p.pid()+" "+p.info().startInstant().orElseThrow());
                    System.out.flush();
                    Thread.sleep(120000);
                }
            }""",encoding="utf-8")
            log=root/"child.log"
            with log.open("wb") as out:
                child=subprocess.Popen([str(java),str(source)],stdout=out,stderr=subprocess.STDOUT)
            try:
                deadline=time.monotonic()+20
                while time.monotonic()<deadline and not log.read_text().strip() and child.poll() is None:
                    time.sleep(.1)
                pid,start=log.read_text().strip().split()
                self.assertEqual(child.pid,int(pid))
                def stop(receipt_start, launcher, mode):
                    return subprocess.run([str(java),str(stopper),pid,receipt_start,str(launcher),mode],
                                          capture_output=True,text=True,timeout=35)
                # A mismatched receipt/path cannot terminate a live process.
                bad=stop("2000-01-01T00:00:00Z",java,"require-live")
                self.assertNotEqual(0,bad.returncode)
                self.assertIsNone(child.poll())
                bad=stop(start,javac,"require-live")
                self.assertNotEqual(0,bad.returncode)
                self.assertIsNone(child.poll())
                # Reap this test-owned child promptly while the separate stopper verifies
                # exit. On POSIX an exited but unreaped child can otherwise appear as a zombie.
                reaper=threading.Thread(target=child.wait,daemon=True)
                reaper.start()
                ok=stop(start,java,"require-live")
                self.assertEqual(0,ok.returncode,ok.stderr)
                self.assertIn("Verified fixture child exited:",ok.stdout)
                reaper.join(timeout=10)
                self.assertFalse(reaper.is_alive())
                self.assertEqual(0,stop(start,java,"cleanup").returncode)
            finally:
                if child.poll() is None:
                    child.terminate()
                    try:child.wait(timeout=5)
                    except subprocess.TimeoutExpired:child.kill();child.wait(timeout=5)

if __name__=="__main__": unittest.main()
