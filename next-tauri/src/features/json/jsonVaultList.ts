import type { VaultFileEntry } from '../../platform/contracts/vault'
import { collectTreeDirectories } from '../../shared/vaultTreeExpand'

export type VaultListSort = 'name' | 'modified'

export type VaultListRow =
  | { kind: 'folder'; path: string; name: string; depth: number }
  | { kind: 'file'; file: VaultFileEntry; name: string; depth: number }

export function selectVaultRows(
  files: VaultFileEntry[],
  directories: string[],
  query: string,
  includeContent: boolean,
  contentMatches: ReadonlySet<string>,
  sort: VaultListSort
): VaultListRow[] {
  const keyword = query.trim().toLocaleLowerCase()
  const visibleFiles = files.filter((file) => {
    if (!keyword) return true
    if (file.relativePath.toLocaleLowerCase().includes(keyword)) return true
    return includeContent && contentMatches.has(file.relativePath)
  })
  const folders = collectVaultFolders(visibleFiles, keyword
    ? directories.filter(path => path.toLocaleLowerCase().includes(keyword))
    : directories)
  // Group once. Walking every file for every expanded directory is quadratic
  // for a Vault with one snippet per folder.
  const byParent = new Map<string, VaultListRow[]>()
  function add(path: string, row: VaultListRow) {
    const parent = parentOf(path)
    const group = byParent.get(parent)
    if (group) group.push(row)
    else byParent.set(parent, [row])
  }
  for (const path of folders) add(path, { kind: 'folder', path, name: leaf(path), depth: 0 })
  for (const file of visibleFiles) add(file.relativePath, { kind: 'file', file, name: leaf(file.relativePath), depth: 0 })
  const rows: VaultListRow[] = []
  function visit(parent: string, depth: number) {
    const children = byParent.get(parent)
    if (!children) return
    children.sort((left, right) => {
      if (left.kind !== right.kind) return left.kind === 'folder' ? -1 : 1
      if (sort === 'modified' && left.kind === 'file' && right.kind === 'file') {
        return right.file.modifiedAt - left.file.modifiedAt
      }
      return left.name.localeCompare(right.name)
    })
    for (const row of children) {
      row.depth = depth
      rows.push(row)
      if (row.kind === 'folder') visit(row.path, depth + 1)
    }
  }
  visit('', 0)
  return rows
}

export function collectVaultFolders(files: VaultFileEntry[], directories: string[]): Set<string> {
  return collectTreeDirectories([...directories, ...files.map(file => parentOf(file.relativePath))])
}

export function visibleVaultRows(rows: VaultListRow[], expanded: ReadonlySet<string>): VaultListRow[] {
  let visibleDepth = 0
  return rows.filter(row => {
    if (row.depth > visibleDepth) return false
    visibleDepth = row.depth + (row.kind === 'folder' && expanded.has(row.path) ? 1 : 0)
    return true
  })
}

function parentOf(path: string): string {
  const slash = path.lastIndexOf('/')
  return slash < 0 ? '' : path.slice(0, slash)
}

function leaf(path: string): string {
  return path.split('/').at(-1) ?? path
}
