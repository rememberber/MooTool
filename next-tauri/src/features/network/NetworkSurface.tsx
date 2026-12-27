import {
  ClipboardCopy,
  Globe2,
  Network,
  Play,
  RefreshCw,
  Search,
  Square,
  Trash2
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { networkToolsApi } from '../../platform/api/networkToolsApi'
import type { NetworkInterfaceInfo } from '../../platform/contracts/networkTools'
import { CodeEditor } from '../../shared/CodeEditor'
import { contentFingerprint } from '../../shared/fingerprint'
import { useToast } from '../../shared/ToastProvider'
import { useDesktopDialog } from '../../shared/DesktopDialogProvider'
import { ResizableColumns } from '../../shared/ResizableColumns'
import { useSettings } from '../settings/SettingsProvider'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { useOperationHistory } from '../history/useOperationHistory'
import { parseOperationMetadata, useOperationRestore } from '../history/operationRestore'
import { networkMessages } from './networkMessages'
import { classifyNetworkCommandError, formatOpenPorts, formatPingRange, parseIpv4Range, parsePortSpec } from './networkCommand'
import { integerToIpv4, ipv4ToLong } from './networkTools'
import './networkWorkspace.css'

export function NetworkSurface() {
  const { settings } = useSettings()
  const dialog = useDesktopDialog()
  const { t } = useLocalizedMessages(networkMessages)
  const toast = useToast()
  const [ipv4, setIpv4] = useState('127.0.0.1')
  const [longValue, setLongValue] = useState('2130706433')
  const [output, setOutput] = useState('')
  const [pingTarget, setPingTarget] = useState('127.0.0.1')
  const [ipRange, setIpRange] = useState('192.168.10')
  const [portHost, setPortHost] = useState('127.0.0.1')
  const [portSpec, setPortSpec] = useState('')
  const [resolveHost, setResolveHost] = useState('localhost')
  const [whoisTarget, setWhoisTarget] = useState('example.com')
  const [addresses, setAddresses] = useState({ IPv4: '', IPv6: '' })
  const addressRevision = useRef(0)
  const [busy, setBusy] = useState('')
  const [taskId, setTaskId] = useState('')
  const outputHash = useMemo(() => contentFingerprint(output), [output])
  const digest = JSON.stringify({ ipv4, longValue, outputHash })
  const { reportError } = useToolSessionReport('network', digest, t('title'))
  const recordOperation = useOperationHistory('network')
  useOperationRestore('network', (entry) => {
    const { operation } = parseOperationMetadata(entry)
    if (operation === 'dns') setResolveHost(entry.inputText)
    if (operation === 'ping') setPingTarget(entry.inputText)
    if (operation === 'whois') setWhoisTarget(entry.inputText)
    if (operation === 'integer') {
      setLongValue(entry.inputText)
      setIpv4(entry.outputText)
    } else if (operation === 'cidr') {
      setIpv4(entry.inputText.split('/')[0])
    }
    setOutput(entry.outputText)
  })

  useEffect(() => {
    void refreshAddresses()
    return () => { addressRevision.current++ }
  }, [])

  // Reading local addresses must not alter the command output or its busy state.
  async function refreshAddresses(): Promise<void> {
    const revision = ++addressRevision.current
    try {
      const loaded = await networkToolsApi.interfaces()
      if (revision === addressRevision.current) {
        setAddresses({ IPv4: uniqueAddresses(loaded, false), IPv6: uniqueAddresses(loaded, true) })
      }
    } catch (cause) {
      if (revision === addressRevision.current) fail(cause)
    }
  }

  function convertAddress(): void {
    try {
      setLongValue(String(ipv4ToLong(ipv4)))
    } catch (cause) {
      fail(cause)
    }
  }

  function convertInteger(): void {
    try {
      setIpv4(integerToIpv4(longValue))
    } catch (cause) {
      fail(cause)
    }
  }

  async function copyOutput(): Promise<void> {
    try {
      await clipboardApi.writeText(output)
      toast({ tone: 'success', message: t('notice.copied') })
    } catch {
      toast({ tone: 'error', message: t('error.clipboard') })
    }
  }

  async function loadInterfaceReport(): Promise<void> {
    setBusy('interfaces')
    setOutput(t('layout.running'))
    try {
      const report = await networkToolsApi.interfaceReport()
      setOutput(report || t('layout.noOutput'))
    } catch (cause) { reportCommandFailure(cause) } finally { setBusy('') }
  }

  async function loadConnections(): Promise<void> {
    setBusy('connections')
    setOutput(t('layout.running'))
    try {
      const loaded = await networkToolsApi.connections()
      setOutput(loaded || t('layout.noOutput'))
    } catch (cause) { reportCommandFailure(cause) } finally { setBusy('') }
  }

  async function resolveTarget(): Promise<void> {
    setBusy('dns')
    setOutput(t('layout.running'))
    try {
      const loaded = await networkToolsApi.resolve(resolveHost.trim())
      setOutput(loaded.join('\n') || t('layout.noOutput'))
      recordOperation(t('operation.dns'), `${resolveHost.trim()} · ${loaded.join(', ')}`, 'success', { inputText: resolveHost.trim(), outputText: loaded.join('\n'), metadata: { operation: 'dns' } })
    } catch (cause) { reportCommandFailure(cause); recordOperation(t('operation.dns'), String(cause), 'error', { inputText: resolveHost.trim(), metadata: { operation: 'dns' } }) } finally { setBusy('') }
  }

  async function runPing(): Promise<void> {
    setBusy('ping')
    setOutput(t('layout.running'))
    try {
      const loaded = await networkToolsApi.ping(pingTarget.trim())
      setOutput(loaded.output || t('layout.noOutput'))
      recordOperation(t('operation.ping'), `${pingTarget.trim()} · ${loaded.durationMs} ms`, loaded.success ? 'success' : 'error', { inputText: pingTarget.trim(), outputText: loaded.output, metadata: { operation: 'ping', durationMs: loaded.durationMs, success: loaded.success } })
    } catch (cause) { reportCommandFailure(cause); recordOperation(t('operation.ping'), String(cause), 'error', { inputText: pingTarget.trim(), metadata: { operation: 'ping' } }) } finally { setBusy('') }
  }

  async function scanTarget(): Promise<void> {
    const requestId = crypto.randomUUID()
    setTaskId(requestId)
    setBusy('scan')
    setOutput(t('layout.running'))
    try {
      const ports = parsePortSpec(portSpec)
      const budgetMs = commandTimeout(settings.network.requestTimeoutMs)
      const loaded = await networkToolsApi.scanPorts(requestId, portHost.trim(), ports, Math.min(budgetMs, 500), budgetMs)
      setOutput(loaded.cancelled ? t('error.ABORTED') : formatOpenPorts(portHost.trim(), ports, loaded.openPorts))
    } catch (cause) {
      reportCommandFailure(cause)
    } finally { setBusy(''); setTaskId('') }
  }

  async function probeRange(): Promise<void> {
    const requestId = crypto.randomUUID()
    setTaskId(requestId)
    setBusy('range')
    setOutput(t('layout.running'))
    try {
      parseIpv4Range(ipRange)
      const loaded = await networkToolsApi.pingRange(requestId, ipRange.trim(), commandTimeout(settings.network.requestTimeoutMs))
      setOutput(loaded.cancelled ? t('error.ABORTED') : formatPingRange(loaded.reachableHosts, loaded.scannedHosts))
    } catch (cause) {
      reportCommandFailure(cause)
    } finally { setBusy(''); setTaskId('') }
  }

  function reportCommandFailure(cause: unknown): void {
    const message = cause instanceof Error ? cause.message : String(cause)
    const code = classifyNetworkCommandError(message)
    setOutput(code === 'ABORTED' ? t('error.ABORTED') : message || t('layout.noOutput'))
    if (code !== 'ABORTED') toast({ tone: 'error', message: t(`error.${code}`) })
  }

  async function queryWhois(): Promise<void> {
    setBusy('whois')
    setOutput(t('layout.running'))
    try {
      const loaded = await networkToolsApi.whois(whoisTarget.trim())
      setOutput(loaded.output || t('layout.noOutput'))
      recordOperation(t('operation.whois'), `${loaded.query} · ${loaded.server}`, 'success', { inputText: loaded.query, outputText: loaded.output, metadata: { operation: 'whois', server: loaded.server, durationMs: loaded.durationMs } })
    } catch (cause) { reportCommandFailure(cause); recordOperation(t('operation.whois'), String(cause), 'error', { inputText: whoisTarget.trim(), metadata: { operation: 'whois' } }) } finally { setBusy('') }
  }

  async function cancelScan(): Promise<void> {
    if (!taskId) return
    try { await networkToolsApi.cancelTask(taskId) } catch (cause) { fail(cause) }
  }

  async function flushDns(): Promise<void> {
    if (!await dialog.confirm(t('confirm.flushDns'))) return
    setBusy('flush')
    setOutput(t('layout.running'))
    try {
      const report = await networkToolsApi.flushDns()
      setOutput(report || t('layout.noOutput'))
    } catch (cause) { reportCommandFailure(cause) } finally { setBusy('') }
  }

  function fail(cause: unknown): void {
    toast({ tone: 'error', message: cause instanceof Error ? cause.message : String(cause) })
  }

  return (
    <main className="utility-workbench network-workbench">
      <h1 className="visually-hidden">{t('title')}</h1>
      <ResizableColumns id="network-workspace" className="network-workspace" defaultSizes={[1.15, 0.85]} minPaneWidths={[340, 300]}>
        <section className="network-output-panel">
          <header data-tauri-drag-region>
            <button className="toolbar-button" type="button" disabled={Boolean(busy)} onClick={() => void loadInterfaceReport()}>
              <Network size={14} />{navigator.userAgent.includes('Windows') ? 'ipconfig /all' : navigator.userAgent.includes('Linux') ? 'ip address' : 'ifconfig'}
            </button>
            <button className="toolbar-button" type="button" disabled={Boolean(busy)} onClick={() => void loadConnections()}>
              <Globe2 size={14} />netstat
            </button>
            <span className="network-toolbar-space" data-tauri-drag-region />
            {taskId && <button className="toolbar-button" type="button" onClick={() => void cancelScan()}><Square size={13} />{t('action.stop')}</button>}
            <button className="icon-button" type="button" aria-label={t('action.copyOutput')} disabled={!output} onClick={() => void copyOutput()}><ClipboardCopy size={14} /></button>
            <button className="icon-button" type="button" aria-label={t('action.clearOutput')} disabled={!output} onClick={() => setOutput('')}><Trash2 size={14} /></button>
          </header>
          <pre>{output || t('layout.outputPlaceholder')}</pre>
        </section>
        <section className="network-actions">
          <section className="network-conversion">
            <h2>{t('layout.ipv4Long')}</h2>
            <label><span>IPv4</span><input value={ipv4} onChange={(event) => setIpv4(event.target.value)} /></label>
            <div className="network-inline-actions">
              <button type="button" onClick={convertAddress}>{t('action.convert')} ↓</button>
              <button type="button" onClick={convertInteger}>↑ {t('action.convert')}</button>
            </div>
            <label><span>Long</span><input value={longValue} onChange={(event) => setLongValue(event.target.value)} /></label>
          </section>
          <section><h2>{t('layout.ping')}</h2><form className="network-command-row" onSubmit={(event) => {
            event.preventDefault()
            if (!busy) void runPing()
          }}><Search size={14} /><input aria-label={t('layout.ping')} value={pingTarget} onChange={(event) => setPingTarget(event.target.value)} /><button type="submit" disabled={Boolean(busy)}><Play size={13} />PING</button></form></section>
          <section><h2>{t('layout.ipRange')}</h2><form className="network-command-row" onSubmit={(event) => {
            event.preventDefault()
            if (!busy) void probeRange()
          }}><Search size={14} /><input aria-label={t('layout.ipRange')} placeholder={t('layout.ipRangePlaceholder')} value={ipRange} onChange={(event) => setIpRange(event.target.value)} /><button type="submit" disabled={Boolean(busy)}><Play size={13} />{t('layout.scan')}</button></form><p>{t('layout.ipRangeHint')}</p></section>
          <section><h2>{t('layout.portScan')}</h2><form className="network-command-row" onSubmit={(event) => {
            event.preventDefault()
            if (!busy) void scanTarget()
          }}><Search size={14} /><input aria-label={t('layout.portHostPlaceholder')} placeholder={t('layout.portHostPlaceholder')} value={portHost} onChange={(event) => setPortHost(event.target.value)} /><input aria-label={t('layout.portSpecPlaceholder')} placeholder={t('layout.portSpecPlaceholder')} value={portSpec} onChange={(event) => setPortSpec(event.target.value)} /><button type="submit" disabled={Boolean(busy)}><Play size={13} />{t('layout.scan')}</button></form><p>{t('layout.portScanHint')}</p></section>
          <section><h2>{t('layout.resolve')}</h2><form className="network-command-row" onSubmit={(event) => {
            event.preventDefault()
            if (!busy) void resolveTarget()
          }}><Search size={14} /><input aria-label={t('layout.resolve')} value={resolveHost} onChange={(event) => setResolveHost(event.target.value)} /><button type="submit" disabled={Boolean(busy)}><Play size={13} />{t('layout.resolveAction')}</button></form></section>
          <section><h2>{t('layout.whois')}</h2><form className="network-command-row" onSubmit={(event) => {
            event.preventDefault()
            if (!busy) void queryWhois()
          }}><Search size={14} /><input aria-label={t('layout.whois')} value={whoisTarget} onChange={(event) => setWhoisTarget(event.target.value)} /><button type="submit" disabled={Boolean(busy)}><Play size={13} />{t('layout.query')}</button></form></section>
          <section><h2>{t('layout.dns')}</h2><button type="button" disabled={Boolean(busy)} onClick={() => void flushDns()}><RefreshCw size={14} />{t('action.flushDns')}</button></section>
          <section>
            <h2>{t('layout.localAddresses')}</h2>
            <div className="network-local-addresses">
              {(['IPv4', 'IPv6'] as const).map((family) => (
                <div key={family}>
                  <span>{family}</span>
                  <CodeEditor className="text-code-editor network-address-editor" ariaLabel={family}
                    value={addresses[family]} readOnly />
                </div>
              ))}
            </div>
            <button className="icon-button" type="button" aria-label={t('action.refresh')} onClick={() => void refreshAddresses()}>
              <RefreshCw size={14} />
            </button>
          </section>
        </section>
      </ResizableColumns>
      {reportError && <p className="tool-surface-report-error">{t('report.error', { error: reportError })}</p>}
    </main>
  )
}

function uniqueAddresses(interfaces: NetworkInterfaceInfo[], ipv6: boolean): string {
  return [...new Set(interfaces.flatMap((item) => item.addresses).filter((address) => ipv6 ? address.includes(':') : address.includes('.') && !address.includes(':')))].sort().join('\n')
}

function commandTimeout(milliseconds: number): number {
  return Number.isFinite(milliseconds) ? Math.max(1_000, Math.min(120_000, Math.round(milliseconds))) : 30_000
}
