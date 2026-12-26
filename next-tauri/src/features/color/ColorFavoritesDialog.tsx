import { useSettings } from '../settings/SettingsProvider'
import { Check, FolderPlus, MoreHorizontal, Star } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { useWorkspaceData } from '../settings/useWorkspaceData'
import { useProductImportRevision } from '../../platform/api/useProductImportRevision'
import type { FavoriteFolder, NamedFavorite } from '../../platform/contracts/localData'
import { ToolDialog } from '../../shared/ToolDialog'
import { toProductError } from '../../shared/errors'
import { FavoriteActionDialog } from '../favorites/FavoriteActionDialog'
import { useFavoriteList } from '../favorites/useFavoriteList'
import { toolFavoriteMessages } from '../favorites/toolFavoriteMessages'
import { colorMessages } from './colorMessages'
import { ColorToolError, parseFavoriteColor, parseHexColor, rgbToHex } from './colorTools'
import './colorFavoritesDialog.css'

type Mode = 'save' | 'manage'
type Direction = -1 | 1
type ColorDraft = Pick<NamedFavorite, 'name' | 'value' | 'description'>
type MenuPosition = { trigger: HTMLElement; left: number; top: number }
type CollectionMenu = MenuPosition & ({ kind: 'folders' } | { kind: 'colors'; ids: number[] })
type Request = { kind: 'create' } | { kind: 'rename'; folder: FavoriteFolder }
  | { kind: 'deleteFolder'; folder: FavoriteFolder } | { kind: 'deleteColors'; ids: number[] }

type ColorFavoritesProps = {
  color: string
  onApply(value: string): void
  onSaved(): void
}

export function ColorFavoritesDialog({ mode, onClose, ...props }: ColorFavoritesProps & {
  mode: Mode | null
  onClose(): void
}) {
  const { workspace } = useSettings()
  const lastFolders = useRef<Partial<Record<Mode, { key: string; id?: number }>>>({})
  if (!mode || !workspace) return null
  const last = lastFolders.current[mode]
  return <ColorFavoritesWindow key={workspace.key + mode} {...props} mode={mode} initialFolder={last?.key === workspace.key ? last.id : undefined}
    onClose={(id) => {
      lastFolders.current[mode] = { key: workspace.key, id }
      onClose()
    }} />
}

function ColorFavoritesWindow({ color, mode, initialFolder, onClose, onApply, onSaved }: ColorFavoritesProps & {
  mode: Mode
  initialFolder?: number
  onClose(folderId?: number): void
}) {
  const localDataApi = useWorkspaceData()
  const { t } = useLocalizedMessages(colorMessages)
  const { t: foldersText } = useLocalizedMessages(toolFavoriteMessages)
  const [folders, setFolders] = useState<FavoriteFolder[]>([])
  const [folderId, setFolderId] = useState<number>()
  const { records, replace, query, filtering, search, selected: selection, setSelected: setSelection } = useFavoriteList()
  const [selecting, setSelecting] = useState(false)
  const [editor, setEditor] = useState<{ record?: NamedFavorite }>()
  const [request, setRequest] = useState<Request>()
  const [menu, setMenu] = useState<CollectionMenu>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const running = useRef(false)
  const importRevision = useProductImportRevision()
  const loadedImportRevision = useRef(0)
  const anchor = useRef<number | undefined>(undefined)
  const menuRef = useRef<HTMLDivElement>(null)
  const folder = folders.find((item) => item.id === folderId)
  const favoriteColor = rgbToHex(parseHexColor(color), false)
  const defaultDraft = { name: `Color-${favoriteColor}`, value: favoriteColor, description: '' }
  const close = () => onClose(folderId ?? initialFolder)

  async function load(preferred = folderId) {
    const nextFolders = await localDataApi.listFavoriteFolders('color')
    const id = nextFolders.find((item) => item.id === preferred)?.id ?? nextFolders[0]?.id
    const items = id === undefined || mode === 'save' ? [] : await localDataApi.listNamedFavorites('color', id)
    setFolders(nextFolders)
    setFolderId(id)
    replace(items, id !== folderId)
    if (id !== folderId) anchor.current = undefined
  }

  async function run(action: () => Promise<unknown>) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (cause) {
      setError(cause instanceof ColorToolError ? t('favorite.invalidColor') : toProductError(cause).message)
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  useEffect(() => { void run(() => load(initialFolder)) }, [initialFolder])
  useEffect(() => {
    if (busy || loadedImportRevision.current === importRevision) return
    loadedImportRevision.current = importRevision
    void run(() => load())
  }, [busy, importRevision])

  useLayoutEffect(() => {
    const element = menuRef.current
    const frame = element?.closest('dialog')
    if (!menu || !element || !frame) return
    const { left, top, width, height } = frame.getBoundingClientRect()
    const bounds = element.getBoundingClientRect()
    // Translate viewport coordinates to the dialog's padding box.
    element.style.left = `${Math.max(7, Math.min(menu.left - left - 1, width - bounds.width - 8))}px`
    element.style.top = `${Math.max(7, Math.min(menu.top - top - 1, height - bounds.height - 8))}px`
    element.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
  }, [menu])

  useEffect(() => {
    if (!menu) return
    function outside(event: PointerEvent) {
      const target = event.target as Node
      if (!menuRef.current?.contains(target) && !menu?.trigger.contains(target)) setMenu(undefined)
    }
    const dismiss = () => setMenu(undefined)
    document.addEventListener('pointerdown', outside)
    window.addEventListener('resize', dismiss)
    window.addEventListener('blur', dismiss)
    return () => {
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('blur', dismiss)
    }
  }, [menu])

  function dismissMenu() {
    menu?.trigger.focus({ preventScroll: true })
    setMenu(undefined)
  }

  function completeRequest(active: Request, title = '') {
    setRequest(undefined)
    void run(async () => {
      switch (active.kind) {
        case 'create':
          await load((await localDataApi.createFavoriteFolder('color', title)).id)
          break
        case 'rename':
          await load((await localDataApi.renameFavoriteFolder(active.folder.id, title)).id)
          break
        case 'deleteFolder':
          await localDataApi.deleteFavoriteFolder(active.folder.id)
          await load()
          break
        case 'deleteColors':
          await changeRecords(active.ids, (id) => localDataApi.deleteNamedFavorite(id))
          break
      }
    })
  }

  async function changeRecords(ids: number[], action: (id: number) => Promise<unknown>) {
    try {
      for (const id of ids) await action(id)
    } catch (cause) {
      // Some records may already have been updated when an operation fails.
      await load().catch(() => undefined)
      throw cause
    }
    await load()
  }

  function canMove(ids: number[], direction: Direction) {
    const edge = records[direction === -1 ? 0 : records.length - 1]
    return !filtering && !busy && ids.length > 0 && edge !== undefined && !ids.includes(edge.id)
  }

  function move(ids: number[], direction: Direction) {
    if (!canMove(ids, direction)) return
    const ordered = records.filter((record) => ids.includes(record.id)).map((record) => record.id)
    if (direction === 1) ordered.reverse()
    void run(() => changeRecords(ordered, (id) => localDataApi.moveNamedFavorite(id, direction)))
  }

  function choose(record: NamedFavorite, event: React.MouseEvent) {
    if (!selecting && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
      onApply(record.value)
      close()
      return
    }
    setSelecting(true)
    const start = records.findIndex((item) => item.id === anchor.current)
    if (event.shiftKey && start !== -1) {
      const end = records.indexOf(record)
      setSelection(records.slice(Math.min(start, end), Math.max(start, end) + 1).map((item) => item.id))
    } else {
      anchor.current = record.id
      setSelection((current) => current.includes(record.id) ? current.filter((id) => id !== record.id) : [...current, record.id])
    }
  }

  function openRecordMenu(record: NamedFavorite, trigger: HTMLElement, left: number, top: number) {
    if (busy) return
    setMenu({
      kind: 'colors', trigger, left, top,
      ids: selecting && selection.includes(record.id) ? selection : [record.id]
    })
  }

  function save(draft: ColorDraft) {
    if (folderId === undefined) return
    void run(async () => {
      const value = parseFavoriteColor(draft.value)
      await localDataApi.saveNamedFavorite({ ...draft, id: editor?.record?.id, kind: 'color', folderId, value })
      if (mode === 'save') {
        onSaved()
        close()
      } else {
        setEditor(undefined)
        await load()
      }
    })
  }

  const folderSelect = (
    <select aria-label={foldersText('dialog.folder')} aria-disabled={busy} value={folderId ?? ''} onChange={(event) => {
      const id = Number(event.currentTarget.value)
      void run(() => load(id))
    }} data-dialog-initial-focus={mode === 'manage' ? true : undefined}>
      {folders.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
    </select>
  )
  const requestDialog = request && (request.kind === 'create' || request.kind === 'rename'
    ? <FavoriteActionDialog title={mode === 'save' ? foldersText('dialog.newFolder') : undefined}
      onClose={() => setRequest(undefined)} prompt={{
        initialValue: request.kind === 'rename' ? request.folder.title : undefined,
        confirmLabel: mode === 'save' ? t('favorite.add') : undefined,
        onConfirm: (title) => completeRequest(request, title)
      }} />
    : <FavoriteActionDialog onClose={() => setRequest(undefined)} onConfirm={() => completeRequest(request)}
      message={request.kind === 'deleteFolder'
        ? foldersText('dialog.deleteFolderConfirm', { name: request.folder.title })
        : `${t('favorite.delete')} (${request.ids.length})`} />)

  if (mode === 'save') {
    return <ColorFavoriteEditor draft={defaultDraft} onSave={save} onClose={close} busy={busy}
      error={error} canSave={folderId !== undefined} folderField={
        <div className="color-favorite-field">
          <span>{foldersText('dialog.folder')}</span>
          <div className="color-favorite-folder-select">
            {folderSelect}
            <button className="tool-dialog-command" type="button" disabled={busy} onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true })
              setRequest({ kind: 'create' })
            }}><FolderPlus size={14} />{foldersText('dialog.newFolder')}</button>
          </div>
        </div>
      }>
      {requestDialog}
    </ColorFavoriteEditor>
  }

  const editRecord = menu?.kind === 'colors' && menu.ids.length === 1 ? records.find((record) => record.id === menu.ids[0]) : undefined
  const contextMenu = menu && (
    <div ref={menuRef} className={menu.kind === 'folders' ? 'color-collection-folder-menu' : 'color-collection-context-menu'} role="menu" onKeyDown={(event) => {
      if (event.key === 'Tab') {
        event.preventDefault()
        dismissMenu()
        return
      }
      const direction = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
      if (!direction) return
      event.preventDefault()
      const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
      buttons[(index + direction + buttons.length) % buttons.length]?.focus()
    }}>
      {menu.kind === 'folders' ? (
        <>
          <button role="menuitem" type="button" onClick={() => { dismissMenu(); setRequest({ kind: 'create' }) }}>{foldersText('dialog.newFolder')}</button>
          <button role="menuitem" type="button" disabled={!folder} onClick={() => {
            dismissMenu()
            if (folder) setRequest({ kind: 'rename', folder })
          }}>{foldersText('dialog.renameFolder')}</button>
          <button role="menuitem" type="button" disabled={!folder} onClick={() => {
            dismissMenu()
            if (folder) setRequest({ kind: 'deleteFolder', folder })
          }}>{foldersText('dialog.deleteFolder')}</button>
        </>
      ) : (
        <>
          <button role="menuitem" type="button" disabled={!editRecord} onClick={() => {
            dismissMenu()
            setError('')
            if (editRecord) setEditor({ record: editRecord })
          }}>{t('favorite.edit')}</button>
          {([-1, 1] as const).map((direction) => (
            <button key={direction} role="menuitem" type="button" title={filtering ? foldersText('favorite.sortHint') : undefined} disabled={!canMove(menu.ids, direction)}
              onClick={() => { dismissMenu(); move(menu.ids, direction) }}>{t(direction === -1 ? 'favorite.up' : 'favorite.down')}</button>
          ))}
          <button role="menuitem" type="button" onClick={() => {
            dismissMenu()
            setRequest({ kind: 'deleteColors', ids: menu.ids })
          }}>{t('favorite.delete')}</button>
        </>
      )}
    </div>
  )

  return (
    <ToolDialog title={t('action.favorites')} closeLabel={foldersText('dialog.close')} onClose={menu ? dismissMenu : close}
      footer={<span className="color-collection-hint">{t('favorite.hint')}</span>} overlay={contextMenu}>
      <div className="color-collection-toolbar">
        {folderSelect}
        <button className="color-collection-folder-toggle" type="button" aria-label={t('favorite.folderActions')}
          aria-haspopup="menu" aria-expanded={menu?.kind === 'folders'} disabled={busy} onClick={(event) => {
            if (menu?.kind === 'folders') { dismissMenu(); return }
            const trigger = event.currentTarget
            const { left, bottom } = trigger.getBoundingClientRect()
            setMenu({ kind: 'folders', trigger, left, top: bottom })
          }}><MoreHorizontal size={16} /></button>
        <input className="favorite-search" type="search" aria-label={foldersText('favorite.search')} placeholder={foldersText('favorite.search')}
          value={query} disabled={busy} onChange={event => { search(event.currentTarget.value); anchor.current = undefined }} />
        <button className="tool-dialog-command" type="button" disabled={busy} onClick={() => {
          setSelecting(!selecting)
          setSelection([])
          anchor.current = undefined
        }}>{t(selecting ? 'favorite.done' : 'favorite.select')}</button>
        <button className="tool-dialog-command" type="button" disabled={busy || !folder} onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true })
          setError('')
          setEditor({})
        }}>{t('action.favorite')}</button>
      </div>
      {selecting && <div className="color-collection-selection">
        <button className="toolbar-button" type="button" disabled={busy || !records.length}
          onClick={() => setSelection(records.map((item) => item.id))}>{t('favorite.selectAll')}</button>
        <span>{selection.length} / {records.length}</span>
        <span className="color-collection-spacer" />
        {([-1, 1] as const).map((direction) => (
          <button className="toolbar-button" type="button" key={direction} title={filtering ? foldersText('favorite.sortHint') : undefined} disabled={!canMove(selection, direction)}
            onClick={() => move(selection, direction)}>{t(direction === -1 ? 'favorite.up' : 'favorite.down')}</button>
        ))}
        <button className="toolbar-button" type="button" disabled={busy || !selection.length} onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true })
          setRequest({ kind: 'deleteColors', ids: selection })
        }}>{t('favorite.delete')}</button>
      </div>}
      {error && !editor && <p className="color-favorite-error" role="alert">{error}</p>}
      <div className="color-collection-grid" aria-busy={busy}>
        {!records.length && <p className="color-collection-empty">{foldersText(filtering ? 'favorite.noMatches' : 'dialog.empty')}</p>}
        {records.map((record) => {
          const selected = selection.includes(record.id)
          return <article className={selected ? 'color-collection-card color-collection-card--selected' : 'color-collection-card'} key={record.id}
            onContextMenu={(event) => {
              event.preventDefault()
              const trigger = event.currentTarget.querySelector('button')
              if (trigger) openRecordMenu(record, trigger, event.clientX, event.clientY)
            }}>
            <button className="color-collection-apply" type="button" aria-label={`${record.name} ${record.value}`}
              aria-pressed={selecting ? selected : undefined} disabled={busy} onClick={(event) => choose(record, event)}>
              <span className="color-collection-swatch" style={{ backgroundColor: preview(record.value) }} />
              <span className="color-collection-caption"><strong>{record.name}</strong><code>{record.value}</code></span>
              {selecting && selected && <span aria-hidden="true" className="color-collection-check"><Check size={14} /></span>}
            </button>
            <button className="color-collection-more" type="button" aria-haspopup="menu" aria-label={`${t('favorite.edit')} · ${record.name}`}
              disabled={busy} onClick={(event) => {
                const { right, bottom } = event.currentTarget.getBoundingClientRect()
                openRecordMenu(record, event.currentTarget, right, bottom)
              }}><MoreHorizontal size={16} /></button>
          </article>
        })}
      </div>
      {editor && <ColorFavoriteEditor draft={editor.record ?? defaultDraft} onSave={save} busy={busy}
        canSave={folderId !== undefined} onClose={() => { setEditor(undefined); setError('') }} error={error} />}
      {requestDialog}
    </ToolDialog>
  )
}

function ColorFavoriteEditor({ draft, folderField, busy, canSave, error, onClose, onSave, children }: {
  draft: ColorDraft
  folderField?: ReactNode
  busy: boolean
  canSave: boolean
  error: string
  onClose(): void
  onSave(draft: ColorDraft): void
  children?: ReactNode
}) {
  const { t } = useLocalizedMessages(colorMessages)
  const { t: foldersText } = useLocalizedMessages(toolFavoriteMessages)
  const [fields, setFields] = useState(draft)
  const formId = useId()
  const quickSave = Boolean(folderField)
  const valid = !busy && canSave && Boolean(fields.name.trim() && fields.value.trim())
  return <ToolDialog width={440} title={t(quickSave ? 'favorite.saveColor' : 'favorite.edit')} closeLabel={foldersText('dialog.close')} onClose={onClose}
    footer={
      <>
        <button className="tool-dialog-command" type="button" onClick={onClose}>{t('favorite.cancel')}</button>
        <button className="tool-dialog-command tool-dialog-command--primary" form={formId} type="submit" disabled={!valid}>
          {quickSave && <Star size={14} />}{t(quickSave ? 'action.favorite' : 'favorite.save')}
        </button>
      </>
    }>
    <form id={formId} onSubmit={(event) => {
      event.preventDefault()
      if (valid) onSave(fields)
    }}>
      <div className="color-favorite-preview"><span style={{ backgroundColor: preview(fields.value) }} /><strong>{fields.value}</strong></div>
      {folderField}
      <label className="color-favorite-field">{t('favorite.name')}
        <input data-dialog-initial-focus value={fields.name} readOnly={busy} onChange={(event) => setFields({ ...fields, name: event.currentTarget.value })} />
      </label>
      {!quickSave && (
        <>
          <label className="color-favorite-field">HEX / RGB
            <input value={fields.value} readOnly={busy} onChange={(event) => setFields({ ...fields, value: event.currentTarget.value })} />
          </label>
          <label className="color-favorite-field">{t('favorite.notes')}
            <input value={fields.description} readOnly={busy} onChange={(event) => setFields({ ...fields, description: event.currentTarget.value })} />
          </label>
        </>
      )}
      {error && <p className="color-favorite-error" role="alert">{error}</p>}
    </form>
    {children}
  </ToolDialog>
}

function preview(value: string): string {
  try { return parseFavoriteColor(value) } catch { return 'transparent' }
}
