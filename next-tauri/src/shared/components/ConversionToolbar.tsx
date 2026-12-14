import { History } from 'lucide-react'
import type { ReactNode } from 'react'
import { PaneLayoutButton } from './PaneLayoutButton'
import { ToolTabs } from './ToolTabs'

export function ConversionToolbar<T extends string>({
  label, labels, active, onChange, stacked, onLayoutChange, historyLabel, onHistory, children
}: {
  label: string
  labels: Record<T, string>
  active: T
  onChange(value: T): void
  stacked: boolean
  onLayoutChange(value: boolean): void
  historyLabel: string
  onHistory(): void
  children?: ReactNode
}) {
  return (
    <header className="utility-toolbar conversion-toolbar">
      <ToolTabs<T> label={label} labels={labels} active={active} onChange={onChange} />
      <span className="conversion-toolbar__space" data-tauri-drag-region aria-hidden="true" />
      <div className="conversion-toolbar__actions">
        <PaneLayoutButton stacked={stacked} onChange={onLayoutChange} />
        <button className="toolbar-button" type="button" onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true })
          onHistory()
        }}><History size={14} />{historyLabel}</button>
        {children}
      </div>
    </header>
  )
}
