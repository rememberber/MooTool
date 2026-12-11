import { useEffect, useEffectEvent } from 'react'
import { useSettings } from '../features/settings/SettingsProvider'
import type { WorkspaceShortcut } from '../platform/contracts/desktop'

function matchesShortcut(event: KeyboardEvent, shortcut: string): boolean {
  const parts = shortcut.toLowerCase().split('+').map((part) => part.trim())
  const expectedKey = parts.at(-1)
  const eventKey = event.key === ' ' ? 'space' : event.key.toLowerCase()
  if (!expectedKey || eventKey !== expectedKey) return false
  const commandOrControl = parts.includes('commandorcontrol')
  const mac = navigator.platform.toLowerCase().includes('mac')
  const expectsMeta = (commandOrControl && mac) || parts.some((part) => ['command', 'cmd', 'meta', 'super'].includes(part))
  const expectsControl = (commandOrControl && !mac) || parts.includes('control') || parts.includes('ctrl')
  const expectsShift = parts.includes('shift')
  const expectsAlt = parts.includes('alt') || parts.includes('option')
  return event.metaKey === expectsMeta && event.ctrlKey === expectsControl
    && event.shiftKey === expectsShift && event.altKey === expectsAlt
}

export function useWorkspaceShortcuts(activate: (shortcut: WorkspaceShortcut) => void): void {
  const { settings: { shortcuts } } = useSettings()
  const activateShortcut = useEffectEvent(activate)
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat) return
      const shortcut = matchesShortcut(event, shortcuts.search) ? 'search'
        : matchesShortcut(event, shortcuts.settings) ? 'settings' : undefined
      if (!shortcut || document.querySelector('dialog[open]')) return
      event.preventDefault()
      event.stopPropagation()
      activateShortcut(shortcut)
    }
    window.addEventListener('keydown', handleKey, true)
    return () => window.removeEventListener('keydown', handleKey, true)
  }, [shortcuts.search, shortcuts.settings])
}
