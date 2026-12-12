import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { ToolDialog } from '../../shared/ToolDialog'
import { jsonMessages } from './jsonMessages'
import type { JsonPathEntry } from './jsonTools'

const rowHeight = 30
const overscan = 6
const visibleRows = Math.ceil(480 / rowHeight)

export function JsonPathPicker({ entries, selectedPath, onClose, onChoose }: {
  entries: JsonPathEntry[]
  selectedPath: string
  onClose: () => void
  onChoose: (path: string) => void
}) {
  const { t } = useLocalizedMessages(jsonMessages)
  const [selected, setSelected] = useState(() => Math.max(0, entries.findIndex((entry) => entry.path === selectedPath)))
  const [first, setFirst] = useState(0)
  const active = useRef<HTMLButtonElement>(null)
  const current = entries[selected]
  const preview = useMemo(() => typeof current.value === 'string'
    ? current.value : JSON.stringify(current.value, null, 2), [current])

  // Keep the selected row mounted so scrolling never drops keyboard focus.
  const start = Math.max(0, first - overscan)
  const end = Math.min(entries.length, first + visibleRows + overscan)
  const rows = Array.from({ length: end - start }, (_, index) => start + index)
  if (selected < start) rows.unshift(selected)
  if (selected >= end) rows.push(selected)

  useLayoutEffect(() => {
    active.current?.focus({ preventScroll: true })
    active.current?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  function navigate(event: KeyboardEvent<HTMLDivElement>): void {
    const page = Math.max(1, Math.floor(event.currentTarget.clientHeight / rowHeight))
    let next = selected
    switch (event.key) {
      case 'Home': next = 0; break
      case 'End': next = entries.length - 1; break
      case 'ArrowUp': next--; break
      case 'ArrowDown': next++; break
      case 'PageUp': next -= page; break
      case 'PageDown': next += page; break
      case 'Enter': onChoose(current.path); break
      default: return
    }
    event.preventDefault()
    setSelected(Math.max(0, Math.min(next, entries.length - 1)))
  }

  return (
    <ToolDialog width={760} title={t('pathPicker.title')} closeLabel={t('find.close')} onClose={onClose} footer={
      <>
        <button className="tool-dialog-command" type="button" onClick={onClose}>{t('dialog.cancel')}</button>
        <button className="tool-dialog-command tool-dialog-command--primary" type="button"
          onClick={() => onChoose(current.path)}>{t('pathPicker.use')}</button>
      </>
    }>
      <div className="json-path-picker" style={{ maxHeight: Math.min(480, Math.max(400, entries.length * rowHeight + 14)) }}>
        <div className="json-path-picker-list" onKeyDown={navigate}
          onScroll={(event) => setFirst(Math.floor(event.currentTarget.scrollTop / rowHeight))}>
          <div style={{ height: entries.length * rowHeight }}>
            {rows.map((index) => {
              const entry = entries[index]
              const isActive = index === selected
              return (
                <button key={index} type="button" aria-pressed={isActive} title={entry.path}
                  tabIndex={isActive ? 0 : -1} ref={isActive ? active : undefined}
                  data-dialog-initial-focus={isActive || undefined}
                  style={{ top: index * rowHeight, height: rowHeight, paddingInlineStart: `min(${10 + entry.depth * 18}px, 55%)` }}
                  onClick={() => setSelected(index)} onDoubleClick={() => onChoose(entry.path)}>
                  <span>{entry.label}</span><small>{entry.path}</small>
                </button>
              )
            })}
          </div>
        </div>
        <div className="json-path-picker-preview">
          <span>{t('pathPicker.path')}</span>
          <code>{current.path}</code>
          <span>{t('pathPicker.preview')}</span>
          <pre key={selected}>{preview}</pre>
        </div>
      </div>
    </ToolDialog>
  )
}
