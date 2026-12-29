import { Worker } from 'node:worker_threads'
import { constants } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { copyFile, link, mkdtemp, rename, rm } from 'node:fs/promises'
import { join, dirname, parse } from 'node:path'
import type { PdfCompressInspection, PdfCompressTaskFile, PdfCompressWorkerResult, PdfCompressPreviewSource } from './pdfCompressService'
import type { PdfCompressComparison, PdfCompressSettings } from '../../src/shared/contracts/pdf'
import { tmpdir } from 'node:os'
import { pdfCancellationCode } from '../../src/shared/contracts/pdf'
import type { PdfOrganizeReadResult, PdfOrganizeSource } from './pdfService'
import type { PdfOrganizePage, PdfFileInfo, PdfMergeSource, PdfOperationResult, PdfProgress, PdfSplitTask } from '../../src/shared/contracts/pdf'

export type PdfWorkerTask =
  | { kind: 'inspect'; paths: string[] }
  | { kind: 'compress-inspect'; paths: string[] }
  | { kind: 'compress-preview'; selection:PdfCompressPreviewSource }
  | { kind: 'compress'; files: PdfCompressTaskFile[]; settings: PdfCompressSettings }
  | { kind: 'organize-open'; path: string }
  | { kind: 'organize'; source: PdfOrganizeSource; pages: PdfOrganizePage[]; outputPath: string }
  | { kind: 'merge'; sources: PdfMergeSource[]; outputPath: string }
  | { kind: 'split'; tasks: PdfSplitTask[] }
type PdfResult<T extends PdfWorkerTask> = T extends { kind: 'inspect' } ? PdfFileInfo[] : T extends { kind: 'organize-open' } ? PdfOrganizeReadResult : T extends { kind: 'compress-inspect' } ? PdfCompressInspection[] : T extends { kind: 'compress-preview' } ? PdfCompressComparison : T extends { kind: 'compress' } ? PdfCompressWorkerResult : PdfOperationResult
type PdfWorkerMessage =
  | { type: 'progress'; progress: Omit<PdfProgress, 'jobId'> }
  | { type: 'error'; error: string }
  | { type: 'done'; result: PdfFileInfo[] | PdfOperationResult | PdfOrganizeReadResult | PdfCompressInspection[] | PdfCompressWorkerResult | PdfCompressComparison; staged: { path: string; stagedPath: string }[] }

export class PdfJob {
  private readonly controller = new AbortController()
  private committing = false
  constructor(readonly id: string, private readonly workerPath: string, private readonly progress: (value: PdfProgress) => void) {}

  cancel(): boolean {
    if (this.committing) return false
    this.controller.abort()
    return true
  }

  async execute<T extends PdfWorkerTask>(task: T): Promise<PdfResult<T>> {
    const { signal } = this.controller
    if (signal.aborted) throw new DOMException(pdfCancellationCode, 'AbortError')
    const directory = await mkdtemp(join(tmpdir(), 'mootool-pdf-'))
    let worker: Worker | undefined
    let workerExit: Promise<void> | undefined
    const cancellation=new Int32Array(new SharedArrayBuffer(4))
    const adjacentFiles: { path: string; temporary: string }[] = []
    try {
      if (signal.aborted) throw new DOMException(pdfCancellationCode, 'AbortError')
      worker = new Worker(this.workerPath, { workerData: { task, directory, cancelFlag:cancellation.buffer }, ...(task.kind.startsWith('compress') ? { resourceLimits: { maxOldGenerationSizeMb: 512 } } : {}) })
      const activeWorker = worker
      workerExit = new Promise<void>(resolve => activeWorker.once('exit', () => resolve()))
      const message = await new Promise<Extract<PdfWorkerMessage, { type: 'done' }>>((resolve, reject) => {
        const abort = () => { Atomics.store(cancellation,0,1); cleanup(); reject(new DOMException(pdfCancellationCode, 'AbortError')) }
        signal.addEventListener('abort', abort, { once: true })
        const timer = task.kind.startsWith('compress') ? setTimeout(() => { cleanup(); reject(new Error('PDF compression time limit exceeded')) }, 240_000) : undefined
        const cleanup = () => { clearTimeout(timer); signal.removeEventListener('abort', abort) }
        activeWorker.on('message', (message: PdfWorkerMessage) => {
          if (message.type === 'progress') { if(!signal.aborted) this.progress({ ...message.progress, jobId: this.id }) }
          else { cleanup(); message.type === 'error' ? reject(new Error(message.error)) : resolve(message) }
        })
        activeWorker.once('error', error => { cleanup(); reject(error) })
        activeWorker.once('exit', code => { cleanup(); reject(new Error(`PDF worker exited (${code})`)) })
        if (signal.aborted) { cleanup(); abort() }
      })
      if (signal.aborted) throw new DOMException(pdfCancellationCode, 'AbortError')
      // Workers write only to staging. Cancellation never interrupts a destination write.
      for (const { path, stagedPath } of message.staged) {
        const temporary = join(dirname(path), `.mootool-pdf-${randomUUID()}.tmp`)
        await copyFile(stagedPath, temporary, constants.COPYFILE_EXCL)
        adjacentFiles.push({ path, temporary })
        if (signal.aborted) throw new DOMException(pdfCancellationCode, 'AbortError')
      }
      const compressedByOriginalPath=task.kind==='compress'?new Map((message.result as PdfCompressWorkerResult).items.map(item=>[item.outputPath,item])):null
      this.committing = true
      this.progress({ jobId: this.id, phase: 'saving', completed: 0, total: adjacentFiles.length, name: '' })
      for (const [index, { path, temporary }] of adjacentFiles.entries()) {
        // Exclusive link refuses existing names and all aliases. Compression
        // picks a collision-free name atomically even if another process wins
        // an earlier name; failed individual commits are reported per file.
        if (task.kind === 'compress') {
          const result = message.result as PdfCompressWorkerResult
          const item = compressedByOriginalPath!.get(path)!
          try {
            const parsed = parse(path)
            let destination = path
            for (let suffix=2;; suffix++) {
              try { await link(temporary, destination); break }
              catch (error) {
                if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || suffix>1000) throw error
                destination=join(parsed.dir, `${parsed.name}_${suffix}.pdf`)
              }
            }
            item.outputPath=destination
          } catch { item.status='error'; item.issue='write'; delete item.outputPath; item.outputSize=item.originalSize }
          result.outputs=result.items.flatMap(item=>item.outputPath?[item.outputPath]:[])
        } else if (task.kind === 'organize') await link(temporary, path)
        else await rename(temporary, path)
        this.progress({ jobId: this.id, phase: 'saving', completed: index + 1, total: adjacentFiles.length, name: path })
      }
      return message.result as PdfResult<T>
    } finally {
      if(worker && signal.aborted && task.kind==='compress' && workerExit){
        // Give the bounded compute loop a chance to exit cooperatively before
        // forcing V8 worker termination. In particular, avoid terminating a
        // live Windows compression worker inside a synchronous codec call.
        let timer: ReturnType<typeof setTimeout> | undefined
        const exited=await Promise.race([workerExit.then(()=>true),new Promise<boolean>(resolve=>{timer=setTimeout(()=>resolve(false),3000)})])
        clearTimeout(timer)
        if(!exited) await worker.terminate()
      }else await worker?.terminate()
      await Promise.all(adjacentFiles.map(({ temporary }) => rm(temporary, { force: true }).catch(() => undefined)))
      await rm(directory, { recursive: true, force: true })
    }
  }
}

export class PdfTaskService {
  private readonly jobs = new Map<number, PdfJob>()
  constructor(private readonly workerPath = join(__dirname, 'pdfWorker.js')) {}

  async run<T>(owner: number, id: string, progress: (value: PdfProgress) => void, operation: (job: PdfJob) => Promise<T>): Promise<T> {
    if (this.jobs.has(owner)) throw new Error('A PDF operation is already running')
    const job = new PdfJob(id, this.workerPath, progress)
    this.jobs.set(owner, job)
    try { return await operation(job) }
    finally { if (this.jobs.get(owner) === job) this.jobs.delete(owner) }
  }

  cancel(owner: number, id?: string): boolean {
    const job = this.jobs.get(owner)
    return Boolean(job && (!id || job.id === id) && job.cancel())
  }

  dispose(): void { for (const job of this.jobs.values()) job.cancel() }
}
