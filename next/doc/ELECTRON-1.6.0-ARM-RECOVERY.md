# Electron 1.6.0 release recovery

The 1.6.0 release tag remains `next-electron-v1.6.0`, peeled commit
`c1bca311370e7685b6438ab07f51e490027d54c4`. The unrelated held 1.5.2 tag was
not moved, rerun or published.

The official GitHub tag workflow run 52260759737 completed the preparation,
Windows x64, Linux x64 and Intel macOS jobs successfully in attempt 3.
Its Apple Silicon job 161642644250 was canceled before runner assignment
(runner ID 0, no steps), as in attempts 1 and 2.

The repository's maintainer approved a one-release Apple Silicon recovery on
2026-12-28. The original source and original public trust anchor were used.

## Local ARM candidate

- Fresh detached worktree at the exact release tag; clean tracked source before
  and after building. macOS 27.3 arm64, Node 24.21.0, npm 11.19.0.
- `npm ci`; required public trust anchor; 17 MCP/AI tests; production build;
  21 native product regression tests.
- `electron-builder --mac dmg --arm64 --publish never`, ad-hoc code signature;
  packaged AI test (1/1), offline OCR tests (5/5).
- Original tag staging scripts and `--require-key` OTA identity verification;
  `codesign --verify --deep --strict`, Apple Silicon architecture validation,
  `hdiutil verify` and ZIP integrity verified.
- Existing independent Ed25519 public key SPKI SHA-256:
  `4cb31c37592501c95de710a888f0112f742f9145e905e16c8c4a62ca6d32f40f`.
  No private key left the existing GitHub Actions signing environment.

ARM artifact hashes:

| Asset | SHA-256 |
| --- | --- |
| DMG | `68e8f5caed432ca464972a3d0ba383d713b419ae39126297ab51003e828611de` |
| DMG blockmap | `2f09cc415b6ce99f6f34df3ca92376cacf3e81b9cb751242de1b04d47584cc33` |
| ZIP | `cf5b57625026554d3d2178d36d75b7172024f0d6967ce39c323a6bba87f9c90f` |

## Release gates

This one-release-only workflow is restricted to the official repository and
master. It requires the exact draft asset IDs, sizes and hashes, original
successful job IDs, fixed CI archive IDs and SHA-256 digests, and a flat,
exact 17-file unsigned inventory. It downloads and validates before using
the existing tag-era signing and publication scripts. All eight installer
identities are signed; all 19 public attachments must match the local validated
bytes before the release is made public. A partially uploaded draft may be
resumed only when every existing file matches the validated bytes. There is no
clobber, no alternate signing key, no relaxed trust and no tag mutation.
The rolling discovery manifest only advances after public signed verification.
