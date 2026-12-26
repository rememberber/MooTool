import { describe, expect, it, vi } from 'vitest'
import { createProductImportApi } from './productImportApi'

describe('product import API adapter', () => {
  it('keeps Java and Electron imports behind Tauri-owned commands', async () => {
    const preview = { sourceProduct: 'java', sourceDirectory: '/source', totalItems: 3 }
    const result = { preview, backupPath: '/backup', reportPath: '/report' }
    const invoke = vi.fn()
      .mockResolvedValueOnce('/home/example/.MooTool')
      .mockResolvedValueOnce(preview)
      .mockResolvedValueOnce(result)
    const chooseDirectory = vi.fn().mockResolvedValue('/source')
    const api = createProductImportApi(invoke, chooseDirectory)

    await expect(api.getDefaultJavaSourceDirectory()).resolves.toBe('/home/example/.MooTool')
    await expect(api.chooseSourceDirectory('/home/example/.MooTool')).resolves.toBe('/source')
    expect(chooseDirectory).toHaveBeenCalledWith('/home/example/.MooTool')
    await expect(api.preview('java', '/source')).resolves.toEqual(preview)
    await expect(api.run('nextElectron', '/source', 'a'.repeat(64), 'target')).resolves.toEqual(result)

    expect(invoke.mock.calls).toEqual([
      ['get_default_java_import_directory'],
      ['preview_product_import', { sourceProduct: 'java', sourceDirectory: '/source' }],
      ['run_product_import', {
        sourceProduct: 'nextElectron',
        sourceDirectory: '/source',
        expectedFingerprint: 'a'.repeat(64), expectedTarget: 'target'
      }]
    ])
  })

  it('passes the same explicit Electron locations to both scans', async () => {
    const locations = { database: '/data/MooToolNext.db', images: '/data/images', quickNotes: '/notes', jsonVault: '/json' }
    const invoke = vi.fn().mockResolvedValueOnce(locations)
    const api = createProductImportApi(invoke)
    await expect(api.getElectronImportLocations('/profile')).resolves.toEqual(locations)
    await api.preview('nextElectron', '/profile', locations)
    await api.run('nextElectron', '/profile', 'fingerprint', 'target', locations)
    const args = { sourceDirectory: '/profile', sourceProduct: 'nextElectron', electronLocations: locations }
    expect(invoke.mock.calls).toEqual([
      ['get_electron_import_locations', { sourceDirectory: '/profile' }],
      ['preview_product_import', args],
      ['run_product_import', { ...args, expectedFingerprint: 'fingerprint', expectedTarget: 'target' }]
    ])
  })

  it('opens an existing imported document without copying it a second time', async () => {
    const invoke = vi.fn()
    await createProductImportApi(invoke).openFile('json', 'Imported Next Electron-2/example.json', 'target')
    expect(invoke).toHaveBeenCalledWith('open_product_import_file', {
      tool: 'json', relativePath: 'Imported Next Electron-2/example.json', expectedTarget: 'target'
    })
  })

  it('ignores multi-selection results at the directory boundary', async () => {
    const api = createProductImportApi(vi.fn(), vi.fn().mockResolvedValue(['/one', '/two']))
    await expect(api.chooseSourceDirectory()).resolves.toBeNull()
  })
})
