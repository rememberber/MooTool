import { FilePlus2, Minimize2, Save, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { pdfFilesApi } from '../../platform/api/pdfFilesApi'
import type { NativePdfSource, PdfExportSession } from '../../platform/contracts/pdfFiles'
import { compressionMessages } from './pdfCompressionMessages'
import {
  compressionPasses,
  type CompressionMode,
  type CompressionOptions,
  type CompressionProgress,
  type CompressionResult
} from './pdfCompression'

const MAX_FILE = 50 * 1024 * 1024
const MAX_QUEUE = 200 * 1024 * 1024
type Source = File | NativePdfSource
type Row = {
  id: string
  source: Source
  status: 'ready' | 'running' | 'success' | 'failed' | 'cancelled' | 'saved'
  result?: CompressionResult
  error?: string
  path?: string
}
const modes: CompressionMode[] = ['light', 'standard', 'strong', 'custom', 'target']
const format = (bytes: number) =>
  bytes < 1024
    ? bytes + ' B'
    : bytes < 1_000_000
      ? (bytes / 1024).toFixed(1) + ' KiB'
      : (bytes / 1_000_000).toFixed(2) + ' MB'
function outputNames(rows: Row[]): string[] {
  const used = new Set<string>()
  return rows.map(({ source }) => {
    const stem = Array.from(
      source.name
        .replace(/\.pdf$/i, '')
        .replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g, '_')
        .replace(/^\.+/, '')
        .trim() || 'document'
    )
      .slice(0, 140)
      .join('')
    let candidate = stem + '_compressed.pdf',
      suffix = 2
    while (used.has(candidate.toLowerCase())) candidate = stem + '_compressed-' + suffix++ + '.pdf'
    used.add(candidate.toLowerCase())
    return candidate
  })
}
function compressInWorker(
  bytes: ArrayBuffer,
  options: CompressionOptions,
  signal: AbortSignal,
  onProgress: (progress: CompressionProgress) => void
): Promise<CompressionResult> {
  signal.throwIfAborted()
  const worker = new Worker(new URL('./pdfCompression.worker.ts', import.meta.url), { type: 'module' })
  return new Promise((resolve, reject) => {
    const finish = () => {
      worker.terminate()
      signal.removeEventListener('abort', cancel)
    }
    const cancel = () => {
      finish()
      reject(signal.reason)
    }
    signal.addEventListener('abort', cancel, { once: true })
    worker.onmessage = ({
      data
    }: MessageEvent<{ progress?: CompressionProgress; result?: CompressionResult; error?: string }>) => {
      if (data.progress) {
        onProgress(data.progress)
        return
      }
      finish()
      if (data.result) resolve(data.result)
      else reject(new Error(data.error || 'PDF worker failed'))
    }
    worker.onerror = (event) => {
      finish()
      reject(new Error(event.message || 'PDF worker failed'))
    }
    worker.onmessageerror = () => {
      finish()
      reject(new Error('PDF worker response unreadable'))
    }
    try {
      worker.postMessage({ bytes, options }, [bytes])
    } catch (cause) {
      finish()
      reject(cause)
    }
  })
}

export function PdfCompressionPanel({
  active,
  onBusy,
  onDigest
}: {
  active: boolean
  onBusy: (busy: boolean) => void
  onDigest: (value: string) => void
}) {
  const { t } = useLocalizedMessages(compressionMessages)
  const input = useRef<HTMLInputElement>(null)
  const job = useRef<AbortController | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [mode, setMode] = useState<CompressionMode>('standard')
  const [dpi, setDpi] = useState('180')
  const [quality, setQuality] = useState('82')
  const [target, setTarget] = useState('5')
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [progress, setProgress] = useState<{ file: number; files: number; round: number; rounds: number }>()
  const opts: CompressionOptions = {
    mode,
    dpi: mode === 'custom' ? Number(dpi) : 180,
    quality: mode === 'custom' ? Number(quality) : 82,
    targetBytes: mode === 'target' ? Math.floor(Number(target) * 1_000_000) : 5_000_000
  }
  let valid = true
  try {
    compressionPasses(opts)
  } catch {
    valid = false
  }
  const total = rows.reduce((sum, row) => sum + row.source.size, 0)
  const saveable = rows.filter((row) => row.status === 'success' && row.result?.bytes)
  useEffect(() => () => job.current?.abort(), [])
  useEffect(() => {
    onBusy(busy)
  }, [busy, onBusy])
  useEffect(() => {
    onDigest(
      JSON.stringify({
        count: rows.length,
        mode,
        dpi,
        quality,
        target,
        busy,
        results: rows.map((row) => [row.source.name, row.source.size, row.status, row.result?.after])
      })
    )
  }, [rows, mode, dpi, quality, target, busy, onDigest])

  function start() {
    const controller = new AbortController()
    job.current = controller
    setBusy(true)
    setMessage('')
    return controller.signal
  }
  function finish() {
    job.current = null
    setBusy(false)
    setSaving(false)
    setProgress(undefined)
  }
  function invalidate() {
    setRows((current) => current.map(({ id, source }) => ({ id, source, status: 'ready' })))
    setMessage('')
  }
  function add(sources: Source[]) {
    let count = rows.length,
      bytes = total
    const keys = new Set(
      rows.map((row) =>
        'path' in row.source
          ? row.source.path
          : JSON.stringify([row.source.name, row.source.size, row.source.lastModified])
      )
    )
    const additions: Row[] = []
    let rejected = false
    for (const source of sources) {
      const key = 'path' in source ? source.path : JSON.stringify([source.name, source.size, source.lastModified])
      if (keys.has(key)) continue
      if (
        !source.name.toLowerCase().endsWith('.pdf') ||
        source.size < 1 ||
        source.size > MAX_FILE ||
        count >= 20 ||
        bytes + source.size > MAX_QUEUE
      ) {
        rejected = true
        continue
      }
      keys.add(key)
      count++
      bytes += source.size
      additions.push({ id: crypto.randomUUID(), source, status: 'ready' })
    }
    if (additions.length)
      setRows((current) => [...current.map(({ id, source }): Row => ({ id, source, status: 'ready' })), ...additions])
    setMessage(rejected ? t('queuedLimit') : '')
  }
  async function choose() {
    if (job.current) return
    if (!pdfFilesApi.chooseSources) {
      input.current?.click()
      return
    }
    const signal = start()
    try {
      const sources = await pdfFilesApi.chooseSources()
      signal.throwIfAborted()
      add(sources)
    } catch (cause) {
      if (!signal.aborted) setMessage(t('error', { message: String(cause) }))
    } finally {
      finish()
    }
  }
  function update(id: string, patch: Partial<Row>) {
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)))
  }
  async function run() {
    if (job.current || !valid || !rows.length) return
    const signal = start()
    setRows((current) => current.map(({ id, source }) => ({ id, source, status: 'ready' })))
    const rounds = compressionPasses(opts).length
    try {
      for (const [index, row] of rows.entries()) {
        signal.throwIfAborted()
        update(row.id, { status: 'running' })
        setProgress({ file: index + 1, files: rows.length, round: 0, rounds })
        try {
          const source = row.source,
            bytes =
              'path' in source
                ? await pdfFilesApi.readSource!(source.path, signal, MAX_FILE)
                : await source.arrayBuffer()
          signal.throwIfAborted()
          if (bytes.byteLength !== source.size) throw new Error('PDF source size changed; add the file again')
          const result = await compressInWorker(bytes, opts, signal, (p) =>
            setProgress({ file: index + 1, files: rows.length, round: p.completed, rounds: p.total })
          )
          update(row.id, { status: 'success', result })
        } catch (cause) {
          if (signal.aborted) throw cause
          update(row.id, { status: 'failed', error: cause instanceof Error ? cause.message : String(cause) })
        }
      }
    } catch {
      setRows((current) =>
        current.map((row) =>
          row.status === 'ready' || row.status === 'running' ? { ...row, status: 'cancelled' } : row
        )
      )
      setMessage(t('cancelledSummary'))
    } finally {
      finish()
    }
  }
  async function save() {
    if (job.current || !saveable.length) return
    const signal = start()
    let session: PdfExportSession | null = null
    try {
      session = await pdfFilesApi.begin(outputNames(saveable), undefined, true, true)
      signal.throwIfAborted()
      if (!session) return
      for (const [index, row] of saveable.entries()) {
        setProgress({ file: index + 1, files: saveable.length, round: 0, rounds: 1 })
        const bytes = row.result!.bytes!
        await session.write(index, new Uint8Array(bytes), () => signal.throwIfAborted())
      }
      signal.throwIfAborted()
      // Native commit is atomic/non-clobbering; stop offering cancellation
      // once the final commit starts.
      setSaving(true)
      const paths = await session.finish((event) =>
        setProgress({ file: event.completed, files: event.total, round: 1, rounds: 1 })
      )
      saveable.forEach((row, index) =>
        update(row.id, { status: 'saved', path: paths[index], result: { ...row.result!, bytes: null } })
      )
      setMessage(t('savedSummary', { count: paths.length }))
    } catch (cause) {
      await session?.cancel().catch(() => undefined)
      setMessage(signal.aborted ? t('cancelledSummary') : t('error', { message: String(cause) }))
    } finally {
      finish()
    }
  }
  return (
    <section
      className="pdf-compression-panel"
      hidden={!active}
      role="tabpanel"
      id={active ? 'pdf-task-panel' : undefined}
      aria-labelledby="pdf-tab-compress"
      aria-label={t('title')}
    >
      <div className="pdf-toolbar pdf-compression-toolbar">
        {active && !pdfFilesApi.chooseSources && (
          <input
            hidden
            ref={input}
            type="file"
            accept=".pdf,application/pdf"
            multiple
            onChange={(event) => {
              add(Array.from(event.currentTarget.files || []))
              event.currentTarget.value = ''
            }}
          />
        )}
        <button
          className="secondary-button"
          type="button"
          disabled={busy || rows.length >= 20}
          onClick={() => void choose()}
        >
          <FilePlus2 size={16} />
          {t('choose')}
        </button>
        <button
          className="secondary-button"
          type="button"
          disabled={busy || !rows.length}
          onClick={() => {
            setRows([])
            setMessage('')
          }}
        >
          <Trash2 size={16} />
          {t('clear')}
        </button>
        <span className="pdf-validation">{t('selectSummary', { count: rows.length, size: format(total) })}</span>
        <button
          className="primary-command"
          type="button"
          disabled={busy || !valid || !rows.length}
          onClick={() => void run()}
        >
          <Minimize2 size={16} />
          {t('run')}
        </button>
        <button
          className="secondary-button"
          data-testid="pdf-compress-save"
          type="button"
          disabled={busy || !saveable.length}
          onClick={() => void save()}
        >
          <Save size={16} />
          {t('save')}
        </button>
        {busy && (
          <button className="secondary-button" type="button" disabled={saving} onClick={() => job.current?.abort()}>
            {t('cancel')}
          </button>
        )}
      </div>
      <div className="pdf-compression-content">
        <div className="pdf-compression-options">
          <label>
            {t('mode')}
            <select
              value={mode}
              disabled={busy}
              onChange={(e) => {
                setMode(e.target.value as CompressionMode)
                invalidate()
              }}
            >
              {modes.map((item) => (
                <option value={item} key={item}>
                  {t(item)}
                </option>
              ))}
            </select>
          </label>
          {mode === 'custom' && (
            <>
              <label>
                {t('dpi')}
                <input
                  type="number"
                  min="36"
                  max="600"
                  value={dpi}
                  disabled={busy}
                  onChange={(e) => {
                    setDpi(e.target.value)
                    invalidate()
                  }}
                />
              </label>
              <label>
                {t('quality')}
                <input
                  type="number"
                  min="30"
                  max="95"
                  value={quality}
                  disabled={busy}
                  onChange={(e) => {
                    setQuality(e.target.value)
                    invalidate()
                  }}
                />
              </label>
            </>
          )}
          {mode === 'target' && (
            <label>
              {t('targetSize')}
              <input
                type="number"
                min="0.001"
                max="50"
                step="0.1"
                value={target}
                disabled={busy}
                onChange={(e) => {
                  setTarget(e.target.value)
                  invalidate()
                }}
              />
            </label>
          )}
        </div>
        {!valid && <p role="alert">{t('invalid')}</p>}
        <p className="pdf-compression-note">
          {t('detail')} {mode === 'target' && t('targetHelp')}
        </p>
        {progress && (
          <div className="pdf-compression-progress" role="status">
            <progress max={Math.max(1, progress.rounds)} value={progress.round} />
            <span>{t('progress', { ...progress })}</span>
          </div>
        )}
        {!rows.length ? (
          <div className="pdf-organizer-empty">
            <strong>{t('empty')}</strong>
            <p>{t('limit')}</p>
          </div>
        ) : (
          <div className="pdf-compression-table-container">
            <table className="pdf-table pdf-compression-table">
              <thead>
                <tr>
                  <th>{t('filename')}</th>
                  <th>{t('before')}</th>
                  <th>{t('after')}</th>
                  <th>{t('reduction')}</th>
                  <th>{t('status')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const result = row.result
                  const state =
                    row.status === 'success' && result
                      ? result.targetMet === true
                        ? result.bytes
                          ? 'met'
                          : 'already'
                        : result.targetMet === false
                          ? 'unmet'
                          : result.bytes
                            ? 'success'
                            : 'unchanged'
                      : row.status
                  return (
                    <tr key={row.id} data-compression-status={state} data-result-bytes={result?.after}>
                      <td>
                        <strong className="pdf-compression-name" title={row.source.name}>
                          {row.source.name}
                        </strong>
                        {row.path && <small title={row.path}>{row.path}</small>}
                      </td>
                      <td>{format(row.source.size)}</td>
                      <td>{result ? format(result.after) : '—'}</td>
                      <td>{result ? ((1 - result.after / result.before) * 100).toFixed(1) + '%' : '—'}</td>
                      <td>
                        <span
                          className={
                            'pdf-status pdf-status--' +
                            (row.status === 'failed'
                              ? 'error'
                              : row.status === 'saved'
                                ? 'done'
                                : state === 'unmet'
                                  ? 'cancelled'
                                  : row.status)
                          }
                        >
                          {t(state)}
                        </span>
                        {result && (
                          <small>
                            {t('rounds', {
                              rounds: result.rounds,
                              changed: result.changedImages,
                              eligible: result.eligibleImages,
                              skipped: result.skippedImages
                            })}
                          </small>
                        )}
                        {row.error && <small role="alert">{row.error}</small>}
                        {row.path && pdfFilesApi.actOnOutput && (
                          <div className="pdf-compression-output-actions">
                            {(['open', 'reveal'] as const).map((action) => (
                              <button
                                className="secondary-button"
                                key={action}
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void pdfFilesApi.actOnOutput!(row.path!, action).catch((cause) =>
                                    setMessage(t('error', { message: String(cause) }))
                                  )
                                }
                              >
                                {t(action)}
                              </button>
                            ))}
                          </div>
                        )}
                      </td>
                      <td>
                        <button
                          className="pdf-remove"
                          type="button"
                          disabled={busy}
                          aria-label={t('remove') + ' ' + row.source.name}
                          onClick={() => setRows((current) => current.filter((item) => item.id !== row.id))}
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        {message && (
          <p className="pdf-operation-summary" role="status">
            {message}
          </p>
        )}
      </div>
    </section>
  )
}
