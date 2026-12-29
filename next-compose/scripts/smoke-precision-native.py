#!/usr/bin/env python3
"""Run only an already-built macOS candidate, each route with fresh synthetic settings."""
import argparse
import json
import os
from pathlib import Path
import plistlib
import sqlite3
import subprocess
import tempfile
import time


def verify_route(app, version, route, output, window_helper=None):
    root = Path(tempfile.mkdtemp(prefix=f"compose-precision-{route}-", dir=output))
    home = root / "home"
    home.mkdir()
    profile = root / "profile"
    (profile / "config").mkdir(parents=True)
    settings = {
        "schemaVersion": 1,
        "general": {"language": "zh-CN", "autoCheckUpdates": False, "autoDownloadUpdates": False, "trayEnabled": False, "legacyMigrationHintDismissed": True},
        "appearance": {"interfaceStyle": "precision", "accentColor": "yellow", "theme": "dark"},
        "workspace": {"activeToolId": route, "windowWidth": 1280, "windowHeight": 790},
    }
    (profile / "config/settings.json").write_text(json.dumps(settings), encoding="utf-8")
    exe = app / "Contents/MacOS/MooTool Next Compose"
    env = dict(os.environ, MOOTOOL_COMPOSE_DATA_DIR=str(profile), JAVA_TOOL_OPTIONS="-Duser.home=" + str(home))
    log = root / "launch.log"
    with log.open("wb") as stream:
        process = subprocess.Popen([str(exe)], env=env, stdout=stream, stderr=subprocess.STDOUT)
        try:
            marker = profile / "data/product.json"
            db = profile / "data/mootool-compose.sqlite"
            deadline = time.monotonic() + 40
            while process.poll() is None and not (marker.exists() and db.exists()) and time.monotonic() < deadline:
                time.sleep(.25)
            if process.poll() is not None or not marker.exists() or not db.exists():
                raise RuntimeError("Candidate did not start: " + log.read_text(errors="replace")[-2000:])
            time.sleep(3)
            record = json.loads(marker.read_text(encoding="utf-8"))
            assert record == {"productId": "next-compose", "schemaVersion": 1, "appVersion": version}
            with sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True) as connection:
                assert connection.execute("pragma integrity_check").fetchone() == ("ok",)
            message = log.read_text(errors="replace")
            assert process.poll() is None and "Exception in thread" not in message and "LocalInteropContainer not provided" not in message, message[-2000:]
            print(f"{route}: actual native launch, product marker and SQLite integrity PASS ({root})", flush=True)
            if window_helper is not None:
                window = subprocess.check_output([str(window_helper), str(process.pid)], text=True).strip()
                assert window.isdigit(), f"No owned native window for {route}"
                screenshot = output / f"dark-native-{route}.png"
                subprocess.run(["/usr/sbin/screencapture", "-x", "-l", window, str(screenshot)], check=True, timeout=10)
                assert screenshot.is_file()
                print(f"Captured owned native window {screenshot}", flush=True)
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("app", type=Path)
    parser.add_argument("--output", type=Path, default=Path(tempfile.gettempdir()))
    parser.add_argument("--window-helper", type=Path, help="Optional trusted local executable that returns only this launched PID window ID")
    args = parser.parse_args()
    app = args.app.resolve()
    with (app / "Contents/Info.plist").open("rb") as f:
        assert plistlib.load(f)["CFBundleIdentifier"] == "com.rememberber.mootool.next.compose"
    project = Path(__file__).resolve().parent.parent
    version = next(line.split("=",1)[1].strip() for line in (project / "gradle.properties").read_text().splitlines() if line.startswith("appVersion="))
    args.output.mkdir(parents=True, exist_ok=True)
    for route in ("mootool", "json", "quickNote"):
        verify_route(app, version, route, args.output, args.window_helper)


if __name__ == "__main__":
    main()
