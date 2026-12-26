import { useSettings } from '../settings/SettingsProvider'
import { useEffect, useRef, useState } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { useWorkspaceData } from '../settings/useWorkspaceData'
import { useProductImportRevision } from '../../platform/api/useProductImportRevision'
import type { FavoriteFolder, NamedFavorite } from '../../platform/contracts/localData'
import { ToolDialog } from '../../shared/ToolDialog'
import { toProductError } from '../../shared/errors'
import { FavoriteActionDialog } from './FavoriteActionDialog'
import { useFavoriteList } from './useFavoriteList'
import { toolFavoriteMessages } from './toolFavoriteMessages'
import './managedFavoritesDialog.css'

type ExpressionKind = 'cron' | 'regex'
type Direction = -1 | 1
type FavoriteForm = Pick<NamedFavorite, 'name' | 'value' | 'description'> & { id?: number }
type FolderRequest = { kind: 'create' } | { kind: 'rename'; folder: FavoriteFolder }
type DeleteRequest = { kind: 'deleteFolder'; folder: FavoriteFolder } | { kind: 'deleteRecords'; ids: number[] }
type FavoriteRequest = FolderRequest | DeleteRequest

type ManagedFavoritesProps = {
  kind: ExpressionKind
  currentValue: string
  onApply(value: string): void
}

export function ManagedFavoritesDialog({ open, onClose, ...props }: ManagedFavoritesProps & {
  open: boolean
  onClose: () => void
}) {
  const { workspace } = useSettings()
  const lastFolder = useRef<{ key: string; id?: number }>(undefined)
  if (!open || !workspace) return null
  return <FavoritesWindow key={workspace.key} {...props} initialFolderId={lastFolder.current?.key === workspace.key ? lastFolder.current.id : undefined} onClose={(id) => {
    lastFolder.current = { key: workspace.key, id }
    onClose()
  }} />
}

function FavoritesWindow({ kind, currentValue, initialFolderId, onClose, onApply }: ManagedFavoritesProps & {
  initialFolderId?: number
  onClose(folderId: number | undefined): void
}) {
  const localDataApi = useWorkspaceData()
  const { t } = useLocalizedMessages(toolFavoriteMessages)
  const [folders, setFolders] = useState<FavoriteFolder[]>([])
  const [folderId, setFolderId] = useState<number>()
  const { records, replace, query, filtering, search, selected, setSelected } = useFavoriteList()
  const [form, setForm] = useState<FavoriteForm>({ name: '', value: currentValue, description: '' })
  const [request, setRequest] = useState<FavoriteRequest>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const running = useRef(false)
  const importRevision = useProductImportRevision()
  const loadedImportRevision = useRef(0)
  const selectAllRef = useRef<HTMLInputElement>(null)
  const folder = folders.find((item) => item.id === folderId)
  const selection = new Set(selected)
  const allSelected = records.length > 0 && selected.length === records.length

  async function load(preferred = folderId): Promise<void> {
    const list = await localDataApi.listFavoriteFolders(kind)
    const id = list.find((item) => item.id === preferred)?.id ?? list[0]?.id
    const items = id === undefined ? [] : await localDataApi.listNamedFavorites(kind, id)
    const listedIds = new Set(items.map((item) => item.id))
    setFolders(list)
    setFolderId(id)
    replace(items, id !== folderId)
    setForm((current) => id !== folderId || (current.id !== undefined && !listedIds.has(current.id))
      ? { name: '', value: currentValue, description: '' }
      : current)
  }

  async function run(action: () => Promise<void>): Promise<void> {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (cause) {
      setError(toProductError(cause).message)
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  useEffect(() => { void run(() => load(initialFolderId)) }, [kind, initialFolderId])
  useEffect(() => {
    if (busy || loadedImportRevision.current === importRevision) return
    loadedImportRevision.current = importRevision
    void run(() => load())
  }, [busy, importRevision])
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = selected.length > 0 && !allSelected
  }, [allSelected, selected.length])

  function updateCollection(action: () => Promise<number | void>): Promise<void> {
    return run(async () => {
      let preferred: number | void
      try {
        preferred = await action()
      } catch (cause) {
        // A multi-record operation can have completed some calls before failing.
        await load().catch(() => undefined)
        throw cause
      }
      await load(preferred ?? folderId)
    })
  }

  function canMove(direction: Direction): boolean {
    const edge = records[direction === -1 ? 0 : records.length - 1]
    return !filtering && !busy && selected.length > 0 && edge !== undefined && !selection.has(edge.id)
  }

  function moveSelection(direction: Direction) {
    if (!canMove(direction)) return
    const ordered = records.filter((record) => selection.has(record.id))
    if (direction === 1) ordered.reverse()
    return updateCollection(async () => {
      for (const record of ordered) await localDataApi.moveNamedFavorite(record.id, direction)
    })
  }

  function saveFavorite() {
    if (folderId === undefined) return
    void updateCollection(async () => {
      await localDataApi.saveNamedFavorite({ ...form, kind, folderId })
      search('')
      setForm((current) => ({ ...current, id: undefined, name: '' }))
    })
  }

  function openRequest(button: HTMLButtonElement, nextRequest: FavoriteRequest) {
    button.focus({ preventScroll: true })
    setRequest(nextRequest)
  }

  function completeRequest(current: FavoriteRequest, title: string) {
    setRequest(undefined)
    void updateCollection(async () => {
      switch (current.kind) {
        case 'create':
          return (await localDataApi.createFavoriteFolder(kind, title)).id
        case 'rename':
          return (await localDataApi.renameFavoriteFolder(current.folder.id, title)).id
        case 'deleteFolder':
          await localDataApi.deleteFavoriteFolder(current.folder.id)
          break
        case 'deleteRecords':
          for (const id of current.ids) await localDataApi.deleteNamedFavorite(id)
          break
      }
    })
  }

  return (
    <ToolDialog width={820} title={t('dialog.title')} closeLabel={t('dialog.close')} onClose={() => onClose(folderId ?? initialFolderId)}>
      <div className="managed-favorite-toolbar">
        <select data-dialog-initial-focus aria-label={t('dialog.folder')} aria-disabled={busy} value={folderId ?? ''} onChange={(event) => {
          const id = Number(event.currentTarget.value)
          void run(() => load(id))
        }}>
          {folders.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
        <button className="tool-dialog-command" type="button" disabled={busy}
          onClick={(event) => openRequest(event.currentTarget, { kind: 'create' })}>{t('dialog.newFolder')}</button>
        <button className="tool-dialog-command" type="button" disabled={busy || !folder} onClick={(event) => {
          if (folder) openRequest(event.currentTarget, { kind: 'rename', folder })
        }}>{t('dialog.renameFolder')}</button>
        <button className="tool-dialog-command" type="button" disabled={busy || !folder} onClick={(event) => {
          if (folder) openRequest(event.currentTarget, { kind: 'deleteFolder', folder })
        }}>{t('dialog.deleteFolder')}</button>
      </div>

      <form className="managed-favorite-form" onSubmit={(event) => {
        event.preventDefault()
        if (!busy && form.name.trim() && form.value.trim()) saveFavorite()
      }}>
        <input aria-label={t('dialog.name')} placeholder={t('dialog.name')} value={form.name} disabled={busy}
          onChange={(event) => setForm({ ...form, name: event.currentTarget.value })} />
        <input aria-label={t(kind === 'cron' ? 'dialog.cronExpression' : 'dialog.regexExpression')} value={form.value} disabled={busy}
          onChange={(event) => setForm({ ...form, value: event.currentTarget.value })} />
        <input aria-label={t('dialog.notes')} placeholder={t('dialog.notes')} value={form.description} disabled={busy}
          onChange={(event) => setForm({ ...form, description: event.currentTarget.value })} />
        <button className="tool-dialog-command" type="submit" disabled={busy || !form.name.trim() || !form.value.trim() || folderId === undefined}>{t('dialog.save')}</button>
        <button className="tool-dialog-command" type="button" disabled={busy} onClick={() => setForm({ name: '', value: currentValue, description: '' })}>{t('dialog.addCurrent')}</button>
      </form>

      <div className="managed-favorite-toolbar">
        <input className="favorite-search" type="search" placeholder={t('favorite.search')} aria-label={t('favorite.search')}
          disabled={busy} value={query} onChange={event => search(event.currentTarget.value)} />
        <label>
          <input ref={selectAllRef} type="checkbox" aria-label={t('dialog.selectAll')} checked={allSelected} disabled={busy || records.length === 0}
            onChange={(event) => setSelected(event.currentTarget.checked ? records.map((record) => record.id) : [])} />
          <span>{selected.length} / {records.length}</span>
        </label>
        <button className="tool-dialog-command" type="button" disabled={busy || selected.length === 0}
          onClick={(event) => openRequest(event.currentTarget, { kind: 'deleteRecords', ids: selected })}>{t('dialog.delete')}</button>
        <button className="tool-dialog-command" type="button" title={filtering ? t('favorite.sortHint') : undefined} disabled={!canMove(-1)} onClick={() => void moveSelection(-1)}>{t('dialog.up')}</button>
        <button className="tool-dialog-command" type="button" title={filtering ? t('favorite.sortHint') : undefined} disabled={!canMove(1)} onClick={() => void moveSelection(1)}>{t('dialog.down')}</button>
      </div>
      {error && <p className="managed-favorite-error" role="alert">{error}</p>}
      <div className="managed-favorite-list" aria-busy={busy}>
        {records.length === 0 ? <p>{t(filtering ? 'favorite.noMatches' : 'dialog.empty')}</p> : records.map((record, index) => (
          <article className="managed-favorite-item" key={record.id}>
            <input type="checkbox" aria-label={record.name} checked={selection.has(record.id)} disabled={busy} onChange={(event) => {
              const { checked } = event.currentTarget
              setSelected((current) => checked ? [...current, record.id] : current.filter((id) => id !== record.id))
            }} />
            <button className="managed-favorite-item__apply" type="button" disabled={busy} onClick={() => { onApply(record.value); onClose(folderId) }}>
              <strong>{record.name}</strong><code>{record.value}</code><span>{record.description}</span>
            </button>
            <button className="tool-dialog-command" type="button" disabled={busy} onClick={() => setForm({
              id: record.id, name: record.name, value: record.value, description: record.description
            })}>{t('dialog.edit')}</button>
            <button className="tool-dialog-command" type="button" title={filtering ? t('favorite.sortHint') : undefined} disabled={busy || filtering || index === 0}
              onClick={() => void updateCollection(() => localDataApi.moveNamedFavorite(record.id, -1))}>{t('dialog.up')}</button>
            <button className="tool-dialog-command" type="button" title={filtering ? t('favorite.sortHint') : undefined} disabled={busy || filtering || index === records.length - 1}
              onClick={() => void updateCollection(() => localDataApi.moveNamedFavorite(record.id, 1))}>{t('dialog.down')}</button>
            <button className="tool-dialog-command" type="button" disabled={busy}
              onClick={event => openRequest(event.currentTarget, { kind: 'deleteRecords', ids: [record.id] })}>{t('dialog.delete')}</button>
          </article>
        ))}
      </div>

      {request && (request.kind === 'create' || request.kind === 'rename'
        ? <FavoriteActionDialog onClose={() => setRequest(undefined)} prompt={{
          initialValue: request.kind === 'rename' ? request.folder.title : undefined,
          onConfirm: (title) => completeRequest(request, title)
        }} />
        : <FavoriteActionDialog onClose={() => setRequest(undefined)} onConfirm={() => completeRequest(request, '')}
          message={request.kind === 'deleteFolder'
            ? t('dialog.deleteExpressionFolderConfirm', { name: request.folder.title })
            : request.ids.length === 1
              ? t('favorite.deleteConfirm', { name: records.find(record => record.id === request.ids[0])?.name ?? '' })
              : `${t('dialog.delete')} (${request.ids.length})`} />)}
    </ToolDialog>
  )
}
