import { Tooltip } from '../../shared/components/Tooltip'
import { Check, ChevronDown, Ellipsis, type LucideIcon } from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { createPortal } from 'react-dom'
import type { QuickNote } from '../../platform/contracts/localData'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { quickNoteMessages } from './quickNoteMessages'
import './quickNoteToolbar.css'

export const noteColors: Record<QuickNote['color'], string> = {
  default: 'var(--text-muted)',
  coral: '#d97868',
  yellow: '#c99535',
  green: '#4e9275',
  blue: '#4f83cc',
  purple: '#8a72b5',
  red: '#c96761'
}

export function NoteToolbarButton({ label, icon: Icon, disabled, pressed, controls, onClick, ref }: {
  label: string
  icon: LucideIcon
  disabled?: boolean
  pressed?: boolean
  controls?: string
  onClick: () => void
  ref?: Ref<HTMLButtonElement>
}) {
  return <Tooltip content={label} side="bottom">
    <button ref={ref} className="quick-note-icon-button" type="button" aria-label={label}
      aria-pressed={pressed} aria-controls={controls} disabled={disabled} onClick={onClick}><Icon size={16} /></button>
  </Tooltip>
}

export function NoteColorPicker({ value, disabled, onChange }: {
  value: QuickNote['color']
  disabled: boolean
  onChange: (color: QuickNote['color']) => void
}) {
  const { t } = useLocalizedMessages(quickNoteMessages)
  const current = Object.hasOwn(noteColors, value) ? value : 'default'
  return <NoteToolbarPopup label={t('color.label')} disabled={disabled} color={current}>
    {(close) => (Object.keys(noteColors) as QuickNote['color'][]).map((color) => (
      <button type="button" role="menuitemradio" key={color} className="quick-note-color-option"
        aria-checked={color === current} aria-label={t(`color.${color}`)} title={t(`color.${color}`)}
        onClick={() => { onChange(color); close() }}>
        <span style={{ background: noteColors[color] }}>{color === current && <Check size={12} strokeWidth={3} />}</span>
      </button>
    ))}
  </NoteToolbarPopup>
}

export function NoteToolbarPopup({ label, color, disabled, children }: {
  label: string
  color?: QuickNote['color']
  disabled?: boolean
  children: (close: () => void) => ReactNode
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const role = color ? 'menu' : 'dialog'

  function close() {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }

  useLayoutEffect(() => {
    const button = trigger.current
    const popup = panel.current
    if (!open || !button || !popup) return
    const editor = button.closest('.quick-note-editor-shell')
    const position = () => {
      const bounds = editor?.getBoundingClientRect()
      const start = Math.max(0, bounds?.left ?? 0)
      const end = Math.min(window.innerWidth, bounds?.right ?? window.innerWidth)
      popup.style.maxWidth = Math.max(0, end - start - 16) + 'px'
      const rect = button.getBoundingClientRect()
      const below = window.innerHeight - rect.bottom - 14
      const above = rect.top - 14
      popup.style.maxHeight = Math.max(0, below, above) + 'px'
      const { width, height } = popup.getBoundingClientRect()
      const left = role === 'menu' ? rect.left : rect.right - width
      popup.style.left = Math.max(start + 8, Math.min(left, end - width - 8)) + 'px'
      popup.style.top = Math.max(8, height <= below ? rect.bottom + 6 : rect.top - height - 6) + 'px'
    }
    const outside = (event: Event) => {
      const target = event.target as Node
      if (!button.contains(target) && !popup.contains(target)) setOpen(false)
    }
    const dismiss = () => setOpen(false)
    position()
    popup.querySelector<HTMLElement>('[aria-checked="true"],input:enabled,button:enabled:not([role="menuitemradio"])')?.focus({ preventScroll: true })
    const observer = new IntersectionObserver(([entry]) => { if (!entry.isIntersecting) dismiss() })
    observer.observe(button)
    let frame = 0
    const resize = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(position)
    })
    if (editor) resize.observe(editor)
    resize.observe(popup)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    window.addEventListener('blur', dismiss)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      observer.disconnect()
      resize.disconnect()
      cancelAnimationFrame(frame)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
      window.removeEventListener('blur', dismiss)
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [open, role])

  return <>
    <Tooltip content={label}>
      <button ref={trigger} className={color ? 'quick-note-color-trigger' : 'quick-note-icon-button'} type="button"
        aria-label={label} aria-haspopup={role} aria-expanded={open} aria-controls={open ? id : undefined}
        data-color={color} disabled={disabled} onClick={() => setOpen((value) => !value)}>
        {color ? <><span style={{ background: noteColors[color] }} /><ChevronDown size={12} /></> : <Ellipsis size={16} />}
      </button>
    </Tooltip>
    {open && createPortal(
      <div id={id} ref={panel} className={color ? 'quick-note-color-menu' : 'quick-note-more'} role={role} aria-label={label}
        onKeyDown={(event) => {
          if (event.key === 'Escape') { event.preventDefault(); close(); return }
          if (!color) return
          const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 4, ArrowUp: -4 }[event.key]
          if (!step) return
          event.preventDefault()
          const options = Array.from(event.currentTarget.querySelectorAll('button'))
          const index = options.indexOf(document.activeElement as HTMLButtonElement)
          options[(index + step + options.length) % options.length].focus()
        }}>
        {children(close)}
      </div>, document.body
    )}
  </>
}
