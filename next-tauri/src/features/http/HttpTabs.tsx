import type { KeyboardEvent } from 'react'

export function HttpTabs<T extends string>({ label, labels, active, onChange, detached = false }: {
  label: string
  labels: Record<T, string>
  active: T
  onChange(value: T): void
  detached?: boolean
}) {
  const values = Object.keys(labels) as T[]

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
    let next: number
    switch (event.key) {
      case 'ArrowLeft': next = (index + values.length - 1) % values.length; break
      case 'ArrowRight': next = (index + 1) % values.length; break
      case 'Home': next = 0; break
      case 'End': next = values.length - 1; break
      default: return
    }
    event.preventDefault()
    onChange(values[next])
    event.currentTarget.parentElement?.querySelectorAll('button')[next].focus()
  }

  return (
    <div className={detached ? 'http-response-window__tabs' : 'utility-segments'} role="tablist" aria-label={label}>
      {values.map((value, index) => (
        <button key={value} type="button" role="tab" aria-selected={active === value} tabIndex={active === value ? 0 : -1}
          className={detached ? undefined : active === value ? 'utility-segment utility-segment--active' : 'utility-segment'}
          onKeyDown={event => navigate(event, index)} onClick={() => onChange(value)}>{labels[value]}</button>
      ))}
    </div>
  )
}
