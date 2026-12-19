import { useEffectEvent, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'

interface Props {
  tree: RefObject<HTMLDivElement | null>
  path: string
  left: number
  top: number
  className?: string
  children: ReactNode
  onClose(): void
}

export function VaultTreeMenu({ tree, path, left, top, className, children, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const dismiss = useEffectEvent(onClose)
  useLayoutEffect(() => {
    const menu = ref.current
    if (!menu) return
    const position = () => {
      menu.style.left = Math.max(8, Math.min(left, window.innerWidth - menu.offsetWidth - 8)) + 'px'
      menu.style.top = Math.max(8, Math.min(top, window.innerHeight - menu.offsetHeight - 8)) + 'px'
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(menu)
    const close = () => dismiss()
    const outside = (event: Event) => {
      if (!menu.contains(event.target as Node)) close()
    }
    const row = tree.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`)
    const first = menu.querySelector<HTMLButtonElement>('button:enabled') ?? menu
    first.focus({ preventScroll: true })
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      close()
      row?.focus({ preventScroll: true })
    }
    document.addEventListener('keydown', escape, true)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    window.addEventListener('blur', close)
    window.addEventListener('resize', position)
    return () => {
      observer.disconnect()
      document.removeEventListener('keydown', escape, true)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
      window.removeEventListener('blur', close)
      window.removeEventListener('resize', position)
    }
  }, [left, top, tree, path])

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    event.stopPropagation()
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'))
    const index = items.findIndex(item => item === document.activeElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
    items[next]?.focus()
  }

  return createPortal(
    <div ref={ref} role="menu" className={['quick-note-tree-menu', className].filter(Boolean).join(' ')}
      tabIndex={-1} onKeyDown={navigate} onPointerDown={event => event.stopPropagation()}>
      {children}
    </div>,
    document.body
  )
}
