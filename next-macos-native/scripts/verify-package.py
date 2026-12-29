#!/usr/bin/env python3
"""Verify a built native candidate package in an isolated directory and workspace."""
import argparse
import hashlib
import json
import os
import pathlib
import plistlib
import shutil
import signal
import subprocess
import tempfile
import time

root = pathlib.Path(__file__).resolve().parent.parent
version = (root / 'VERSION').read_text().strip()
parser=argparse.ArgumentParser()
parser.add_argument('--arch',choices=['arm64','x86_64','universal'],default='universal')
args=parser.parse_args()
architectures={'arm64','x86_64'} if args.arch=='universal' else {args.arch}
output = root / 'dist' / args.arch
app = output / 'MooTool Next Native.app'
report = []


def run(args, timeout=60, **kwargs):
    result = subprocess.run([str(a) for a in args], check=False, text=True,
                            capture_output=True, timeout=timeout, **kwargs)
    if result.returncode:
        # Keep exact subordinate diagnostics visible on hosted CI.
        print(result.stdout, end="", flush=True)
        print(result.stderr, end="", flush=True)
        result.check_returncode()
    if result.stdout.strip():
        report.append(result.stdout.strip())
    return result.stdout


info = json.loads((output / 'build-info.json').read_text())
assert info['version'] == version and info['product'] == 'next-macos-native'
assert set(info['architectures']) == architectures
if os.environ.get('GITHUB_SHA'):
    assert info['sourceCommit'] == os.environ['GITHUB_SHA'] and info['sourceClean'] is True
for artifact in info['artifacts']:
    data = (output / artifact['path']).read_bytes()
    assert hashlib.sha256(data).hexdigest() == artifact['sha256']
    if 'bytes' in artifact:
        assert len(data) == artifact['bytes']
with (app / 'Contents/Info.plist').open('rb') as file:
    plist = plistlib.load(file)
assert plist['CFBundleIdentifier'] == 'com.rememberber.mootool.next.macos-native'
assert plist['CFBundleShortVersionString'] == version
for name in ['MooToolNextNative', 'MooToolJSONWorker']:
    executable = app / 'Contents/MacOS' / name
    assert set(run(['lipo', '-archs', executable]).split()) == architectures
    dependencies = run(['otool', '-L', executable])
    for line in dependencies.splitlines()[1:]:
        if 'compatibility version' in line:
            assert not line.strip().startswith('/Users/'), line
dmg=output / f'MooTool-Next-macOS-Native-{version}-mac-{args.arch}.dmg'
run(['hdiutil', 'verify', dmg])
with tempfile.TemporaryDirectory(prefix='mootool-native-independent-') as tmp:
    directory = pathlib.Path(tmp)
    copied = directory / app.name
    mount=directory/'mounted'
    mount.mkdir()
    run(['hdiutil','attach','-readonly','-nobrowse','-mountpoint',mount,dmg])
    try:
        mounted=mount/app.name
        assert mounted.is_dir() and (mount/'Applications').is_symlink()
        shutil.copytree(mounted,copied,symlinks=True)
    finally:
        run(['hdiutil','detach',mount])
    for name in ['MooToolNextNative','MooToolJSONWorker']:
        assert hashlib.sha256((copied/'Contents/MacOS'/name).read_bytes()).digest()==hashlib.sha256((app/'Contents/MacOS'/name).read_bytes()).digest()
    run(['codesign', '--verify', '--deep', '--strict', copied])
    run(['python3', root / 'scripts/verify-dependencies.py', '--app', copied])
    env = dict(os.environ, MOOTOOL_NATIVE_TEST_DATA=str(directory / 'workspace'))
    result = run([copied / 'Contents/MacOS/MooToolNextNative', '--verify-bundle'],
                 cwd=directory, env=env, timeout=150)
    assert 'JSON helper, four formatters, text diff, note quick replacement, attachment backup/restore and image decoding' in result
    assert 'actual Vision OCR, QR and PDF compression helper' in result
    assert 'native SM2 secure random and verified signature' in result
    started = time.monotonic()
    with subprocess.Popen([str(copied / 'Contents/MacOS/MooToolJSONWorker')],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, cwd=directory) as bounded:
        # Keep stdin open without data: only the helper's own timer can stop it.
        try:
            status = bounded.wait(timeout=6)
        except subprocess.TimeoutExpired:
            bounded.kill()
            bounded.wait()
            raise
        assert status == -signal.SIGALRM and time.monotonic() - started < 5.5, status
    report.append('PASS: standalone JSON helper terminates at its own four-second deadline while blocked on input, without a parent watchdog')
report.append('PASS: Candidate app and helper architectures, artifact hashes, DMG integrity, mounted DMG exact independent bundle copy, signatures, embedded parser resources, helper execution and portable image backup/restore')
(root / f'dist/verify-package-{version}-{args.arch}.log').write_text('\n'.join(report) + '\n')
print('\n'.join(report[-2:]))
