import { describe, expect, it } from 'vitest'
import { productToolCatalog, searchTools, toolCatalog, toolDestinations } from './toolCatalog'

describe('Tauri product feature baseline', () => {
  it('ranks exact destinations ahead of partial matches and keeps one entry per tool', () => {
    const search = (query: string) => searchTools(query, tool => tool.title)
    for (const [id, destinations] of Object.entries(toolDestinations)) {
      for (const destination of destinations) {
        const results = search(destination.toLowerCase().replace('-', ' '))
        expect(results[0]).toMatchObject({ id, destination })
        expect(results.filter(result => result.id === id)).toHaveLength(1)
      }
    }
    expect(search('SHA256')[0]).toMatchObject({ id: 'crypto', destination: 'SHA-256' })
    expect(search('sha')[0].destination).toBeUndefined()
    expect(search('ocr')[0].id).toBe('image')
    expect(search('json')[0].id).toBe('json')
  })

  it('freezes 27 product tools independently from engineering labs', () => {
    expect(productToolCatalog).toHaveLength(27)
    expect(new Set(productToolCatalog.map((tool) => tool.id)).size).toBe(27)
    expect(productToolCatalog.every((tool) => !tool.engineeringOnly)).toBe(true)
  })

  it('keeps compatibility labs outside the release feature count', () => {
    expect(toolCatalog.filter((tool) => tool.engineeringOnly).map((tool) => tool.id)).toEqual([
      'editor-lab',
      'webview-lab'
    ])
  })

  it('tracks the currently delivered product tools explicitly', () => {
    expect(productToolCatalog.filter((tool) => tool.ready).map((tool) => tool.id)).toEqual([
      'quick-note',
      'text-diff',
      'reformat',
      'json',
      'runtime',
      'config',
      'protobuf',
      'variables',
      'http',
      'host',
      'network',
      'ua',
      'encode',
      'crypto',
      'regex',
      'cron',
      'qrcode',
      'timestamp',
      'message-board',
      'translation',
      'calculator',
      'color',
      'image',
      'pdf',
      'file-preview',
      'batch-rename',
      'system'
    ])
  })
})
