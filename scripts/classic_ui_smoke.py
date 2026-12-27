#!/usr/bin/env python3
"""Run real Swing UI fixtures using a disposable home for each locale/theme."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--locale", choices=("en", "zh_CN", "ja"), action="append")
    parser.add_argument("--theme", choices=("Flat Light", "Flat Dark"), action="append")
    parser.add_argument("--screenshot", type=Path)
    parser.add_argument("--classpath", type=Path, default=ROOT / "target" / "classic-ui-classpath.txt")
    args = parser.parse_args()
    deps = args.classpath.read_text(encoding="utf-8").strip()
    classpath = os.pathsep.join([str(ROOT / "target/test-classes"), str(ROOT / "target/classes"), deps])
    java_home = os.environ.get("JAVA_HOME")
    java = str(Path(java_home) / "bin" / ("java.exe" if os.name == "nt" else "java")) if java_home else "java"
    # Do not inherit credentials, proxy credentials, or arbitrary JAVA_TOOL_OPTIONS.
    allowed = ("PATH", "SystemRoot", "WINDIR", "COMSPEC", "OS", "DISPLAY",
               "XAUTHORITY", "LANG", "LC_ALL", "LC_CTYPE", "JAVA_HOME")
    base_env = {key: os.environ[key] for key in allowed if key in os.environ}
    for locale in args.locale or ("en", "zh_CN", "ja"):
        for theme in args.theme or ("Flat Light", "Flat Dark"):
            with tempfile.TemporaryDirectory(prefix="mootool-ui-smoke-") as temp:
                home = Path(temp).resolve()
                tmp = home / "tmp"
                tmp.mkdir()
                env = dict(base_env, HOME=str(home), USERPROFILE=str(home),
                           APPDATA=str(home), LOCALAPPDATA=str(home),
                           TMPDIR=str(tmp), TMP=str(tmp), TEMP=str(tmp),
                           MOOTOOL_SMOKE_TOKEN="synthetic-no-secret")
                command = [java, "-Duser.home=" + str(home), "-Djava.io.tmpdir=" + str(tmp),
                           "-Djava.awt.headless=false", "-cp", classpath,
                           "com.luoboduner.moo.tool.ui.startup.ClassicNativeUiSmoke",
                           str(home), locale, theme]
                if args.screenshot:
                    image = args.screenshot.resolve()
                    image.mkdir(parents=True, exist_ok=True)
                    command.append(str(image / f"classic-{locale}-{theme.lower().replace(' ', '-')}.png"))
                result = subprocess.run(command, cwd=home, env=env, text=True, encoding="utf-8",
                                        errors="replace", stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                        timeout=180)
                if result.returncode:
                    print(result.stdout[-12000:])
                    raise SystemExit(f"Classic UI failed for {locale}/{theme}")
                for line in result.stdout.splitlines():
                    if line.startswith(("UI_FIRST_READY_MS=", "UI_READY=", "CLASSIC_UI_OK ")):
                        print(line, flush=True)
                if "CLASSIC_UI_OK " not in result.stdout:
                    raise SystemExit(f"Missing Classic native success marker for {locale}/{theme}")


if __name__ == "__main__":
    main()
