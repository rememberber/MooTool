import { CircleX } from 'lucide-react'
import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import './toolDialog.css'

function focusableControls(dialog: HTMLDialogElement): HTMLElement[] {
  return Array.from(dialog.querySelectorAll<HTMLElement>('button, input, select, textarea, summary, a[href], [tabindex], [contenteditable="true"]'))
    .filter((element) => element.closest('dialog') === dialog && element.tabIndex >= 0
      && !element.matches(':disabled') && !element.closest('[inert]') && element.getClientRects().length > 0
      && getComputedStyle(element).visibility === 'visible')
}

export function ToolDialog({ title, closeLabel, onClose, onSubmit, footer, overlay, children, returnFocusTo, width = 760 }: {
  title: string
  closeLabel: string
  onClose: () => void
  onSubmit?: () => void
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
    const controls = focusableControls(dialog)
    const preferred = controls.find((element) => element.hasAttribute('data-dialog-initial-focus'))
      ?? controls.find((element) => element.closest('.tool-dialog__body') && element.matches('input, textarea, select, [contenteditable="true"]'))
      ?? controls.find((element) => element.closest('.tool-dialog__footer'))
      ?? controls[0]
    preferred?.focus({ preventScroll: true })
    return () => {
      const hadFocus = dialog.contains(document.activeElement) || document.activeElement === document.body
      dialog.close()
      if (hadFocus && opener?.isConnected && opener.getClientRects().length > 0) opener.focus({ preventScroll: true })
    }
  }, [returnFocusTo])

  const content = <>
    <div className="tool-dialog__body">{children}</div>
    {footer && <footer className="tool-dialog__footer">{footer}</footer>}
  </>

  return (
    <dialog ref={dialogRef} className="tool-dialog"
      style={{ width: `min(${width}px, calc(100% - var(--tool-dialog-gutter)))` }}
      role="dialog" aria-modal="true" aria-labelledby={titleId}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key !== 'Tab' || event.defaultPrevented || event.nativeEvent.isComposing) return
        const controls = focusableControls(event.currentTarget)
        const index = controls.findIndex((element) => element === document.activeElement)
        event.preventDefault()
        const next = event.shiftKey ? (index <= 0 ? controls.at(-1) : controls[index - 1]) : controls[index + 1] ?? controls[0]
        next?.focus()
      }}
      onCancel={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}>
      <header className="tool-dialog__header">
        <h2 id={titleId}>{title}</h2>
        <button className="tool-dialog-icon tool-dialog__close" type="button" aria-label={`${closeLabel} ${title}`} onClick={onClose}><CircleX size={18} /></button>
      </header>
      {onSubmit ? <form className="tool-dialog__form" onSubmit={(event) => { event.preventDefault(); onSubmit() }}>{content}</form> : content}
      {overlay}
    </dialog>
  )
}
