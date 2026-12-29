#!/usr/bin/env python3
"""Validate next-flutter-v{version} against pubspec and release notes."""

from __future__ import annotations

import argparse
import pathlib
import re
import sys


def pubspec_version(root: pathlib.Path) -> str:
    text = (root / "pubspec.yaml").read_text(encoding="utf-8")
    match = re.search(r"^version:\s*([0-9][^\s+]+)", text, re.M)
    if not match:
        raise SystemExit("pubspec.yaml is missing a version")
    return match.group(1)


def pinned_root(root: pathlib.Path) -> str:
    """Dart network trust and the independent Rust helper must agree exactly."""
    dart = (root / 'lib/core/update/signed_update_service.dart').read_text(encoding='utf-8')
    rust = (root / 'native/pdf-helper/src/update_manifest.rs').read_text(encoding='utf-8')
    dart_root = re.findall(r"^const flutterUpdateRootHex\s*=\s*'([0-9a-f]*)';$", dart, re.M)
    rust_root = re.findall(r'^const ROOT_HEX: &str = "([0-9a-f]*)";$', rust, re.M)
    if len(dart_root) != 1 or len(rust_root) != 1 or dart_root[0] != rust_root[0]:
        raise ValueError('Flutter Dart/Rust independent trust roots differ')
    value = dart_root[0]
    if value and (not re.fullmatch(r'[0-9a-f]{64}', value) or value == '00' * 32):
        raise ValueError('Invalid Flutter Ed25519 public trust root')
    return value


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", default=".")
    parser.add_argument("--tag", default="")
    args = parser.parse_args()
    root = pathlib.Path(args.root).resolve()
    version = pubspec_version(root)
    try:
        trust = pinned_root(root)
    except (OSError, ValueError) as error:
        print(f"Invalid independent update configuration: {error}", file=sys.stderr)
        return 1
    if args.tag and not trust:
        print("Formal Flutter release tag requires an independent public trust root", file=sys.stderr)
        return 1
    notes = root / "release-notes" / f"{version}.md"
    if not notes.is_file():
        print(f"missing release notes: {notes}", file=sys.stderr)
        return 1
    heading = notes.read_text(encoding="utf-8").splitlines()[0]
    if version not in heading or "MooTool Next Flutter" not in heading:
        print(f"release notes heading must include product and version: {heading}", file=sys.stderr)
        return 1
    if args.tag:
        expected = f"next-flutter-v{version}"
        if args.tag != expected:
            print(f"tag {args.tag} does not match {expected}", file=sys.stderr)
            return 1
    print(f"ok version={version} notes={notes.name} trust={'configured' if trust else 'disabled'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
