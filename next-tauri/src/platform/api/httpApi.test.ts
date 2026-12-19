import { describe, expect, it, vi } from 'vitest'
import { emptyHttpRequest } from '../../features/http/httpTools'
import { createHttpApi } from './httpApi'

describe('HTTP API adapter', () => {
  it('rejects oversized fields before allocating a channel or persisting a request', async () => {
    const invoke = vi.fn()
    const channel = vi.fn()
    const api = createHttpApi(invoke, channel)
    const request = { ...emptyHttpRequest(), name: '😀'.repeat(101) }
    await expect(api.execute(request, vi.fn())).rejects.toThrow('INVALID_REQUEST')
    await expect(api.save(request)).rejects.toThrow('INVALID_REQUEST')
    expect(channel).not.toHaveBeenCalled()
    expect(invoke).not.toHaveBeenCalled()
  })


  it('keeps execution, collections and history behind Tauri commands', async () => {
    const invoke = vi.fn().mockResolvedValue(undefined)
    const channel = { onmessage: vi.fn() }
    const api = createHttpApi(invoke, () => channel)
    const request = emptyHttpRequest()
    const item = { name: 'Example', method: 'GET', url: 'https://example.com', params: [], headers: [], cookies: [], body: '', bodyType: 'application/json' }

    await api.execute(request, vi.fn())
    await api.cancel(request.requestId)
    await api.listSaved('example')
    await api.save(item)
    await api.deleteSaved(1)
    await api.listHistory('example')
    await api.deleteHistory(1)
    await api.clearHistory()

    expect(invoke.mock.calls).toEqual([
      ['execute_http_request', { request: { ...request, name: 'Untitled' }, progress: channel }],
      ['cancel_http_request', { requestId: request.requestId }],
      ['list_saved_http_requests', { query: 'example' }],
      ['save_http_request', { item }],
      ['delete_saved_http_request', { id: 1 }],
      ['list_http_request_history', { query: 'example' }],
      ['delete_http_request_history', { id: 1 }],
      ['clear_http_request_history']
    ])
  })
})
