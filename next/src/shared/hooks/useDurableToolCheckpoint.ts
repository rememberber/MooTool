import { useEffect } from 'react'

/** A reviewed tool may release its renderer only once all restorable draft
 * values have an exact acknowledged checkpoint, and while its UI/worker is idle.
 * Never call this from an arbitrary tool with local ephemeral result state.
 * An outstanding read/history write may briefly defer the acknowledgement;
 * retry a bounded time, never poll unsaved or private drafts indefinitely. */
export function useDurableToolCheckpoint(active: boolean, blocked: boolean, canReleaseDraft: () => boolean): void {
  useEffect(() => {
    if (active || blocked || !window.mootool.toolWindowsEnabled || !canReleaseDraft()) return
    if (window.mootool.markToolCacheCheckpoint()) return
    let attempts = 0
    const timer = window.setInterval(() => {
      if (!canReleaseDraft() || window.mootool.markToolCacheCheckpoint() || ++attempts >= 12) window.clearInterval(timer)
    }, 250)
    return () => window.clearInterval(timer)
  }, [active, blocked, canReleaseDraft])
}
