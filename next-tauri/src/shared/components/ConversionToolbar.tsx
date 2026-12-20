import { History } from 'lucide-react'
import type { ReactNode } from 'react'
import { PaneLayoutButton } from './PaneLayoutButton'
import { ToolTabs } from './ToolTabs'

export function ConversionToolbar<T extends string>({
  label, labels, active, onChange, panelId, stacked, onLayoutChange, historyLabel, onHistory, leadingAction, children
}: {
  label: string
  labels: Record<T, string>
  active: T
  onChange(value: T): void
  panelId?: string
  stacked?: boolean
  onLayoutChange?(value: boolean): void
  historyLabel?: string
  onHistory?(): void
  leadingAction?: ReactNode
  children?: ReactNode
}) {
  return (
    <header className="utility-toolbar conversion-toolbar">
      <ToolTabs<T> label={label} labels={labels} active={active} onChange={onChange} panelId={panelId} />
      <span className="conversion-toolbar__space" data-tauri-drag-region aria-hidden="true" />
      {(leadingAction || onLayoutChange || onHistory || children) && <div className="conversion-toolbar__actions">
        {leadingAction}
        {onLayoutChange && <span className="conversion-toolbar__layout"><PaneLayoutButton stacked={!!stacked} onChange={onLayoutChange} /></span>}
        {onHistory && <button className="toolbar-button" type="button" aria-label={historyLabel} title={historyLabel} onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true })
          onHistory()
        }}><History size={14} /><span>{historyLabel}</span></button>}
        {children}
      </div>}
    </header>
  )
}
