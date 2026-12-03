import { ArrowDown, ArrowUp, FolderPlus, Trash2 } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { useI18n } from '../../app/i18n'
import { productToolCatalog, toolGroups } from '../../app/toolCatalog'
import { isValidCustomGroupName, MAX_CUSTOM_GROUP_NAME, MAX_CUSTOM_GROUPS, type CustomToolGroup } from '../../platform/contracts/settings'
import { ToolDialog } from '../../shared/ToolDialog'
import { errorMessage } from '../../shared/errors'
import { useSettings } from '../settings/SettingsProvider'
import './customGroups.css'

const toolChoices = toolGroups.map((group) => ({
  group,
  tools: productToolCatalog.filter((tool) => tool.group === group)
}))

export function CustomGroupDialog({ onClose }: { onClose(): void }) {
  const { settings, save } = useSettings()
  const { t, toolTitle, groupTitle } = useI18n()
  const [initialGroups] = useState(settings.layout.customGroups)
  const [groups, setGroups] = useState(() => initialGroups.map((group) => ({ ...group, toolIds: [...group.toolIds] })))
  const [selectedId, setSelectedId] = useState(initialGroups[0]?.id)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState('')
  const nameInput = useRef<HTMLInputElement>(null)
  const newGroupToFocus = useRef<string | undefined>(undefined)
  const selectedIndex = groups.findIndex((group) => group.id === selectedId)
  const selected = groups[selectedIndex]
  const atLimit = groups.length >= MAX_CUSTOM_GROUPS
  const invalid = groups.some((group) => !isValidCustomGroupName(group.name) || !group.toolIds.length)

  useLayoutEffect(() => {
    if (selectedId && newGroupToFocus.current === selectedId) {
      nameInput.current?.focus({ preventScroll: true })
      nameInput.current?.select()
      newGroupToFocus.current = undefined
    }
  }, [selectedId])

  function createGroup(): void {
    if (atLimit) return
    const id = crypto.randomUUID()
    newGroupToFocus.current = id
    setGroups((current) => [...current, {
      id, name: t('groups.defaultName', { number: current.length + 1 }), toolIds: []
    }])
    setSelectedId(id)
  }

  function updateSelected(patch: Partial<Pick<CustomToolGroup, 'name' | 'toolIds'>>): void {
    setGroups((current) => current.map((group) => group.id === selectedId ? { ...group, ...patch } : group))
  }

  function toggleTool(toolId: string): void {
    const toolIds = selected.toolIds.includes(toolId)
      ? selected.toolIds.filter((item) => item !== toolId)
      : [...selected.toolIds, toolId]
    updateSelected({ toolIds })
  }

  function moveSelected(offset: -1 | 1): void {
    const target = selectedIndex + offset
    if (!selected || target < 0 || target >= groups.length) return
    const next = groups.filter((group) => group.id !== selectedId)
    next.splice(target, 0, selected)
    setGroups(next)
  }

  function deleteSelected(): void {
    const next = groups.filter((group) => group.id !== selectedId)
    setGroups(next)
    setSelectedId(next[Math.min(selectedIndex, next.length - 1)]?.id)
    setConfirmDelete(false)
  }

  async function persist(): Promise<void> {
    if (invalid || saving) return
    setSaving(true)
    setStatus('')
    try {
      await save((current) => {
        if (JSON.stringify(current.layout.customGroups) !== JSON.stringify(initialGroups)) {
          throw new Error(t('groups.changed'))
        }
        return {
          ...current,
          layout: { ...current.layout, customGroups: groups.map((group) => ({ ...group, name: group.name.trim() })) }
        }
      })
      onClose()
    } catch (cause) {
      setStatus(`${t('groups.saveFailed')}. ${errorMessage(cause)}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <ToolDialog title={t('groups.title')} closeLabel={t('groups.close')} width={720} onClose={() => { if (!saving) onClose() }} footer={
      <>
        <button className="tool-dialog-command tool-dialog-command--danger tool-dialog-command--leading" type="button"
          disabled={!selected || saving} onClick={() => setConfirmDelete(true)}>
          <Trash2 size={14} />{t('groups.delete')}
        </button>
        <button className="tool-dialog-command" type="button" disabled={saving} onClick={onClose}>{t('groups.cancel')}</button>
        <button className="tool-dialog-command tool-dialog-command--primary" type="button" disabled={saving || invalid} onClick={() => void persist()}>
          {t('groups.save')}
        </button>
      </>
    }>
      <div className="custom-group-manager">
        <aside className="custom-group-manager__list">
          <button className="custom-group-manager__new" type="button" data-dialog-initial-focus={!selected || undefined}
            disabled={atLimit || saving} onClick={createGroup}><FolderPlus size={15} />{t('groups.add')}</button>
          {atLimit && <small>{t('groups.maximum', { count: MAX_CUSTOM_GROUPS })}</small>}
          <div className="custom-group-manager__groups">
            {groups.length ? groups.map((group) => (
              <button className="custom-group-manager__group" type="button" key={group.id}
                aria-pressed={group.id === selectedId} disabled={saving} onClick={() => setSelectedId(group.id)}>
                <span>{group.name.trim() || t('groups.name')}</span>
                <small aria-label={t('groups.selectedCount', { count: group.toolIds.length })}>{group.toolIds.length}</small>
              </button>
            )) : <p>{t('groups.empty')}</p>}
          </div>
          {groups.length > 1 && <div className="custom-group-manager__sort">
            <button className="tool-dialog-icon" type="button" aria-label={t('groups.moveUp')} title={t('groups.moveUp')}
              disabled={saving || selectedIndex <= 0} onClick={() => moveSelected(-1)}><ArrowUp /></button>
            <button className="tool-dialog-icon" type="button" aria-label={t('groups.moveDown')} title={t('groups.moveDown')}
              disabled={saving || selectedIndex < 0 || selectedIndex === groups.length - 1} onClick={() => moveSelected(1)}><ArrowDown /></button>
          </div>}
        </aside>

        <section className="custom-group-manager__editor">
          {selected ? <>
            <label className="custom-group-manager__name">
              <span>{t('groups.name')}</span>
              <input ref={nameInput} data-dialog-initial-focus value={selected.name} maxLength={MAX_CUSTOM_GROUP_NAME}
                disabled={saving} onChange={(event) => updateSelected({ name: event.target.value })} />
              {!isValidCustomGroupName(selected.name) && <small>{t('groups.nameRequired', { max: MAX_CUSTOM_GROUP_NAME })}</small>}
            </label>
            <fieldset disabled={saving}>
              <legend>{t('groups.tools')}</legend>
              <div className="custom-group-manager__tools">
                {toolChoices.map(({ group, tools }) => (
                  <section key={group}>
                    <h3>{groupTitle(group)}</h3>
                    {tools.map((tool) => (
                      <label key={tool.id}>
                        <input type="checkbox" checked={selected.toolIds.includes(tool.id)} onChange={() => toggleTool(tool.id)} />
                        <tool.icon size={15} aria-hidden="true" />
                        <span>{toolTitle(tool)}</span>
                      </label>
                    ))}
                  </section>
                ))}
              </div>
              {!selected.toolIds.length && <small className="custom-group-manager__validation">{t('groups.toolRequired')}</small>}
            </fieldset>
          </> : <div className="custom-group-manager__placeholder">{t('groups.emptyEditor')}</div>}
        </section>
      </div>
      {status && <p className="custom-group-manager__validation" role="alert">{status}</p>}
      {confirmDelete && selected && <ToolDialog title={t('groups.delete')} closeLabel={t('groups.close')} width={420}
        onClose={() => setConfirmDelete(false)} footer={
          <>
            <button className="tool-dialog-command" type="button" data-dialog-initial-focus onClick={() => setConfirmDelete(false)}>{t('groups.cancel')}</button>
            <button className="tool-dialog-command tool-dialog-command--danger" type="button" onClick={deleteSelected}>{t('groups.delete')}</button>
          </>
        }>
        <p className="tool-dialog-message">{t('groups.deleteConfirm', { name: selected.name.trim() || t('groups.name') })}</p>
      </ToolDialog>}
    </ToolDialog>
  )
}
