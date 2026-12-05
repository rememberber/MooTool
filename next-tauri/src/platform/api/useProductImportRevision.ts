import { listen } from '@tauri-apps/api/event'
import { useEffect, useState } from 'react'

export function useProductImportRevision(): number {
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (!window.__TAURI_INTERNALS__) return
    let disposed = false
    const subscription = listen<string>('mootool://local-data-changed', ({ payload }) => {
      if (!disposed && payload === 'product-import') setRevision((current) => current + 1)
    }).catch(() => undefined)
    return () => {
      disposed = true
      void subscription.then((unlisten) => unlisten?.())
    }
  }, [])
  return revision
}
