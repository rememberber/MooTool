import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { STATUS_CODES } from 'node:http'
import { safeHttpHistoryOrigin, type HttpEnvironmentData, type HttpProtectedCodec } from './httpSecurity'
import type {
  HttpCookieEntry,
  HttpEnvironment,
  SaveHttpEnvironmentInput,
  HttpRequestDraft,
  HttpRequestHistory,
  HttpResponseResult,
  KeyValueEntry,
  SaveTranslationHistoryInput,
  SaveTranslationWordInput,
  SavedHttpRequest,
  TranslationHistory,
  TranslationWord
} from '../../src/shared/contracts/network'
import { normalizeTranslationLanguagePair } from '../../src/shared/contracts/network'
import type { HostProfile, SaveHostProfileInput } from '../../src/shared/contracts/system'

export class P5Repository {
  private readonly database: DatabaseSync

  constructor(databasePath: string, private readonly httpCodec?: HttpProtectedCodec) {
    mkdirSync(dirname(databasePath), { recursive: true })
    this.database = new DatabaseSync(databasePath)
    this.database.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 3000;
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS t_msg_http (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        msg_name TEXT UNIQUE,
        method TEXT,
        url TEXT,
        params TEXT,
        headers TEXT,
        cookies TEXT,
        body TEXT,
        body_type TEXT,
        create_time TEXT,
        modified_time TEXT,
        response_body TEXT,
        response_headers TEXT,
        response_cookies TEXT
      );
      CREATE TABLE IF NOT EXISTS t_http_request_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id INTEGER,
        title TEXT,
        method TEXT,
        url TEXT,
        params TEXT,
        headers TEXT,
        cookies TEXT,
        body TEXT,
        body_type TEXT,
        response_body TEXT,
        response_headers TEXT,
        response_cookies TEXT,
        status TEXT,
        cost_time INTEGER,
        create_time TEXT,
        modified_time TEXT
      );
      CREATE INDEX IF NOT EXISTS t_http_history_create_time_index
        ON t_http_request_history (create_time DESC);
      CREATE TABLE IF NOT EXISTS t_http_environment (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        encrypted_payload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS t_host (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT UNIQUE,
        content TEXT,
        create_time TEXT,
        modified_time TEXT
      );
      CREATE TABLE IF NOT EXISTS t_translation_word (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source_text TEXT NOT NULL,
        target_text TEXT,
        source_lang TEXT,
        target_lang TEXT,
        remark TEXT,
        create_time TEXT,
        modified_time TEXT
      );
      CREATE INDEX IF NOT EXISTS t_translation_word_modified_time_index
        ON t_translation_word (modified_time DESC);
      CREATE TABLE IF NOT EXISTS t_translation_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source_text TEXT NOT NULL,
        target_text TEXT,
        source_lang TEXT,
        target_lang TEXT,
        translator_type TEXT,
        create_time TEXT
      );
      CREATE INDEX IF NOT EXISTS t_translation_history_create_time_index
        ON t_translation_history (create_time DESC);
    `)
    // Additive migration: leave legacy plaintext rows untouched until the owner re-saves or deletes them.
    this.ensureColumn('t_msg_http', 'folder', "TEXT NOT NULL DEFAULT ''")
    this.ensureColumn('t_msg_http', 'protected_payload', 'TEXT')
    this.ensureColumn('t_http_request_history', 'summary_only', 'INTEGER NOT NULL DEFAULT 0')
  }

  private ensureColumn(table: string, name: string, definition: string): void {
    const columns = this.database.prepare(`PRAGMA table_info(${table})`).all()
    if (!columns.some(column => column.name === name)) this.database.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`)
  }

  private encodeHttp(value: unknown): string {
    if (!this.httpCodec?.available()) throw new Error('Secure OS storage is unavailable. Install or unlock an OS keychain before saving HTTP requests or environments.')
    try { return this.httpCodec.encrypt(JSON.stringify(value)) }
    catch { throw new Error('Could not protect HTTP data with the OS keychain') }
  }

  private decodeHttp<T>(value: unknown): T {
    if (!this.httpCodec?.available()) throw new Error('Secure OS storage is unavailable')
    try { return JSON.parse(this.httpCodec.decrypt(String(value))) as T }
    catch { throw new Error('Protected HTTP data cannot be opened on this profile') }
  }

  private readHttpRequest(row: Record<string, unknown>): SavedHttpRequest {
    const record = mapHttpRequest(row)
    if (!row.protected_payload) return { ...record, legacyUnprotected: true }
    try {
      const protectedFields = this.decodeHttp<Pick<SavedHttpRequest, 'url' | 'params' | 'headers' | 'cookies' | 'body' | 'responseBody' | 'responseHeaders' | 'responseCookies'>>(row.protected_payload)
      return { ...record, ...protectedFields }
    } catch {
      return { ...record, locked: true }
    }
  }

  listHttpRequests(keyword = ''): SavedHttpRequest[] {
    const rows = keyword.trim()
      ? this.database.prepare('SELECT * FROM t_msg_http WHERE msg_name LIKE ? OR folder LIKE ? ORDER BY modified_time DESC, id DESC').all(`%${keyword.trim()}%`, `%${keyword.trim()}%`)
      : this.database.prepare('SELECT * FROM t_msg_http ORDER BY modified_time DESC, id DESC').all()
    return rows.map(row => this.readHttpRequest(row))
  }

  saveHttpRequest(request: HttpRequestDraft, response?: HttpResponseResult): SavedHttpRequest {
    const now = sqliteDate()
    const existing = request.id
      ? this.database.prepare('SELECT id, create_time, protected_payload FROM t_msg_http WHERE id = ?').get(request.id)
      : this.database.prepare('SELECT id, create_time, protected_payload FROM t_msg_http WHERE msg_name = ?').get(request.name)
    if (existing && !request.id) throw new Error("An HTTP request with this name already exists. Choose another name or open that request before editing.")
    if (request.id && !existing) throw new Error("HTTP request no longer exists")
    // Refuse to replace a protected row whose original key is unavailable.
    if (existing?.protected_payload) this.decodeHttp(existing.protected_payload)
    const encrypted = this.encodeHttp({
      url: request.url, params: request.params, headers: request.headers, cookies: request.cookies, body: request.body,
      responseBody: response?.body ?? '', responseHeaders: response?.headers ?? '', responseCookies: response?.cookies ?? ''
    })
    let id: number
    if (existing) {
      id = Number(existing.id)
      this.database.prepare(`
        UPDATE t_msg_http SET msg_name = ?, method = ?, url = '', params = '[]', headers = '[]', cookies = '[]',
          body = '', body_type = ?, modified_time = ?, response_body = '', response_headers = '', response_cookies = '',
          folder = ?, protected_payload = ?
        WHERE id = ?
      `).run(request.name, request.method, request.bodyType, now, request.folder ?? '', encrypted, id)
    } else {
      const result = this.database.prepare(`
        INSERT INTO t_msg_http (msg_name, method, url, params, headers, cookies, body, body_type,
          create_time, modified_time, response_body, response_headers, response_cookies, folder, protected_payload)
        VALUES (?, ?, '', '[]', '[]', '[]', '', ?, ?, ?, '', '', '', ?, ?)
      `).run(request.name, request.method, request.bodyType, now, now, request.folder ?? '', encrypted)
      id = Number(result.lastInsertRowid)
    }
    return this.readHttpRequest(this.database.prepare('SELECT * FROM t_msg_http WHERE id = ?').get(id)!)
  }

  deleteHttpRequest(id: number): void {
    this.database.prepare('DELETE FROM t_msg_http WHERE id = ?').run(id)
  }

  listHttpEnvironments(): HttpEnvironment[] {
    return this.database.prepare('SELECT * FROM t_http_environment ORDER BY name, id').all().map(row => {
      try {
        const value = this.decodeHttp<HttpEnvironmentData>(row.encrypted_payload)
        return { id: Number(row.id), name: String(row.name), baseUrl: value.baseUrl, variables: value.variables, secretNames: Object.keys(value.secrets).sort() }
      } catch {
        return { id: Number(row.id), name: String(row.name), baseUrl: '', variables: {}, secretNames: [], locked: true }
      }
    })
  }

  saveHttpEnvironment(input: SaveHttpEnvironmentInput): HttpEnvironment {
    if (input.id && !this.database.prepare('SELECT id FROM t_http_environment WHERE id = ?').get(input.id)) throw new Error('HTTP environment no longer exists')
    const existing = input.id ? this.readHttpEnvironment(input.id) : undefined
    const secrets = Object.fromEntries(Object.entries({ ...existing?.secrets, ...input.secrets }).filter(([key]) => !input.removeSecrets.includes(key)))
    if (Object.keys(secrets).length > 100) throw new Error('Too many stored HTTP credentials')
    const encrypted = this.encodeHttp({ baseUrl: input.baseUrl, variables: input.variables, secrets })
    const id = input.id ?? Number(this.database.prepare('INSERT INTO t_http_environment (name, encrypted_payload) VALUES (?, ?)').run(input.name, encrypted).lastInsertRowid)
    if (input.id) this.database.prepare('UPDATE t_http_environment SET name = ?, encrypted_payload = ? WHERE id = ?').run(input.name, encrypted, input.id)
    return { id, name: input.name, baseUrl: input.baseUrl, variables: input.variables, secretNames: Object.keys(secrets).sort() }
  }

  readHttpEnvironment(id: number): HttpEnvironmentData {
    const row = this.database.prepare('SELECT encrypted_payload FROM t_http_environment WHERE id = ?').get(id)
    if (!row) throw new Error('HTTP environment no longer exists')
    return this.decodeHttp<HttpEnvironmentData>(row.encrypted_payload)
  }

  deleteHttpEnvironment(id: number): void {
    this.database.prepare('DELETE FROM t_http_environment WHERE id = ?').run(id)
  }

  listHttpHistory(keyword = ''): HttpRequestHistory[] {
    // Never expose or search raw historical request/response values, even from imported Java data.
    const query = keyword.trim().toLowerCase()
    const result: HttpRequestHistory[] = []
    // Fetch only the fields needed for sanitized summaries. Search across older
    // entries as well instead of truncating before applying the filter.
    const rows = this.database.prepare('SELECT id, method, url, status, cost_time, create_time, modified_time, request_id, summary_only FROM t_http_request_history ORDER BY id DESC').iterate()
    for (const entry of rows) {
      const row = mapHttpHistory(entry)
      if (!query || `${row.method} ${row.url} ${row.status} ${row.createTime}`.toLowerCase().includes(query)) result.push(row)
      if (result.length >= 1500) break
    }
    return result
  }

  saveHttpHistory(request: HttpRequestDraft, response: HttpResponseResult, limit = 200): HttpRequestHistory {
    const now = sqliteDate()
    const method = request.method
    const status = safeHttpStatus(response.status)
    const result = this.database.prepare(`
      INSERT INTO t_http_request_history (request_id, title, method, url, params, headers, cookies, body,
        body_type, response_body, response_headers, response_cookies, status, cost_time, create_time, modified_time, summary_only)
      VALUES (?, ?, ?, ?, '[]', '[]', '[]', '', '', '', '', '', ?, ?, ?, ?, 1)
    `).run(request.id ?? null, method, method, safeHttpHistoryOrigin(request.url), status, response.durationMs, now, now)
    const history = mapHttpHistory(this.database.prepare('SELECT * FROM t_http_request_history WHERE id = ?').get(result.lastInsertRowid)!)
    // Enforce the new retention policy without silently deleting any legacy rows.
    this.database.prepare('DELETE FROM t_http_request_history WHERE summary_only = 1 AND id NOT IN (SELECT id FROM t_http_request_history WHERE summary_only = 1 ORDER BY id DESC LIMIT ?)').run(Math.max(0, Math.min(1000, Math.floor(limit))))
    return history
  }

  deleteHttpHistory(id: number): void {
    this.database.prepare('DELETE FROM t_http_request_history WHERE id = ?').run(id)
  }

  clearHttpHistory(): void {
    this.database.prepare('DELETE FROM t_http_request_history').run()
  }

  listHosts(keyword = '', includeContent = true): HostProfile[] {
    const rows = keyword.trim()
      ? includeContent
        ? this.database.prepare('SELECT * FROM t_host WHERE name LIKE ? OR content LIKE ? ORDER BY modified_time DESC, id DESC')
          .all(`%${keyword.trim()}%`, `%${keyword.trim()}%`)
        : this.database.prepare('SELECT * FROM t_host WHERE name LIKE ? ORDER BY modified_time DESC, id DESC').all(`%${keyword.trim()}%`)
      : this.database.prepare('SELECT * FROM t_host ORDER BY modified_time DESC, id DESC').all()
    return rows.map(mapHost)
  }

  saveHost(input: SaveHostProfileInput): HostProfile {
    const now = sqliteDate()
    const existing = input.id
      ? this.database.prepare('SELECT id FROM t_host WHERE id = ?').get(input.id)
      : this.database.prepare('SELECT id FROM t_host WHERE name = ?').get(input.name)
    let id: number
    if (existing) {
      id = Number(existing.id)
      this.database.prepare('UPDATE t_host SET name = ?, content = ?, modified_time = ? WHERE id = ?').run(input.name, input.content, now, id)
    } else {
      const result = this.database.prepare('INSERT INTO t_host (name, content, create_time, modified_time) VALUES (?, ?, ?, ?)').run(input.name, input.content, now, now)
      id = Number(result.lastInsertRowid)
    }
    return mapHost(this.database.prepare('SELECT * FROM t_host WHERE id = ?').get(id)!)
  }

  deleteHost(id: number): void {
    this.database.prepare('DELETE FROM t_host WHERE id = ?').run(id)
  }

  listTranslationWords(keyword = ''): TranslationWord[] {
    const rows = keyword.trim()
      ? this.database.prepare(`SELECT * FROM t_translation_word WHERE source_text LIKE ? OR target_text LIKE ? OR remark LIKE ? ORDER BY modified_time DESC, id DESC`).all(...Array(3).fill(`%${keyword.trim()}%`))
      : this.database.prepare('SELECT * FROM t_translation_word ORDER BY modified_time DESC, id DESC').all()
    return rows.map(mapWord)
  }

  saveTranslationWord(input: SaveTranslationWordInput): TranslationWord {
    const now = sqliteDate()
    const existing = input.id
      ? this.database.prepare('SELECT id FROM t_translation_word WHERE id = ?').get(input.id)
      : this.database.prepare('SELECT id FROM t_translation_word WHERE source_text = ? AND source_lang = ? AND target_lang = ?').get(input.sourceText, input.sourceLang, input.targetLang)
    let id: number
    if (existing) {
      id = Number(existing.id)
      this.database.prepare(`UPDATE t_translation_word SET source_text = ?, target_text = ?, source_lang = ?, target_lang = ?, remark = ?, modified_time = ? WHERE id = ?`)
        .run(input.sourceText, input.targetText, input.sourceLang, input.targetLang, input.remark, now, id)
    } else {
      const result = this.database.prepare(`INSERT INTO t_translation_word (source_text, target_text, source_lang, target_lang, remark, create_time, modified_time) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(input.sourceText, input.targetText, input.sourceLang, input.targetLang, input.remark, now, now)
      id = Number(result.lastInsertRowid)
    }
    return mapWord(this.database.prepare('SELECT * FROM t_translation_word WHERE id = ?').get(id)!)
  }

  deleteTranslationWord(id: number): void {
    this.database.prepare('DELETE FROM t_translation_word WHERE id = ?').run(id)
  }

  listTranslationHistory(keyword = ''): TranslationHistory[] {
    const rows = keyword.trim()
      ? this.database.prepare(`SELECT * FROM t_translation_history WHERE source_text LIKE ? OR target_text LIKE ? OR source_lang LIKE ? OR target_lang LIKE ? ORDER BY id DESC LIMIT 500`).all(...Array(4).fill(`%${keyword.trim()}%`))
      : this.database.prepare('SELECT * FROM t_translation_history ORDER BY id DESC LIMIT 500').all()
    return rows.map(mapTranslationHistory)
  }

  saveTranslationHistory(input: SaveTranslationHistoryInput): TranslationHistory {
    const result = this.database.prepare(`INSERT INTO t_translation_history (source_text, target_text, source_lang, target_lang, translator_type, create_time) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(input.sourceText, input.targetText, input.sourceLang, input.targetLang, input.translatorType.toUpperCase(), sqliteDate())
    this.database.prepare('DELETE FROM t_translation_history WHERE id NOT IN (SELECT id FROM t_translation_history ORDER BY id DESC LIMIT 500)').run()
    return mapTranslationHistory(this.database.prepare('SELECT * FROM t_translation_history WHERE id = ?').get(result.lastInsertRowid)!)
  }

  deleteTranslationHistory(id: number): void {
    this.database.prepare('DELETE FROM t_translation_history WHERE id = ?').run(id)
  }

  clearTranslationHistory(): void {
    this.database.prepare('DELETE FROM t_translation_history').run()
  }

  close(): void {
    if (this.database.isOpen) this.database.close()
  }
}

function mapHttpRequest(row: Record<string, unknown>): SavedHttpRequest {
  return {
    id: Number(row.id),
    name: String(row.msg_name ?? ''),
    folder: String(row.folder ?? ''),
    method: String(row.method ?? 'GET') as SavedHttpRequest['method'],
    url: String(row.url ?? ''),
    params: parseEntries(row.params),
    headers: parseEntries(row.headers),
    cookies: parseCookies(row.cookies),
    body: String(row.body ?? ''),
    bodyType: String(row.body_type ?? 'application/json'),
    responseBody: String(row.response_body ?? ''),
    responseHeaders: String(row.response_headers ?? ''),
    responseCookies: String(row.response_cookies ?? ''),
    createTime: String(row.create_time ?? ''),
    modifiedTime: String(row.modified_time ?? '')
  }
}

function safeHttpStatus(code: unknown): string {
  const numeric = Number.parseInt(String(code), 10)
  return numeric >= 100 && numeric <= 599 ? `${numeric} ${STATUS_CODES[numeric] ?? ''}`.trim() : '0'
}

function mapHttpHistory(row: Record<string, unknown>): HttpRequestHistory {
  const method = ['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'].includes(String(row.method)) ? String(row.method) as HttpRequestHistory['method'] : 'GET'
  return {
    id: Number(row.id), name: method, title: method, method,
    url: safeHttpHistoryOrigin(String(row.url ?? '')),
    params: [], headers: [], cookies: [], body: '', bodyType: '',
    responseBody: '', responseHeaders: '', responseCookies: '',
    createTime: String(row.create_time ?? ''), modifiedTime: String(row.modified_time ?? ''),
    requestIdValue: row.request_id == null ? null : Number(row.request_id),
    status: safeHttpStatus(row.status), costTime: Number(row.cost_time ?? 0),
    legacyUnprotected: Number(row.summary_only) !== 1
  }
}

function parseEntries(value: unknown): KeyValueEntry[] {
  return parseArray(value).map((entry, index) => ({
    id: stringValue(entry.id) || `entry-${index}`,
    name: stringValue(entry.name),
    value: stringValue(entry.value),
    enabled: entry.enabled !== false
  }))
}

function parseCookies(value: unknown): HttpCookieEntry[] {
  return parseArray(value).map((entry, index) => ({
    id: stringValue(entry.id) || `cookie-${index}`,
    name: stringValue(entry.name),
    value: stringValue(entry.value),
    enabled: entry.enabled !== false,
    domain: stringValue(entry.domain),
    path: stringValue(entry.path),
    expires: stringValue(entry.expires || entry.expiry)
  }))
}

function parseArray(value: unknown): Record<string, unknown>[] {
  try {
    const parsed = JSON.parse(String(value ?? '[]'))
    return Array.isArray(parsed) ? parsed.filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null) : []
  } catch {
    return []
  }
}

function mapHost(row: Record<string, unknown>): HostProfile {
  return { id: Number(row.id), name: String(row.name ?? ''), content: String(row.content ?? ''), createTime: String(row.create_time ?? ''), modifiedTime: String(row.modified_time ?? '') }
}

function mapWord(row: Record<string, unknown>): TranslationWord {
  const languages = normalizeTranslationLanguagePair(row.source_lang, row.target_lang)
  return { id: Number(row.id), sourceText: String(row.source_text ?? ''), targetText: String(row.target_text ?? ''), sourceLang: languages.sourceLang, targetLang: languages.targetLang, remark: String(row.remark ?? ''), createTime: String(row.create_time ?? ''), modifiedTime: String(row.modified_time ?? '') }
}

function mapTranslationHistory(row: Record<string, unknown>): TranslationHistory {
  const languages = normalizeTranslationLanguagePair(row.source_lang, row.target_lang)
  return { id: Number(row.id), sourceText: String(row.source_text ?? ''), targetText: String(row.target_text ?? ''), sourceLang: languages.sourceLang, targetLang: languages.targetLang, translatorType: String(row.translator_type ?? 'google').toLowerCase() === 'bing' ? 'bing' : 'google', createTime: String(row.create_time ?? '') }
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function sqliteDate(): string {
  const date = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}
