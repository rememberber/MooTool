import { cloneElement, useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement } from 'react'
import { createPortal } from 'react-dom'

type SidebarTooltipProps = {
  children: ReactElement<{ 'aria-describedby'?: string }>
  content: string
  side: 'top' | 'bottom' | 'inside'
}

export function SidebarTooltip({ children, content, side }: SidebarTooltipProps) {
  const id = useId()
  const trigger = useRef<HTMLSpanElement>(null)
  const tip = useRef<HTMLSpanElement>(null)
  const [pending, setPending] = useState(false)
  const [open, setOpen] = useState(false)

  function hide() {
    setPending(false)
    setOpen(false)
  }

  useEffect(() => {
    if (!pending) return
    const timer = window.setTimeout(() => setOpen(true), 400)
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') hide()
    }
    window.addEventListener('blur', hide)
    window.addEventListener('resize', hide)
    window.addEventListener('scroll', hide, true)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('blur', hide)
      window.removeEventListener('resize', hide)
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [pending])

  useLayoutEffect(() => {
    const tooltip = tip.current
    const anchor = trigger.current
    const sidebar = anchor?.closest('.sidebar')?.getBoundingClientRect()
    if (!tooltip || !anchor || !sidebar) return
    // A native tool webview can cover anything painted outside the sidebar.
    const rect = anchor.getBoundingClientRect()
    const gap = 8
    tooltip.style.maxWidth = `${sidebar.width - 2 * gap}px`
    const { width, height } = tooltip.getBoundingClientRect()
    const x = side === 'inside' ? sidebar.left + sidebar.width / 2 : rect.left + rect.width / 2
    const y = side === 'inside' ? rect.top + (rect.height - height) / 2
      : side === 'top' ? rect.top - gap - height : rect.bottom + gap
    tooltip.style.left = `${Math.max(sidebar.left + gap, Math.min(x - width / 2, sidebar.right - gap - width))}px`
    tooltip.style.top = `${Math.max(sidebar.top + gap, Math.min(y, sidebar.bottom - gap - height))}px`
  }, [content, open, side])

  return (
    <span
      ref={trigger}
      className="sidebar-tooltip-trigger"
      onMouseEnter={() => setPending(true)}
      onMouseLeave={hide}
      onFocusCapture={(event) => {
        if (event.target.matches(':focus-visible')) setPending(true)
      }}
      onBlurCapture={hide}
      onPointerDown={hide}
      onClick={hide}
    >
      {open ? cloneElement(children, {
        'aria-describedby': [children.props['aria-describedby'], id].filter(Boolean).join(' ')
      }) : children}
      {open && createPortal(
        <span ref={tip} className="tooltip sidebar-tooltip" id={id} role="tooltip">{content}</span>,
        document.body
      )}
    </span>
  )
}
