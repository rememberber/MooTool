#!/usr/bin/env python3
"""Expand only jlink's own relative legal-notice links before native packaging/signing."""
import pathlib, sys, os
root=pathlib.Path(sys.argv[1]).resolve(strict=True)
legal=(root/'legal').resolve(strict=True)
for p in sorted(root.rglob('*')):
    if not p.is_symlink(): continue
    target=p.resolve(strict=True)
    if not p.is_relative_to(legal) or not target.is_relative_to(legal) or not target.is_file():
        raise SystemExit(f'Unexpected runtime symlink: {p}')
    content=target.read_bytes()
    mode=target.stat().st_mode & 0o777
    p.unlink()
    with p.open('xb') as out: out.write(content)
    os.chmod(p, mode)
assert not any(p.is_symlink() for p in root.rglob('*'))
