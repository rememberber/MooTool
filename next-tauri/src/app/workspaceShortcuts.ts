import { useEffect, useEffectEvent } from 'react'
import { useSettings } from '../features/settings/SettingsProvider'
import { matchesWorkspaceShortcut } from '../platform/contracts/shortcuts'
import type { WorkspaceShortcut } from '../platform/contracts/desktop'

export function useWorkspaceShortcuts(activate: (shortcut: WorkspaceShortcut) => void): void {
  const { settings: { shortcuts } } = useSettings()
  const activateShortcut = useEffectEvent(activate)
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat) return
      const shortcut = matchesWorkspaceShortcut(event, shortcuts.search) ? 'search'
        : matchesWorkspaceShortcut(event, shortcuts.settings) ? 'settings' : undefined
      if (!shortcut || document.querySelector('dialog[open]')) return
      event.preventDefault()
      event.stopPropagation()
      activateShortcut(shortcut)
    }
    window.addEventListener('keydown', handleKey, true)
    return () => window.removeEventListener('keydown', handleKey, true)
  }, [shortcuts.search, shortcuts.settings])
}
