import { ClipboardCopy, MoonStar, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useLocalizedMessages, type LocalizedMessageKey } from '../../app/localizedMessages'
import { diagnosticsApi } from '../../platform/api/diagnosticsApi'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { nativeDesktopApi } from '../../platform/api/nativeDesktopApi'
import type { SystemSnapshot } from '../../platform/contracts/diagnostics'
import { toProductError } from '../../shared/errors'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { formatHardwareBytes, formatHardwareUptime, hardwareGroups, hardwarePlainText, hardwareTabs, type HardwareTab, type HardwareText } from './systemInfo'
import { systemMessages } from './systemMessages'
import './systemWorkspace.css'

type SystemMessageKey = LocalizedMessageKey<typeof systemMessages>
type SystemNotice = { key: SystemMessageKey } | { raw: string }

export function SystemSurface() {
  const { t } = useLocalizedMessages(systemMessages)
  const [snapshot, setSnapshot] = useState<SystemSnapshot>()
  const [notice, setNotice] = useState<SystemNotice>()
  const [busy, setBusy] = useState(true)
  const [tab, setTab] = useState<HardwareTab>('system')
  const [sleepPrevention, setSleepPrevention] = useState<boolean>()
  const [sleepBusy, setSleepBusy] = useState(false)
  const refreshInProgress = useRef(false)
  const noticeText = notice && ('raw' in notice ? notice.raw : t(notice.key))
  const failed = notice && 'raw' in notice
  const { reportError } = useToolSessionReport('system', JSON.stringify({
    collectedAt: snapshot?.collectedAt, os: snapshot?.osName, arch: snapshot?.architecture,
    cores: snapshot?.logicalCores, totalMemory: snapshot?.totalMemoryBytes
  }), snapshot
    ? t('session.summary', { os: `${snapshot.osName} ${snapshot.osVersion}`, arch: snapshot.architecture, cores: snapshot.logicalCores })
    : t('session.pending'))

  useEffect(() => {
    void refresh()
    void nativeDesktopApi.getDisplaySleepStatus('system-tool')
      .then((status) => setSleepPrevention(status.owned))
      .catch(() => setSleepPrevention(false))
  }, [])

  useEffect(() => {
    if (!notice || 'raw' in notice) return
    const timeout = window.setTimeout(() => setNotice(undefined), 2600)
    return () => window.clearTimeout(timeout)
  }, [notice])

  async function refresh(): Promise<void> {
    if (refreshInProgress.current) return
    refreshInProgress.current = true
    setBusy(true)
    setNotice(undefined)
    try {
      setSnapshot(await diagnosticsApi.system())
      setNotice({ key: 'notice.refreshed' })
    } catch (cause) {
      setNotice({ raw: toProductError(cause).message })
    } finally {
      refreshInProgress.current = false
      setBusy(false)
    }
  }

  async function toggleDisplaySleep(): Promise<void> {
    setSleepBusy(true)
    try {
      const status = await nativeDesktopApi.setDisplaySleepPrevention('system-tool', !sleepPrevention)
      setSleepPrevention(status.owned)
      setNotice({ key: status.owned ? 'notice.sleepPrevented' : 'notice.sleepRestored' })
    } catch (cause) {
      setNotice({ raw: toProductError(cause).message })
    } finally {
      setSleepBusy(false)
    }
  }

  const text: HardwareText | null = snapshot ? {
    operatingSystem: t('card.os'), processor: t('card.cpu'), physicalMemory: t('card.memory'),
    platform: t('label.platform'), distribution: t('label.distribution'), kernel: t('label.kernel'),
    architecture: t('fact.architecture'), hostName: t('fact.hostname'), uptime: t('fact.uptime'),
    serial: t('label.serial'), manufacturer: t('label.manufacturer'), model: t('label.model'), timeZone: t('label.timeZone'),
    brand: t('label.brand'), vendor: t('label.vendor'), physicalCores: t('fact.physicalCores'), logicalCores: t('fact.logicalCores'),
    performanceCores: t('label.performanceCores'), efficiencyCores: t('label.efficiencyCores'),
    currentLoad: t('fact.cpuUsage'), cpuManufacturer: t('label.manufacturer'), family: t('label.family'), cpuModel: t('label.model'),
    baseSpeed: t('label.baseSpeed'), maximumSpeed: t('label.maximumSpeed'),
    total: t('label.total'), used: t('fact.used'), available: t('fact.available'), active: t('label.active'), usage: t('label.usage'),
    diskType: t('label.type'), mtu: t('label.mtu'), interfaceName: t('label.interface'), speed: t('label.speed'), status: t('label.status'),
    swapTotal: t('label.swapTotal'), swapUsed: t('label.swapUsed'),
    device: t('label.device'), capacity: t('label.capacity'), filesystem: t('label.filesystem'),
    ipv4: 'IPv4', ipv6: 'IPv6', mac: 'MAC', received: t('label.received'), sent: t('label.sent'),
    uptimeValue: formatHardwareUptime(snapshot.uptimeSeconds),
    bytes: formatHardwareBytes
  } : null
  const groups = snapshot && text ? hardwareGroups(snapshot, tab, text) : []
  const collectedAt = snapshot?.collectedAt
  const collectedTime = collectedAt ? new Date(collectedAt) : undefined

  async function copySnapshot(): Promise<void> {
    if (!groups.length) return
    try {
      await clipboardApi.writeText(hardwarePlainText(groups))
      setNotice({ key: 'notice.copied' })
    } catch (cause) {
      setNotice({ raw: toProductError(cause).message })
    }
  }

  return (
    <main className="utility-workbench system-workbench" data-system-ready={snapshot ? 'true' : 'false'}>
      <h1 className="visually-hidden">{t('title')}</h1>
      <header className="system-toolbar" data-tauri-drag-region>
        <div className="hardware-tabs" role="tablist" aria-label={t('title')} data-tauri-drag-region onKeyDown={(event) => {
          const index = hardwareTabs.indexOf(tab)
          const last = hardwareTabs.length - 1
          const targets: Partial<Record<string, number>> = {
            ArrowLeft: index === 0 ? last : index - 1,
            ArrowRight: index === last ? 0 : index + 1,
            Home: 0,
            End: last
          }
          const next = targets[event.key]
          if (next === undefined) return
          event.preventDefault()
          const target = hardwareTabs[next]!
          setTab(target)
          event.currentTarget.querySelector<HTMLButtonElement>(`#hardware-tab-${target}`)?.focus()
        }}>
          {hardwareTabs.map((id) => <button key={id} type="button" role="tab" id={`hardware-tab-${id}`} aria-selected={tab === id}
            aria-controls="hardware-panel" tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)}>{t(`tab.${id}`)}</button>)}
        </div>
        <div className="system-header-actions">
          <button
            className="icon-ghost system-action"
            type="button"
            disabled={sleepBusy || sleepPrevention === undefined || !window.__TAURI_INTERNALS__}
            aria-label={t('sleep.title')}
            title={t(sleepPrevention ? 'sleep.preventing' : 'sleep.allowed')}
            aria-pressed={sleepPrevention ?? false}
            onClick={() => void toggleDisplaySleep()}
          >
            <MoonStar size={14} />
          </button>
          {collectedTime && Number.isFinite(+collectedTime) && (
            <time dateTime={collectedAt} title={t('snapshot.collectedAt')}>{collectedTime.toLocaleTimeString()}</time>
          )}
          <button className="icon-ghost system-action" type="button" disabled={!groups.length} aria-label={t('action.copy')}
            title={t('action.copy')} onClick={() => void copySnapshot()}><ClipboardCopy size={14} /></button>
          <button className="icon-ghost system-action" type="button" disabled={busy} aria-label={t('action.refresh')}
            title={t('action.refresh')} onClick={() => void refresh()}><RefreshCw size={14} className={busy ? 'spin' : undefined} /></button>
        </div>
      </header>
      {failed && <p className="system-error" role="alert">{noticeText}</p>}
      <section className="hardware-groups" id="hardware-panel" role="tabpanel" aria-labelledby={`hardware-tab-${tab}`} aria-busy={busy}>
        {groups.length === 0 ? <p className="system-empty">{t(busy && !snapshot ? 'notice.loading' : 'empty')}</p> : groups.map((group, index) => (
          <section key={`${group.title}-${index}`} className="hardware-group">
            <h2>{group.title}</h2>
            <dl>{group.items.map((item) => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl>
          </section>
        ))}
      </section>
      <div className={!notice || failed || notice.key === 'notice.refreshed' ? 'visually-hidden' : 'system-toast'} role="status">
        {!failed && noticeText}
      </div>
      {reportError && <p className="tool-surface-report-error">{t('report.error', { error: reportError })}</p>}
    </main>
  )
}

