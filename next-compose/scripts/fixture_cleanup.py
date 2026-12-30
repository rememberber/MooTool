"""Fail-closed cleanup of the uniquely owned native-restart test staging tree."""
import os
from pathlib import Path
import shutil
import stat
import time

IS_WINDOWS = os.name == "nt"
# Only transient file-share/access denials, not arbitrary I/O/corruption failures.
WINDOWS_RETRY_ERRORS = {5, 32, 33}
RETRY_DELAYS = (0, .1, .25, .5, 1, 2, 3, 4, 5)


def _ordinary(info):
    return not stat.S_ISLNK(info.st_mode) and not (
        getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
    )


def capture_root(root):
    root = Path(root)
    info = root.lstat()
    if root != root.resolve(strict=True) or not _ordinary(info) or not stat.S_ISDIR(info.st_mode):
        raise ValueError("Fixture cleanup root must be a canonical ordinary directory")
    if info.st_ino == 0:
        raise ValueError("Fixture cleanup root has no stable file identity")
    return info.st_dev, info.st_ino


def _owned_entry(root, identity, target):
    # Never resolve or chmod a reparse point/symlink, or follow one in an ancestor.
    if capture_root(root) != identity:
        raise RuntimeError("Fixture cleanup root identity changed")
    target = Path(target)
    relative = target.relative_to(root)
    if any(part in (".", "..") for part in relative.parts):
        raise ValueError("Unsafe fixture cleanup path")
    current = root
    info = current.lstat()
    for i, part in enumerate(relative.parts):
        current = current / part
        info = current.lstat()
        if not _ordinary(info):
            raise ValueError("Fixture cleanup path contains a reparse point or symlink")
        if i < len(relative.parts) - 1 and not stat.S_ISDIR(info.st_mode):
            raise ValueError("Invalid fixture cleanup ancestor")
    if not (stat.S_ISREG(info.st_mode) or stat.S_ISDIR(info.st_mode)):
        raise ValueError("Fixture cleanup path is not an ordinary file or directory")
    return info


def _retry_windows_remove(func, target, original, root, identity):
    if (not IS_WINDOWS or not isinstance(original, PermissionError)
            or getattr(original, "winerror", None) not in WINDOWS_RETRY_ERRORS
            or func not in (os.unlink, os.remove, os.rmdir)):
        raise original
    error = original
    for delay in RETRY_DELAYS:
        if delay:
            time.sleep(delay)
        try:
            info = _owned_entry(root, identity, target)
        except FileNotFoundError:
            # A previous retry may have completed; do not touch another path.
            return
        readonly = bool(getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_READONLY)
        try:
            if readonly:
                # A chmod on a hardlink would modify another name's inode.
                if stat.S_ISREG(info.st_mode) and info.st_nlink != 1:
                    raise RuntimeError("Refusing to change attributes of a multiply-linked fixture file") from error
                print("Fixture cleanup: clearing read-only attribute on", Path(target).relative_to(root), flush=True)
                again = _owned_entry(root, identity, target)
                if (again.st_dev, again.st_ino) != (info.st_dev, info.st_ino):
                    raise RuntimeError("Fixture cleanup entry identity changed")
                os.chmod(target, info.st_mode | stat.S_IWRITE)
            elif delay == 0:
                print("Fixture cleanup: access/share denial; bounded retry for",
                      Path(target).relative_to(root), "WinError", getattr(error, "winerror", None), flush=True)
            func(target)
            return
        except FileNotFoundError:
            return
        except PermissionError as exc:
            if getattr(exc, "winerror", None) not in WINDOWS_RETRY_ERRORS:
                raise
            error = exc
    raise error


def remove_owned_fixture(root, identity):
    root = Path(root)
    if capture_root(root) != identity:
        raise RuntimeError("Fixture cleanup root identity changed")

    def onerror(func, path, exc_info):
        _retry_windows_remove(func, path, exc_info[1], root, identity)

    # shutil.rmtree does not follow symlinks or Windows directory junctions.
    # Retry only deletion operations within the exact captured test directory.
    shutil.rmtree(root, onerror=onerror)
    if os.path.lexists(root):
        raise RuntimeError("Fixture cleanup did not remove its owned staging root")
