import { describe, expect, it } from 'vitest'
import { safeHttpHistoryOrigin, resolveHttpEnvironment } from './httpSecurity'
import { normalizeHttpEnvironment, normalizeHttpSendInput } from './p5Validation'
import type { HttpSendInput } from '../../src/shared/contracts/network'

const env = { baseUrl: 'https://example.test/api', variables: { tenant: 'dev' }, secrets: { TOKEN: 'synthetic-secret' } }
const input: HttpSendInput = {
  requestId: 'fixture1', timeoutMs: 2000, request: {
    method: 'POST', name: 'fixture', url: '{{baseUrl}}/v1', params: [], cookies: [],
    headers: [{ id: 'auth', name: 'Authorization', value: 'Bearer {{secret:TOKEN}}', enabled: true }],
    body: '{"tenant":"{{tenant}}"}', bodyType: 'application/json'
  }
}

describe('HTTP environment templates', () => {
  it('resolves only in main, does not mutate original template, and blocks redirect forwarding', () => {
    const resolved = resolveHttpEnvironment(input, env)
    expect(resolved.request.url).toBe('https://example.test/api/v1')
    expect(resolved.request.body).toBe('{"tenant":"dev"}')
    expect(resolved.request.headers[0].value).toBe('Bearer synthetic-secret')
    expect(resolved.protectRedirect).toBe(true)
    expect(input.request.headers[0].value).toBe('Bearer {{secret:TOKEN}}')
  })

  it('refuses missing credentials, other origins, and credentials embedded in URL/field names', () => {
    expect(() => resolveHttpEnvironment(input)).toThrow(/reference is missing/)
    expect(() => resolveHttpEnvironment({ ...input, request: { ...input.request, url: 'https://other.test' } }, env)).toThrow(/environment origin/)
    expect(() => resolveHttpEnvironment({ ...input, request: { ...input.request, url: 'https://example.test/{{secret:TOKEN}}' } }, env)).toThrow(/not permitted/)
    expect(() => resolveHttpEnvironment({ ...input, request: { ...input.request, headers: [{ ...input.request.headers[0], name: '{{secret:TOKEN}}' }] } }, env)).toThrow(/not permitted/)
  })

  it('validates environment origins and does not allow renderer-set redirect override', () => {
    expect(() => normalizeHttpEnvironment({ name: 'x', baseUrl: 'https://user:secret@host.test', variables: {}, secrets: {} })).toThrow()
    expect(() => normalizeHttpEnvironment({ name: 'x', baseUrl: 'file:///tmp', variables: {}, secrets: {} })).toThrow()
    expect(() => normalizeHttpEnvironment({ name: 'x', baseUrl: 'https://host.test', variables: { baseUrl: 'evil' }, secrets: {} })).toThrow()
    expect(normalizeHttpSendInput({ ...input, privateMode: true, protectRedirect: true }).protectRedirect).toBeUndefined()
    expect(normalizeHttpSendInput({ ...input, privateMode: true }).privateMode).toBe(true)
  })

  it('keeps only non-secret URL origin in history', () => {
    expect(safeHttpHistoryOrigin('https://user:token@example.test:443/path?key=secret#hidden')).toBe('https://example.test')
    expect(safeHttpHistoryOrigin('')).toBe('')
  })
})

describe('HTTP redirect protection', () => {
  it('does not forward manually entered custom headers or POST data to a different origin', async () => {
    const { createServer } = await import('node:http')
    const { NetworkService } = await import('./networkService')
    let forwarded = 0
    const other = createServer((_req, res) => { forwarded++; res.end('unexpected') })
    const source = createServer((_req, res) => { res.writeHead(307, { Location: `http://127.0.0.1:${(other.address() as { port: number }).port}/redirected` }); res.end('redirect') })
    try {
      await Promise.all([source,other].map(s => new Promise<void>(resolve => s.listen(0, '127.0.0.1', resolve))))
      const url = `http://127.0.0.1:${(source.address() as { port: number }).port}/test`
      const request = { ...input.request, url, headers: [{ id: 'auth', name: 'X-Session', value: 'SYNTHETIC', enabled: true }], body: 'SYNTHETIC' }
      const service = new NetworkService()
      // Even when called below the resolver, the service must never auto-forward.
      const response = await service.sendHttp({ ...input, request, protectRedirect: false }, { enabled: false, host: '', port: '', username: '', password: '' })
      expect(response.status).toBe(307)
      expect(forwarded).toBe(0)
    } finally {
      source.closeAllConnections(); other.closeAllConnections()
      await Promise.all([source,other].map(s => new Promise<void>(resolve => s.close(() => resolve()))))
    }
  })
})
