import type { HttpRequestDraft, HttpSendInput } from '../../src/shared/contracts/network'

export type HttpProtectedCodec = {
  available(): boolean
  encrypt(value: string): string
  decrypt(value: string): string
}

export type HttpEnvironmentData = {
  baseUrl: string
  variables: Record<string, string>
  secrets: Record<string, string>
}

const template = /\{\{\s*(secret:)?([A-Za-z_][A-Za-z0-9_.-]{0,63})\s*\}\}/g

/** Do not retain paths, userinfo, fragments or query values in automatic history. */
export function safeHttpHistoryOrigin(value: string): string {
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `http://${value}`)
    return ['http:', 'https:'].includes(url.protocol) ? url.origin : ''
  } catch { return '' }
}

/** Resolve templates only in the trusted main process. A stored credential may reach
 * its configured origin, never another host via a templated URL or redirect. */
export function resolveHttpEnvironment(input: HttpSendInput, environment?: HttpEnvironmentData): HttpSendInput {
  let credentialUsed = false
  function replace(value: string, allowCredential = true): string {
    if (!environment && !/\{\{\s*(?:secret:|baseUrl\s*\}\})/.test(value)) return value
    return value.replace(template, (_match, secret: string | undefined, key: string) => {
      if (secret && !allowCredential) throw new Error('Credential references are not permitted in URL or field names')
      if (secret) credentialUsed = true
      const source = secret ? environment?.secrets : environment?.variables
      const resolved = !secret && key === 'baseUrl' ? environment?.baseUrl : source && Object.hasOwn(source, key) ? source[key] : undefined
      if (resolved == null) throw new Error('An HTTP environment reference is missing')
      return resolved
    })
  }
  const request: HttpRequestDraft = {
    ...input.request,
    url: replace(input.request.url, false),
    params: input.request.params.map(param => param.enabled ? { ...param, name: replace(param.name, false), value: replace(param.value) } : param),
    headers: input.request.headers.map(header => header.enabled ? { ...header, name: replace(header.name, false), value: replace(header.value) } : header),
    cookies: input.request.cookies.map(cookie => cookie.enabled ? { ...cookie, name: replace(cookie.name, false), value: replace(cookie.value) } : cookie),
    body: replace(input.request.body)
  }
  let url: URL
  try { url = new URL(/^https?:\/\//i.test(request.url) ? request.url : `http://${request.url}`) } catch { throw new Error('Invalid HTTP request URL') }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Unsupported HTTP protocol')
  if (credentialUsed && (!environment || url.origin !== new URL(environment.baseUrl).origin)) throw new Error('Stored credentials may only be sent to their environment origin')
  return { ...input, request, protectRedirect: true }
}
