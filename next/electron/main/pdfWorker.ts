import { parentPort, workerData } from 'node:worker_threads'
import { join } from 'node:path'
import { inspectPdf, mergePdfs, splitPdfs, organizePdf, readPdfForOrganize, type PdfProcessingOptions } from './pdfService'
import { inspectCompressSources, compressPdfBatch, readCompressComparison } from './pdfCompressService'
import type { PdfWorkerTask } from './pdfTaskService'

type WorkerInput = { task: PdfWorkerTask; directory: string; cancelFlag?: SharedArrayBuffer }
function execute(input: WorkerInput, send: (message: unknown) => void) {
const { task, directory, cancelFlag } = input
const cancellation=cancelFlag ? new Int32Array(cancelFlag) : undefined
const staged: { path: string; stagedPath: string }[] = []
const options: PdfProcessingOptions = {
  cancelled:()=>!!cancellation && Atomics.load(cancellation,0)!==0,
  outputPath: path => {
    const stagedPath = join(directory, `${staged.length}.pdf`)
    staged.push({ path, stagedPath })
    return stagedPath
  },
  onProgress: progress => send({ type: 'progress', progress })
}
async function run() {
  if (task.kind === 'compress-inspect') return inspectCompressSources(task.paths, options)
  if (task.kind === 'compress-preview') return readCompressComparison(task.selection)
  if (task.kind === 'compress') return compressPdfBatch(task.files, task.settings, options)
  if (task.kind === 'inspect') {
    const files = []
    for (const path of task.paths) {
      files.push(await inspectPdf(path))
      options.onProgress?.({ phase: 'reading', completed: files.length, total: task.paths.length, name: files.at(-1)!.name })
    }
    return files
  }
  if (task.kind === 'organize-open') {
    options.onProgress?.({ phase: 'reading', completed: 0, total: 1, name: '' })
    const result = await readPdfForOrganize(task.path)
    options.onProgress?.({ phase: 'reading', completed: 1, total: 1, name: result.name })
    return result
  }
  if (task.kind === 'organize') return organizePdf(task.source, task.pages, task.outputPath, options)
  return task.kind === 'merge' ? mergePdfs(task.sources, task.outputPath, options) : splitPdfs(task.tasks, options)
}
void run().then(result => send({ type: 'done', result, staged: task.kind === 'compress' && 'outputs' in result ? staged.filter(item=>result.outputs.includes(item.path)) : staged }))
  .catch(error => send({ type: 'error', error: error instanceof Error ? error.message : String(error) }))

}
// Compression runs in an OS-owned utility process in production, so cancellation
// does not depend on V8 worker-thread termination during a synchronous codec.
if (parentPort) execute(workerData as WorkerInput, message => parentPort!.postMessage(message))
else if (process.parentPort) process.parentPort.once('message', ({ data }: { data: WorkerInput }) =>
  execute(data, message => process.parentPort.postMessage(message)))
