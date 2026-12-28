import type { HttpCookieEntry, HttpMethod, HttpRequestDraft, KeyValueEntry } from '@/shared/contracts/network'

export function emptyHttpRequest(name = 'Untitled'): HttpRequestDraft {
  return { name, method: 'GET', url: '', params: [], headers: [], cookies: [], body: '', bodyType: 'application/json' }
}

export function parseCurlCommand(command: string): HttpRequestDraft {
  const tokens = tokenize(command.trim())
  const curlIndex = tokens.findIndex((token) => token === 'curl' || token.endsWith('/curl'))
  if (curlIndex < 0) throw new Error('A curl command is required')
  let method: HttpMethod = 'GET'
  let url = ''
  let body = ''
  let bodyType = 'application/json'
  const headers: KeyValueEntry[] = []
  const cookies: HttpCookieEntry[] = []
  for (let index = curlIndex + 1; index < tokens.length; index += 1) {
    const token = tokens[index]
    const next = tokens[index + 1]
    if (['-X', '--request'].includes(token) && next) { method = next.toUpperCase() as HttpMethod; index += 1; continue }
    if (['-H', '--header'].includes(token) && next) {
      const [name, ...parts] = next.split(':')
      headers.push(entry(name.trim(), parts.join(':').trim()))
      if (name.toLowerCase() === 'content-type') bodyType = parts.join(':').trim()
      index += 1
      continue
    }
    if (['-d', '--data', '--data-raw', '--data-binary', '--data-urlencode'].includes(token) && next) {
      body = next
      if (method === 'GET') method = 'POST'
      index += 1
      continue
    }
    if (['-b', '--cookie'].includes(token) && next) {
      for (const item of next.split(';')) {
        const [name, ...parts] = item.trim().split('=')
        if (name) cookies.push(cookie(name, parts.join('=')))
      }
      index += 1
      continue
    }
    if (token === '--url' && next) { url = next; index += 1; continue }
    if (!token.startsWith('-') && !url) url = token
  }
  if (!url) throw new Error('The curl command has no URL')
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(method)) throw new Error(`Unsupported HTTP method: ${method}`)
  return { ...emptyHttpRequest('Imported cURL'), method, url, headers, cookies, body, bodyType }
}

export function toCurlCommand(request: HttpRequestDraft): string {
  const urlParams = request.params.filter(active).map(item => [item.name, item.value])
  const query = ['GET', 'HEAD', 'OPTIONS'].includes(request.method)
  const url = query && urlParams.length ? appendTemplateQuery(request.url, urlParams) : request.url
  const parts = ['curl', '-X', request.method, shellQuote(url)]
  for (const header of request.headers.filter(active)) parts.push('-H', shellQuote(`${header.name}: ${header.value}`))
  const cookieValue = request.cookies.filter(active).map((item) => `${item.name}=${item.value}`).join('; ')
  if (cookieValue) parts.push('-b', shellQuote(cookieValue))
  if (!query) {
    const body = request.body || (urlParams.length ? new URLSearchParams(urlParams).toString() : '')
    if (body) {
      if (!request.headers.filter(active).some(header => header.name.toLowerCase() === 'content-type')) {
        parts.push('-H', shellQuote(`Content-Type: ${request.body ? request.bodyType || 'text/plain' : 'application/x-www-form-urlencoded'}`))
      }
      parts.push('--data-raw', shellQuote(body))
    }
  }
  return parts.join(' ')
}

/** Never resolve environment references or expose current request values by default. */
export function toRedactedCurlCommand(request: HttpRequestDraft): string {
  const origin = 'https://example.invalid'
  const marker = '[REDACTED]'
  return toCurlCommand({
    ...request,
    url: `${origin}/${marker}`,
    params: request.params.filter(active).map((item, index) => ({ ...item, name: `PARAM_${index + 1}`, value: marker })),
    headers: request.headers.filter(active).map((item, index) => ({ ...item, name: `HEADER_${index + 1}`, value: marker })),
    cookies: request.cookies.filter(active).map((item, index) => ({ ...item, name: `COOKIE_${index + 1}`, value: marker })),
    body: request.body ? marker : ''
  })
}

function appendTemplateQuery(url: string, params: string[][]): string {
  // Preserve the draft's template syntax. Only parameter values are encoded.
  const hashIndex = url.indexOf('#')
  const base = hashIndex >= 0 ? url.slice(0, hashIndex) : url
  const hash = hashIndex >= 0 ? url.slice(hashIndex) : ''
  const raw = params.map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`).join('&')
  return `${base}${base.includes('?') ? '&' : '?'}${raw}${hash}`
}

export function entry(name = '', value = ''): KeyValueEntry {
  return { id: makeId(), name, value, enabled: true }
}

export function cookie(name = '', value = ''): HttpCookieEntry {
  return { ...entry(name, value), domain: '', path: '/', expires: '' }
}

function tokenize(value: string): string[] {
  const tokens: string[] = []
  let token = ''
  let quote: 'single' | 'double' | null = null
  let escaped = false
  for (const character of value) {
    if (escaped) { token += character; escaped = false; continue }
    if (character === '\\' && quote !== 'single') { escaped = true; continue }
    if (character === "'" && quote !== 'double') { quote = quote === 'single' ? null : 'single'; continue }
    if (character === '"' && quote !== 'single') { quote = quote === 'double' ? null : 'double'; continue }
    if (/\s/.test(character) && !quote) {
      if (token) { tokens.push(token); token = '' }
      continue
    }
    token += character
  }
  if (escaped || quote) throw new Error('Unterminated curl argument')
  if (token) tokens.push(token)
  return tokens
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`
}

function active(value: KeyValueEntry): boolean {
  return value.enabled && Boolean(value.name.trim())
}

function makeId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`
}
