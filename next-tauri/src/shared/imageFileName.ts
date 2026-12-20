// Electron limits library names to 160 UTF-16 units. Leave room for
// numbering on filesystems that also cap each component at 255 UTF-8 bytes.
export function imageFileName(stem: string, extension: string, index = 1): string {
  const suffix = (index > 1 ? '-' + index : '') + extension
  const safe = stem.replace(/[^a-zA-Z0-9._\-\u4e00-\u9fff\u3040-\u30ff]/g, '_')
  let bytes = suffix.length
  let length = 0
  for (const char of safe) {
    bytes += char.charCodeAt(0) < 128 ? 1 : 3
    if (bytes > 255 || length + suffix.length >= 160) break
    length++
  }
  return safe.slice(0, length) + suffix
}
