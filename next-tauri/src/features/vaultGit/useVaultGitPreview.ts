import { useRef, useState } from 'react'
import type { VaultGitDiffInput, VaultGitDiffResult } from '../../platform/contracts/vault'

type Selection = { path: string } | { commit: string }

export function useVaultGitPreview(load: (input: VaultGitDiffInput) => Promise<VaultGitDiffResult>) {
  const [selection, setSelection] = useState<Selection>()
  const [diff, setDiff] = useState<VaultGitDiffResult>({ files: [] })
  const [file, setFile] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<unknown>()
  const revision = useRef(0)

  function clear() {
    revision.current++
    setSelection(undefined)
    setDiff({ files: [] })
    setFile('')
    setLoading(false)
    setError(undefined)
  }

  async function select(next: Selection) {
    const request = ++revision.current
    setSelection(next)
    setLoading(true)
    setDiff({ files: [] })
    setError(undefined)
    try {
      const result = await load(next)
      if (request !== revision.current) return
      setDiff(result)
      setFile(result.files[0]?.path ?? '')
    } catch (cause) {
      if (request === revision.current) setError(cause)
    } finally {
      if (request === revision.current) setLoading(false)
    }
  }

  return { selection, select, clear, loading, error, files: diff.files, file, setFile }
}
