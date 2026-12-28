import { describe, expect, it, vi } from 'vitest'
import type { PdfSaveProgress } from '../contracts/pdfFiles'
import { createPdfFilesApi } from './pdfFilesApi'

describe('PDF files API adapter', () => {
  it('reads a selected source in chunks and passes its path when splitting', async () => {
    const source = { path: '/docs/Report.PDF', name: 'Report.PDF', size: 512 * 1024 + 2 }
    const invoke = vi.fn()
      .mockResolvedValueOnce([source])
      .mockResolvedValueOnce({ rid: 7, size: source.size })
      .mockResolvedValueOnce(new ArrayBuffer(512 * 1024))
      .mockResolvedValueOnce([41, 42])
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ sessionId: 'pdf-1', targetPaths: ['/docs/report_split.pdf'] })
    const api = createPdfFilesApi(invoke)
    await expect(api.chooseSources!()).resolves.toEqual([source])
    const bytes = new Uint8Array(await api.readSource!(source.path, new AbortController().signal))
    expect(bytes.length).toBe(source.size)
    expect([...bytes.slice(-2)]).toEqual([41, 42])
    const output = await api.begin(['report_split.pdf'], [source.path])
    expect(output?.targetPaths).toEqual(['/docs/report_split.pdf'])
    expect(invoke.mock.calls).toEqual([
      ['choose_pdf_sources'],
      ['open_pdf_source', { path: source.path }],
      ['read_pdf_source', { rid: 7 }],
      ['read_pdf_source', { rid: 7 }],
      ['close_pdf_source', { rid: 7 }],
      ['begin_pdf_export', { names: ['report_split.pdf'], splitSources: [source.path] }]
    ])
  })

  it('releases the source after cancellation or a short read and skips extra reads at chunk boundaries', async () => {
    const controller = new AbortController()
    const open = { rid: 9, size: 512 * 1024 }
    const invoke = vi.fn()
      .mockResolvedValueOnce(open).mockResolvedValueOnce(new ArrayBuffer(open.size)).mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(open).mockResolvedValueOnce([1]).mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(open).mockImplementationOnce(() => { controller.abort() }).mockResolvedValueOnce(undefined)
    const read = () => createPdfFilesApi(invoke).readSource!('/docs/Report.pdf', controller.signal)
    await expect(read()).resolves.toHaveProperty('byteLength', open.size)
    await expect(read()).rejects.toThrow('changed')
    await expect(read()).rejects.toMatchObject({ name: 'AbortError' })
    expect(invoke.mock.calls).toHaveLength(9)
    for (const index of [2, 5, 8]) expect(invoke.mock.calls[index]).toEqual(['close_pdf_source', { rid: 9 }])
  })

  it('streams generated PDFs through an owned export session', async () => {
    const length = 600_000
    const invoke = vi.fn()
      .mockResolvedValueOnce({ sessionId: 'pdf-1', targetPaths: ['/tmp/output.pdf'] })
      .mockResolvedValueOnce(512 * 1024)
      .mockResolvedValueOnce(length)
      .mockImplementationOnce(async (_, { progress }) => {
        progress.onmessage({ ...saved, jobId: 'other-job' })
        progress.onmessage(saved)
        return ['/tmp/output.pdf']
      })
    const saved = { jobId: 'pdf-1', phase: 'saving' as const, completed: 1, total: 1, name: '/tmp/output.pdf' }
    const channel = { onmessage: vi.fn<(event: PdfSaveProgress) => void>() }
    const api = createPdfFilesApi(invoke, () => channel)
    const session = await api.begin(['output.pdf'])
    expect(session).not.toBeNull()

    const progress = vi.fn()
    await session!.write(0, new Uint8Array(length), progress)
    const onSaved = vi.fn()
    await expect(session!.finish(onSaved)).resolves.toEqual(['/tmp/output.pdf'])
    channel.onmessage(saved)
    expect(onSaved.mock.calls).toEqual([[saved]])

    expect(invoke.mock.calls.map(([command]) => command)).toEqual([
      'begin_pdf_export',
      'write_pdf_export_chunk',
      'write_pdf_export_chunk',
      'finish_pdf_export'
    ])
    expect(invoke.mock.calls[1]![1].chunk).toHaveLength(512 * 1024)
    expect(invoke.mock.calls[2]![1].chunk).toHaveLength(length - 512 * 1024)
    expect(progress.mock.calls).toEqual([[512 * 1024], [length]])
  })

  it('cancels an unfinished native session and preserves dialog cancellation', async () => {
    const invoke = vi.fn()
      .mockResolvedValueOnce({ sessionId: 'pdf-2', targetPaths: ['/tmp/output.pdf'] })
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(null)
    const api = createPdfFilesApi(invoke)
    const session = await api.begin(['output.pdf'])
    await session!.cancel()
    await expect(api.begin(['cancelled.pdf'])).resolves.toBeNull()
    expect(invoke.mock.calls).toEqual([
      ['begin_pdf_export', { names: ['output.pdf'] }],
      ['cancel_pdf_export', { sessionId: 'pdf-2' }],
      ['begin_pdf_export', { names: ['cancelled.pdf'] }]
    ])
  })

  it('requests a single authorized source and never-overwriting new copy, and closes an oversized source before reading', async () => {
    const invoke = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce(null).mockResolvedValueOnce({ rid: 4, size: 1024 }).mockResolvedValueOnce(undefined)
    const api = createPdfFilesApi(invoke)
    await api.chooseSources!(true)
    await api.begin(['organized.pdf'], undefined, true)
    await expect(api.readSource!('/docs/oversize.pdf', new AbortController().signal, 512)).rejects.toThrow('size limit')
    expect(invoke.mock.calls).toEqual([
      ['choose_pdf_sources', { single: true }],
      ['begin_pdf_export', { names: ['organized.pdf'], newCopy: true }],
      ['open_pdf_source', { path: '/docs/oversize.pdf' }],
      ['close_pdf_source', { rid: 4 }]
    ])
  })

  it('requests a selected directory and non-overwriting compressed copies', async () => {
    const invoke = vi.fn().mockResolvedValue(null)
    const api = createPdfFilesApi(invoke)
    await expect(api.begin(['a_compressed.pdf', 'b_compressed.pdf'], undefined, true, true)).resolves.toBeNull()
    expect(invoke).toHaveBeenCalledWith('begin_pdf_export', { names: ['a_compressed.pdf', 'b_compressed.pdf'], newCopy: true, batchDirectory: true })
  })

  it('delegates output actions to the native export manager', async () => {
    const invoke = vi.fn().mockResolvedValue(undefined)
    const api = createPdfFilesApi(invoke)
    await api.actOnOutput!('/tmp/output.pdf', 'open')
    await api.actOnOutput!('/tmp/output.pdf', 'reveal')
    expect(invoke.mock.calls).toEqual([
      ['act_on_pdf_output', { path: '/tmp/output.pdf', action: 'open' }],
      ['act_on_pdf_output', { path: '/tmp/output.pdf', action: 'reveal' }]
    ])
  })
})
