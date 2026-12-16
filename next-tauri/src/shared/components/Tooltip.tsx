import { cloneElement, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps, type ReactElement } from 'react'
import { createPortal } from 'react-dom'

type Side = 'top' | 'bottom' | 'left' | 'inside'
type TooltipProps = {
  children: ReactElement<ComponentProps<'button'>>
  content: string
  side?: Side
}

const gap = 8

function positionTooltip(tip: HTMLElement, anchor: HTMLElement, side: Side, dialog: HTMLDialogElement | null) {
  // Native tool WebViews cover everything painted beyond the sidebar.
  const bounds = (dialog ?? anchor.closest('.sidebar'))?.getBoundingClientRect()
    ?? new DOMRect(0, 0, window.innerWidth, window.innerHeight)
  const rect = anchor.getBoundingClientRect()
  tip.style.maxWidth = `${Math.min(240, bounds.width - 2 * gap)}px`
  const { width, height } = tip.getBoundingClientRect()
  const x = side === 'inside' ? bounds.left + (bounds.width - width) / 2
    : side === 'left' ? rect.left - gap - width : rect.left + (rect.width - width) / 2
  const above = rect.top - gap - height
  const below = rect.bottom + gap
  const y = side === 'inside' || side === 'left' ? rect.top + (rect.height - height) / 2
    : side === 'top' ? (above >= bounds.top + gap ? above : below)
    : below + height <= bounds.bottom - gap ? below : above
  // Native modal dialogs live in the top layer. Position relative to their padding box.
  const originX = dialog ? bounds.left + dialog.clientLeft : 0
  const originY = dialog ? bounds.top + dialog.clientTop : 0
  tip.style.left = `${Math.max(bounds.left + gap, Math.min(x, bounds.right - gap - width)) - originX}px`
  tip.style.top = `${Math.max(bounds.top + gap, Math.min(y, bounds.bottom - gap - height)) - originY}px`
}

export function Tooltip({ children, content, side = 'top' }: TooltipProps) {
  const id = useId()
  const tip = useRef<HTMLSpanElement>(null)
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null)
  const [open, setOpen] = useState(false)
  const dialog = anchor?.closest('dialog') ?? null

  function hide() {
    setAnchor(null)
    setOpen(false)
  }

  useEffect(() => {
    if (!anchor) return
    const timer = window.setTimeout(() => {
      if (anchor.getClientRects().length) setOpen(true)
      else hide()
    }, 400)
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') hide()
    }
    const hideOutside = (event: Event) => {
      if (!anchor.contains(event.target as Node)) hide()
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) hide()
    })
    observer.observe(anchor)
    const controller = new AbortController()
    const options = { capture: true, signal: controller.signal }
    window.addEventListener('blur', hide, { signal: controller.signal })
    window.addEventListener('resize', hide, options)
    window.addEventListener('scroll', hide, options)
    window.addEventListener('keydown', onKeyDown, options)
    window.addEventListener('pointerdown', hide, options)
    window.addEventListener('click', hide, options)
    document.addEventListener('focusin', hideOutside, options)
    document.addEventListener('pointerover', hideOutside, options)
    document.addEventListener('visibilitychange', hide, options)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
      observer.disconnect()
    }
  }, [anchor])

  useLayoutEffect(() => {
    if (tip.current && anchor) positionTooltip(tip.current, anchor, side, dialog)
  }, [anchor, content, dialog, open, side])

  // Keep the button as the direct flex/grid child and preserve its ref.
  return <>
    {cloneElement(children, {
      'aria-describedby': open ? [children.props['aria-describedby'], id].filter(Boolean).join(' ') : children.props['aria-describedby'],
      onPointerEnter(event) {
        children.props.onPointerEnter?.(event)
        if (event.pointerType !== 'touch') setAnchor(event.currentTarget)
      },
      onPointerLeave(event) {
        children.props.onPointerLeave?.(event)
        hide()
      },
      onFocus(event) {
        children.props.onFocus?.(event)
        if (event.currentTarget.matches(':focus-visible')) setAnchor(event.currentTarget)
      },
      onBlur(event) {
        children.props.onBlur?.(event)
        hide()
      }
    })}
    {open && anchor && createPortal(
      <span ref={tip} className="tooltip" id={id} role="tooltip">{content}</span>,
      dialog ?? document.body
    )}
  </>
}
