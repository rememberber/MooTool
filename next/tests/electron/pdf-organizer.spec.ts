import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { degrees, PDFDocument, rgb } from 'pdf-lib'

let app: ElectronApplication
let page: Page
let directory: string
test.beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'mootool-pdf-organizer-e2e-'))
  app = await electron.launch({ args: ['.', '--user-data-dir=' + directory], cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: 'test', MOOTOOL_TOOL_VIEWS: '0' } })
  page = await app.firstWindow()
  await page.locator('.tool-button').first().waitFor()
  await page.evaluate(() => window.mootool.updateSettings({ general: { autoCheckUpdates: false, autoDownloadUpdates: false, legacyMigrationHintDismissed: true, language: 'zh-CN' } }))
})
test.afterEach(async () => { await app?.close(); await rm(directory, { recursive: true, force: true }) })

test('PDF empty actions are valid and organizer previews, reorders, rotates, removes and saves a safe copy', async ({}, info) => {
  test.setTimeout(60_000)
  const input = join(directory, 'fixture.pdf'), output = join(directory, 'fixture-organized.pdf')
  const fixture = await PDFDocument.create()
  for (const [index, width] of [310, 320, 330].entries()) {
    const pdfPage = fixture.addPage([width, 480])
    pdfPage.drawText('Page ' + (index + 1), { x: 20, y: 400, size: 22 })
    pdfPage.drawRectangle({ x: 40, y: 160, width: 180, height: 120, color: rgb(0.1, 0.4, 0.7) })
    if (index === 2) pdfPage.setRotation(degrees(90))
  }
  const before = Buffer.from(await fixture.save())
  await writeFile(input, before)
  await app.evaluate(({ dialog }, files) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [files.input] })
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: files.output })
  }, { input, output })

  // Explicit empty-state action; invalid jobs are disabled before invoking native IPC.
  await page.locator('.tool-button').filter({ hasText: 'PDF' }).click()
  await expect(page.getByRole('button', { name: '开始拆分', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: '选择 PDF 文件', exact: true })).toBeVisible()
  await page.getByRole('tab', { name: '合并 PDF', exact: true }).click()
  await expect(page.getByRole('button', { name: '开始合并', exact: true })).toBeDisabled()
  await page.getByRole('tab', { name: '整理页面', exact: true }).click()
  const save = page.getByRole('button', { name: '另存新 PDF', exact: true })
  await expect(save).toBeDisabled()
  await page.getByRole('button', { name: '选择 PDF 文件', exact: true }).click()
  const firstCanvas = page.locator('canvas[data-rendered="true"][data-page="1"]')
  await expect(firstCanvas).toBeVisible()
  expect(await firstCanvas.evaluate((element: HTMLCanvasElement) => {
    const ctx = element.getContext('2d')!
    const pixel = ctx.getImageData(Math.floor(element.width / 2), Math.floor(element.height / 2), 1, 1).data
    return pixel[2] > pixel[0] && pixel[2] > pixel[1] && pixel[0] < 100
  })).toBe(true)
  await expect(save).toBeEnabled()

  await page.locator('.pdf-organizer-list button').nth(2).click()
  await expect(page.locator('canvas[data-rendered="true"][data-page="3"]')).toBeVisible()
  await page.getByRole('button', { name: '上移一页', exact: true }).click()
  await page.getByRole('button', { name: '上移一页', exact: true }).click()
  await expect(page.locator('.pdf-organizer-list button').first()).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: '顺时针旋转 90°', exact: true }).click()
  await expect(page.locator('.pdf-organizer-list button').first()).toHaveText(/\+90°/)
  await expect(page.locator('canvas[data-rendered="true"][data-page="3"]')).toBeVisible()
  await page.locator('.pdf-organizer-list button').nth(2).click()
  await page.getByRole('button', { name: '删除选中页', exact: true }).click()
  await expect(page.locator('.pdf-organizer-list button')).toHaveCount(2)
  await expect(page.locator('canvas[data-rendered="true"][data-page="1"]')).toBeVisible()
  expect(await readFile(input)).toEqual(before)
  await expect(readFile(output)).rejects.toMatchObject({ code: 'ENOENT' })

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1080, 720))
  await page.screenshot({ path: info.outputPath('organizer-light.png'), animations: 'disabled' })
  await page.evaluate(() => window.mootool.updateSettings({ appearance: { theme: 'dark' } }))
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.screenshot({ path: info.outputPath('organizer-dark.png'), animations: 'disabled' })
  await expect(save).toBeEnabled()

  // Explicit confirmation required; first cancel, then save the reviewed plan.
  await save.click()
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click()
  await expect(readFile(output)).rejects.toMatchObject({ code: 'ENOENT' })
  await save.click()
  await page.getByRole('dialog').getByRole('button', { name: '是', exact: true }).click()
  await expect(page.locator('.pdf-operation-summary')).toContainText('共输出 2 页')
  const result = await PDFDocument.load(await readFile(output))
  expect(result.getPages().map(p => [p.getWidth(), p.getRotation().angle])).toEqual([[330, 180], [310, 0]])
  expect(await readFile(input)).toEqual(before)

  // Same native output is refused; source and prior result remain unchanged.
  const saved = await readFile(output)
  await save.click()
  await page.getByRole('dialog').getByRole('button', { name: '是', exact: true }).click()
  await expect(page.locator('.pdf-operation-summary')).toHaveText('失败')
  expect(await readFile(output)).toEqual(saved)
  expect(await readFile(input)).toEqual(before)
})
