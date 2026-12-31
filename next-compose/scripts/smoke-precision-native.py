#!/usr/bin/env python3
"""Run only an already-built macOS candidate, each route with fresh synthetic settings."""
import argparse
from contextlib import closing
import json
import os
from pathlib import Path
import plistlib
import sqlite3
import subprocess
import tempfile
import time
from fixture_environment import stop_owned_parent


def verify_route(app, version, route, output, window_helper=None, screenshot_enabled=True):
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
        started=time.monotonic()
        process = subprocess.Popen([str(exe),"--compose-profile-dir="+str(profile)], env=env, stdout=stream, stderr=subprocess.STDOUT)
        try:
            marker = profile / "data/product.json"
            db = profile / "data/mootool-compose.sqlite"
            deadline = time.monotonic() + 40
            while process.poll() is None and not (marker.exists() and db.exists()) and time.monotonic() < deadline:
                time.sleep(.25)
            if process.poll() is not None or not marker.exists() or not db.exists():
                raise RuntimeError("Candidate did not start: " + log.read_text(errors="replace")[-2000:])
            marker_ms=(time.monotonic()-started)*1000
            window=None
            window_ms=None
            if window_helper is not None:
                while process.poll() is None and time.monotonic()<deadline:
                    found=subprocess.run([str(window_helper),str(process.pid)],capture_output=True,text=True,timeout=5)
                    if found.returncode==0 and found.stdout.strip().isdigit():
                        window=found.stdout.strip();window_ms=(time.monotonic()-started)*1000;break
                    time.sleep(.1)
                assert window is not None, f"No owned visible native window for {route}"
            time.sleep(3)
            record = json.loads(marker.read_text(encoding="utf-8"))
            assert record == {"productId": "next-compose", "schemaVersion": 1, "appVersion": version}
            with closing(sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True)) as connection:
                with closing(connection.cursor()) as cursor:
                    assert cursor.execute("pragma integrity_check").fetchone() == ("ok",)
            message = log.read_text(errors="replace")
            assert process.poll() is None and "Exception in thread" not in message and "LocalInteropContainer not provided" not in message, message[-2000:]
            rss_kib=int(subprocess.check_output(["/bin/ps","-o","rss=","-p",str(process.pid)],text=True).strip())
            evidence={"route":route,"version":version,"markerMs":round(marker_ms,2),"visibleWindowMs":round(window_ms,2) if window_ms is not None else None,
                      "rssKiB":rss_kib,"sqliteIntegrity":True,"productMarkerVerified":True,"visibleWindowVerified":window is not None}
            print(json.dumps(evidence,separators=(",",":")),flush=True)
            if window is not None and screenshot_enabled:
                screenshot = output / f"dark-native-{route}.png"
                subprocess.run(["/usr/sbin/screencapture", "-x", "-l", window, str(screenshot)], check=True, timeout=10)
                assert screenshot.is_file()
                print(f"Captured owned native window {screenshot}", flush=True)
            return evidence
        finally:
            stop_owned_parent(process)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("app", type=Path)
    parser.add_argument("--output", type=Path, default=Path(tempfile.gettempdir()))
    parser.add_argument("--window-helper", type=Path, help="Optional trusted local executable that returns only this launched PID window ID")
    parser.add_argument("--no-screenshot",action="store_true",help="Measure visible window without screen capture")
    parser.add_argument("--report",type=Path,help="Compact startup/visible-window/RSS report")
    args = parser.parse_args()
    app = args.app.resolve()
    with (app / "Contents/Info.plist").open("rb") as f:
        assert plistlib.load(f)["CFBundleIdentifier"] == "com.rememberber.mootool.next.compose"
    project = Path(__file__).resolve().parent.parent
    version = next(line.split("=",1)[1].strip() for line in (project / "gradle.properties").read_text().splitlines() if line.startswith("appVersion="))
    args.output.mkdir(parents=True, exist_ok=True)
    records=[verify_route(app,version,route,args.output,args.window_helper,not args.no_screenshot) for route in ("mootool","json","quickNote")]
    if args.report:
        args.report.parent.mkdir(parents=True,exist_ok=True)
        args.report.write_text(json.dumps({"version":version,"platform":"macos-arm64","routes":records},indent=2)+"\n")


if __name__ == "__main__":
    main()
