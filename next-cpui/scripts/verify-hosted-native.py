#!/usr/bin/env python3
"""Run CI-only isolated native host checks; never launch an installed user app.
The benchmark proves a real CPUI paint; default-package smoke proves the
shipped executable launches and stays alive. These are hosted, not physical
keyboard, IME, native file-dialog, sleep/wake or screen-reader tests.
"""
import hashlib
import json
import os
import pathlib
import platform
import re
import subprocess
import sys
import tempfile
import time

local_fallback = sys.argv[3:] == ["--local-arm-fallback"]
local_candidate = sys.argv[3:] == ["--local-arm-candidate"]
if local_fallback or local_candidate:
    assert sys.platform == "darwin" and platform.machine() == "arm64", "Local ARM validation requires genuine Apple Silicon"
elif os.environ.get("GITHUB_ACTIONS") != "true" or len(sys.argv)!=3:
    raise SystemExit("Hosted runner or explicit local ARM candidate/fallback only")
binary = pathlib.Path(sys.argv[1]).resolve(strict=True)
mode = sys.argv[2]
assert mode in {"benchmark", "package"}
# Close the process log before removing the temporary directory, especially on Windows.
with tempfile.TemporaryDirectory(prefix="mootool-cpui-native-perf.", dir="/tmp" if sys.platform=="darwin" else None) as temp_root:
    root = pathlib.Path(temp_root).resolve()
    (root / "fixture-marker").write_bytes(b"synthetic CPUI benchmark only")
    profile = root / "profile-hosted"
    profile.mkdir(mode=0o700)
    body = "".join(f"Line {i} 中文と日本語 🙂 synthetic\n" for i in range(20_000)).encode("utf-8")
    note = profile / "quick-note.md"
    note.write_bytes(body)
    (profile / "settings.json").write_text(json.dumps({
        "schema_version": 1, "language": "english", "mode": "dark",
        "auto_check_updates": False, "silent_download_updates": False,
    }), encoding="utf-8")
    env = {**os.environ, "MOOTOOL_CPUI_DATA_DIR": str(profile)}
    args = [str(binary)] + (["--isolated-native-benchmark", "--large-note"]
                            if mode == "benchmark" else ["--tool=note", "--preview-size=820x580"])
    log = root / "process.log"
    start = time.monotonic()
    with log.open("wb") as output:
        proc = subprocess.Popen(args, env=env, stdout=output, stderr=output)
        try:
            if mode == "benchmark":
                report = profile / "bench-result.json"
                while not report.exists() and proc.poll() is None and time.monotonic() - start < 45:
                    time.sleep(.05)
                assert report.is_file(), f"No painted frame; process exit {proc.poll()}"
                row = json.loads(report.read_text(encoding="utf-8"))
                assert row.pop("pid") == proc.pid
                version=re.search(r'^version = "([0-9.]+)"', pathlib.Path("Cargo.toml").read_text(encoding="utf-8"), re.M).group(1)
                assert row["version"] == version and row["note_lines"] == 20_000
                assert row["note_bytes"] == len(body) and row["data_intact"]
                assert row["note_paint_ms"] is not None
            else:
                time.sleep(5)
                assert proc.poll() is None, f"Packaged application exited early: {proc.poll()}"
                row = {"packaged_process_survived_seconds": round(time.monotonic()-start,2)}
            assert note.read_bytes() == body
            row.update(mode=mode, platform=sys.platform, execution="local-arm-fallback" if local_fallback else "local-arm-candidate" if local_candidate else "hosted-ci", original_sha256=hashlib.sha256(body).hexdigest(),
                       synthetic_note_intact=True)
            print(json.dumps(row), flush=True)
            out = pathlib.Path("dist/candidate")
            out.mkdir(parents=True, exist_ok=True)
            (out / f"{'local-arm-candidate' if local_candidate else 'local-arm' if local_fallback else 'hosted'}-{mode}.json").write_text(json.dumps(row,indent=2)+"\n", encoding="utf-8")
        except BaseException:
            print(log.read_bytes()[-4096:].decode("utf-8", errors="replace"), file=sys.stderr)
            raise
        finally:
            if proc.poll() is None:
                proc.terminate()
                try: proc.wait(timeout=5)
                except subprocess.TimeoutExpired: proc.kill(); proc.wait()
