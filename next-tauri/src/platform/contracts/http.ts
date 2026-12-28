export interface HttpEntry {
  id: string
  name: string
  value: string
  enabled: boolean
}

export interface HttpCookieEntry extends HttpEntry {
  domain: string
  path: string
  expires: string
}

export interface HttpRequestSpec {
  requestId: string
  name: string
  method: string
  url: string
  params: HttpEntry[]
  headers: HttpEntry[]
  cookies: HttpCookieEntry[]
  body: string
  bodyType: string
  timeoutMs: number
  followRedirects: boolean
  savedId?: number
  folder?: string
  profileId?: string
  privateMode?: boolean
}

export interface HttpResponseData {
  status: number
  finalUrl: string
  headers: [string, string][]
  bodyText: string
  bodyBase64: string
  contentType: string
  sizeBytes: number
  truncated: boolean
  durationMs: number
  statusText?: string
  // Saved responses keep the two panes as independent text, including imported formatting.
  responseHeaders?: string
  responseCookies?: string
}

export interface SaveHttpRequestInput {
  id?: number
  folder?: string
  profileId?: string
  name: string
  method: string
  url: string
  params: HttpEntry[]
  headers: HttpEntry[]
  cookies: HttpCookieEntry[]
  body: string
  bodyType: string
  responseBody?: string
  responseHeaders?: string
  responseCookies?: string
}

export interface SavedHttpRequest extends SaveHttpRequestInput {
  id: number
  locked?: boolean
  responseBody: string
  responseHeaders: string
  responseCookies: string
  createTime: string
  modifiedTime: string
}

export interface HttpRequestHistory extends SavedHttpRequest {
  requestIdValue: number | null
  metadataOnly?: boolean
  title: string
  status: string
  costTime: number
}

export type HttpProgressEvent =
  | { kind: 'started' }
  | { kind: 'headers'; status: number }
  | { kind: 'download'; receivedBytes: number }

export interface HttpProfile { id: string; name: string; origin: string; variables: Record<string,string>; secrets: string[] }
export interface HttpApi {
  listProfiles(): Promise<HttpProfile[]>
  saveProfile(profile: HttpProfile): Promise<HttpProfile>
  setSecret(profileId: string, name: string, value: string): Promise<HttpProfile>
  deleteProfile(profileId: string): Promise<boolean>
  execute(request: HttpRequestSpec, onProgress: (event: HttpProgressEvent) => void): Promise<HttpResponseData>
  cancel(requestId: string): Promise<boolean>
  listSaved(query?: string): Promise<SavedHttpRequest[]>
  save(item: SaveHttpRequestInput): Promise<SavedHttpRequest>
  deleteSaved(id: number): Promise<boolean>
  listHistory(query?: string): Promise<HttpRequestHistory[]>
  deleteHistory(id: number): Promise<boolean>
  clearHistory(): Promise<number>
}
