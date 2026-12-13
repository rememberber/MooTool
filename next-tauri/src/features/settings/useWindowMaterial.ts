import { useEffect, useMemo, useRef, useState } from 'react'
import { getWindowMaterialStatus } from '../../platform/api/windowMaterialApi'
import type { WindowMaterial } from '../../platform/contracts/settings'
import type { WindowMaterialStatus } from '../../platform/contracts/windowMaterial'

export function useWindowMaterial(ready: boolean, saved: WindowMaterial): WindowMaterialStatus | null {
  const initial = useRef<WindowMaterial | null>(null)
  const [status, setStatus] = useState<Omit<WindowMaterialStatus, 'pendingRestart'> | null>(null)
  useEffect(() => {
    const surface = new URLSearchParams(window.location.search).get('surface')
    if (!ready || (surface && surface !== 'settings')) return
    const requested = initial.current ??= saved
    const media = window.matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)')
    let generation = 0
    const refresh = async () => {
      const current = ++generation
      const native = await getWindowMaterialStatus(requested).catch(() => ({
        requested, effective: 'solid', reason: 'native-failure'
      } as const))
      if (current !== generation) return
      const resolved = media.matches
        ? { ...native, effective: 'solid', reason: 'accessibility' } as const
        : native
      if (!surface) document.documentElement.dataset.windowMaterial = resolved.effective
      setStatus(resolved)
    }
    void refresh()
    media.addEventListener('change', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      generation++
      media.removeEventListener('change', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [ready, saved])
  return useMemo(() => status && { ...status, pendingRestart: status.requested !== saved }, [saved, status])
}
