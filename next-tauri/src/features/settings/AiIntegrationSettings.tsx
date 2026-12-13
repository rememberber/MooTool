import { useEffect, useState } from 'react'
import { Check, Copy, Plug, RefreshCw, Trash2 } from 'lucide-react'
import { useI18n } from '../../app/i18n'
import { aiIntegrationApi as api } from '../../platform/api/aiIntegrationApi'
import { clipboardApi } from '../../platform/api/clipboardApi'
import {
  aiClients, type AiClient, type AiDataAccess, type AiInstallMode, type AiInstallResult
} from '../../platform/contracts/aiIntegration'
import { toProductError } from '../../shared/errors'
import './aiIntegration.css'

const clientNames: Record<AiClient, string> = { codex: 'Codex', 'claude-code': 'Claude Code', cursor: 'Cursor' }

export function AiIntegrationSettings() {
  const { t } = useI18n()
  const [client, setClient] = useState<AiClient>('codex')
  const [mode, setMode] = useState<AiInstallMode>('both')
  const [inspection, setInspection] = useState<Awaited<ReturnType<typeof api.inspect>> | null>(null)
  const [result, setResult] = useState<(AiInstallResult & { removed: boolean }) | null>(null)
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [connection, setConnection] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const [access, setAccess] = useState<AiDataAccess | null>(null)
  const [copied, setCopied] = useState(false)
  const { preview, status } = inspection ?? {}
  const removed = result?.removed

  useEffect(() => {
    let cancelled = false
    setInspection(null)
    setLoadError('')
    setError('')
    setResult(null)
    setCopied(false)
    setConnection([])
    setAccess(null)
    function fail(reason: unknown) {
      if (!cancelled) setLoadError(toProductError(reason).message)
    }
    void api.access().then(value => { if (!cancelled) setAccess(value) }, fail)
    void api.inspect({ client, mode }).then(value => { if (!cancelled) setInspection(value) }, fail)
    return () => { cancelled = true }
  }, [client, mode, revision])

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try { await action() }
    catch (reason) { setError(toProductError(reason).message) }
    finally { setBusy(false) }
  }

  async function apply(uninstall: boolean) {
    const selection = { client, mode }
    let changes: AiInstallResult
    if (uninstall) changes = await api.uninstall(selection)
    else if (preview) changes = await api.install(selection, preview.id)
    else return
    setResult({ ...changes, removed: uninstall })
    setInspection(null)
    setInspection(await api.inspect(selection))
  }

  const problem = error || loadError || inspection?.error
  const message = problem === 'AI_NODE_UNAVAILABLE' ? t('settings.ai.node')
    : problem === 'AI_VAULT_UNAVAILABLE' ? t('settings.ai.vault')
      : problem === 'AI_DESKTOP_ONLY' ? t('settings.ai.desktop') : problem
  const selectedStates = [mode !== 'skill' && status?.mcp, mode !== 'mcp' && status?.skill]
  const canRemove = selectedStates.some(state => state && state !== 'not-installed')
  const installed = result && !removed
  const installLabel = busy ? 'settings.ai.loading' : installed ? 'settings.ai.installed'
    : selectedStates.includes('needs-repair') ? 'settings.ai.repair' : 'settings.ai.install'

  return (
    <section className="settings-group ai-integration">
      <header><h3>{t('settings.ai.title')}</h3></header>
      <div className="ai-integration__body">
        <p>{t('settings.ai.description')}</p>
        <p className="ai-integration__hint">{t('settings.ai.scope')}</p>
        <div className="setting-row">
          <label htmlFor="ai-client">{t('settings.ai.client')}</label>
          <select id="ai-client" value={client} disabled={busy} onChange={(event) => {
            const value = event.target.value as AiClient
            setClient(value)
            if (value === 'cursor') setMode('mcp')
          }}>
            {aiClients.map((value) => <option key={value} value={value}>{clientNames[value]}</option>)}
          </select>
        </div>
        <div className="setting-row">
          <label htmlFor="ai-mode">{t('settings.ai.mode')}</label>
          <select id="ai-mode" value={mode} disabled={busy} onChange={(event) => setMode(event.target.value as AiInstallMode)}>
            {client !== 'cursor' && <option value="both">MCP + Skill</option>}
            <option value="mcp">MCP</option>
            {client !== 'cursor' && <option value="skill">Skill</option>}
          </select>
        </div>
        <p className="ai-integration__hint">{t(mode === 'skill' ? 'settings.ai.skillHint' : 'settings.ai.mcpHint')}</p>
        {status && <p role="status">MCP: {t(`settings.ai.state.${status.mcp}`)}{client !== 'cursor' && <> · Skill: {t(`settings.ai.state.${status.skill}`)}</>}</p>}
        <div className="ai-integration__actions">
          <button type="button" className="primary-button settings-command"
            disabled={busy || !preview || Boolean(installed)} onClick={() => void run(() => apply(false))}>
            {installed ? <Check size={14} /> : <Plug size={14} />}{t(installLabel)}
          </button>
          <button type="button" className="secondary-button settings-command settings-command--quiet"
            disabled={busy || !status} onClick={() => void run(async () => {
              setConnection([])
              setConnection((await api.test()).tools)
            })}>
            {t('settings.ai.test')}
          </button>
          <button type="button" className="secondary-button settings-command settings-command--quiet"
            disabled={busy} onClick={() => setRevision(value => value + 1)}>
            <RefreshCw size={14} />{t('settings.ai.refresh')}
          </button>
          <button type="button" className="secondary-button settings-command settings-command--quiet"
            disabled={busy || !canRemove} onClick={() => void run(() => apply(true))}>
            <Trash2 size={14} />{t('settings.ai.uninstall')}
          </button>
        </div>
        <p className="ai-integration__hint">{t('settings.ai.uninstallHint')}</p>
        {message && <p className="ai-integration__error" role="alert">{message}</p>}
        {result && <div role="status"><p>{t(removed ? 'settings.ai.removed' : 'settings.ai.restart')}</p>{result.backups.length > 0 && <><strong>{t('settings.ai.backups')}</strong>{result.backups.map((path) => <code className="ai-integration__path" key={path}>{path}</code>)}</>}</div>}
        <h3>{t('settings.ai.dataTitle')}</h3>
        <p className="ai-integration__hint">{t('settings.ai.dataHint')}</p>
        {(['notes', 'json'] as const).map((kind) => <div className="setting-row" key={kind}>
          <div><label htmlFor={`ai-access-${kind}`}>{t(`settings.ai.access.${kind}`)}</label>{access?.[kind] && <code className="ai-integration__path">{access[kind]}</code>}</div>
          <input id={`ai-access-${kind}`} type="checkbox" checked={Boolean(access?.[kind])} disabled={busy || !access} onChange={(event) => {
            const enabled = event.target.checked
            void run(async () => setAccess(await api.access({ kind, enabled })))
          }} />
        </div>)}
        {connection.length > 0 && <p role="status">{t('settings.ai.connected', { count: String(connection.length) })}<br /><code>{connection.join(' · ')}</code></p>}
        {preview && <>
          <h3>{t('settings.ai.preview')}</h3>
          {preview.files.map((file) => <details key={file.path}>
            <summary><span>{t(`settings.ai.${file.action}`)}</span> <code>{file.path}</code></summary>
            <pre>{file.content}</pre>
          </details>)}
          {mode !== 'skill' && <button type="button" className="secondary-button settings-command settings-command--quiet" disabled={busy} onClick={() => {
            void run(async () => { await clipboardApi.writeText(preview.configuration); setCopied(true) })
          }}><Copy size={14} />{t(copied ? 'settings.ai.copied' : 'settings.ai.copy')}</button>}
        </>}
      </div>
    </section>
  )
}
