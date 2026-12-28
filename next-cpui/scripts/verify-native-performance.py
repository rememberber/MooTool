#!/usr/bin/env python3
"""Opt-in independent synthetic CPUI native process benchmark (macOS)."""
import json, os, pathlib, statistics, subprocess, sys, tempfile, time
root = pathlib.Path(tempfile.mkdtemp(prefix="mootool-cpui-native-perf.", dir="/tmp")).resolve()
(root / "fixture-marker").write_bytes(b"synthetic CPUI benchmark only")
binary = pathlib.Path(sys.argv[1]).resolve()
assert binary.name == "MooToolNextCPUIBench" and (str(binary).startswith("/private/tmp/"))
samples = []
for label, num in [("fresh", i) for i in range(5)] + [("repeat", i) for i in range(5)] + [("large", 0)]:
    profile = root / f"profile-{'fresh-'+str(num) if label=='fresh' else label}"
    profile.mkdir(mode=0o700, exist_ok=True)
    result = profile / "bench-result.json"
    if result.exists(): result.unlink()
    large = label == "large"
    body = "".join(f"Line {i} 中文と日本語 🙂 synthetic\n" for i in range(20_000)) if large else None
    if body is not None: (profile / "quick-note.md").write_text(body, encoding="utf-8")
    env = {**os.environ, "MOOTOOL_CPUI_DATA_DIR": str(profile)}
    start = time.monotonic()
    proc = subprocess.Popen([str(binary), "--isolated-native-benchmark"] + (["--large-note"] if large else []), env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        while not result.exists() and proc.poll() is None and time.monotonic()-start<30: time.sleep(.01)
        assert result.is_file(), f"{label}: no real painted frame (exit {proc.poll()})"
        elapsed = (time.monotonic()-start)*1000
        row = json.loads(result.read_text())
        assert row.pop("pid") == proc.pid and row["data_intact"]
        def measure():
            rss, cpu = subprocess.check_output(["/bin/ps","-p",str(proc.pid),"-o","rss=,pcpu="],text=True).split()
            return float(rss)/1024,float(cpu)
        rss,cpu=measure()
        time.sleep(10 if large else .5)
        idle,idle_cpu=measure()
        if body is not None: assert (profile / "quick-note.md").read_text(encoding="utf-8")==body
        row.update(sample=label,process_to_report_ms=round(elapsed,1),rss_mib=round(rss,1),idle_rss_mib=round(idle,1),idle_cpu_percent=idle_cpu)
        samples.append(row)
        print(json.dumps(row,ensure_ascii=False),flush=True)
        (root/"summary.json").write_text(json.dumps(samples,indent=2)+"\n")
    finally:
        if proc.poll() is None:
            proc.terminate()
            try: proc.wait(timeout=5)
            except subprocess.TimeoutExpired: proc.kill(); proc.wait()
print(f"fixture: {root}")
for label in ("fresh","repeat"):
    group=[r for r in samples if r["sample"]==label]
    print(label, "p50", statistics.median(r["process_to_report_ms"] for r in group), "max", max(r["process_to_report_ms"] for r in group))
