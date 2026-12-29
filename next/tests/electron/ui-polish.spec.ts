import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let app: ElectronApplication
let page: Page
let profile: string

test.beforeEach(async () => {
  profile = await mkdtemp(join(tmpdir(), 'mootool-polish-'))
  app = await electron.launch({
    args: ['.', `--user-data-dir=${profile}`], cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: 'test', MOOTOOL_TOOL_VIEWS: '0' }
  })
  page = await app.firstWindow()
  await page.locator('.tool-button').first().waitFor()
  await page.evaluate(() => window.mootool.updateSettings({
    general: { autoCheckUpdates: false, autoDownloadUpdates: false, legacyMigrationHintDismissed: true, language: 'zh-CN' }
  }))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1080, 720))
})

test.afterEach(async () => {
  await app?.close()
  await rm(profile, { recursive: true, force: true })
})

test('collapsed rail retains selected paint, focus and settings access in three languages and both themes', async () => {
  const languageLabels = [
    ['zh-CN', '设置', '图片助手', '收起导航栏'],
    ['en-US', 'Settings', 'Images', 'Collapse sidebar'],
    ['ja-JP', '設定', '画像処理', 'サイドバーを折りたたむ']
  ] as const
  for (const theme of ['light', 'dark'] as const) {
    for (const [language, settings, images, collapse] of languageLabels) {
      // Use the real settings channel; each iteration resets the test-only rail layout.
      await page.evaluate(({ theme, language }) => window.mootool.updateSettings({
        appearance: { theme }, general: { language }, layout: { hideNavigationTitles: false }
      }), { theme, language })
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      const nav = page.getByRole('button', { name: images, exact: true })
      await nav.click()
      await expect(page.locator('.image-empty-card')).toBeVisible()
      await expect.poll(() => page.locator('.image-main-toolbar').evaluate(toolbar => toolbar.scrollWidth - toolbar.clientWidth)).toBeLessThanOrEqual(1)
      await expect(page.locator('.image-empty-card button')).toBeInViewport({ ratio: 1 })
      await page.getByRole('button', { name: collapse, exact: true }).click()
      const active = page.locator('.tool-button[aria-current=page]')
      await expect(active).toBeInViewport({ ratio: 1 })
      await expect.poll(() => active.evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
      const selected = await active.evaluate(el => getComputedStyle(el).backgroundColor)
      await active.hover()
      await expect.poll(() => active.evaluate(el => getComputedStyle(el).backgroundColor)).toBe(selected)
      const settingsButton = page.getByRole('button', { name: settings, exact: true })
      await expect(settingsButton).toBeInViewport({ ratio: 1 })
      expect(await page.locator('.sidebar-footer').evaluate(footer => footer.scrollWidth - footer.clientWidth)).toBeLessThanOrEqual(1)
      expect(await page.locator('.sidebar-scroll').evaluate(scroll => scroll.getBoundingClientRect().bottom <= document.querySelector('.sidebar-footer')!.getBoundingClientRect().top + 1)).toBe(true)
      await settingsButton.focus()
      // Real keyboard tab navigation paints a visible solid outline.
      await page.keyboard.press('Shift+Tab')
      await page.keyboard.press('Tab')
      await expect(settingsButton).toBeFocused()
      expect(await settingsButton.evaluate(button => getComputedStyle(button).outlineWidth)).toBe('2px')
      await settingsButton.click()
      await expect(page.locator('.app-shell')).toHaveClass(/app-shell--settings-page/)
      await page.locator('.tool-button').first().click()
    }
  }
})

test('image assistant empty state accepts local file selection and drop without overwriting originals', async () => {
  await page.getByRole('button', { name: '图片助手', exact: true }).click()
  const empty = page.locator('.image-empty-card')
  await expect(empty).toBeVisible()
  await expect(empty.getByRole('button', { name: '导入图片' })).toBeEnabled()
  await expect(page.locator('.image-main-toolbar').getByRole('button', { name: '保存' })).toBeDisabled()
  const source = join(profile, 'fixture.png')
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 8; canvas.height = 8
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#b53322'
    ctx.fillRect(0, 0, 8, 8)
    return canvas.toDataURL('image/png')
  })
  const bytes = Buffer.from(dataUrl.split(',')[1], 'base64')
  await writeFile(source, bytes)
  // Substitute the OS picker result with our synthetic local image. The
  // click still traverses the renderer, preload, main IPC and repository.
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, source)
  await empty.getByRole('button', { name: '导入图片' }).click()
  await expect(page.locator('.image-canvas img')).toBeVisible()
  await expect(page.locator('.image-list-item')).toHaveCount(1)
  // Put the same real local file into a test-only input, then drag its OS-backed
  // File object to the actual image workspace. No user path is touched.
  await page.evaluate(() => {
    const input = document.createElement('input')
    input.type = 'file'; input.id = 'synthetic-drag-source'
    document.body.append(input)
  })
  await page.locator('#synthetic-drag-source').setInputFiles(source)
  await page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>('#synthetic-drag-source')!
    const transfer = new DataTransfer()
    transfer.items.add(input.files![0])
    const target = document.querySelector('.image-canvas')!
    target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer }))
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }))
    input.remove()
  })
  await expect(page.locator('.image-list-item')).toHaveCount(2)
  // The list appears before asynchronous preview loading and import completion.
  // Wait for the real import control to be enabled before making another drop.
  await expect(page.locator('.image-main-toolbar').getByRole('button', { name: '导入图片' })).toBeEnabled()
  await page.evaluate(() => {
    const transfer = new DataTransfer()
    transfer.items.add(new File(['not an image'], 'fake.txt', { type: 'text/plain' }))
    document.querySelector('.image-canvas')!.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }))
  })
  await expect(page.locator('[role=alert]')).toContainText('请选择有效的本地图片')
  await expect(page.locator('.image-list-item')).toHaveCount(2)
  const names = await page.evaluate(async () => (await window.mootool.listImageAssets()).map(asset => asset.name).sort())
  expect(names).toEqual(['fixture-2.png', 'fixture.png'])
  expect(await readFile(source)).toEqual(bytes)
})
