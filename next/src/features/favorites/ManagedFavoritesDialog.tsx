import { useEffect, useState } from 'react'
import { Dialog } from '@/shared/components/Dialog'
import type { FavoriteRecord } from '@/shared/contracts/favorites'
import { useFavoriteList } from '@/features/favorites/useFavoriteList'
import { useDesktopDialog } from '@/shared/feedback/DesktopDialogProvider'
import { useI18n } from '@/shared/i18n/I18nProvider'

export function ManagedFavoritesDialog({ kind, open, currentValue, onClose, onApply }: { kind: 'cron' | 'regex'; open: boolean; currentValue: string; onClose: () => void; onApply: (value: string) => void }) {
  const { t, language } = useI18n()
  const dialog = useDesktopDialog()
  const { folders, folderId, load, records, selected, setSelected, query, filtering, search } = useFavoriteList(kind)
  const [editing, setEditing] = useState<number>()
  const [name, setName] = useState('')
  const [value, setValue] = useState(currentValue)
  const [description, setDescription] = useState('')
  const [error, setError] = useState('')
  const words = language === 'zh-CN' ? ['编辑', '上移', '下移', '备注', '添加当前表达式'] : language === 'ja-JP' ? ['編集', '上へ', '下へ', 'メモ', '現在の式を追加'] : ['Edit', 'Move up', 'Move down', 'Notes', 'Add current expression']

  async function run(action: () => Promise<unknown>) {
    try { await action(); setError('') } catch (caught) { setError(String(caught)) }
  }
  function edit(record?: FavoriteRecord) {
    setEditing(record?.id)
    setName(record?.name ?? '')
    setValue(record?.value ?? currentValue)
    setDescription(record?.description ?? '')
  }

  async function save() {
    if (!name.trim() || !value.trim() || !folderId) return
    await window.mootool.saveFavorite({ id: editing, kind, folderId, name, value, description })
    edit()
    search('')
    await load()
  }

  async function remove(ids: number[]) {
    const item = ids.length === 1 && records.find(record => record.id === ids[0])
    const message = item ? t('favorite.deleteConfirm', { name: item.name }) : `${t('common.action.delete')} (${ids.length})`
    if (!await dialog.confirm(message, { danger: true })) return
    for (const id of ids) await window.mootool.deleteFavorite(id)
    if (editing && ids.includes(editing)) edit()
    await load()
  }

  function moveButtons(ids: number[]) {
    return ([-1, 1] as const).map((direction, i) => (
      <button className="dialog-button" type="button" key={direction} title={filtering ? t('favorite.sortHint') : undefined}
        disabled={filtering || !ids.length || ids.includes(records[direction === -1 ? 0 : records.length - 1]?.id)}
        onClick={() => void run(async () => {
          const ordered = records.filter(record => ids.includes(record.id))
          if (direction === 1) ordered.reverse()
          for (const record of ordered) await window.mootool.moveFavorite(record.id, direction)
          await load()
        })}>{words[i + 1]}</button>
    ))
  }

  useEffect(() => {
    if (!open) return
    search('')
    edit()
    void run(() => load())
  }, [open])

  async function folderAction(action: 'create' | 'rename' | 'delete') {
    const folder = folders.find(item => item.id === folderId)
    if (action === 'delete') {
      if (!folder || !await dialog.confirm(t('favorite.deleteFolderConfirm', { name: folder.title }), { danger: true })) return
      edit()
      await window.mootool.deleteFavoriteFolder(folder.id)
      await load(); return
    }
    const title = await dialog.prompt(t('favorite.folderName'), { defaultValue: action === 'rename' ? folder?.title : '' })
    if (!title?.trim()) return
    const saved = action === 'create' ? await window.mootool.createFavoriteFolder({ kind, title }) : await window.mootool.renameFavoriteFolder({ id: folderId!, title })
    if (action === 'create') edit()
    await load(saved.id)
  }
  return <Dialog title={t('favorite.title')} open={open} width={820} onClose={onClose}>
    <div className="cron-favorite-toolbar">
      <select aria-label={t('favorite.folder')} value={folderId ?? ''} onChange={event => { edit(); void run(() => load(Number(event.target.value))) }}>{folders.map(folder => <option key={folder.id} value={folder.id}>{folder.title}</option>)}</select>
      {(['create', 'rename', 'delete'] as const).map((action, i) => <button className="dialog-button" type="button" key={action} onClick={() => void run(() => folderAction(action))}>{t((['favorite.newFolder', 'favorite.renameFolder', 'favorite.deleteFolder'] as const)[i])}</button>)}
    </div>
    <form className="cron-favorite-form" onSubmit={event => { event.preventDefault(); void run(save) }}>
      <input aria-label={t('common.name')} placeholder={t('common.name')} value={name} onChange={event => setName(event.target.value)} />
      <input aria-label={t(kind === 'cron' ? 'cron.expression' : 'regex.expression')} value={value} onChange={event => setValue(event.target.value)} />
      <input aria-label={words[3]} placeholder={words[3]} value={description} onChange={event => setDescription(event.target.value)} />
      <button type="button" className="dialog-button" onClick={() => edit()}>{words[4]}</button>
      <button type="submit" className="dialog-button dialog-button--primary" disabled={!name.trim() || !value.trim() || !folderId}>{t('common.save')}</button>
    </form>
    <div className="cron-favorite-toolbar">
      <input className="favorite-search" type="search" aria-label={t('favorite.search')} placeholder={t('favorite.search')}
        value={query} onChange={event => search(event.target.value)} />
      <label><input type="checkbox" aria-label={language === 'zh-CN' ? '全选' : language === 'ja-JP' ? 'すべて選択' : 'Select all'}
        checked={records.length > 0 && selected.length === records.length} disabled={!records.length}
        onChange={event => setSelected(event.target.checked ? records.map(record => record.id) : [])} />{selected.length} / {records.length}</label>
      <button className="dialog-button" disabled={!selected.length} onClick={() => void run(() => remove(selected))}>{t('common.action.delete')}</button>
      {moveButtons(selected)}
    </div>
    {error && <p role="alert" className="result-status--error">{error}</p>}
    <div className="favorite-list">
      {records.length === 0 && <p className="history-empty">{t(filtering ? 'favorite.noMatches' : 'favorite.empty')}</p>}
      {records.map(record => (
        <article className="favorite-item favorite-item--managed" key={record.id}>
          <input type="checkbox" aria-label={record.name} checked={selected.includes(record.id)}
            onChange={event => setSelected(current => event.target.checked ? [...current, record.id] : current.filter(id => id !== record.id))} />
          <button type="button" className="favorite-apply" title={record.value} onClick={() => { onApply(record.value); onClose() }}>
            <strong>{record.name}</strong><code>{record.value}</code>{record.description && <span>{record.description}</span>}
          </button>
          <button className="dialog-button" onClick={() => edit(record)}>{words[0]}</button>
          {moveButtons([record.id])}
          <button className="dialog-button" onClick={() => void run(() => remove([record.id]))}>{t('common.action.delete')}</button>
        </article>
      ))}
    </div>
  </Dialog>
}
