import { Columns2, Rows2 } from 'lucide-react'
import { useI18n } from '../../app/i18n'

export function PaneLayoutButton({ stacked, onChange, iconOnly = false }: {
  stacked: boolean
  onChange(stacked: boolean): void
  iconOnly?: boolean
}) {
  const { t } = useI18n()
  const label = t(stacked ? 'layout.sideBySide' : 'layout.stacked')
  const Icon = stacked ? Columns2 : Rows2
  return (
    <button type="button" className={iconOnly ? 'toolbar-button icon-button' : 'toolbar-button'}
      aria-label={label} title={iconOnly ? label : undefined} onClick={() => onChange(!stacked)}>
      <Icon size={14} aria-hidden="true" />
      {!iconOnly && label}
    </button>
  )
}
