export type VaultTreeExpandMode = 'expandAll' | 'collapseAll'

export function isVaultTreeExpandMode(value: unknown): value is VaultTreeExpandMode {
  return value === 'expandAll' || value === 'collapseAll'
}

export function ancestorDirectoryPaths(relativePath: string): string[] {
  if (!relativePath.includes('/')) return []
  const parts = relativePath.split('/')
  const paths: string[] = []
  for (let index = 1; index < parts.length; index += 1) {
    paths.push(parts.slice(0, index).join('/'))
  }
  return paths
}

// Callers pass the directories matching the query plus the parents of matching
// files. Include each ancestor once, even if a snapshot omits intermediate rows.
export function collectTreeDirectories(paths: Iterable<string>): Set<string> {
  const directories = new Set<string>()
  for (let path of paths) {
    while (path && !directories.has(path)) {
      directories.add(path)
      const slash = path.lastIndexOf('/')
      if (slash < 0) break
      path = path.slice(0, slash)
    }
  }
  return directories
}

export function resolveExpandedPaths(
  directories: Iterable<string>,
  mode: VaultTreeExpandMode,
  selectedPath = ''
): Set<string> {
  if (mode === 'expandAll') return new Set(directories)
  return new Set(selectedPath ? ancestorDirectoryPaths(selectedPath) : [])
}

export function ensureAncestorsExpanded(expanded: ReadonlySet<string>, selectedPath: string): Set<string> {
  if (!selectedPath) return new Set(expanded)
  const next = new Set(expanded)
  for (const path of ancestorDirectoryPaths(selectedPath)) next.add(path)
  return next
}
