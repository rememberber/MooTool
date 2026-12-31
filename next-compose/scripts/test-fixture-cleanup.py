#!/usr/bin/env python3
"""Exercise owned-tree cleanup, including a real readonly native file on Windows."""
import os
from pathlib import Path
import stat
import tempfile
import types
import unittest
from unittest.mock import patch

import fixture_cleanup as cleanup


def denial(winerror=5):
    error = PermissionError("synthetic Windows share/access denial")
    error.winerror = winerror
    return error


class FixtureCleanupTest(unittest.TestCase):
    def test_real_owned_readonly_tree(self):
        with tempfile.TemporaryDirectory() as parent:
            root = Path(parent).resolve() / "fixture"
            app = root / "candidate" / "MooTool Next Compose"
            app.mkdir(parents=True)
            exe = app / "MooTool Next Compose.exe"
            exe.write_bytes(b"synthetic readonly launcher")
            identity = cleanup.capture_root(root)
            os.chmod(exe, stat.S_IREAD)
            if os.name == "nt":
                self.assertTrue(exe.lstat().st_file_attributes & stat.FILE_ATTRIBUTE_READONLY)
            cleanup.remove_owned_fixture(root, identity)
            self.assertFalse(root.exists())

    @unittest.skipUnless(os.name == "nt", "Windows-only sharing violation")
    def test_real_windows_share_lock_released_during_bounded_retry(self):
        # Hold only this synthetic test file, never inspect or close another process's handles.
        import ctypes
        from ctypes import wintypes
        import threading
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.CreateFileW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD,
                                      wintypes.LPVOID, wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE]
        kernel.CreateFileW.restype = wintypes.HANDLE
        kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        kernel.CloseHandle.restype = wintypes.BOOL
        with tempfile.TemporaryDirectory() as parent:
            root = Path(parent).resolve() / "fixture"; root.mkdir()
            exe = root / "launcher.exe"; exe.write_bytes(b"synthetic share-locked launcher")
            handle = kernel.CreateFileW(str(exe), 0x80000000, 0, None, 3, 0x80, None)
            self.assertNotEqual(ctypes.c_void_p(-1).value, handle, ctypes.get_last_error())
            self.assertIsNotNone(handle)
            # Prove this handle really denies deletion before testing bounded recovery.
            try:
                with self.assertRaises(PermissionError): os.unlink(exe)
            except BaseException:
                kernel.CloseHandle(handle)
                raise
            released = threading.Event()
            def release():
                if kernel.CloseHandle(handle):
                    released.set()
            timer = threading.Timer(.3, release)
            timer.start()
            try:
                cleanup.remove_owned_fixture(root, cleanup.capture_root(root))
            finally:
                timer.join(timeout=5)
            self.assertTrue(released.is_set())
            self.assertFalse(root.exists())

    def test_transient_and_persistent_denial(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            target = root / "launcher.exe"
            target.write_bytes(b"fixture")
            identity = cleanup.capture_root(root)
            real_unlink = os.unlink
            calls = []
            def transient(path):
                calls.append(path)
                if len(calls) == 1:
                    raise denial(32)
                real_unlink(path)
            with patch.object(cleanup, "IS_WINDOWS", True), patch.object(cleanup, "RETRY_DELAYS", (0, 0)), patch.object(cleanup.os, "unlink", transient):
                cleanup._retry_windows_remove(transient, target, denial(), root, identity)
            self.assertEqual(2, len(calls))
            self.assertFalse(target.exists())

            target.write_bytes(b"locked")
            def persistent(path):
                raise denial(33)
            with patch.object(cleanup, "IS_WINDOWS", True), patch.object(cleanup, "RETRY_DELAYS", (0, 0)), patch.object(cleanup.os, "unlink", persistent):
                with self.assertRaises(PermissionError):
                    cleanup._retry_windows_remove(persistent, target, denial(), root, identity)
            self.assertEqual(b"locked", target.read_bytes())

    def test_readonly_repair_and_outside_or_changed_identity_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            parent = Path(tmp).resolve()
            root = parent / "fixture"; root.mkdir()
            target = root / "launcher.exe"; target.write_bytes(b"fixture")
            outside = parent / "outside.exe"; outside.write_bytes(b"outside")
            identity = cleanup.capture_root(root)
            real_info = target.lstat()
            fake_readonly = types.SimpleNamespace(st_file_attributes=stat.FILE_ATTRIBUTE_READONLY, st_mode=real_info.st_mode, st_nlink=1, st_dev=real_info.st_dev, st_ino=real_info.st_ino)
            with patch.object(cleanup, "IS_WINDOWS", True), patch.object(cleanup, "RETRY_DELAYS", (0,)), patch.object(cleanup, "_owned_entry", return_value=fake_readonly), patch.object(cleanup.os, "chmod") as chmod:
                cleanup._retry_windows_remove(os.unlink, target, denial(), root, identity)
                chmod.assert_called_once_with(target, real_info.st_mode | stat.S_IWRITE)
            self.assertFalse(target.exists())
            with patch.object(cleanup, "IS_WINDOWS", True):
                with self.assertRaises(ValueError):
                    cleanup._retry_windows_remove(os.unlink, outside, denial(), root, identity)
            self.assertEqual(b"outside", outside.read_bytes())
            with self.assertRaises(RuntimeError):
                cleanup.remove_owned_fixture(root, (identity[0], identity[1]+1))
            self.assertTrue(root.exists())

    @unittest.skipIf(os.name == "nt", "Windows symlink permissions vary; real readonly cleanup covered above")
    def test_symlink_never_repaired(self):
        with tempfile.TemporaryDirectory() as tmp:
            parent = Path(tmp).resolve()
            root = parent / "fixture"; root.mkdir()
            outside = parent / "outside"; outside.write_bytes(b"outside")
            link = root / "launcher.exe"; link.symlink_to(outside)
            identity = cleanup.capture_root(root)
            with patch.object(cleanup, "IS_WINDOWS", True):
                with self.assertRaises(ValueError):
                    cleanup._retry_windows_remove(os.unlink, link, denial(), root, identity)
            self.assertEqual(b"outside", outside.read_bytes())


if __name__ == "__main__":
    unittest.main()
