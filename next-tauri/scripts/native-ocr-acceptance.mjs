import { spawn, spawnSync } from 'node:child_process'
import { access, mkdir, mkdtemp, open, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { releaseDirectory } from './release-output.mjs'

const root = resolve(import.meta.dirname, '..')
const { values } = parseArgs({ options: {
  'skip-build': { type: 'boolean' },
  executable: { type: 'string' }
} })
const windows = process.platform === 'win32'
const usesPpOcr = windows || process.platform === 'linux'
if (!(usesPpOcr || process.platform === 'darwin')) throw new Error('Native OCR acceptance requires macOS, Windows or Linux')

if (!values.executable && !values['skip-build']) {
  const build = spawnSync('npm', ['run', 'build:desktop'], { cwd: root, stdio: 'inherit', shell: windows })
  if (build.error) throw build.error
  if (build.status !== 0) process.exit(build.status ?? 1)
}

const executable = values.executable
  ? resolve(values.executable)
  : join(releaseDirectory, windows ? 'mootool-next-tauri.exe' : 'mootool-next-tauri')
await access(executable)

const temporaryRoot = await mkdtemp(join(tmpdir(), 'mootool-next-tauri-ocr-'))
const dataRoot = join(temporaryRoot, 'app-data')
try {
  const config = join(dataRoot, 'config')
  await mkdir(config, { recursive: true })
  await writeFile(join(config, 'mootool-tauri.json'), JSON.stringify({ general: { legacyMigrationHintDismissed: true } }))
  if (usesPpOcr) await runPhase('install', 430_000)
  // Use the same isolated data in a new process, just as after an application restart.
  await runPhase('recognize', 210_000)
} catch (error) {
  await reportDiagnostics().catch(() => undefined)
  throw error
} finally {
  await rm(temporaryRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
}

async function runPhase(phase, timeoutMs) {
  const resultPath = join(temporaryRoot, `${phase}.json`)
  const env = {
    ...process.env,
    MOOTOOL_NATIVE_ACCEPTANCE_RESULT: resultPath,
    MOOTOOL_NATIVE_ACCEPTANCE_DATA: dataRoot,
    MOOTOOL_NATIVE_ACCEPTANCE_OCR_PHASE: phase
  }
  const child = spawn(executable, [], { cwd: root, env, stdio: ['ignore', 'inherit', 'inherit'] })
  const outcome = await new Promise((resolveExit, reject) => {
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, timeoutMs)
    child.once('error', error => { clearTimeout(timer); reject(error) })
    child.once('exit', (code, signal) => { clearTimeout(timer); resolveExit({ code, signal, timedOut }) })
  })
  if (outcome.timedOut) throw new Error(`Native OCR ${phase} exceeded ${timeoutMs / 1000}s`)
  let report
  try {
    report = JSON.parse(await readFile(resultPath, 'utf8'))
  } catch (cause) {
    throw new Error(`Native OCR ${phase} did not report (code ${outcome.code}, signal ${outcome.signal})`, { cause })
  }
  const expectedEngine = usesPpOcr ? 'pp-ocrv6-small' : 'apple-vision'
  if (outcome.code !== 0 || !report.passed || report.phase !== phase || report.engine !== expectedEngine) {
    throw new Error(`Native OCR ${phase} failed: ${JSON.stringify(report)}`)
  }
  process.stdout.write(`Native OCR ${phase}: ${report.engine} on ${report.platform}/${report.architecture} (${report.durationMs} ms)\n`)
}

async function reportDiagnostics() {
  const directory = join(dataRoot, 'logs')
  const latest = (await readdir(directory)).filter(name => name.startsWith('mootool-next-tauri.ndjson')).sort().at(-1)
  if (!latest) return
  const log = await open(join(directory, latest), 'r')
  try {
    const { size } = await log.stat()
    const bytes = Buffer.alloc(Math.min(size, 8192))
    const { bytesRead } = await log.read(bytes, 0, bytes.length, size - bytes.length)
    if (bytesRead) process.stderr.write(`Native OCR diagnostics:\n${bytes.toString('utf8', 0, bytesRead)}`)
  } finally {
    await log.close()
  }
}
