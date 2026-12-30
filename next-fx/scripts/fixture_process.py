"""Test-only bounded verification for releasing isolated profile file handles."""
import os
import time

def await_file_release(db):
    # On Windows the kernel/native SQLite/antivirus may release handles after
    # the process exit signal. Verify an actual exclusive open, not merely sleep.
    if os.name != "nt": return
    import ctypes
    from ctypes import wintypes
    kernel=ctypes.WinDLL("kernel32", use_last_error=True)
    create=kernel.CreateFileW
    create.argtypes=[wintypes.LPCWSTR,wintypes.DWORD,wintypes.DWORD,wintypes.LPVOID,wintypes.DWORD,wintypes.DWORD,wintypes.HANDLE]
    create.restype=wintypes.HANDLE
    close=kernel.CloseHandle
    close.argtypes=[wintypes.HANDLE]
    close.restype=wintypes.BOOL
    invalid=ctypes.c_void_p(-1).value
    deadline=time.monotonic()+15
    while True:
        handle=create(str(db),0x80000000,0,None,3,0,None)  # GENERIC_READ, share none, OPEN_EXISTING
        if handle != invalid:
            close(handle)
            return
        error=ctypes.get_last_error()
        if error not in (32,33) or time.monotonic()>=deadline:
            raise OSError(error, "Synthetic profile still has an open database handle")
        time.sleep(.2)
