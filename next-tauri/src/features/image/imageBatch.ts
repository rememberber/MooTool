export interface ImageBatchProgress {
  total: number
  completed: number
  succeeded: number
  current: string
  failures: { name: string; error: unknown }[]
  cancelled: boolean
}

export async function runImageBatch(
  names: readonly string[],
  process: (name: string, signal: AbortSignal) => Promise<void>,
  signal: AbortSignal,
  onProgress: (progress: ImageBatchProgress) => void
): Promise<ImageBatchProgress> {
  const progress: ImageBatchProgress = {
    total: names.length,
    completed: 0,
    succeeded: 0,
    current: '',
    failures: [],
    cancelled: false
  }
  const publish = () => onProgress({ ...progress, failures: [...progress.failures] })

  for (const name of names) {
    if (signal.aborted) break
    progress.current = name
    publish()
    try {
      await process(name, signal)
      progress.succeeded += 1
    } catch (error) {
      if (signal.aborted && error === signal.reason) break
      progress.failures.push({ name, error })
    }
    progress.completed += 1
    publish()
    if (progress.completed < progress.total) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
  }

  progress.current = ''
  progress.cancelled = signal.aborted && progress.completed < progress.total
  publish()
  return progress
}
