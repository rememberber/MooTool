import { describe, expect, it } from 'vitest'
import type { VaultFileEntry } from '../../platform/contracts/vault'
import { selectVaultRows, visibleVaultRows } from './jsonVaultList'

function file(relativePath: string, modifiedAt: number): VaultFileEntry {
  return { relativePath, sizeBytes: 10, modifiedAt }
}

describe('JSON Vault list', () => {
  it('lists folders before files and sorts files by name by default', () => {
    const rows = selectVaultRows(
      [file('zeta.json', 1), file('alpha.json', 9)],
      ['middle'],
      '',
      true,
      new Set(),
      'name'
    )
    expect(rows.map((row) => row.kind === 'folder' ? row.path : row.file.relativePath)).toEqual(['middle', 'alpha.json', 'zeta.json'])
  })

  it('sorts sibling files by modification time without moving folders', () => {
    const rows = selectVaultRows(
      [file('zeta.json', 9), file('alpha.json', 1)],
      ['middle'],
      '',
      true,
      new Set(),
      'modified'
    )
    expect(rows.map((row) => row.kind === 'folder' ? row.path : row.file.relativePath)).toEqual(['middle', 'zeta.json', 'alpha.json'])
  })

  it('matches paths without reading content, and uses content matches only when requested', () => {
    const files = [file('notes.json', 1), file('other.json', 1)]
    const content = new Set(['notes.json'])
    expect(selectVaultRows(files, [], 'token', true, content, 'name').map((row) => row.kind === 'file' ? row.file.relativePath : row.path)).toEqual(['notes.json'])
    expect(selectVaultRows(files, [], 'token', false, content, 'name')).toEqual([])
    expect(selectVaultRows(files, [], 'other', false, content, 'name').map((row) => row.kind === 'file' ? row.file.relativePath : row.path)).toEqual(['other.json'])
  })

  it('includes missing ancestor rows and skips whole collapsed branches', () => {
    const rows = selectVaultRows([file('Z/file.json', 1), file('A/B/nested.json', 2), file('root.json', 3)],
      ['D/E'], '', true, new Set(), 'name')
    expect(rows.map(row => [row.name, row.depth])).toEqual([
      ['A', 0], ['B', 1], ['nested.json', 2], ['D', 0], ['E', 1], ['Z', 0], ['file.json', 1], ['root.json', 0]
    ])
    expect(visibleVaultRows(rows, new Set(['A/B', 'Z'])).map(row => row.name))
      .toEqual(['A', 'D', 'Z', 'file.json', 'root.json'])
  })

  it('keeps the source order for ties in Electron modification sorting', () => {
    const rows = selectVaultRows([file('z.json', 4), file('a.json', 4)], [], '', true, new Set(), 'modified')
    expect(rows.map(row => row.name)).toEqual(['z.json', 'a.json'])
  })

  it('keeps ancestor folders when only a nested folder name matches', () => {
    const rows = selectVaultRows([], ['Work', 'Work/API', 'Archive'], 'api', true, new Set(), 'name')
    expect(rows.map((row) => row.kind === 'folder' ? row.path : '')).toEqual(['Work', 'Work/API'])
  })
})
