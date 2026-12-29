import { Worker } from 'node:worker_threads'
import type { UtilityProcess } from 'electron'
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

type ForkPdfProcess = (path: string) => Pick<UtilityProcess, 'on' | 'once' | 'postMessage' | 'kill'>

export class PdfJob {
  private readonly controller = new AbortController()
  private committing = false
  constructor(readonly id: string, private readonly workerPath: string, private readonly progress: (value: PdfProgress) => void, private readonly forkCompression?: ForkPdfProcess) {}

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
    let utility: ReturnType<ForkPdfProcess> | undefined
    let utilityExit: Promise<void> | undefined
    const cancellation=new Int32Array(new SharedArrayBuffer(4))
    const adjacentFiles: { path: string; temporary: string }[] = []
    try {
      if (signal.aborted) throw new DOMException(pdfCancellationCode, 'AbortError')
      const message = this.forkCompression && task.kind === 'compress'
        ? await new Promise<Extract<PdfWorkerMessage, { type: 'done' }>>((resolve, reject) => {
            const child = this.forkCompression!(this.workerPath)
            utility = child
            utilityExit = new Promise<void>(done => child.once('exit', () => done()))
            let settled = false
            const finish = (error?: Error, value?: Extract<PdfWorkerMessage, { type: 'done' }>) => {
              if (settled) return
              settled = true
              clearTimeout(timer)
              signal.removeEventListener('abort', abort)
              if (error) reject(error)
              else resolve(value!)
            }
            const abort = () => { child.kill(); finish(new DOMException(pdfCancellationCode, 'AbortError')) }
            const timer = setTimeout(() => { child.kill(); finish(new Error('PDF compression time limit exceeded')) }, 240_000)
            signal.addEventListener('abort', abort, { once: true })
            child.once('spawn', () => {
              if (signal.aborted || settled) { child.kill(); return }
              try { child.postMessage({ task, directory }) }
              catch { child.kill(); finish(new Error('PDF compression process could not start')) }
            })
            child.on('message', (value: PdfWorkerMessage) => {
              if (settled || signal.aborted) return
              if (value.type === 'progress') this.progress({ ...value.progress, jobId: this.id })
              else if (value.type === 'error') finish(new Error(value.error))
              else if (value.type === 'done') finish(undefined, value)
            })
            child.once('error', () => { child.kill(); finish(new Error('PDF compression process failed')) })
            child.once('exit', code => finish(new Error(`PDF compression process exited (${code})`)))
            if (signal.aborted) abort()
          })
        : await (async () => {
      worker = new Worker(this.workerPath, { workerData: { task, directory, cancelFlag:cancellation.buffer }, ...(task.kind.startsWith('compress') ? { resourceLimits: { maxOldGenerationSizeMb: 512 } } : {}) })
      const activeWorker = worker
      workerExit = new Promise<void>(resolve => activeWorker.once('exit', () => resolve()))
      return await new Promise<Extract<PdfWorkerMessage, { type: 'done' }>>((resolve, reject) => {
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
      })()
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
      if (utility && utilityExit) {
        // Wait for the OS-owned child to exit before deleting its staging files
        // or allowing the next compression job to reuse the owner slot.
        utility.kill()
        await utilityExit
      }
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
  constructor(private readonly workerPath = join(__dirname, 'pdfWorker.js'), private readonly forkCompression?: ForkPdfProcess) {}

  async run<T>(owner: number, id: string, progress: (value: PdfProgress) => void, operation: (job: PdfJob) => Promise<T>): Promise<T> {
    if (this.jobs.has(owner)) throw new Error('A PDF operation is already running')
    const job = new PdfJob(id, this.workerPath, progress, this.forkCompression)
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
