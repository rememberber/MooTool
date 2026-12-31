#!/usr/bin/env python3
"""Verify one staged exact corresponding-source archive; never upload or publish."""
import argparse
import hashlib
import json
import os
import stat
import tarfile
from pathlib import PurePosixPath
from pathlib import Path


def verify(archive, metadata):
    archive = Path(archive)
    if archive.name != metadata['archive'] or archive.is_symlink():
        raise ValueError('Unexpected source archive name or symlink')
    fd = os.open(archive, os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0))
    with os.fdopen(fd, 'rb') as stream:
        before = os.fstat(stream.fileno())
        if not stat.S_ISREG(before.st_mode) or before.st_size != metadata['bytes']:
            raise ValueError('Wrong corresponding-source archive size/type')
        digest = hashlib.sha256(); size = 0
        while block := stream.read(1024 * 1024):
            size += len(block)
            if size > metadata['bytes']:
                raise ValueError('Source archive changed during verification')
            digest.update(block)
        structure = None
        if 'sourceRoot' in metadata:
            if size != metadata['bytes'] or digest.hexdigest() != metadata['sha256']:
                raise ValueError('Wrong corresponding-source digest before archive inspection')
            stream.seek(0)
            root = metadata['sourceRoot']; required = set(metadata['requiredSourceFiles']); found = set(); count = 0
            with tarfile.open(fileobj=stream,mode='r|gz') as source:
                for member in source:
                    count += 1
                    path = PurePosixPath(member.name)
                    if count > metadata['archiveEntries'] or not path.parts or path.parts[0] != root or '..' in path.parts or path.is_absolute():
                        raise ValueError('Unexpected source archive structure')
                    relative = '/'.join(path.parts[1:])
                    if relative in required:
                        if not member.isfile() or member.size <= 0 or relative in found:
                            raise ValueError('Invalid required source member')
                        found.add(relative)
            if count != metadata['archiveEntries'] or found != required:
                raise ValueError('Missing required source archive structure')
            structure = {'root':root,'entries':count,'requiredSourceFiles':sorted(found)}
        after = os.fstat(stream.fileno())
    if (size != metadata['bytes'] or digest.hexdigest() != metadata['sha256'] or
            (before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns) !=
            (after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns)):
        raise ValueError('Wrong corresponding-source digest or changed source')
    return {'name': archive.name, 'bytes': size, 'sha256': digest.hexdigest(),
            'officialAssetId': metadata['officialAssetId'], 'published': False,
            'structure': structure, 'scope': 'Exact official archive bytes; source completeness/legal review remains separate'}


def main():
    parser = argparse.ArgumentParser(__doc__)
    parser.add_argument('archive', type=Path)
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    metadata = json.loads((root/'docs/precision-studio/evidence/p7/jdk-source-delivery-plan.json').read_text())
    pinned = json.loads((root/'resources/common/redistribution/jdk-source.json').read_text())
    if any(metadata[k] != pinned[k] for k in ('archive', 'sha256', 'url', 'semanticVersion', 'sourceCommit', 'buildCommit')):
        raise ValueError('Distribution plan no longer matches bundled source metadata')
    print(json.dumps(verify(args.archive, metadata), indent=2))


if __name__ == '__main__':
    main()
