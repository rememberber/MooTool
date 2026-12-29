import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { idleToolLimit } from '../../src/shared/contracts/toolViewCache'

test('retains JSON and notes, retires unused native tools, and preserves a draft plus detached tool', async () => {
  test.setTimeout(60_000)
  const directory = await mkdtemp(join(tmpdir(), 'mootool-tool-cache-test-'))
  let app: ElectronApplication | undefined
  try {
    app = await electron.launch({
      args: ['.', '--user-data-dir=' + directory],
      cwd: process.cwd(),
      env: { ...process.env, NODE_ENV: 'test', MOOTOOL_TOOL_VIEWS: '1' }
    })
    const page = await app.firstWindow()
    await page.locator('.tool-button').first().waitFor()
    await page.evaluate(() => window.mootool.updateSettings({ general: {
      autoCheckUpdates: false, autoDownloadUpdates: false, legacyMigrationHintDismissed: true, language: 'zh-CN'
    } }))
    const inventory = () => app!.evaluate(({ webContents }) => webContents.getAllWebContents().flatMap(contents => {
      if (!contents.getURL()) return []
      const url = new URL(contents.getURL())
      const toolId = url.searchParams.get('toolId')
      return url.searchParams.get('window') === 'tool' && toolId ? [{ toolId, id: contents.id }] : []
    }))
    async function open(label: string, toolId: string): Promise<number> {
      await page.getByRole('button', { name: label, exact: true }).first().click()
      await expect.poll(async () => (await inventory()).some(view => view.toolId === toolId)).toBe(true)
      await expect.poll(() => page.evaluate(async id => (await window.mootool.getToolWindowSnapshot()).tools.some(view => view.toolId === id && view.ready), toolId)).toBe(true)
      return (await inventory()).find(view => view.toolId === toolId)!.id
    }
    const baselineMb = await app.evaluate(({ app: running }) =>
      Math.round(running.getAppMetrics().reduce((sum, metric) => sum + metric.memory.workingSetSize, 0) / 1024))
    const jsonId = await open('JSON', 'json')
    const notesId = await open('随手记', 'quickNote')
    const httpId = await open('HTTP 请求', 'http')
    // An ordinary unsaved fixture value, never submitted to any server.
    await expect.poll(() => app!.evaluate(async ({ webContents }, id) => {
      const content = webContents.fromId(id)
      return content?.executeJavaScript("Boolean(document.querySelector('[data-testid=http-url]'))")
    }, httpId)).toBe(true)
    await app.evaluate(async ({ webContents }, id) => {
      await webContents.fromId(id)?.executeJavaScript(`(() => {
        const input = document.querySelector('[data-testid=http-url]')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'https://fixture.invalid/unsaved')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
    }, httpId)
    await page.evaluate(() => window.mootool.detachToolWindow('qrCode'))
    await expect.poll(async () => (await inventory()).find(view => view.toolId === 'qrCode')).toBeTruthy()
    const qrId = (await inventory()).find(view => view.toolId === 'qrCode')!.id

    const calculatorId = await open('计算器', 'calculator')
    await expect.poll(() => app!.evaluate(async ({ webContents }, id) => {
      return webContents.fromId(id)?.executeJavaScript("Boolean(document.querySelector('#calculator-expression'))")
    }, calculatorId)).toBe(true)
    await app.evaluate(async ({ webContents }, id) => {
      await webContents.fromId(id)?.executeJavaScript(`(() => {
        const input = document.querySelector('#calculator-expression')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '40 + 2')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
    }, calculatorId)
    const clean = [
      ['UA 分析', 'uaParse'], ['编码解码', 'encode'], ['Cron', 'cron'],
      ['Protobuf', 'protobuf'], ['PDF', 'pdf'], ['配置文件转换', 'ymlProperties'],
      ['文本对比', 'textDiff'], ['正则', 'regex'], ['图片助手', 'image'],
      ['批量重命名', 'batchRename'], ['时间转换', 'timeConvert']
    ] as const
    const firstCleanId = await open(...clean[0])
    for (const [label, toolId] of clean.slice(1)) await open(label, toolId)
    await page.getByRole('button', { name: 'MooTool', exact: true }).click()
    try {
      await expect.poll(async () => (await inventory()).filter(view => clean.some(([, id]) => id === view.toolId) || view.toolId === 'calculator').length).toBeLessThanOrEqual(idleToolLimit)
    } catch(error) {
      console.info('Idle cache diagnostics',await inventory(),await page.evaluate(()=>window.mootool.getToolWindowSnapshot()))
      throw error
    }
    const resident = await inventory()
    const retainedMb = await app.evaluate(({ app: running }) =>
      Math.round(running.getAppMetrics().reduce((sum, metric) => sum + metric.memory.workingSetSize, 0) / 1024))
    console.info(`Native cache baseline ${baselineMb} MiB / returned Home ${retainedMb} MiB; ${resident.length} tool views including 2 pinned and 2 protected/detached.`)
    expect(resident.find(view => view.toolId === 'json')?.id).toBe(jsonId)
    expect(resident.find(view => view.toolId === 'quickNote')?.id).toBe(notesId)
    expect(resident.find(view => view.toolId === 'http')?.id).toBe(httpId)
    expect(resident.find(view => view.toolId === 'qrCode')?.id).toBe(qrId)
    expect(resident.some(view => view.id === firstCleanId)).toBe(false)
    expect(resident.some(view => view.id === calculatorId)).toBe(false)
    const restoredCalculator = await open('计算器', 'calculator')
    expect(restoredCalculator).not.toBe(calculatorId)
    await expect.poll(() => app!.evaluate(async ({ webContents }, id) =>
      webContents.fromId(id)?.executeJavaScript("document.querySelector('#calculator-expression')?.value"), restoredCalculator)).toBe('40 + 2')
    expect(await open('UA 分析', 'uaParse')).not.toBe(firstCleanId)
    expect(await open('HTTP 请求', 'http')).toBe(httpId)
    expect(await app.evaluate(async ({ webContents }, id) => webContents.fromId(id)?.executeJavaScript("document.querySelector('[data-testid=http-url]').value"), httpId)).toBe('https://fixture.invalid/unsaved')
  } finally {
    await app?.close()
    await rm(directory, { recursive: true, force: true })
  }
})
