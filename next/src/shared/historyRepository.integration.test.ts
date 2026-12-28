import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { HistoryRepository } from '../../electron/main/historyRepository'

const tempDirectories: string[] = []

afterEach(() => {
  for (const directory of tempDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

function createRepository(): HistoryRepository {
  const directory = mkdtempSync(join(tmpdir(), 'mootool-history-'))
  tempDirectories.push(directory)
  return new HistoryRepository(join(directory, 'MooToolNext.db'))
}

describe('HistoryRepository', () => {
  it('saves, searches, deletes, and clears records by function type', () => {
    const repository = createRepository()
    const first = repository.save({ funcType: 'json', summary: 'Format', inputText: '{"a":1}', outputText: '{\n  "a": 1\n}' })
    repository.save({ funcType: 'http', summary: 'Request', inputText: 'GET /', outputText: '200' })

    expect(first?.id).toBeTypeOf('number')
    expect(repository.list({ funcType: 'json' })).toHaveLength(1)
    expect(repository.list({ funcType: 'json', keyword: 'Format' })[0]?.summary).toBe('Format')
    repository.delete(first!.id)
    expect(repository.list({ funcType: 'json' })).toEqual([])
    repository.clear('http')
    expect(repository.list({ funcType: 'http' })).toEqual([])
    repository.close()
  })

  it('restores legacy drafts and keeps current drafts independent from history', () => {
    const repository = createRepository()
    repository.save({ funcType: 'Regex', inputText: 'Java text', outputText: '', extraData: JSON.stringify({ migratedFrom: 't_func_content' }) })
    expect(JSON.parse(repository.getDraft('regex')!)).toEqual({ source: 'Java text' })
    repository.saveDraft('regex', JSON.stringify({ pattern: '', source: '' }))
    repository.clear('Regex')
    expect(JSON.parse(repository.getDraft('regex')!)).toEqual({ pattern: '', source: '' })
    repository.close()
  })

  it('keeps only the latest 200 records per function type', () => {
    const repository = createRepository()
    for (let index = 0; index < 205; index++) {
      repository.save({ funcType: 'json', summary: `Record ${index}`, inputText: String(index), outputText: String(index) })
    }

    const records = repository.list({ funcType: 'json' })
    expect(records).toHaveLength(200)
    expect(records[0]?.summary).toBe('Record 204')
    expect(records.at(-1)?.summary).toBe('Record 5')
    repository.close()
  })
})

describe('privacy-aware history', () => {
  it('does not store sensitive crypto data, including legacy callers using another case', () => {
    const repository = createRepository()
    for (const operation of ['symmetric|encrypt', 'symmetric|decrypt', 'asymmetric|privateDecrypt', 'base|decode', 'random|password', 'random|string', 'digest|text', null]) {
      expect(repository.save({ funcType: 'Crypto', inputText: 'SYNTHETIC_SECRET', outputText: 'SYNTHETIC_SECRET_OUTPUT', extraData: operation })).toBeNull()
    }
    expect(repository.list({ funcType: 'Crypto' })).toEqual([])
    expect(repository.save({ funcType: 'crypto', inputText: '', outputText: 'synthetic-uuid', extraData: 'random|uuid' })).not.toBeNull()
    expect(repository.list({ funcType: 'crypto' })).toHaveLength(1)
    repository.close()
  })

  it('enforces the selected cap only on a new history entry and clears only automatic drafts', () => {
    const repository = createRepository()
    for (let i = 0; i < 5; i++) repository.save({ funcType: 'test', inputText: String(i), outputText: String(i) })
    expect(repository.list({ funcType: 'test' })).toHaveLength(5)
    repository.save({ funcType: 'test', inputText: 'next', outputText: 'next' }, 3)
    expect(repository.list({ funcType: 'test' }).map(row => row.inputText)).toEqual(['next', '4', '3'])
    repository.saveDraft('regex', JSON.stringify({ source: 'SYNTHETIC' }))
    repository.saveDraft('calculator', JSON.stringify({ log: ['1+1'] }))
    repository.saveDraft('unrelated', JSON.stringify({ x: 'keep' }))
    repository.save({ funcType: 'Regex', inputText: 'old synthetic', outputText: '', extraData: 't_func_content' })
    repository.clearDrafts()
    expect(repository.getDraft('regex')).toBeNull()
    expect(repository.getDraft('calculator')).toBeNull()
    expect(repository.getDraft('unrelated')).not.toBeNull()
    expect(repository.list({ funcType: 'test' })).toHaveLength(3)
    repository.close()
  })
})

it('lists legacy crypto history regardless of case without searching its sensitive text or silently trimming it', () => {
  const repository = createRepository()
  const db = new DatabaseSync(join(tempDirectories.at(-1)!, 'MooToolNext.db'))
  db.prepare("INSERT INTO t_func_history (func_type, summary, input_text, output_text, extra_data, create_time) VALUES ('Crypto', 'SECRET_SUMMARY', 'SECRET_INPUT', 'SECRET_OUTPUT', 'SECRET_LEGACY', '2020-01-01')").run()
  db.close()
  expect(repository.list({ funcType: 'crypto' })).toHaveLength(1)
  expect(repository.list({ funcType: 'CRYPTO' })).toHaveLength(1)
  for (const keyword of ['SECRET_SUMMARY', 'SECRET_INPUT', 'SECRET_OUTPUT', 'SECRET_LEGACY']) {
    expect(repository.list({ funcType: 'crypto', keyword })).toEqual([])
  }
  repository.save({ funcType: 'crypto', inputText: '', outputText: 'synthetic-uuid-1', extraData: 'random|uuid' }, 1)
  repository.save({ funcType: 'crypto', inputText: '', outputText: 'synthetic-uuid-2', extraData: 'random|uuid' }, 1)
  expect(repository.list({ funcType: 'crypto' })).toHaveLength(2)
  expect(repository.list({ funcType: 'crypto', keyword: 'synthetic-uuid' }).map(record => record.outputText)).toEqual(['synthetic-uuid-2'])
  repository.clear('crypto')
  expect(repository.list({ funcType: 'Crypto' })).toEqual([])
  repository.close()
})
