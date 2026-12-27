#!/usr/bin/env python3
"""Ensure Java Classic packaging produces a valid DMG even if Finder holds the
javapackager customization image open. Build output only; no installation."""
from __future__ import annotations
import argparse
import os
from pathlib import Path
import plistlib
import subprocess
import tempfile

try:
    from .collect_release_assets import parse_project_info
    from .package_classic_update import find_root
except ImportError:
    from collect_release_assets import parse_project_info
    from package_classic_update import find_root


def verify(path: Path) -> bool:
    return path.is_file() and subprocess.run(
        ["/usr/bin/hdiutil", "verify", str(path)], stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL, check=False).returncode == 0


def eject_own_image(path: Path) -> None:
    data = plistlib.loads(subprocess.check_output(["/usr/bin/hdiutil", "info", "-plist"]))
    for image in data.get("images", []):
        source = image.get("image-path")
        if not source or Path(source).resolve() != path.resolve():
            continue
        for entity in image.get("system-entities", []):
            if entity.get("mount-point") and entity.get("dev-entry"):
                # Best effort normal eject of only the image created by javapackager.
                subprocess.run(["/usr/sbin/diskutil", "eject", entity["dev-entry"]], check=False)
                break


def ensure(source: Path, platform: str, project_root: Path, output: Path | None = None) -> Path:
    if platform not in ("mac-apple-silicon", "mac-intel"):
        raise ValueError("Classic DMG is macOS-only")
    version = parse_project_info(project_root / "pom.xml").version
    app = find_root(source, platform)
    target = (output or source) / f"MooTool_{version}.dmg"
    if verify(target):
        print(f"Verified existing DMG: {target}")
        return target
    target.parent.mkdir(parents=True, exist_ok=True)
    intermediate = source / "assets" / target.name
    if intermediate.is_file():
        eject_own_image(intermediate)
    subprocess.run(["/usr/bin/codesign", "--verify", "--deep", "--strict", str(app)], check=True)
    # Construct an independent drag-to-Applications image. No Finder AppleScript or
    # mounting a generic named volume is needed for this fallback.
    with tempfile.TemporaryDirectory(prefix="mootool-classic-dmg-") as temp:
        folder = Path(temp) / "contents"
        folder.mkdir()
        subprocess.run(["/usr/bin/ditto", str(app), str(folder / "MooTool.app")], check=True)
        (folder / "Applications").symlink_to("/Applications", target_is_directory=True)
        candidate = Path(temp) / target.name
        subprocess.run(["/usr/bin/hdiutil", "create", "-srcfolder", str(folder), "-volname",
                        "MooTool", "-format", "UDZO", "-imagekey", "zlib-level=6", str(candidate)], check=True)
        if not verify(candidate):
            raise RuntimeError("Classic fallback DMG checksum failed")
        # Write the finalized image into the packaging directory after validation.
        with tempfile.NamedTemporaryFile(prefix=".classic-dmg-", suffix=".dmg", dir=target.parent,
                                         delete=False) as file:
            partial = Path(file.name)
        try:
            import shutil
            shutil.copyfile(candidate, partial)
            os.replace(partial, target)
        finally:
            partial.unlink(missing_ok=True)
    print(f"Verified fallback DMG: {target}")
    return target


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--source-dir", type=Path, required=True)
    p.add_argument("--platform", choices=("mac-apple-silicon", "mac-intel"), required=True)
    p.add_argument("--project-root", type=Path, default=Path(__file__).resolve().parents[1])
    p.add_argument("--output-dir", type=Path)
    a = p.parse_args()
    ensure(a.source_dir.resolve(), a.platform, a.project_root.resolve(), a.output_dir)


if __name__ == "__main__":
    main()
