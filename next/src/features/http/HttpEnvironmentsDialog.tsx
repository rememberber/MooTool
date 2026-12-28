import { useEffect, useState } from 'react'
import { Dialog } from '@/shared/components/Dialog'
import type { HttpEnvironment } from '@/shared/contracts/network'
import { useDesktopDialog } from '@/shared/feedback/DesktopDialogProvider'
import { useI18n } from '@/shared/i18n/I18nProvider'
import { httpWorkspaceText } from './httpWorkspaceText'

export function HttpEnvironmentsDialog({ open, onClose, environments, selectedId, onChanged, storageAvailable, onError }: {
  open: boolean
  onClose: () => void
  environments: HttpEnvironment[]
  selectedId?: number
  onChanged: (id?: number) => Promise<void>
  storageAvailable: boolean
  onError: (error: unknown) => void
}) {
  const { t, language } = useI18n()
  const l = httpWorkspaceText(language)
  const dialog = useDesktopDialog()
  const [id, setId] = useState<number>()
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [variables, setVariables] = useState('')
  const [secretName, setSecretName] = useState('')
  const [secretValue, setSecretValue] = useState('')
  const [removed, setRemoved] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const current = environments.find(item => item.id === id)

  function select(next?: number) {
    const profile = environments.find(item => item.id === next)
    setId(next); setName(profile?.name ?? ''); setBaseUrl(profile?.baseUrl ?? '')
    setVariables(Object.entries(profile?.variables ?? {}).map(([key, value]) => `${key}=${value}`).join('\n'))
    setSecretName(''); setSecretValue(''); setRemoved([])
  }
  useEffect(() => { if (open) select(selectedId); else { setSecretValue(''); setSecretName('') } }, [open]) // reinitialize only on open
  function close() { setSecretName(''); setSecretValue(''); onClose() }
  async function save() {
    try {
      setBusy(true)
      const pairs = variables.split(/\r?\n/).filter(line => line.trim()).map(line => {
        const delimiter = line.indexOf('=')
        if (delimiter < 1) throw new Error('Expected KEY=value')
        return [line.slice(0, delimiter).trim(), line.slice(delimiter + 1)] as const
      })
      if (Boolean(secretName.trim()) !== Boolean(secretValue)) throw new Error('Both credential name and value are required')
      const saved = await window.mootool.saveHttpEnvironment({
        id, name, baseUrl, variables: Object.fromEntries(pairs),
        secrets: secretName.trim() && secretValue ? { [secretName.trim()]: secretValue } : {},
        removeSecrets: removed
      })
      await onChanged(saved.id)
      close()
    } catch (error) { onError(error) } finally { setBusy(false) }
  }
  async function removeEnvironment() {
    if (!id || !await dialog.confirm(l.deleteEnvironment, { confirmLabel: t('common.action.delete'), danger: true })) return
    try { setBusy(true); await window.mootool.deleteHttpEnvironment(id); await onChanged(undefined); close() }
    catch (error) { onError(error) } finally { setBusy(false) }
  }
  const editable = storageAvailable && !current?.locked && !busy
  return <Dialog title={l.manage} open={open} width={650} onClose={close} footer={<>
    {id && <button className="dialog-button dialog-button--danger" type="button" disabled={busy} onClick={() => void removeEnvironment()}>{t('common.action.delete')}</button>}
    <button className="dialog-button" type="button" onClick={close}>{t('common.cancel')}</button>
    <button className="dialog-button dialog-button--primary" type="button" disabled={!editable || !name.trim() || !baseUrl.trim()} onClick={() => void save()}>{t('common.save')}</button>
  </>}>
    <div className="http-environment-form">
      <label className="vault-new-field"><span>{l.environment}</span><select aria-label={l.environment} value={id ?? ''} onChange={event => select(Number(event.target.value) || undefined)}><option value="">{l.newEnvironment}</option>{environments.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      {!storageAvailable && <p role="status">{l.storageUnavailable}</p>}
      {current?.locked && <p role="status">{l.locked}</p>}
      <label className="vault-new-field"><span>{l.environmentName}</span><input disabled={!editable} value={name} maxLength={100} onChange={event => setName(event.target.value)} /></label>
      <label className="vault-new-field"><span>{l.baseUrl}</span><input disabled={!editable} placeholder="https://api.example.com" value={baseUrl} onChange={event => setBaseUrl(event.target.value)} /></label>
      <label className="dialog-editor-label"><span>{l.variables}</span><textarea rows={4} disabled={!editable} value={variables} placeholder="tenant=example" onChange={event => setVariables(event.target.value)} /></label>
      <p>{l.variableHint}</p>
      <div className="http-environment-secrets">
        <strong>{l.credentials}</strong>
        {(current?.secretNames ?? []).map(key => <label key={key} className="http-environment-remove"><input disabled={!editable} type="checkbox" checked={removed.includes(key)} onChange={event => setRemoved(old => event.target.checked ? [...old, key] : old.filter(item => item !== key))} />{l.remove}: {key}</label>)}
        <label className="vault-new-field"><span>{l.secretName}</span><input value={secretName} disabled={!editable} spellCheck={false} placeholder="TOKEN" onChange={event => setSecretName(event.target.value)} /></label>
        <label className="vault-new-field"><span>{l.secretValue}</span><input value={secretValue} disabled={!editable} type="password" autoComplete="new-password" onChange={event => setSecretValue(event.target.value)} /></label>
      </div>
    </div>
  </Dialog>
}
