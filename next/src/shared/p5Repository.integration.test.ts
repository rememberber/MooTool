import { mkdtempSync, rmSync } from 'node:fs'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import type { HttpProtectedCodec } from '../../electron/main/httpSecurity'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { P5Repository } from '../../electron/main/p5Repository'
import type { HttpRequestDraft, HttpResponseResult } from './contracts/network'

const temporaryDirectories: string[] = []

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

// Disposable test key; production uses Electron safeStorage and rejects insecure backends.
function testCodec(): HttpProtectedCodec {
  const key = randomBytes(32)
  return {
    available: () => true,
    encrypt: value => {
      const nonce = randomBytes(12), c = createCipheriv('aes-256-gcm', key, nonce)
      return Buffer.concat([nonce, c.update(value, 'utf8'), c.final(), c.getAuthTag()]).toString('base64')
    },
    decrypt: value => {
      const data = Buffer.from(value, 'base64'), d = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12))
      d.setAuthTag(data.subarray(-16))
      return Buffer.concat([d.update(data.subarray(12, -16)), d.final()]).toString('utf8')
    }
  }
}
function repository(): P5Repository {
  const directory = mkdtempSync(join(tmpdir(), 'mootool-p5-'))
  temporaryDirectories.push(directory)
  return new P5Repository(join(directory, 'MooToolNext.db'), testCodec())
}

describe('P5Repository', () => {
  it('encrypts explicitly saved HTTP requests and retains redacted metadata-only history', () => {
    const database = repository()
    const request: HttpRequestDraft = {
      name: 'Example API', folder: 'Dev', method: 'POST', url: 'https://user:SECRET-URL@example.com/api?token=SECRET-QUERY',
      params: [{ id: 'p', name: 'page', value: '1', enabled: true }],
      headers: [{ id: 'h', name: 'Authorization', value: 'Bearer SECRET-HEADER', enabled: true }],
      cookies: [{ id: 'c', name: 'session', value: 'SECRET-COOKIE', enabled: true, domain: '', path: '/', expires: '' }], body: '{"secret":"SECRET-BODY"}', bodyType: 'application/json'
    }
    const response: HttpResponseResult = { requestId: 'one', ok: true, status: 200, statusText: 'OK', url: request.url, durationMs: 17, body: 'SECRET-RESPONSE', headers: 'set-cookie: SECRET-RESPONSEHEADER', cookies: 'SECRET-RESPONSECOOKIE' }
    const saved = database.saveHttpRequest(request, response)
    expect(database.listHttpRequests('Dev')).toEqual([expect.objectContaining({ id: saved.id, folder: 'Dev' })])
    expect(database.listHttpRequests('Example')).toEqual([expect.objectContaining({ id: saved.id, method: 'POST', responseBody: response.body })])

    database.saveHttpRequest({ ...request, id: saved.id, method: 'PUT', body: 'updated' }, { ...response, body: 'updated response' })
    expect(database.listHttpRequests()[0]).toMatchObject({ method: 'PUT', body: 'updated', responseBody: 'updated response' })

    const history = database.saveHttpHistory({ ...request, id: saved.id }, response)
    expect(database.listHttpHistory()).toEqual([expect.objectContaining({ id: history.id, requestIdValue: saved.id, status: '200 OK', costTime: 17, url: 'https://example.com', params: [], headers: [], cookies: [], body: '', responseBody: '', responseHeaders: '', responseCookies: '' })])
    expect(database.listHttpHistory('SECRET')).toEqual([])
    const raw = new DatabaseSync(join(temporaryDirectories.at(-1)!, 'MooToolNext.db'))
    const row = raw.prepare('SELECT * FROM t_msg_http').get()!
    expect(row.url).toBe('')
    expect(row.body).toBe('')
    expect(row.cookies).toBe('[]')
    expect(row.protected_payload).toBeTruthy()
    expect(JSON.stringify(raw.prepare('SELECT * FROM t_http_request_history').all())).not.toContain('SECRET')
    expect(JSON.stringify(row)).not.toContain('SECRET')
    raw.close()
    database.close()
  })

  it('stores write-only environment credentials with encryption and preserves secret updates', () => {
    const db = repository()
    const env = db.saveHttpEnvironment({ name: 'Development', baseUrl: 'http://localhost:1234', variables: { region: 'dev' }, secrets: { TOKEN: 'SYNTHETIC-SECRET' }, removeSecrets: [] })
    expect(env.secretNames).toEqual(['TOKEN'])
    expect(JSON.stringify(env)).not.toContain('SYNTHETIC-SECRET')
    expect(db.listHttpEnvironments()).toEqual([env])
    db.saveHttpEnvironment({ id: env.id, name: 'Staging', baseUrl: 'http://localhost:1234', variables: {}, secrets: { EXTRA: 'ANOTHER-SECRET' }, removeSecrets: [] })
    expect(db.readHttpEnvironment(env.id).secrets).toEqual({ TOKEN: 'SYNTHETIC-SECRET', EXTRA: 'ANOTHER-SECRET' })
    db.saveHttpEnvironment({ id: env.id, name: 'Staging', baseUrl: 'http://localhost:1234', variables: {}, secrets: {}, removeSecrets: ['TOKEN'] })
    expect(db.readHttpEnvironment(env.id).secrets).toEqual({ EXTRA: 'ANOTHER-SECRET' })
    const raw = new DatabaseSync(join(temporaryDirectories.at(-1)!, 'MooToolNext.db'))
    expect(JSON.stringify(raw.prepare('SELECT * FROM t_http_environment').all())).not.toContain('SECRET')
    raw.close(); db.close()
  })

  it('fails closed without secure storage and hides older raw history without mutating it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mootool-p5-locked-')); temporaryDirectories.push(dir)
    const path = join(dir, 'db.sqlite')
    const unavailable = new P5Repository(path)
    expect(() => unavailable.saveHttpEnvironment({ name: 'Dev', baseUrl: 'http://localhost', variables: {}, secrets: { TOKEN: 'SYNTHETIC' }, removeSecrets: [] })).toThrow(/Secure OS storage/)
    expect(() => unavailable.saveHttpRequest({ name: 'x', method: 'GET', url: 'http://localhost', params: [], headers: [], cookies: [], body: '', bodyType: 'text/plain' })).toThrow(/Secure OS storage/)
    const raw = new DatabaseSync(path)
    raw.prepare("INSERT INTO t_http_request_history(title,method,url,headers,body,response_body,status) VALUES(?,?,?,?,?,?,?)").run('OLD SECRET', 'GET', 'https://example.com/path?token=OLD-SECRET', 'Authorization: OLD SECRET', 'OLD SECRET', 'OLD SECRET', '200 OLD SECRET')
    expect(unavailable.listHttpHistory()).toEqual([expect.objectContaining({ title: 'GET', url: 'https://example.com', body: '', responseBody: '', status: '200 OK', legacyUnprotected: true })])
    expect(unavailable.listHttpHistory('OLD SECRET')).toEqual([])
    expect(raw.prepare("SELECT body FROM t_http_request_history").get()?.body).toBe('OLD SECRET')
    raw.close(); unavailable.close()
  })

  it('honors the configured HTTP history limit above 500 without deleting imported legacy rows', () => {
    const db = repository()
    const raw = new DatabaseSync(join(temporaryDirectories.at(-1)!, 'MooToolNext.db'))
    raw.prepare("INSERT INTO t_http_request_history(method,url,status) VALUES(?,?,?)").run('GET', 'https://legacy.example.test/private', '200 OK')
    const template = { method: 'GET' as const, name: 'fixture', url: 'https://generated.example.test/data', params: [], headers: [], cookies: [], body: '', bodyType: 'text/plain' }
    const response = { status: 200, statusText: 'OK', durationMs: 4, body: '', headers: '', cookies: '', requestId: 'test', ok: true, url: template.url }
    for (let index = 0; index < 525; index++) db.saveHttpHistory(template, response, 1000)
    expect(db.listHttpHistory()).toHaveLength(526)
    expect(db.listHttpHistory('legacy.example.test')).toEqual([expect.objectContaining({ url: 'https://legacy.example.test', legacyUnprotected: true })])
    db.saveHttpHistory(template, response, 50)
    expect(db.listHttpHistory()).toHaveLength(51)
    expect(raw.prepare('SELECT COUNT(*) AS total FROM t_http_request_history WHERE summary_only = 0').get()?.total).toBe(1)
    raw.close(); db.close()
  })

  it('persists host profiles, translation words and translation history', () => {
    const database = repository()
    const host = database.saveHost({ name: 'Local', content: '127.0.0.1 localhost\n' })
    expect(database.listHosts()).toEqual([host])
    const updatedHost = database.saveHost({ id: host.id, name: 'Development', content: '127.0.0.1 content-only.local\n' })
    expect(updatedHost).toMatchObject({ name: 'Development' })
    expect(database.listHosts('content-only', true)).toEqual([updatedHost])
    expect(database.listHosts('content-only', false)).toEqual([])
    expect(database.listHosts('develop', false)).toEqual([updatedHost])

    const word = database.saveTranslationWord({ sourceText: 'hello', targetText: '你好', sourceLang: 'en', targetLang: 'zh-CN', remark: 'greeting' })
    expect(database.listTranslationWords('greet')).toEqual([word])
    expect(database.saveTranslationWord({ id: word.id, sourceText: 'hello', targetText: '您好', sourceLang: 'en', targetLang: 'zh-CN', remark: 'formal' })).toMatchObject({ targetText: '您好' })

    const history = database.saveTranslationHistory({ sourceText: 'hello', targetText: '你好', sourceLang: 'en', targetLang: 'zh-CN', translatorType: 'google' })
    expect(database.listTranslationHistory()).toEqual([history])
    database.close()
  })
})
