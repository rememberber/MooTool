import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import { releaseDirectory } from './release-output.mjs'

// The isolated log directory is deleted after the run. Surface only the
// already-redacted frontend errors, never the session digest or draft text.
async function printFrontendFailures(dataRoot) {
  const folder = join(dataRoot, 'logs')
  const errors = new Set()
  for (const file of await readdir(folder).catch(() => [])) {
    const log = await readFile(join(folder, file), 'utf8').catch(() => '')
    for (const line of log.split('\n')) {
      if (!line.includes('frontend operation failed')) continue
      try {
        const { fields } = JSON.parse(line)
        if (fields['error.source'] !== 'frontend') continue
        errors.add(JSON.stringify([fields['error.context'], fields['error.code'], fields['error.message']]).slice(0, 500))
      } catch { /* Ignore an incomplete final record. */ }
      if (errors.size >= 20) break
    }
  }
  for (const error of errors) console.error('[native-acceptance] frontend', error)
}

const root = resolve(import.meta.dirname, '..')
const skipBuild = process.argv.includes('--skip-build')
if (process.argv.some(argument => argument.startsWith('--executable=')) && !skipBuild) throw new Error('--executable requires --skip-build')
const collectPerformance = process.argv.includes('--performance')
const cyclesArgument = process.argv.find((argument) => argument.startsWith('--cycles='))
const cycles = cyclesArgument ? Number(cyclesArgument.slice('--cycles='.length)) : 1
const reportArgument = process.argv.find((argument) => argument.startsWith('--report='))
const preservedReportPath = reportArgument
  ? resolve(root, reportArgument.slice('--report='.length))
  : undefined
if (!Number.isInteger(cycles) || cycles < 1 || cycles > 500) {
  throw new Error('--cycles must be an integer between 1 and 500')
}
if (reportArgument && !reportArgument.slice('--report='.length).trim()) {
  throw new Error('--report must point to a JSON file')
}

if (!skipBuild) {
  const build = spawnSync('npm', ['run', 'build:desktop'], {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32'
  })
  if (build.status !== 0) process.exit(build.status ?? 1)
}

const executableName = process.platform === 'win32' ? 'mootool-next-tauri.exe' : 'mootool-next-tauri'
const executableArgument = process.argv.find((argument) => argument.startsWith('--executable='))
const executable = executableArgument
  ? resolve(root, executableArgument.slice('--executable='.length))
  : resolve(releaseDirectory, executableName)
if (!existsSync(executable)) throw new Error(`Native acceptance binary not found: ${executable}`)

const temporaryRoot = await mkdtemp(join(tmpdir(), 'mootool-next-tauri-native-'))
const resultPath = join(temporaryRoot, 'acceptance.json')
const jsonPerformancePath = join(temporaryRoot, 'json-performance.json')
const dataRoot = join(temporaryRoot, 'app-data')
let child

try {
  if (collectPerformance) {
    const vitestCli = resolve(root, 'node_modules', 'vitest', 'vitest.mjs')
    const jsonPerformance = spawnSync(process.execPath, [vitestCli, 'run', 'scripts/json-performance.test.ts'], {
      cwd: root,
      env: { ...process.env, MOOTOOL_JSON_PERFORMANCE_REPORT: jsonPerformancePath },
      stdio: 'inherit'
    })
    if (jsonPerformance.status !== 0) {
      throw new Error(`10 MiB JSON performance benchmark failed with exit code ${jsonPerformance.status ?? 1}`)
    }
  }

  for (const [directory, width] of [['first', 100], ['second', 300]]) {
    const pdf = await PDFDocument.create()
    const widthPixels = 300, heightPixels = 200
    const pixels = new Uint8Array(widthPixels * heightPixels * 3)
    let random = 123456
    for (let index = 0; index < pixels.length; index++) {
      random = (Math.imul(random, 1664525) + 1013904223) >>> 0
      pixels[index] = random >>> 24
    }
    const photo = pdf.context.register(pdf.context.flateStream(pixels, { Type: 'XObject', Subtype: 'Image', Width: widthPixels, Height: heightPixels, ColorSpace: 'DeviceRGB', BitsPerComponent: 8 }))
    for (const pageWidth of [width, width + 100]) {
      const page = pdf.addPage([pageWidth, 500])
      page.drawRectangle({ x: 10, y: 200, width: 70, height: 80 })
      page.node.setXObject(PDFName.of('Photo'), photo)
      page.node.addContentStream(pdf.context.register(pdf.context.flateStream('q 60 0 0 40 10 100 cm /Photo Do Q')))
    }
    // Keep the preview fixture small, but exercise multiple native IPC reads
    // during inspection, splitting and merging of the second document.
    if (directory === 'second') pdf.context.register(pdf.context.stream(new Uint8Array(512 * 1024)))
    const source = await pdf.save()
    const folder = join(dataRoot, 'pdf-fixtures', directory)
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'Report.PDF'), source)
  }
  await writeFile(join(dataRoot, 'pdf-fixtures', 'first', 'report_split.pdf'), 'existing output')
  await writeFile(join(dataRoot, 'pdf-fixtures', 'Report_compressed.pdf'), 'existing compressed output')

  // WKWebView XPC helpers often have launchd as parent. Record pre-launch
  // WebKit PIDs without command arguments or contents, and report only the
  // newly observed external helpers as an explicitly un-attributed candidate.
  const webKitBaseline = process.platform === 'darwin'
    ? spawnSync('/bin/ps', ['-axo', 'pid=,comm='], { encoding: 'utf8' })
    : undefined
  const webKitBaselinePids = webKitBaseline?.status === 0
    ? webKitBaseline.stdout.split('\n').flatMap(line => {
      const match = line.match(/^\s*(\d+)\s+.*\/com\.apple\.WebKit\.(?:WebContent|GPU|Networking)$/)
      return match ? [Number(match[1])] : []
    }).join(',')
    : undefined
  const spawnEpochMs = Date.now()
  child = spawn(executable, [], {
    cwd: root,
    env: {
      ...process.env,
      MOOTOOL_NATIVE_ACCEPTANCE_RESULT: resultPath,
      MOOTOOL_NATIVE_ACCEPTANCE_DATA: dataRoot,
      MOOTOOL_NATIVE_ACCEPTANCE_CYCLES: String(cycles),
      MOOTOOL_NATIVE_ACCEPTANCE_PERFORMANCE: collectPerformance ? '1' : '0',
      MOOTOOL_NATIVE_ACCEPTANCE_SPAWN_EPOCH_MS: String(spawnEpochMs),
      ...(webKitBaselinePids !== undefined ? { MOOTOOL_NATIVE_ACCEPTANCE_WEBKIT_BASELINE: webKitBaselinePids } : {})
    },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => { stdout += String(chunk) })
  child.stderr.on('data', (chunk) => {
    stderr += String(chunk)
    process.stderr.write(chunk)
  })

  // Xvfb software rendering and serial WebView2 startup on hosted runners are
  // substantially slower than a hardware-backed desktop. Keep the full stress
  // count and scale the deadline instead of weakening acceptance.
  const timeoutBaseMs = 600_000
  const timeoutPerCycleMs = process.platform === 'linux' ? 4_000 : 1_000
  const timeoutMs = timeoutBaseMs + cycles * timeoutPerCycleMs
  let timeout
  const exit = new Promise((resolveExit) => child.once('exit', (code, signal) => resolveExit({ code, signal })))
  const timedOut = new Promise((resolveTimeout) => {
    timeout = setTimeout(() => resolveTimeout(null), timeoutMs)
  })
  const outcome = await Promise.race([exit, timedOut])
  clearTimeout(timeout)
  if (!outcome) {
    terminate(child)
    throw new Error(`Native acceptance timed out after ${timeoutMs / 1_000}s\n${stderr}`)
  }

  let report
  try {
    report = JSON.parse(await readFile(resultPath, 'utf8'))
  } catch (error) {
    throw new Error(`Native acceptance did not produce a readable report (code ${outcome.code}, signal ${outcome.signal})\n${stderr}\n${stdout}\n${error}`)
  }
  if (outcome.code !== 0 || !report.passed) {
    if (preservedReportPath) {
      // Exclude tool session IDs/digests and raw user content: isolated fixtures
      // only, report failure explicitly, keep the diagnostics for CI triage.
      await mkdir(dirname(preservedReportPath), { recursive: true })
      const diagnostic = {
        passed: false, platform: report.platform, architecture: report.architecture,
        durationMs: report.durationMs, failures: report.failures,
        tools: report.tools?.map(({ toolId, passed, openDurationMs, detachDockDurationMs, failure }) => ({ toolId, passed, openDurationMs, detachDockDurationMs, failure })),
        performance: report.performance, recordedAt: new Date().toISOString()
      }
      await writeFile(preservedReportPath, JSON.stringify(diagnostic, null, 2) + '\n', 'utf8')
    }
    await printFrontendFailures(dataRoot)
    const failures = Array.isArray(report.failures) ? report.failures.join('\n- ') : 'unknown failure'
    throw new Error(`Native acceptance failed (code ${outcome.code}, signal ${outcome.signal})\n- ${failures}\n${stderr}`)
  }
  for (const [name, expected] of [
    ['first/report_split-2.pdf', [100]],
    ['second/report_split.pdf', [300]],
    ['merge.pdf', [300, 400, 100, 200]],
    ['organized.pdf', [200]]
  ]) {
    const output = await PDFDocument.load(await readFile(join(dataRoot, 'pdf-fixtures', name)))
    const widths = output.getPages().map(page => page.getWidth())
    if (name === 'organized.pdf' && output.getPage(0).getRotation().angle !== 90) throw new Error('Organized PDF rotation was not written')
    if (widths.join() !== expected.join()) {
      throw new Error(`Unexpected PDF pages in ${name}: ${widths.join(', ')}`)
    }
  }

  for (const [name, widths] of [['Report_compressed-2.pdf',[100,200]], ['Report_compressed-2-2.pdf',[300,400]]]) {
    const path = join(dataRoot, 'pdf-fixtures', name)
    const result = await PDFDocument.load(await readFile(path))
    if (result.getPages().map(page => page.getWidth()).join() !== widths.join()) throw new Error('Compressed PDF page format differs')
    const images = result.context.enumerateIndirectObjects().filter(([,object]) => object instanceof PDFRawStream && object.dict.get(PDFName.of('Subtype'))?.toString() === '/Image')
    if (!images.some(([,object]) => object.dict.get(PDFName.of('Filter'))?.toString() === '/DCTDecode')) throw new Error('Compressed PDF did not recompress image locally')
  }
  if (await readFile(join(dataRoot, 'pdf-fixtures', 'Report_compressed.pdf'), 'utf8') !== 'existing compressed output') throw new Error('Compression overwrote existing output')

  if (collectPerformance) {
    if (!report.performance) throw new Error('Native performance report is missing')
    report.performance.json10Mib = JSON.parse(await readFile(jsonPerformancePath, 'utf8'))
  }

  report.artifact = {
    executable: executableName,
    executableBytes: (await stat(executable)).size
  }
  report.recordedAt = new Date().toISOString()
  if (preservedReportPath) {
    await mkdir(dirname(preservedReportPath), { recursive: true })
    await writeFile(preservedReportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  }

  const passedTools = report.tools.filter((tool) => tool.passed).map((tool) => tool.toolId)
  const performance = report.performance
  process.stdout.write([
    `Native ${report.platform} ${report.architecture} acceptance passed in ${report.durationMs}ms.`,
    `${passedTools.length}/${report.tools.length} product tools: ${passedTools.join(', ')}`,
    `Isolation: ${report.isolation.detail}`,
    ...(report.rendererRecovery ? [`Renderer recovery: ${report.rendererRecovery.detail}`] : []),
    `Stress: ${report.stress.detail}`,
    ...(collectPerformance ? [
      `Performance: first tool ${performance.acceptanceStartToFirstToolReadyMs}ms; median open ${performance.medianToolOpenMs}ms; median detach/dock ${performance.medianDetachDockMs}ms.`,
      `JSON: 10 MiB validate ${performance.json10Mib.validationMs}ms; format ${performance.json10Mib.formatMs}ms.`,
      `Memory (${performance.memory.memoryScope}): idle ${formatMiB(performance.memory.idleBytes)} MiB; 1 tool ${formatMiB(performance.memory.oneToolBytes)} MiB; 10 tools ${formatMiB(performance.memory.tenToolsBytes)} MiB; 27 tools ${formatMiB(performance.memory.allToolsBytes)} MiB.`,
      `Data: ${performance.quickNote.records} Quick Notes listed in ${performance.quickNote.listMs}ms; 100 MiB SHA-256 in ${performance.digest100MibMs}ms.`
    ] : []),
    ...(preservedReportPath ? [`Report: ${preservedReportPath}`] : []),
    `Acceptance data was isolated under ${temporaryRoot} and removed.`
  ].join('\n') + '\n')
} finally {
  if (child && child.exitCode === null && child.signalCode === null) terminate(child)
  await rm(temporaryRoot, { recursive: true, force: true })
}

function terminate(processHandle) {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(processHandle.pid), '/T', '/F'], { stdio: 'ignore' })
  } else {
    processHandle.kill('SIGTERM')
  }
}

function formatMiB(bytes) {
  return (Number(bytes) / 1024 / 1024).toFixed(1)
}
