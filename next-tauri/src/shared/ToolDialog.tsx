import { X } from 'lucide-react'
import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import './toolDialog.css'

export function ToolDialog({ title, closeLabel, onClose, footer, overlay, children, returnFocusTo, width = 760 }: {
  title: string
  closeLabel: string
  onClose: () => void
  footer?: ReactNode
  overlay?: ReactNode
  children: ReactNode
  returnFocusTo?: HTMLElement
  width?: number
}) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDialogElement>(null)

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const opener = returnFocusTo ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null)
    dialog.showModal()
    dialog.querySelector<HTMLElement>('[data-dialog-initial-focus]')?.focus({ preventScroll: true })
    return () => {
      dialog.close()
      if (opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [returnFocusTo])

  return (
    <dialog ref={dialogRef} className="tool-dialog"
      style={{ width: `min(${width}px, calc(100% - var(--tool-dialog-gutter)))` }}
      role="dialog" aria-modal="true" aria-labelledby={titleId}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key !== 'Tab' || event.defaultPrevented) return
        const dialog = event.currentTarget
        const controls = Array.from(dialog.querySelectorAll<HTMLElement>('button, input, select, textarea, summary, a[href], [tabindex]'))
          .filter((element) => element.closest('dialog') === dialog && element.tabIndex >= 0
            && !element.matches(':disabled') && element.getClientRects().length > 0)
        const first = controls[0]
        const last = controls.at(-1)
        if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
          event.preventDefault()
          const next = event.shiftKey ? last : first
          next?.focus()
        }
      }}
      onCancel={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}>
      <header className="tool-dialog__header">
        <h2 id={titleId}>{title}</h2>
        <button className="tool-dialog-icon tool-dialog__close" type="button" aria-label={`${closeLabel} ${title}`} onClick={onClose}><X size={16} /></button>
      </header>
      <div className="tool-dialog__body">{children}</div>
      {footer && <footer className="tool-dialog__footer">{footer}</footer>}
      {overlay}
    </dialog>
  )
}
