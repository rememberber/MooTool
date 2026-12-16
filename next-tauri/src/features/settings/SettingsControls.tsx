import type { ReactNode } from 'react'

export function SettingRow({ label, hint, grouped, children }: {
  label: string
  hint?: string
  grouped?: boolean
  children: ReactNode
}) {
  return (
    <div className="setting-row">
      <span className="setting-row__label">{label}{hint && <small className="setting-row__hint">{hint}</small>}</span>
      <div className="setting-row__control" role={grouped ? 'group' : undefined} aria-label={grouped ? label : undefined}>
        {children}
      </div>
    </div>
  )
}

export function Toggle({ checked, label, disabled, onChange }: {
  checked: boolean
  label: string
  disabled?: boolean
  onChange: () => void
}) {
  return (
    <button
      className={checked ? 'toggle toggle--checked' : 'toggle'}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
    >
      <span />
    </button>
  )
}
